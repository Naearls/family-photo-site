// Faces found in each photo and who they've been marked as. Face detection runs in the admin's
// browser; this stores the results so the face picker can show only photos with faces left to mark.

import { staleStatement, stalePhotoStatement, learnOnApproveStatements, usableSample, SAMPLE_LIMITS, PET_CROP } from './face-samples.js';

const PAGE = 60;
const round = (n) => Math.round(n * 1e5) / 1e5;

/**
 * Faces and pets are stored the same way in their own tables. `kind` picks which: 'face' (people's faces,
 * 128-number descriptors) or 'pet' (dogs and cats, 1280-number descriptors, see public/pets.js).
 */
export const KINDS = {
  face: { scans: 'face_scans', items: 'photo_faces', dims: 128, keep: 40, pet: 0 },
  pet: { scans: 'pet_scans', items: 'photo_pets', dims: 1280, keep: 20, pet: 1 },
};
const kindOf = (kind) => KINDS[kind] || KINDS.face;

function cleanFace(f, dims = 128) {
  const b = f?.box || {};
  const box = { x: +b.x, y: +b.y, width: +b.width, height: +b.height };
  if (!Object.values(box).every(Number.isFinite) || box.width <= 0 || box.height <= 0) return null;
  const d = f.descriptor;
  if (!Array.isArray(d) || d.length !== dims || !d.every(Number.isFinite)) return null;
  const suggested = Number.isInteger(f.suggestedId) ? f.suggestedId : null;
  return { box, descriptor: d.map(round), suggested };
}

