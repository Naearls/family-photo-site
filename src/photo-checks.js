// Background checks of new photos (public/photo-helper.js). Any browser with the site open takes the
// next new photo, makes its thumbnail and (for iPhone photos) its JPEG copy, finds faces and pets, and
// saves the result here. The Review page then shows those photos ready, without redoing the work.
//
// One photo at a time is "claimed" by a browser, so two computers don't do the same photo. A claim that
// is older than CLAIM_MINUTES (the browser was closed mid-photo) can be taken over, up to MAX_TRIES times;
// after that the photo is left for the Review page to do the old way.
import { NEEDS_LABELS } from './labels.js';
import { favoriteColumn } from './family-albums.js';

export const CLAIM_MINUTES = 5;
export const MAX_TRIES = 4;
// The Upload page makes the JPEG copy of an iPhone photo itself from the file it already has, right after
// the originals are in. Background helpers leave such photos alone for this long so it isn't done twice.
export const HEIC_GRACE_MINUTES = 15;
const MAX_TAGS = 30;
const MAX_PEOPLE = 30;

const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
export const minutesAgo = (now, m) => iso(new Date(now.getTime() - m * 60_000));

/** Who is marked or guessed on a photo (table `photos`): faces, pets, and people recognized in a video. */
const MATCH_IDS = `(SELECT json_group_array(x) FROM (
     SELECT COALESCE(person_id, suggested_id) AS x FROM photo_faces WHERE photo_id = photos.id
     UNION ALL SELECT COALESCE(person_id, suggested_id) FROM photo_pets WHERE photo_id = photos.id
     UNION ALL SELECT j.value FROM photo_checks c, json_each(COALESCE(c.people, '[]')) j
       WHERE c.photo_id = photos.id AND c.status = 'done') WHERE x IS NOT NULL)`;

/** Columns the Review page needs for a photo waiting for review (table `photos`). */
export const PENDING_COLUMNS = `id, r2_key, thumb_key, content_type, taken_at, taken_at_source, date_precision, caption, sender, lat, lon, place_label,
  (photos.fp IS NULL AND photos.content_type LIKE 'image/%' AND photos.content_type NOT LIKE 'image/hei%') AS needs_fp,
  ${NEEDS_LABELS.replaceAll('p.', 'photos.')},
  (SELECT json_group_array(tag) FROM tags WHERE photo_id = photos.id) AS tags,
  (SELECT json_group_array(person_id) FROM photo_people WHERE photo_id = photos.id) AS person_ids,
  ${favoriteColumn('photos.id')},
  (SELECT json_object('w', c.width, 'h', c.height, 'tags', json(COALESCE(c.tags, '[]'))) FROM photo_checks c
     WHERE c.photo_id = photos.id AND c.status = 'done') AS checked,
  ${MATCH_IDS} AS match_ids`;

/** A row selected with PENDING_COLUMNS, with its JSON parsed. */
export function pendingRow(r) {
  const checked = r.checked ? JSON.parse(r.checked) : null;
  return {
    ...r,
    tags: JSON.parse(r.tags || '[]'),
    person_ids: JSON.parse(r.person_ids || '[]'),
    favorite: !!r.favorite,
    checked,
    match_ids: checked ? [...new Set(JSON.parse(r.match_ids || '[]'))] : [],
  };
}

// New photos nobody has checked yet: not reviewed, no finished check, and no live claim. photos.needs_check
// (migration 0029) is cleared once a photo is checked or given up on, so with the photos_needs_check index
// (named in the queries: SQLite would otherwise pick the Review list index) this reads only the photos still to do, not every photo waiting for Review.
const TODO = 'photos.needs_check = 1 AND photos.faces_processed = 0';
const WAITING = `${TODO}
  AND NOT EXISTS (SELECT 1 FROM photo_checks c WHERE c.photo_id = photos.id
    AND (c.status <> 'claimed' OR c.tries >= ? OR (c.claimed_at IS NOT NULL AND c.claimed_at >= ?)))`;
