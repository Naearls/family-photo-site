// The Trash. Deleting a photo moves it here: its row and everything attached to it (tags, people,
// faces, hearts, comments, suggestions, album places, merged copies) are saved in one `trash` row and taken off
// the site, while its files stay in storage. The admin can put it back for TRASH_DAYS days; after
// that the daily clean-up removes the files and the saved row for good.
// The hourly Dropbox backup never deletes, so a photo already backed up stays in Dropbox.

import { stalePhotoStatement } from './face-samples.js';
import { tileKey } from './tiles.js';

export const TRASH_DAYS = 30;
export const TRASH_LIMIT = 500;     // photos per request
const CHUNK = 90;                   // photo ids per IN (...) list
const BATCH = 200;                  // statements per D1 batch

// Tables whose rows belong to one photo through a photo_id column.
const PHOTO_TABLES = ['tags', 'photo_people', 'growing_picks', 'face_sample_photos', 'face_scans', 'photo_faces',
  'pet_scans', 'photo_pets', 'hearts', 'comments', 'suggestions', 'photo_hashes', 'photo_stories', 'photo_labels', 'album_photos', 'photo_checks'];
// Rows that point at a family member; left out (or unmarked) on restore if that person was removed meanwhile.
const PERSON_ROWS = new Set(['photo_people', 'growing_picks', 'face_sample_photos']);
const PERSON_MARKS = new Set(['photo_faces', 'photo_pets']);

export const cleanPhotoIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)))];
const marks = (n) => Array(n).fill('?').join(',');
const chunks = (list, n = CHUNK) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));

async function runBatches(db, stmts) {
  for (let i = 0; i < stmts.length; i += BATCH) await db.batch(stmts.slice(i, i + BATCH));
}

function checkIds(body) {
  const photoIds = cleanPhotoIds(body?.photoIds);
  if (!photoIds.length) return { error: 'No photos chosen' };
  if (photoIds.length > TRASH_LIMIT) return { error: `Please choose ${TRASH_LIMIT} photos or fewer at a time` };
  return { photoIds };
}