/** Stores a scan once. A photo that was already scanned keeps its first scan (and who was marked). */
export async function saveFaces(db, photoId, body = {}, kind = 'face') {
  const K = kindOf(kind);
  const width = Math.round(+body.width), height = Math.round(+body.height);
  if (!(width > 0 && height > 0)) return { error: 'Bad image size' };
  const faces = (Array.isArray(body.faces) ? body.faces : []).slice(0, 60).map((f) => cleanFace(f, K.dims));
  if (faces.some((f) => !f)) return { error: 'Bad face data' };
  const photo = await db.prepare('SELECT 1 FROM photos WHERE id = ?').bind(photoId).first();
  if (!photo) return { error: 'Not found' };
  const existing = await db.prepare(`SELECT 1 FROM ${K.scans} WHERE photo_id = ?`).bind(photoId).first();
  if (!existing) {
    await oneGuessEach(db, faces, K);
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO ${K.scans} (photo_id, width, height, face_count) VALUES (?, ?, ?, ?)`).bind(photoId, width, height, faces.length),
      ...faces.map((f, i) => db.prepare(`INSERT OR IGNORE INTO ${K.items} (photo_id, idx, box, descriptor, suggested_id)
        VALUES (?, ?, ?, ?, (SELECT id FROM people WHERE id = ? AND pet = ${K.pet} AND no_faces = 0))`).bind(photoId, i, JSON.stringify(f.box), JSON.stringify(f.descriptor), f.suggested)),
    ]);
  }
  return getFaces(db, photoId, kind);
}

/**
 * Adds faces found by a closer look to a photo that was already scanned. `width`/`height` are the size of the
 * image they were found in; boxes are scaled to the stored scan. Faces overlapping a stored face are skipped,
 * except with `drawn: true`: a box someone drew by hand (People page) is always added, since a person chose it,
 * and the result's `added` lists the new faces' idx.
 */
export async function addFaces(db, photoId, body = {}, kind = 'face') {
  const K = kindOf(kind);
  const scan = await db.prepare(`SELECT width, height FROM ${K.scans} WHERE photo_id = ?`).bind(photoId).first();
  const drawn = body.drawn === true;
  if (!scan && !drawn) return saveFaces(db, photoId, body, kind);
  if (!scan) { // never scanned: start an empty scan, then add the drawn box to it
    const r = await saveFaces(db, photoId, { ...body, faces: [] }, kind);
    if (r.error) return r;
    return addFaces(db, photoId, body, kind);
  }
  const width = +body.width, height = +body.height;
  if (!(width > 0 && height > 0)) return { error: 'Bad image size' };
  const faces = (Array.isArray(body.faces) ? body.faces : []).slice(0, 60).map((f) => cleanFace(f, K.dims));
  if (faces.some((f) => !f)) return { error: 'Bad face data' };
  const sx = scan.width / width, sy = scan.height / height;
  const { results } = await db.prepare(`SELECT idx, box, person_id, suggested_id,
    descriptor = '[]' AND COALESCE((SELECT no_faces FROM people WHERE id = person_id), 0) = 0 AS blank FROM ${K.items} WHERE photo_id = ?`).bind(photoId).all();
  const boxes = results.map((r) => JSON.parse(r.box));
  // Someone already on a face here isn't guessed for a newly found one too.
  const onPhoto = new Set(results.flatMap((r) => [r.person_id, r.suggested_id]).filter((x) => x != null));
  await oneGuessEach(db, faces, K);
  for (const f of faces) if (onPhoto.has(f.suggested)) f.suggested = null;
  let next = results.reduce((m, r) => Math.max(m, r.idx + 1), 0);
  const stmts = [];
  const added = [];
  for (const f of faces) {
    const box = { x: f.box.x * sx, y: f.box.y * sy, width: f.box.width * sx, height: f.box.height * sy };
    if (drawn) {
      added.push(next);
      stmts.push(db.prepare(`INSERT INTO ${K.items} (photo_id, idx, box, descriptor, suggested_id) VALUES (?, ?, ?, ?, NULL)`)
        .bind(photoId, next++, JSON.stringify(box), JSON.stringify(f.descriptor)));
      continue;
    }
    // A stored face with no face data (its data was wiped when face recognition was off for the person
    // marked on it) gets this face's data back, so it can be used again. Not while it's off for them.
    const blank = results.findIndex((r, i) => r.blank && !r.filled && overlap(boxes[i], box) > 0.3);
    if (blank >= 0) {
      results[blank].filled = true;
      stmts.push(db.prepare(`UPDATE ${K.items} SET descriptor = ? WHERE photo_id = ? AND idx = ? AND descriptor = '[]'`)
        .bind(JSON.stringify(f.descriptor), photoId, results[blank].idx));
      continue;
    }
    if (boxes.some((b) => overlap(b, box) > 0.3)) continue;
    boxes.push(box);
    stmts.push(db.prepare(`INSERT INTO ${K.items} (photo_id, idx, box, descriptor, suggested_id)
      VALUES (?, ?, ?, ?, (SELECT id FROM people WHERE id = ? AND pet = ${K.pet} AND no_faces = 0))`).bind(photoId, next++, JSON.stringify(box), JSON.stringify(f.descriptor), f.suggested));
  }
  if (results.some((r) => r.filled)) stmts.push(stalePhotoStatement(db, photoId));
  if (stmts.length) {
    stmts.push(db.prepare(`UPDATE ${K.scans} SET face_count = (SELECT COUNT(*) FROM ${K.items} WHERE photo_id = ?1) WHERE photo_id = ?1`).bind(photoId));
    await db.batch(stmts);
  }
  const result = await getFaces(db, photoId, kind);
  return drawn ? { ...result, added } : result;
}

/** How far a face (or pet) is from a person's samples: the closest one. Faces use distance, pets likeness. */
function distance(d, samples, K) {
  let best = Infinity;
  for (const s of samples) {
    if (!Array.isArray(s) || s.length !== d.length) continue;
    if (K.pet) {
      let dot = 0, na = 0, nb = 0;
      for (let i = 0; i < d.length; i++) { dot += d[i] * s[i]; na += d[i] * d[i]; nb += s[i] * s[i]; }
      best = Math.min(best, 1 - dot / (Math.sqrt(na * nb) || 1));
    } else {
      let sum = 0;
      for (let i = 0; i < d.length; i++) sum += (d[i] - s[i]) ** 2;
      best = Math.min(best, Math.sqrt(sum));
    }
  }
  return best;
}

/**
 * Of several faces (with `descriptor`) said to be the same person, the one that looks most like their
 * samples. `samples` are the person's face data; any that is one of these faces is left out, so a face
 * isn't picked just because it was once taught as them. Ties go to the first face.
 */
export function closestFace(faces, samples, K = KINDS.face) {
  const own = faces.map((f) => f.descriptor).filter((d) => d?.length);
  const others = (samples || []).filter((s) => !own.some((d) => sameDescriptor(d, s)));
  let best = faces[0], bestDist = Infinity;
  for (const f of faces) {
    const dist = f.descriptor?.length ? distance(f.descriptor, others, K) : Infinity;
    if (dist < bestDist) { best = f; bestDist = dist; }
  }
  return best;
}

/**
 * A person is guessed for at most one face of a photo. Browsers already guess that way (public/faces.js
 * matchFaces); this keeps it true for pages opened before that change. Of faces guessed as the same person,
 * the closest to their samples keeps the guess. Reads the people only when there's a repeat.
 */
async function oneGuessEach(db, faces, K) {
  const byPerson = new Map();
  for (const f of faces) if (f.suggested != null) byPerson.set(f.suggested, [...(byPerson.get(f.suggested) || []), f]);
  const repeats = [...byPerson].filter(([, list]) => list.length > 1);
  if (!repeats.length) return;
  const { results } = await db.prepare(`SELECT id, descriptors FROM people WHERE id IN (${repeats.map(() => '?').join(',')})`)
    .bind(...repeats.map(([id]) => id)).all();
  const samples = new Map(results.map((r) => [r.id, JSON.parse(r.descriptors || '[]')]));
  for (const [id, list] of repeats) {
    const keep = closestFace(list, samples.get(id), K);
    for (const f of list) if (f !== keep) f.suggested = null;
  }
}

/** How much two boxes overlap: shared area over the smaller box's area. */
function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.min(a.width * a.height, b.width * b.height) : 0;
}

/** A photo's stored scan: { scanned, width, height, faces: [{ idx, box, person_id, person_name }] }. */
export async function getFaces(db, photoId, kind = 'face') {
  const K = kindOf(kind);
  const scan = await db.prepare(`SELECT width, height FROM ${K.scans} WHERE photo_id = ?`).bind(photoId).first();
  if (!scan) return { scanned: false, faces: [] };
  const { results } = await db.prepare(`SELECT f.idx, f.box, f.person_id, pe.name AS person_name, f.descriptor = '[]' AS no_data
    FROM ${K.items} f LEFT JOIN people pe ON pe.id = f.person_id WHERE f.photo_id = ? ORDER BY f.idx`).bind(photoId).all();
  return { scanned: true, width: scan.width, height: scan.height, faces: results.map((r) => ({ ...r, box: JSON.parse(r.box), no_data: !!r.no_data })) };
}

/** True when two face descriptors are the same face data (stored ones are rounded, see cleanFace). */
const sameDescriptor = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-4);

/**
 * Statements that undo marking face `idx` of a photo as `personId` (it was a mistake): the face's data stops
 * being one of their samples, and if no other face or pet in the photo is marked as them, the photo stops
 * counting as one of their sample photos and (unless `keepTag`) is no longer tagged with them.
 * The face itself is left for the caller to update.
 */
async function forgetMarkStatements(db, photoId, idx, personId, descriptor, K, { keepTag = false } = {}) {
  const stmts = [];
  const person = await db.prepare('SELECT descriptors FROM people WHERE id = ?').bind(personId).first();
  const d = JSON.parse(descriptor || '[]');
  if (person && d.length) {
    const list = JSON.parse(person.descriptors || '[]');
    const kept = list.filter((x) => !sameDescriptor(x, d));
    if (kept.length !== list.length) stmts.push(db.prepare('UPDATE people SET descriptors = ? WHERE id = ?').bind(JSON.stringify(kept), personId));
  }
  stmts.push(staleStatement(db, personId));
  const other = await db.prepare(`SELECT 1 FROM photo_faces WHERE photo_id = ?1 AND person_id = ?2 AND NOT (idx = ?3 AND ?4 = 'photo_faces')
    UNION ALL SELECT 1 FROM photo_pets WHERE photo_id = ?1 AND person_id = ?2 AND NOT (idx = ?3 AND ?4 = 'photo_pets')`)
    .bind(photoId, personId, idx, K.items).first();
  if (!other) {
    stmts.push(db.prepare('DELETE FROM face_sample_photos WHERE person_id = ? AND photo_id = ?').bind(personId, photoId));
    if (!keepTag) stmts.push(db.prepare('DELETE FROM photo_people WHERE photo_id = ? AND person_id = ?').bind(photoId, personId));
  }
  return stmts;
}

/**
 * Takes a wrong mark off face `idx` of a photo: it goes back to unmarked (and isn't guessed as them again),
 * it stops being one of their samples, and the photo is untagged from them unless another face is theirs.
 */
export async function unmarkFace(db, photoId, idx, kind = 'face') {
  const K = kindOf(kind);
  const face = await db.prepare(`SELECT descriptor, person_id FROM ${K.items} WHERE photo_id = ? AND idx = ?`).bind(photoId, idx).first();
  if (!face) return { error: 'Not found' };
  if (!face.person_id) return { ok: true };
  await db.batch([
    ...(await forgetMarkStatements(db, photoId, idx, face.person_id, face.descriptor, K)),
    db.prepare(`UPDATE ${K.items} SET person_id = NULL, suggested_id = NULL WHERE photo_id = ? AND idx = ?`).bind(photoId, idx),
  ]);
  return { ok: true };
}

/**
 * Statements that unmark every face and pet in a photo marked as someone no longer on it (`personIds` is who
 * is on it now), forgetting those faces as their samples. Used when the people on a photo are saved.
 */
export async function unmarkGoneStatements(db, photoId, personIds) {
  const keep = new Set(personIds);
  const stmts = [];
  for (const kind of ['face', 'pet']) {
    const K = kindOf(kind);
    const { results } = await db.prepare(`SELECT idx, descriptor, person_id FROM ${K.items} WHERE photo_id = ? AND person_id IS NOT NULL`).bind(photoId).all();
    for (const f of results) {
      if (keep.has(f.person_id)) continue;
      stmts.push(...(await forgetMarkStatements(db, photoId, f.idx, f.person_id, f.descriptor, K, { keepTag: true })),
        db.prepare(`UPDATE ${K.items} SET person_id = NULL, suggested_id = NULL WHERE photo_id = ? AND idx = ?`).bind(photoId, f.idx));
    }
  }
  return stmts;
}

/**
 * Marks face `idx` of a photo as `personId`: the face becomes one of their samples, the photo is tagged
 * with them, and the face no longer counts as unmarked. A face already marked as someone else is moved:
 * it stops being their sample (and the photo stops being tagged with them, unless another face is theirs).
 * A person is on one face per photo: if another face here is marked as them, that mark moves to this face
 * (the other face goes back to unmarked and stops being their sample), and other guesses of them are dropped.
 */
export async function assignFace(db, photoId, idx, personId, kind = 'face') {
  const K = kindOf(kind);
  const face = await db.prepare(`SELECT descriptor, person_id FROM ${K.items} WHERE photo_id = ? AND idx = ?`).bind(photoId, idx).first();
  if (!face) return { error: 'Not found' };
  if (face.person_id === personId) return { ok: true, count: null };
  const person = await db.prepare('SELECT descriptors, pet, no_faces FROM people WHERE id = ?').bind(personId).first();
  if (!person) return { error: 'Not found' };
  if (!person.pet && K.pet) return { error: 'Only pets can be marked on an animal' };
  // A face box that is really a pet's face (the face finder sometimes boxes a dog): it can be marked as the pet,
  // which tags the photo, but face recognition doesn't know animals, so it's treated like someone without it.
  const noSample = person.no_faces || (person.pet && !K.pet);
  const unmark = face.person_id ? await forgetMarkStatements(db, photoId, idx, face.person_id, face.descriptor, K) : [];
  // Their mark on another face of this photo (there should be one at most) moves here.
  const { results: elsewhere } = await db.prepare(`SELECT idx, descriptor FROM ${K.items} WHERE photo_id = ? AND person_id = ? AND idx <> ?`)
    .bind(photoId, personId, idx).all();
  const moved = elsewhere.map((f) => JSON.parse(f.descriptor || '[]')).filter((d) => d.length);
  unmark.push(
    db.prepare(`UPDATE ${K.items} SET person_id = NULL, suggested_id = NULL WHERE photo_id = ? AND idx <> ? AND (person_id = ?3 OR suggested_id = ?3)`)
      .bind(photoId, idx, personId),
  );
  if (noSample) {
    // No face recognition for them (or a pet on a face box): the face counts as marked and the photo is tagged, but no sample is
    // kept and the face data for this face is wiped. Only the box stays, so it isn't offered again.
    await db.batch([
      ...unmark,
      db.prepare(`UPDATE ${K.items} SET person_id = ?, descriptor = '[]', suggested_id = NULL WHERE photo_id = ? AND idx = ?`).bind(personId, photoId, idx),
      db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(photoId, personId),
    ]);
    return { ok: true, count: 0 };
  }
  const list = JSON.parse(person.descriptors).filter((x) => !moved.some((d) => sameDescriptor(x, d)));
  // A face whose data was wiped (it was once marked as someone without face recognition) tags them but teaches nothing.
  const d = JSON.parse(face.descriptor);
  if (d.length === K.dims) list.push(d);
  const kept = list.slice(-K.keep);
  await db.batch([
    ...unmark,
    db.prepare('UPDATE people SET descriptors = ? WHERE id = ?').bind(JSON.stringify(kept), personId),
    db.prepare(`UPDATE ${K.items} SET person_id = ? WHERE photo_id = ? AND idx = ?`).bind(personId, photoId, idx),
    db.prepare('INSERT OR IGNORE INTO face_sample_photos (person_id, photo_id) VALUES (?, ?)').bind(personId, photoId),
    db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(photoId, personId),
    staleStatement(db, personId),
  ]);
  return { ok: true, count: kept.length };
}

/**
 * When a photo is approved, the matcher's guesses for people now on it count as marked, and those faces
 * become samples (see learnOnApproveStatements for the one-face, one-person case). A guess isn't confirmed
 * when the person is already marked on another face of the photo, or guessed for an earlier one too.
 */
export const confirmSuggestedStatements = (db, photoId) => [
  ...['photo_faces', 'photo_pets'].map((t) => db.prepare(`UPDATE ${t} SET person_id = suggested_id
  WHERE photo_id = ?1 AND person_id IS NULL AND suggested_id IN (SELECT person_id FROM photo_people WHERE photo_id = ?1)
    AND suggested_id NOT IN (SELECT id FROM people WHERE no_faces = 1)
    AND NOT EXISTS (SELECT 1 FROM ${t} o WHERE o.photo_id = ?1 AND o.idx <> ${t}.idx
      AND (o.person_id = ${t}.suggested_id OR (o.idx < ${t}.idx AND o.suggested_id = ${t}.suggested_id)))`).bind(photoId)),
  ...learnOnApproveStatements(db, photoId),
];

/**
 * Forgets the matcher's guesses for people not on the photo (someone unticked a wrong match), so a photo
 * saved without approving doesn't show them again. Faces someone marked by hand are left alone.
 */
export const dropGuessesStatements = (db, photoId) => [
  ...['photo_faces', 'photo_pets'].map((t) => db.prepare(`UPDATE ${t} SET suggested_id = NULL
    WHERE photo_id = ?1 AND person_id IS NULL AND suggested_id IS NOT NULL
      AND suggested_id NOT IN (SELECT person_id FROM photo_people WHERE photo_id = ?1)`).bind(photoId)),
  // Videos: people recognized in the frames (src/photo-checks.js saveCheck) who were unticked.
  db.prepare(`UPDATE photo_checks SET people = (SELECT json_group_array(j.value) FROM json_each(photo_checks.people) j
      WHERE j.value IN (SELECT person_id FROM photo_people WHERE photo_id = ?1))
    WHERE photo_id = ?1 AND people IS NOT NULL AND people <> '[]'`).bind(photoId),
];

const openFaces = (K) => `SELECT COUNT(*) FROM ${K.items} f WHERE f.photo_id = p.id AND f.person_id IS NULL`;
const notDoneFor = (K) => `NOT EXISTS (SELECT 1 FROM face_sample_photos s WHERE s.person_id = ?1 AND s.photo_id = p.id)
  AND NOT EXISTS (SELECT 1 FROM ${K.items} f WHERE f.photo_id = p.id AND f.person_id = ?1)`;

/**
 * Photos to offer when choosing face samples for a person.
 * kind 'tagged': every photo tagged with them that hasn't given them a face sample yet, even when no face was
 *   found in it (the picker looks harder when it's opened).
 * kind 'others': other photos with at least one face nobody has marked.
 */
export async function faceCandidates(db, personId, kind, offset = 0, what = 'face') {
  const K = kindOf(what);
  const off = await db.prepare('SELECT 1 FROM people WHERE id = ? AND no_faces = 1').bind(personId).first();
  if (off) return { photos: [], nextOffset: null };
  const NOT_DONE_FOR = notDoneFor(K);
  const sql = kind === 'tagged'
    ? `SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at, p.taken_at_source FROM photos p
        JOIN photo_people pp ON pp.photo_id = p.id AND pp.person_id = ?1
        WHERE p.content_type LIKE 'image/%' AND ${NOT_DONE_FOR}
        ORDER BY p.taken_at DESC, p.id LIMIT ?2 OFFSET ?3`
    : `SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at, p.taken_at_source FROM photos p
        JOIN ${K.scans} fs ON fs.photo_id = p.id
        WHERE NOT EXISTS (SELECT 1 FROM photo_people pp WHERE pp.photo_id = p.id AND pp.person_id = ?1)
          AND ${NOT_DONE_FOR} AND (${openFaces(K)}) > 0
        ORDER BY p.taken_at DESC, p.id LIMIT ?2 OFFSET ?3`;
  const { results } = await db.prepare(sql).bind(personId, PAGE + 1, offset).all();
  return { photos: results.slice(0, PAGE), nextOffset: results.length > PAGE ? offset + PAGE : null };
}

/** Photos nobody's browser has looked for faces in yet (newest first), and how many there are. */
export async function unscanned(db, limit = 20, skip = [], kind = 'face') {
  const K = kindOf(kind);
  const ids = skip.filter((s) => /^[\w-]{1,80}$/.test(s)).slice(0, 200);
  const not = ids.length ? `AND p.id NOT IN (${ids.map(() => '?').join(',')})` : '';
  const where = `p.content_type LIKE 'image/%' AND NOT EXISTS (SELECT 1 FROM ${K.scans} fs WHERE fs.photo_id = p.id)`;
  const { total } = await db.prepare(`SELECT COUNT(*) AS total FROM photos p WHERE ${where}`).first();
  const { results } = await db.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at, p.taken_at_source
    FROM photos p WHERE ${where} ${not} ORDER BY p.taken_at DESC, p.id LIMIT ?`).bind(...ids, limit).all();
  return { total, photos: results };
}