// iPhone photos the Upload page is probably still making a JPEG copy of.
const FRESH_HEIC = `(photos.content_type LIKE 'image/hei%' AND photos.original_key IS NULL AND photos.created_at >= ?)`;
// "How many left" stops counting here ("100+ left"), so the count costs little even after a huge upload.
export const LEFT_CAP = 100; // from here the helper asks for the exact count now and then (checksTotal)

/**
 * Hands the next new photo(s) to one browser. Resolves to { photos, left }: `photos` are the claimed ones
 * (Review page shape), `left` how many new photos still need checking, these included (at most LEFT_CAP).
 */
export async function claimChecks(db, { limit = 1, now = new Date() } = {}) {
  limit = Math.min(Math.max(1, Number(limit) || 1), 5);
  const stale = minutesAgo(now, CLAIM_MINUTES), grace = minutesAgo(now, HEIC_GRACE_MINUTES);
  const { results } = await db.prepare(`SELECT ${PENDING_COLUMNS} FROM photos INDEXED BY photos_needs_check
    WHERE ${WAITING} AND NOT ${FRESH_HEIC} ORDER BY created_at, id LIMIT ?`).bind(MAX_TRIES, stale, grace, limit * 3).all();
  const photos = [];
  for (const r of results) {
    if (photos.length >= limit) break;
    // Only one browser wins each photo, even if two ask at the same moment.
    const won = await db.prepare(`INSERT INTO photo_checks (photo_id, status, claimed_at, tries) VALUES (?, 'claimed', ?, 1)
      ON CONFLICT(photo_id) DO UPDATE SET claimed_at = excluded.claimed_at, tries = photo_checks.tries + 1
        WHERE photo_checks.status = 'claimed' AND photo_checks.tries < ? AND (photo_checks.claimed_at IS NULL OR photo_checks.claimed_at < ?)
      RETURNING photo_id`).bind(r.id, iso(now), MAX_TRIES, stale).first();
    if (won) photos.push(pendingRow(r));
  }
  return { photos, left: await checksLeft(db) };
}

// Photos tried MAX_TRIES times (or checked) but still marked as to do: take them off the list, so they
// aren't read again on every claim (done when a helper asks what's left, before it starts). Reads only the claimed photos at the front of the list.
async function forgetGivenUp(db) {
  await db.prepare(`UPDATE photos SET needs_check = 0 WHERE id IN (
      SELECT c.photo_id FROM photo_checks c WHERE (c.status <> 'claimed' OR c.tries >= ?)
        AND c.photo_id IN (SELECT id FROM photos INDEXED BY photos_needs_check WHERE ${TODO} ORDER BY created_at, id LIMIT 50))`)
    .bind(MAX_TRIES).run();
}