/** Moves photos to the Trash. `deletedBy` is the family member who asked for it (empty for the admin). */
export async function moveToTrash(db, body, { deletedBy = null } = {}) {
  const { photoIds, error } = checkIds(body);
  if (error) return { error };
  let count = 0;
  for (const ids of chunks(photoIds)) {
    const { results: photos } = await db.prepare(`SELECT * FROM photos WHERE id IN (${marks(ids.length)})`).bind(...ids).all();
    if (!photos.length) continue;
    const found = photos.map((p) => p.id);
    const q = marks(found.length);
    const saved = Object.fromEntries(found.map((id) => [id, {}]));
    for (const t of PHOTO_TABLES) {
      const { results } = await db.prepare(`SELECT * FROM ${t} WHERE photo_id IN (${q})`).bind(...found).all();
      for (const r of results) (saved[r.photo_id][t] ||= []).push(r);
    }
    const { results: merges } = await db.prepare(`SELECT * FROM photo_merges WHERE kept_id IN (${q})`).bind(...found).all();
    for (const r of merges) (saved[r.kept_id].photo_merges ||= []).push(r);

    const stmts = photos.map((p) => db.prepare(`INSERT OR REPLACE INTO trash
      (photo_id, r2_key, thumb_key, content_type, taken_at, caption, deleted_by, snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption, deletedBy || null, JSON.stringify({ photo: p, rows: saved[p.id] })));
    stmts.push(...found.map((id) => stalePhotoStatement(db, id))); // their faces stop being anyone's samples
    for (const t of PHOTO_TABLES) stmts.push(db.prepare(`DELETE FROM ${t} WHERE photo_id IN (${q})`).bind(...found));
    stmts.push(db.prepare(`DELETE FROM photo_merges WHERE kept_id IN (${q})`).bind(...found));
    stmts.push(db.prepare(`DELETE FROM photos WHERE id IN (${q})`).bind(...found));
    await db.batch(stmts); // one batch per chunk, so a photo is never half moved
    count += found.length;
  }
  return { ok: true, count };
}

/** Puts photos back exactly as they were. A photo that was sent in again meanwhile stays in the Trash. */
/** Puts photos back. `withinMinutes` limits it to photos deleted that recently (family "Undo"). */
export async function restoreFromTrash(db, body, { withinMinutes = null } = {}) {
  const { photoIds, error } = checkIds(body);
  if (error) return { error };
  const people = new Set((await db.prepare('SELECT id FROM people').all()).results.map((r) => r.id));
  const albums = new Set((await db.prepare('SELECT id FROM albums').all()).results.map((r) => r.id));
  let count = 0;
  const alreadyBack = [];
  for (const ids of chunks(photoIds)) {
    const recent = withinMinutes ? ` AND deleted_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${Math.floor(Number(withinMinutes))} minutes')` : '';
    const { results } = await db.prepare(`SELECT photo_id, snapshot FROM trash WHERE photo_id IN (${marks(ids.length)})${recent}`).bind(...ids).all();
    for (const row of results) {
      const { photo, rows = {} } = JSON.parse(row.snapshot);
      if (photo.hash && await db.prepare('SELECT 1 FROM photos WHERE hash = ?').bind(photo.hash).first()) { alreadyBack.push(row.photo_id); continue; }
      const stmts = [insert(db, 'photos', photo, 'INSERT')];
      for (const [table, list] of Object.entries(rows)) {
        if (table !== 'photo_merges' && !PHOTO_TABLES.includes(table)) continue;
        for (let r of list) {
          if (PERSON_ROWS.has(table) && !people.has(r.person_id)) continue;
          if (table === 'album_photos' && !albums.has(r.album_id)) continue; // that album was deleted meanwhile
          if (PERSON_MARKS.has(table)) {
            r = { ...r };
            if (r.person_id != null && !people.has(r.person_id)) r.person_id = null;
            if (r.suggested_id != null && !people.has(r.suggested_id)) r.suggested_id = null;
          }
          stmts.push(insert(db, table, r));
        }
      }
      stmts.push(stalePhotoStatement(db, row.photo_id));
      stmts.push(db.prepare('DELETE FROM trash WHERE photo_id = ?').bind(row.photo_id));
      await runBatches(db, stmts); // the photo row goes first and the Trash row is removed last
      count++;
    }
  }
  return { ok: true, count, alreadyBack };
}

function insert(db, table, row, verb = 'INSERT OR IGNORE') {
  const cols = Object.keys(row).filter((c) => /^\w+$/.test(c));
  return db.prepare(`${verb} INTO ${table} (${cols.join(', ')}) VALUES (${marks(cols.length)})`).bind(...cols.map((c) => row[c]));
}

/** The files a trashed photo owns: its own, plus those of copies merged into it (unless split off again). */
function filesOf(snapshot) {
  const { photo, rows = {} } = JSON.parse(snapshot);
  const keys = [photo.r2_key, photo.thumb_key, tileKey(photo.thumb_key), photo.original_key];
  for (const st of rows.photo_stories || []) keys.push(st.r2_key); // voice stories go with the photo
  for (const m of rows.photo_merges || []) {
    if (m.split_at) continue;
    try { const d = JSON.parse(m.snapshot).photo || {}; keys.push(d.r2_key, d.thumb_key, tileKey(d.thumb_key), d.original_key); } catch { /* ignore */ }
  }
  return keys.filter(Boolean);
}

/**
 * Removes photos from the Trash for good, files and all.
 * { photoIds } removes those; { all: true } empties the Trash; { olderThanDays } is the daily clean-up.
 */
export async function purgeTrash(db, bucket, { photoIds, all = false, olderThanDays = null, now = new Date() } = {}) {
  if (photoIds) {
    const checked = checkIds({ photoIds });
    if (checked.error) return { error: checked.error };
    let count = 0;
    for (const ids of chunks(checked.photoIds)) {
      count += await purgeRows(db, bucket, (await db.prepare(`SELECT photo_id, snapshot FROM trash WHERE photo_id IN (${marks(ids.length)})`).bind(...ids).all()).results);
    }
    return { ok: true, count };
  }
  if (!all && olderThanDays == null) return { error: 'Nothing chosen' };
  const cutoff = new Date(now.getTime() - (olderThanDays || 0) * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
  const sql = `SELECT photo_id, snapshot FROM trash ${all ? '' : 'WHERE deleted_at < ?'} ORDER BY deleted_at LIMIT ${CHUNK}`;
  let count = 0;
  for (let round = 0; round < 50; round++) {
    const rows = (await db.prepare(sql).bind(...(all ? [] : [cutoff])).all()).results;
    count += await purgeRows(db, bucket, rows);
    if (rows.length < CHUNK) break;
  }
  return { ok: true, count };
}

async function purgeRows(db, bucket, rows) {
  if (!rows.length) return 0;
  const files = rows.flatMap((r) => filesOf(r.snapshot));
  for (let i = 0; i < files.length; i += 1000) await bucket.delete(files.slice(i, i + 1000));
  const ids = rows.map((r) => r.photo_id);
  await db.batch([
    // Quotes & stories keep what's attached while it's in the Trash (src/quotes.js); gone for good, it's taken off.
    db.prepare(`DELETE FROM quote_items WHERE photo_id IN (${marks(ids.length)})`).bind(...ids),
    db.prepare(`DELETE FROM trash WHERE photo_id IN (${marks(ids.length)})`).bind(...ids),
  ]);
  return rows.length;
}

/** What the Trash page shows, newest first. */
export async function listTrash(db, { now = new Date() } = {}) {
  const { results } = await db.prepare(`SELECT photo_id AS id, r2_key, thumb_key, content_type, taken_at, caption, deleted_by, deleted_at
    FROM trash ORDER BY deleted_at DESC, photo_id LIMIT ${TRASH_LIMIT}`).all();
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM trash').first();
  const day = 86400000;
  return {
    total: n, days: TRASH_DAYS,
    photos: results.map((r) => ({ ...r, days_left: Math.max(0, Math.ceil((Date.parse(r.deleted_at) + TRASH_DAYS * day - now.getTime()) / day)) })),
  };
}

/** Admin routes under /api/admin/trash. Returns null when the path isn't one of these. */
export async function trashRoutes(request, path, env, json, { withinMinutes = null } = {}) {
  const method = request.method;
  if (path === '/trash' && method === 'GET') return json(await listTrash(env.DB));
  if (path === '/trash/restore' && method === 'POST') {
    const r = await restoreFromTrash(env.DB, await request.json(), { withinMinutes });
    if (withinMinutes && !r.error && !r.count && !r.alreadyBack?.length) return json({ error: 'Too late to undo. Ask the admin to put it back from the Trash.' }, 400);
    return json(r, r.error ? 400 : 200);
  }
  if (path === '/trash/purge' && method === 'POST') {
    const body = await request.json();
    const r = await purgeTrash(env.DB, env.PHOTOS, body.all === true ? { all: true } : { photoIds: body.photoIds || [] });
    return json(r, r.error ? 400 : 200);
  }
  return null;
}