/** Statements that remove a photo's scan (when the photo is deleted). */
export const deletePhotoFacesStatements = (db, photoId) => ['photo_faces', 'face_scans', 'photo_pets', 'pet_scans']
  .map((t) => db.prepare(`DELETE FROM ${t} WHERE photo_id = ?`).bind(photoId));

/** Statements that unmark a person's faces (when the person is removed). */
export const forgetPersonFacesStatements = (db, personId) => [
  ...['photo_faces', 'photo_pets'].flatMap((t) => [
    db.prepare(`UPDATE ${t} SET person_id = NULL WHERE person_id = ?`).bind(personId),
    db.prepare(`UPDATE ${t} SET suggested_id = NULL WHERE suggested_id = ?`).bind(personId),
  ]),
  db.prepare('DELETE FROM face_extra_samples WHERE person_id = ?').bind(personId),
  staleStatement(db, personId),
];

/**
 * Statements that turn a family member into a pet (or back): their samples are of the wrong kind, so they're
 * dropped, and any face or animal marked as them goes back to unmarked. They stay tagged on their photos,
 * so those photos are the first ones offered when choosing their new samples.
 */
export const setPetStatements = (db, personId, pet) => [
  // Pets aren't recognized by face, so "no face recognition" doesn't apply to them.
  db.prepare(`UPDATE people SET pet = ?1, descriptors = '[]', sample_years = '[]', no_faces = CASE WHEN ?1 THEN 0 ELSE no_faces END WHERE id = ?2`).bind(pet ? 1 : 0, personId),
  db.prepare('DELETE FROM face_sample_photos WHERE person_id = ?').bind(personId),
  ...forgetPersonFacesStatements(db, personId),
];