/** How many new photos still need checking (being worked on included), counting up to LEFT_CAP. */
export async function checksLeft(db) {
  const { n } = await db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM photos INDEXED BY photos_needs_check WHERE ${TODO}
    AND NOT EXISTS (SELECT 1 FROM photo_checks c WHERE c.photo_id = photos.id AND (c.status <> 'claimed' OR c.tries >= ?)) LIMIT ?)`)
    .bind(MAX_TRIES, LEFT_CAP).first();
  return n;
}

/**
 * The exact number of new photos still to get ready, for the helper's badge (it shows "100+" otherwise).
 * Counts only the entries of the photos_needs_check index, so it reads one row per photo still to do and
 * nothing else; the helper asks for it about every 10 minutes and counts down by itself in between.
 */
export async function checksTotal(db) {
  const { n } = await db.prepare(`SELECT COUNT(*) AS n FROM photos INDEXED BY photos_needs_check WHERE ${TODO}`).first();
  return n;
}

/** A browser stopped before finishing (the page was closed or left): free its photos for someone else. */
export async function releaseChecks(db, ids) {
  const list = (Array.isArray(ids) ? ids : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)).slice(0, 20);
  if (!list.length) return { released: 0 };
  await db.prepare(`UPDATE photo_checks SET claimed_at = NULL, tries = MAX(tries - 1, 0)
    WHERE status = 'claimed' AND photo_id IN (${list.map(() => '?').join(',')})`).bind(...list).run();
  return { released: list.length };
}

/** Saves a finished check: the image size the faces were measured on, and suggested tags. */
export async function saveCheck(db, photoId, body = {}, now = new Date()) {
  const width = Math.round(+body.width || 0), height = Math.round(+body.height || 0);
  if (width < 0 || height < 0 || width > 100_000 || height > 100_000) return { error: 'Bad image size' };
  const tags = [...new Set((Array.isArray(body.tags) ? body.tags : []).map((t) => String(t).trim().slice(0, 60)).filter(Boolean))].slice(0, MAX_TAGS);
  const photo = await db.prepare('SELECT content_type FROM photos WHERE id = ?').bind(photoId).first();
  if (!photo) return { error: 'Not found', status: 404 };
  // Videos: the people recognized in its frames (no face boxes are kept for videos). Only face-recognition
  // people on the family list count.
  let people = null;
  if (photo.content_type.startsWith('video/') && Array.isArray(body.people)) {
    const ids = [...new Set(body.people.filter(Number.isInteger))].slice(0, MAX_PEOPLE);
    people = ids.length ? (await db.prepare(`SELECT id FROM people WHERE pet = 0 AND no_faces = 0 AND id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids).all()).results.map((r) => r.id) : [];
    people = ids.filter((id) => people.includes(id)); // in the order they were sent (seen most first)
  }
  await db.prepare(`INSERT INTO photo_checks (photo_id, status, claimed_at, tries, width, height, tags, people, checked_at)
      VALUES (?, 'done', NULL, 0, ?, ?, ?, ?, ?)
    ON CONFLICT(photo_id) DO UPDATE SET status = 'done', width = excluded.width, height = excluded.height,
      tags = excluded.tags, people = excluded.people, checked_at = excluded.checked_at`)
    .bind(photoId, width || null, height || null, JSON.stringify(tags), people && JSON.stringify(people), iso(now)).run();
  await db.prepare('UPDATE photos SET needs_check = 0 WHERE id = ?').bind(photoId).run();
  return { ok: true };
}

/**
 * Everything the Review page's bigger view needs for a checked photo: size, suggested tags, and the stored
 * faces and pets with their face data (so names can be matched again with the latest samples).
 */
export async function getCheck(db, photoId) {
  const c = await db.prepare(`SELECT width, height, tags, people FROM photo_checks WHERE photo_id = ? AND status = 'done'`).bind(photoId).first();
  if (!c) return { error: 'Not checked yet', status: 404 };
  const rows = async (table) => (await db.prepare(`SELECT f.idx, f.box, f.descriptor, f.person_id, f.suggested_id, pe.name AS person_name
    FROM ${table} f LEFT JOIN people pe ON pe.id = f.person_id WHERE f.photo_id = ? ORDER BY f.idx`).bind(photoId).all()).results
    .map((r) => ({ ...r, box: JSON.parse(r.box), descriptor: JSON.parse(r.descriptor) }));
  const faceScan = await db.prepare('SELECT 1 FROM face_scans WHERE photo_id = ?').bind(photoId).first();
  const petScan = await db.prepare('SELECT 1 FROM pet_scans WHERE photo_id = ?').bind(photoId).first();
  return {
    width: c.width, height: c.height, tags: JSON.parse(c.tags || '[]'), people: JSON.parse(c.people || '[]'),
    faces: await rows('photo_faces'), pets: await rows('photo_pets'),
    facesSaved: !!faceScan, petsSaved: !!petScan,
  };
}

// ---- Matching stored faces again ---------------------------------------------------------
// When the face matching rule changes, photos waiting for Review are marked (photos.reguess, migration 0045).
// The Review page matches their stored faces again with the current rule (public/face-reguess.js) and sends
// the new guesses back. Faces someone already marked are left as they are.
const REGUESS_BATCH = 40;

