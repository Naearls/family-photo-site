// Faces found in each photo and who they've been marked as. Face detection runs in the admin's
// browser; this stores the results so the face picker can show only photos with faces left to mark.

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
 * image they were found in; boxes are scaled to the stored scan. Faces overlapping a stored face are skipped.
 */
export async function addFaces(db, photoId, body = {}, kind = 'face') {
  const K = kindOf(kind);
  const scan = await db.prepare(`SELECT width, height FROM ${K.scans} WHERE photo_id = ?`).bind(photoId).first();
  if (!scan) return saveFaces(db, photoId, body, kind);
  const width = +body.width, height = +body.height;
  if (!(width > 0 && height > 0)) return { error: 'Bad image size' };
  const faces = (Array.isArray(body.faces) ? body.faces : []).slice(0, 60).map((f) => cleanFace(f, K.dims));
  if (faces.some((f) => !f)) return { error: 'Bad face data' };
  const sx = scan.width / width, sy = scan.height / height;
  const { results } = await db.prepare(`SELECT idx, box FROM ${K.items} WHERE photo_id = ?`).bind(photoId).all();
  const boxes = results.map((r) => JSON.parse(r.box));
  let next = results.reduce((m, r) => Math.max(m, r.idx + 1), 0);
  const stmts = [];
  for (const f of faces) {
    const box = { x: f.box.x * sx, y: f.box.y * sy, width: f.box.width * sx, height: f.box.height * sy };
    if (boxes.some((b) => overlap(b, box) > 0.3)) continue;
    boxes.push(box);
    stmts.push(db.prepare(`INSERT INTO ${K.items} (photo_id, idx, box, descriptor, suggested_id)
      VALUES (?, ?, ?, ?, (SELECT id FROM people WHERE id = ? AND pet = ${K.pet} AND no_faces = 0))`).bind(photoId, next++, JSON.stringify(box), JSON.stringify(f.descriptor), f.suggested));
  }
  if (stmts.length) {
    stmts.push(db.prepare(`UPDATE ${K.scans} SET face_count = (SELECT COUNT(*) FROM ${K.items} WHERE photo_id = ?1) WHERE photo_id = ?1`).bind(photoId));
    await db.batch(stmts);
  }
  return getFaces(db, photoId, kind);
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
  const { results } = await db.prepare(`SELECT f.idx, f.box, f.person_id, pe.name AS person_name
    FROM ${K.items} f LEFT JOIN people pe ON pe.id = f.person_id WHERE f.photo_id = ? ORDER BY f.idx`).bind(photoId).all();
  return { scanned: true, width: scan.width, height: scan.height, faces: results.map((r) => ({ ...r, box: JSON.parse(r.box) })) };
}

/**
 * Marks face `idx` of a photo as `personId`: the face becomes one of their samples, the photo is tagged
 * with them, and the face no longer counts as unmarked.
 */
export async function assignFace(db, photoId, idx, personId, kind = 'face') {
  const K = kindOf(kind);
  const face = await db.prepare(`SELECT descriptor, person_id FROM ${K.items} WHERE photo_id = ? AND idx = ?`).bind(photoId, idx).first();
  if (!face) return { error: 'Not found' };
  if (face.person_id) return { error: kind === 'pet' ? 'That animal is already marked' : 'That face is already marked' };
  const person = await db.prepare('SELECT descriptors, pet, no_faces FROM people WHERE id = ?').bind(personId).first();
  if (!person) return { error: 'Not found' };
  if (person.pet !== K.pet) return { error: kind === 'pet' ? 'Only pets can be marked on an animal' : 'Pets can’t be marked on a face' };
  if (person.no_faces) {
    // No face recognition for them: the face counts as marked and the photo is tagged, but no sample is
    // kept and the face data for this face is wiped. Only the box stays, so it isn't offered again.
    await db.batch([
      db.prepare(`UPDATE ${K.items} SET person_id = ?, descriptor = '[]', suggested_id = NULL WHERE photo_id = ? AND idx = ?`).bind(personId, photoId, idx),
      db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(photoId, personId),
    ]);
    return { ok: true, count: 0 };
  }
  const list = JSON.parse(person.descriptors);
  // A face whose data was wiped (it was once marked as someone without face recognition) tags them but teaches nothing.
  const d = JSON.parse(face.descriptor);
  if (d.length === K.dims) list.push(d);
  const kept = list.slice(-K.keep);
  await db.batch([
    db.prepare('UPDATE people SET descriptors = ? WHERE id = ?').bind(JSON.stringify(kept), personId),
    db.prepare(`UPDATE ${K.items} SET person_id = ? WHERE photo_id = ? AND idx = ?`).bind(personId, photoId, idx),
    db.prepare('INSERT OR IGNORE INTO face_sample_photos (person_id, photo_id) VALUES (?, ?)').bind(personId, photoId),
    db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(photoId, personId),
  ]);
  return { ok: true, count: kept.length };
}