/**
 * Statements that turn face recognition off (or back on) for someone. Turning it off forgets everything the
 * site learned about their face: their samples, which photos those came from, the face data of every face
 * marked as them (the boxes stay, so those faces aren't offered again), and any matcher guesses of them.
 * Their photo tags stay. Turning it back on starts with no samples, and their faces that lost their data are
 * unmarked so the face picker offers those photos again.
 */
export const setNoFacesStatements = (db, personId, off) => (off ? [
  db.prepare("UPDATE people SET no_faces = 1, descriptors = '[]', sample_years = '[]' WHERE id = ?").bind(personId),
  db.prepare('DELETE FROM face_sample_photos WHERE person_id = ?').bind(personId),
  db.prepare('DELETE FROM face_extra_samples WHERE person_id = ?').bind(personId),
  ...['photo_faces', 'photo_pets'].flatMap((t) => [
    db.prepare(`UPDATE ${t} SET descriptor = '[]' WHERE person_id = ?`).bind(personId),
    db.prepare(`UPDATE ${t} SET suggested_id = NULL WHERE suggested_id = ?`).bind(personId),
  ]),
] : [
  db.prepare('UPDATE people SET no_faces = 0, samples_stale = 1 WHERE id = ?').bind(personId),
  // Their faces lost their face data when it was turned off. Unmarked, those photos are offered again in the
  // face picker, which looks at the face again and stores its data (addFaces). Their photo tags stay.
  ...['photo_faces', 'photo_pets'].map((t) => db.prepare(`UPDATE ${t} SET person_id = NULL WHERE person_id = ? AND descriptor = '[]'`).bind(personId)),
]);