/** Up to REGUESS_BATCH marked photos, each with its stored faces and when it was taken. */
export async function reguessBatch(db) {
  const { results } = await db.prepare(`SELECT p.id, p.taken_at, p.taken_at_source,
      (SELECT json_group_array(json_object('idx', f.idx, 'person_id', f.person_id, 'descriptor', json(f.descriptor)))
         FROM photo_faces f WHERE f.photo_id = p.id) AS faces
    FROM photos p WHERE p.reguess = 1 ORDER BY p.created_at, p.id LIMIT ?`).bind(REGUESS_BATCH).all();
  return { photos: results.map((r) => ({ ...r, faces: JSON.parse(r.faces || '[]') })) };
}

/**
 * Saves new guesses: `photos` is [{ id, guesses: [{ idx, suggestedId }] }]. Only faces nobody marked change, and
 * only to someone with face recognition on. Returns each photo's marked and guessed people (match_ids).
 */
export async function saveReguess(db, body = {}) {
  const list = (Array.isArray(body.photos) ? body.photos : []).filter((p) => typeof p?.id === 'string').slice(0, REGUESS_BATCH);
  if (!list.length) return { matches: {} };
  const stmts = [];
  for (const p of list) {
    for (const g of (Array.isArray(p.guesses) ? p.guesses : []).slice(0, 60)) {
      if (!Number.isInteger(g?.idx)) continue;
      const who = Number.isInteger(g.suggestedId) ? g.suggestedId : null;
      stmts.push(db.prepare(`UPDATE photo_faces SET suggested_id = (SELECT id FROM people WHERE id = ? AND pet = 0 AND no_faces = 0)
        WHERE photo_id = ? AND idx = ? AND person_id IS NULL`).bind(who, p.id, g.idx));
    }
    stmts.push(db.prepare('UPDATE photos SET reguess = 0 WHERE id = ?').bind(p.id));
  }
  await db.batch(stmts);
  const ids = list.map((p) => p.id);
  const { results } = await db.prepare(`SELECT id, ${MATCH_IDS} AS match_ids FROM photos WHERE id IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids).all();
  return { matches: Object.fromEntries(results.map((r) => [r.id, JSON.parse(r.match_ids || '[]')])) };
}

/** Admin routes under /api/admin for background checks. Returns null when the path isn't one of these. */
export async function checkRoutes(request, path, env, json) {
  const method = request.method;
  let m;
  if (path === '/checks' && method === 'GET') {
    await forgetGivenUp(env.DB);
    const left = await checksLeft(env.DB);
    // ?exact=1: also the full count, when there are more than the capped count shows.
    const exact = new URL(request.url).searchParams.get('exact') && left >= LEFT_CAP;
    return json({ left, ...(exact ? { total: await checksTotal(env.DB) } : {}) });
  }
  if (path === '/checks/claim' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    return json(await claimChecks(env.DB, { limit: body.limit }));
  }
  if (path === '/checks/release' && method === 'POST') {
    // Sent with navigator.sendBeacon as the page closes, as plain text.
    let body = {};
    try { body = JSON.parse(await request.text()); } catch { /* nothing to release */ }
    return json(await releaseChecks(env.DB, body.ids));
  }
  if (path === '/checks/reguess' && method === 'GET') return json(await reguessBatch(env.DB));
  if (path === '/checks/reguess' && method === 'POST') return json(await saveReguess(env.DB, await request.json().catch(() => ({}))));
  if ((m = path.match(/^\/photos\/([\w-]+)\/check$/))) {
    if (method === 'GET') { const r = await getCheck(env.DB, m[1]); return json(r, r.error ? r.status : 200); }
    if (method === 'PUT') {
      const r = await saveCheck(env.DB, m[1], await request.json().catch(() => ({})));
      return json(r, r.error ? (r.status || 400) : 200);
    }
  }
  return null;
}