/** When a photo is approved, the matcher's guesses for people now on it count as marked. */
export const confirmSuggestedStatements = (db, photoId) => ['photo_faces', 'photo_pets'].map((t) => db.prepare(`UPDATE ${t} SET person_id = suggested_id
  WHERE photo_id = ?1 AND person_id IS NULL AND suggested_id IN (SELECT person_id FROM photo_people WHERE photo_id = ?1)
    AND suggested_id NOT IN (SELECT id FROM people WHERE no_faces = 1)`).bind(photoId));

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
    ? `SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at FROM photos p
        JOIN photo_people pp ON pp.photo_id = p.id AND pp.person_id = ?1
        WHERE p.content_type LIKE 'image/%' AND ${NOT_DONE_FOR}
        ORDER BY p.taken_at DESC, p.id LIMIT ?2 OFFSET ?3`
    : `SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at FROM photos p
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
  const { results } = await db.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at
    FROM photos p WHERE ${where} ${not} ORDER BY p.taken_at DESC, p.id LIMIT ?`).bind(...ids, limit).all();
  return { total, photos: results };
}

/** Statements that remove a photo's scan (when the photo is deleted). */
export const deletePhotoFacesStatements = (db, photoId) => ['photo_faces', 'face_scans', 'photo_pets', 'pet_scans']
  .map((t) => db.prepare(`DELETE FROM ${t} WHERE photo_id = ?`).bind(photoId));

/** Statements that unmark a person's faces (when the person is removed). */
export const forgetPersonFacesStatements = (db, personId) => ['photo_faces', 'photo_pets'].flatMap((t) => [
  db.prepare(`UPDATE ${t} SET person_id = NULL WHERE person_id = ?`).bind(personId),
  db.prepare(`UPDATE ${t} SET suggested_id = NULL WHERE suggested_id = ?`).bind(personId),
]);

/**
 * Statements that turn a family member into a pet (or back): their samples are of the wrong kind, so they're
 * dropped, and any face or animal marked as them goes back to unmarked. They stay tagged on their photos,
 * so those photos are the first ones offered when choosing their new samples.
 */
export const setPetStatements = (db, personId, pet) => [
  // Pets aren't recognized by face, so "no face recognition" doesn't apply to them.
  db.prepare(`UPDATE people SET pet = ?1, descriptors = '[]', no_faces = CASE WHEN ?1 THEN 0 ELSE no_faces END WHERE id = ?2`).bind(pet ? 1 : 0, personId),
  db.prepare('DELETE FROM face_sample_photos WHERE person_id = ?').bind(personId),
  ...forgetPersonFacesStatements(db, personId),
];

/**
 * Statements that turn face recognition off (or back on) for someone. Turning it off forgets everything the
 * site learned about their face: their samples, which photos those came from, the face data of every face
 * marked as them (the boxes stay, so those faces aren't offered again), and any matcher guesses of them.
 * Their photo tags stay. Turning it back on starts with no samples.
 */
export const setNoFacesStatements = (db, personId, off) => (off ? [
  db.prepare("UPDATE people SET no_faces = 1, descriptors = '[]' WHERE id = ?").bind(personId),
  db.prepare('DELETE FROM face_sample_photos WHERE person_id = ?').bind(personId),
  ...['photo_faces', 'photo_pets'].flatMap((t) => [
    db.prepare(`UPDATE ${t} SET descriptor = '[]' WHERE person_id = ?`).bind(personId),
    db.prepare(`UPDATE ${t} SET suggested_id = NULL WHERE suggested_id = ?`).bind(personId),
  ]),
] : [db.prepare('UPDATE people SET no_faces = 0 WHERE id = ?').bind(personId)]);