/**
 * One-time tidy-up (run from the hourly job until done): photos where the same person was guessed or
 * marked on more than one face, from before a person could only be on one face per photo. The face that
 * looks most like them keeps them (a marked face beats a guess); the others go back to unnamed, and a wrong
 * mark stops being one of their samples. Their tag on the photo stays. Returns how many faces were changed.
 */
export async function fixRepeatedFaces(db) {
  let changed = 0;
  for (const K of Object.values(KINDS)) {
    const { results: groups } = await db.prepare(`SELECT photo_id, COALESCE(person_id, suggested_id) AS who FROM ${K.items}
      WHERE person_id IS NOT NULL OR suggested_id IS NOT NULL GROUP BY photo_id, who HAVING COUNT(*) > 1`).all();
    for (const { photo_id: photoId, who } of groups) {
      const { results: rows } = await db.prepare(`SELECT idx, descriptor, person_id FROM ${K.items}
        WHERE photo_id = ?1 AND (person_id = ?2 OR (person_id IS NULL AND suggested_id = ?2)) ORDER BY idx`).bind(photoId, who).all();
      const person = await db.prepare('SELECT descriptors FROM people WHERE id = ?').bind(who).first();
      const faces = rows.map((r) => ({ ...r, descriptor: JSON.parse(r.descriptor || '[]') }));
      const marked = faces.filter((f) => f.person_id != null);
      const keep = closestFace(marked.length ? marked : faces, JSON.parse(person?.descriptors || '[]'), K);
      const stmts = [];
      for (const f of faces) {
        if (f === keep) continue;
        if (f.person_id != null) {
          stmts.push(...(await forgetMarkStatements(db, photoId, f.idx, who, JSON.stringify(f.descriptor), K, { keepTag: true })));
        }
        stmts.push(db.prepare(`UPDATE ${K.items} SET person_id = NULL, suggested_id = NULL WHERE photo_id = ? AND idx = ?`).bind(photoId, f.idx));
        changed++;
      }
      // Run per photo: each one rewrites the person's sample list from what's saved now.
      if (stmts.length) await db.batch(stmts);
    }
  }
  return changed;
}

/**
 * Every face (or pet) marked as a person, newest photo first, for checking which ones teach the site their face.
 * `used` is false for ones that aren't samples: too small, set aside, or with no face data.
 */
export async function markedFaces(db, personId, kind = 'face') {
  const K = kindOf(kind);
  const L = SAMPLE_LIMITS[kind === 'pet' ? 'pet' : 'face'];
  const { results } = await db.prepare(`SELECT f.photo_id, f.idx, f.box, f.no_sample, ${usableSample(L)} AS used,
      s.width, s.height, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.taken_at_source
    FROM ${K.items} f JOIN ${K.scans} s ON s.photo_id = f.photo_id JOIN photos p ON p.id = f.photo_id
    WHERE f.person_id = ? ORDER BY p.taken_at DESC, f.photo_id LIMIT 500`).bind(personId).all();
  return { faces: results.map((r) => ({ ...r, box: JSON.parse(r.box), used: !!r.used, no_sample: !!r.no_sample })) };
}

// Faces marked as someone with face recognition on but stored without face data: the data was wiped when it was
// off for the person marked then, so marking the face again taught the site nothing.
const BLANK_MARKED = `f.descriptor = '[]' AND f.person_id IN (SELECT id FROM people WHERE no_faces = 0 AND pet = 0)`;

/** Those faces, for the People page to look at again, up to 50. */
export async function blankMarkedFaces(db) {
  const { results } = await db.prepare(`SELECT f.photo_id AS id, f.idx, f.box, s.width, s.height, p.r2_key, p.thumb_key, p.content_type
    FROM photo_faces f JOIN face_scans s ON s.photo_id = f.photo_id JOIN photos p ON p.id = f.photo_id
    WHERE ${BLANK_MARKED} AND p.content_type LIKE 'image/%' ORDER BY p.taken_at DESC LIMIT 50`).all();
  return { faces: results.map((r) => ({ ...r, box: JSON.parse(r.box) })) };
}

/** Stores the face data of one such face. Changes nothing for any other face. */
export async function fillMarkedFace(db, photoId, idx, descriptor) {
  const d = Array.isArray(descriptor) && descriptor.length === KINDS.face.dims && descriptor.every(Number.isFinite) ? descriptor.map(round) : null;
  if (!d) return { error: 'Bad face data' };
  const face = await db.prepare(`SELECT f.person_id FROM photo_faces f WHERE f.photo_id = ? AND f.idx = ? AND ${BLANK_MARKED}`).bind(photoId, idx).first();
  if (!face) return { ok: true, filled: false };
  await db.batch([
    db.prepare(`UPDATE photo_faces AS f SET descriptor = ? WHERE photo_id = ? AND idx = ? AND ${BLANK_MARKED}`).bind(JSON.stringify(d), photoId, idx),
    db.prepare('INSERT OR IGNORE INTO face_sample_photos (person_id, photo_id) VALUES (?, ?)').bind(face.person_id, photoId),
    staleStatement(db, face.person_id),
  ]);
  return { ok: true, filled: true };
}

/**
 * Sets a marked face aside (or back): it stays marked as its person, so it isn't offered again, but it doesn't
 * teach the site their face. For blurry faces, the back of a head and the like.
 */
export async function setFaceAside(db, photoId, idx, aside, kind = 'face') {
  const K = kindOf(kind);
  const face = await db.prepare(`SELECT person_id FROM ${K.items} WHERE photo_id = ? AND idx = ?`).bind(photoId, idx).first();
  if (!face) return { error: 'Not found' };
  await db.batch([
    db.prepare(`UPDATE ${K.items} SET no_sample = ? WHERE photo_id = ? AND idx = ?`).bind(aside ? 1 : 0, photoId, idx),
    ...(face.person_id ? [staleStatement(db, face.person_id)] : []),
  ]);
  return { ok: true };
}

/**
 * Dog and cat boxes whose data is from before animals were cropped to their own box (migration 0055), for
 * the background helper to redo (public/pet-recrop.js), with how many are left (up to 1000).
 */
export async function petsToRecrop(db, limit = 5) {
  const [{ results }, left] = await Promise.all([
    db.prepare(`SELECT f.photo_id, f.idx, f.box, s.width, s.height, p.r2_key, p.content_type
      FROM photo_pets f INDEXED BY photo_pets_recrop JOIN pet_scans s ON s.photo_id = f.photo_id JOIN photos p ON p.id = f.photo_id
      WHERE f.crop = 1 AND f.descriptor <> '[]' ORDER BY f.photo_id, f.idx LIMIT ?`).bind(limit).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM photo_pets INDEXED BY photo_pets_recrop
      WHERE crop = 1 AND descriptor <> '[]' LIMIT 1000)`).first(),
  ]);
  return { pets: results.map((r) => ({ ...r, box: JSON.parse(r.box) })), left: left?.n || 0 };
}

/**
 * Saves redone pet data. Each item is { photoId, idx, descriptor } (1280 numbers), or descriptor null when the
 * photo couldn't be read (crop 0: kept as it was, but no longer used to match). Everyone marked on those photos
 * gets their sample list rebuilt.
 */
export async function saveRecropped(db, items = []) {
  const stmts = [], photos = new Set();
  for (const it of (Array.isArray(items) ? items : []).slice(0, 20)) {
    const idx = Number(it?.idx);
    if (typeof it?.photoId !== 'string' || !Number.isInteger(idx)) continue;
    const d = it.descriptor;
    if (d === null) {
      stmts.push(db.prepare('UPDATE photo_pets SET crop = 0 WHERE photo_id = ? AND idx = ? AND crop = 1').bind(it.photoId, idx));
    } else if (Array.isArray(d) && d.length === KINDS.pet.dims && d.every(Number.isFinite)) {
      stmts.push(db.prepare(`UPDATE photo_pets SET descriptor = ?, crop = ${PET_CROP} WHERE photo_id = ? AND idx = ? AND crop = 1`)
        .bind(JSON.stringify(d.map(round)), it.photoId, idx));
    } else continue;
    photos.add(it.photoId);
  }
  if (!stmts.length) return { saved: 0 };
  await db.batch([...stmts, ...[...photos].map((id) => stalePhotoStatement(db, id))]);
  return { saved: stmts.length };
}

/**
 * Photos still waiting in Review to look for dogs and cats in once more (migrations 0057-0059), with how many
 * are left. A photo approved meanwhile is left out: a person already said who is in it. Comes with its 800px
 * copy (thumb_key), which is plenty for the finder (it looks at 640px).
 */
export async function petsToRecheck(db, limit = 3) {
  const [{ results }, left] = await Promise.all([
    db.prepare(`SELECT s.photo_id AS id, s.width, s.height, p.r2_key, p.thumb_key, p.content_type
      FROM pet_scans s INDEXED BY pet_scans_recheck JOIN photos p ON p.id = s.photo_id
      WHERE s.recheck = 1 AND p.faces_processed = 0 ORDER BY s.photo_id LIMIT ?`).bind(limit).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM pet_scans s INDEXED BY pet_scans_recheck JOIN photos p ON p.id = s.photo_id
      WHERE s.recheck = 1 AND p.faces_processed = 0`).first(),
  ]);
  return { photos: results, left: left?.n || 0 };
}

/**
 * Saves a second look for dogs and cats: animals found ({ width, height, faces } as for addFaces) are added
 * unless they overlap a box already there, and the photo isn't rechecked again. Without `faces` (the photo
 * couldn't be read), it's just marked done.
 */
export async function saveRecheck(db, photoId, body = {}) {
  let result = null;
  if (Array.isArray(body.faces) && body.faces.length) {
    result = await addFaces(db, photoId, { width: body.width, height: body.height, faces: body.faces }, 'pet');
    if (result.error) return result;
  }
  await db.prepare('UPDATE pet_scans SET recheck = 0 WHERE photo_id = ?').bind(photoId).run();
  return { ok: true, count: result ? result.faces.length : null };
}
