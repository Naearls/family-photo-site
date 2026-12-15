// Albums the family makes by hand (migration 0023), next to the ones the site makes by itself
// (src/albums.js). Anyone signed in can make one, rename it, delete it, and put photos in or take
// them out; deleting an album never deletes a photo. An album's key is "family:<id>", so the album
// page, the slideshow and share links treat it like any other album.
//   GET    /api/family-albums[?photo=<id>]   every album (and whether that photo is in each)
//   GET    /api/family-albums?photos=<id,id>  every album, with how many of those photos are in each (inCount)
//   POST   /api/family-albums                { title, note?, photoIds?, name? } make one
//   PUT    /api/family-albums/<id>           { title?, note? } rename it
//   DELETE /api/family-albums/<id>           delete it (the photos stay on the site)
//   POST   /api/family-albums/<id>/photos    { add?: [...], remove?: [...], name? }
//   POST   /api/favorites                    { add?: [...], remove?: [...], name? } ☆ Favorite on or off
//
// Favorites (migration 0039) is one of these albums, marked special = 'favorites': the ☆ Favorite button
// on the photo screen and on Review puts a photo in it. It's shared by the whole family (the site has one
// family password, so there's no "my" favorites), and it can't be renamed or deleted.
import { forgetCached } from './read-cache.js';
import { ALBUMS_CACHE_KEY } from './albums.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanPhotoIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)))];
const marks = (n) => Array(n).fill('?').join(',');
const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

export const TITLE_MAX = 80;
export const NOTE_MAX = 300;
export const PHOTOS_PER_REQUEST = 500;
export const ALBUM_LIMIT = 1000; // albums on one site, so nothing runs away
const CHUNK = 90; // ids per IN (...) list

export const familyKey = (id) => `family:${id}`;

export const FAVORITES = 'favorites';
const FAVORITES_TITLE = 'Favorites';
/**
 * A column for photo lists: 1 when the photo (`idExpr`, e.g. "p.id") is a favorite. Reads at most two index
 * rows per photo (the Favorites album's id once, then one album_photos key), never the whole table.
 */
export const favoriteColumn = (idExpr) => `EXISTS (SELECT 1 FROM album_photos WHERE album_id = (SELECT id FROM albums WHERE special = '${FAVORITES}') AND photo_id = ${idExpr}) AS favorite`;

/** The Favorites album's id, made again if it's missing (it can't be deleted, but a copy of the site might lack it). */
export async function favoritesId(db) {
  const row = await db.prepare('SELECT id FROM albums WHERE special = ?').bind(FAVORITES).first();
  if (row) return row.id;
  return (await db.prepare('INSERT INTO albums (title, special) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING id').bind(FAVORITES_TITLE, FAVORITES).first())?.id
    ?? (await db.prepare('SELECT id FROM albums WHERE special = ?').bind(FAVORITES).first()).id;
}

/** Photo ids from `ids` that are on the site (not in the Trash). */
async function existing(db, ids) {
  const found = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const { results } = await db.prepare(`SELECT id FROM photos WHERE id IN (${marks(chunk.length)})`).bind(...chunk).all();
    const have = new Set(results.map((r) => r.id));
    found.push(...chunk.filter((id) => have.has(id)));
  }
  return found;
}

export async function listFamilyAlbums(db, photoId = '') {
  const { results } = await db.prepare(`SELECT a.id, a.title, a.note, a.created_by, a.created_at, a.updated_at, a.special,
      (SELECT COUNT(*) FROM album_photos ap JOIN photos p ON p.id = ap.photo_id WHERE ap.album_id = a.id) AS count,
      EXISTS (SELECT 1 FROM album_photos WHERE album_id = a.id AND photo_id = ?) AS has
    FROM albums a ORDER BY a.special IS NULL, a.updated_at DESC, a.id DESC`).bind(String(photoId || '')).all();
  return results.map((a) => ({ ...a, key: familyKey(a.id), has: !!a.has }));
}

export const COUNT_PHOTOS_MAX = 300; // photos=… on the list: enough for a Review pick, short enough for a URL

/** Albums with `inCount`: how many of `ids` are in each, so "Add to album" can offer to take them out again. */
export async function listFamilyAlbumsFor(db, ids) {
  const albums = await listFamilyAlbums(db);
  ids = cleanPhotoIds(ids).slice(0, COUNT_PHOTOS_MAX);
  const counts = new Map();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const { results } = await db.prepare(`SELECT album_id, COUNT(*) AS n FROM album_photos WHERE photo_id IN (${marks(chunk.length)}) GROUP BY album_id`).bind(...chunk).all();
    for (const r of results) counts.set(r.album_id, (counts.get(r.album_id) || 0) + r.n);
  }
  return albums.map((a) => ({ ...a, inCount: counts.get(a.id) || 0, has: (counts.get(a.id) || 0) > 0 }));
}

export async function createAlbum(db, body = {}) {
  const title = oneLine(body.title, TITLE_MAX);
  if (!title) return { error: 'Give the album a name' };
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM albums').first();
  if (n >= ALBUM_LIMIT) return { error: `This site already has ${ALBUM_LIMIT} albums. Delete one you don't need first.` };
  const ids = cleanPhotoIds(body.photoIds);
  if (ids.length > PHOTOS_PER_REQUEST) return { error: `Please choose ${PHOTOS_PER_REQUEST} photos or fewer at a time` };
  const by = oneLine(body.name, 40) || null;
  const row = await db.prepare('INSERT INTO albums (title, note, created_by) VALUES (?, ?, ?) RETURNING id')
    .bind(title, oneLine(body.note, NOTE_MAX) || null, by).first();
  const added = ids.length ? await addPhotos(db, row.id, ids, by) : 0;
  return { ok: true, album: { id: row.id, key: familyKey(row.id), title }, added };
}

export async function editAlbum(db, id, body = {}) {
  const a = await db.prepare('SELECT id, title, note, special FROM albums WHERE id = ?').bind(id).first();
  if (!a) return { error: 'That album is gone', status: 404 };
  if (a.special) return { error: `“${a.title}” can’t be renamed` };
  const title = body.title === undefined ? a.title : oneLine(body.title, TITLE_MAX);
  if (!title) return { error: 'Give the album a name' };
  const note = body.note === undefined ? a.note : oneLine(body.note, NOTE_MAX) || null;
  await db.prepare(`UPDATE albums SET title = ?, note = ?, updated_at = ${NOW} WHERE id = ?`).bind(title, note, id).run();
  return { ok: true, album: { id, key: familyKey(id), title, note } };
}

export async function deleteAlbum(db, id) {
  const a = await db.prepare('SELECT id, title, special FROM albums WHERE id = ?').bind(id).first();
  if (!a) return { error: 'That album is gone', status: 404 };
  if (a.special) return { error: `“${a.title}” can’t be deleted. Take photos out of it instead.` };
  await db.batch([
    db.prepare('DELETE FROM album_photos WHERE album_id = ?').bind(id),
    db.prepare('DELETE FROM albums WHERE id = ?').bind(id),
  ]);
  return { ok: true };
}

async function addPhotos(db, albumId, ids, by) {
  const found = await existing(db, ids);
  if (!found.length) return 0;
  const before = (await db.prepare('SELECT COUNT(*) AS n FROM album_photos WHERE album_id = ?').bind(albumId).first()).n;
  const stmts = found.map((pid) => db.prepare('INSERT OR IGNORE INTO album_photos (album_id, photo_id, added_by) VALUES (?, ?, ?)').bind(albumId, pid, by));
  for (let i = 0; i < stmts.length; i += 200) await db.batch(stmts.slice(i, i + 200));
  const after = (await db.prepare('SELECT COUNT(*) AS n FROM album_photos WHERE album_id = ?').bind(albumId).first()).n;
  return after - before;
}

export async function changePhotos(db, id, body = {}) {
  const a = await db.prepare('SELECT id FROM albums WHERE id = ?').bind(id).first();
  if (!a) return { error: 'That album is gone', status: 404 };
  const remove = cleanPhotoIds(body.remove);
  const add = cleanPhotoIds(body.add).filter((x) => !remove.includes(x));
  if (!add.length && !remove.length) return { error: 'No photos chosen' };
  if (add.length + remove.length > PHOTOS_PER_REQUEST) return { error: `Please choose ${PHOTOS_PER_REQUEST} photos or fewer at a time` };
  const added = add.length ? await addPhotos(db, id, add, oneLine(body.name, 40) || null) : 0;
  let removed = 0;
  for (let i = 0; i < remove.length; i += CHUNK) {
    const chunk = remove.slice(i, i + CHUNK);
    const r = await db.prepare(`DELETE FROM album_photos WHERE album_id = ? AND photo_id IN (${marks(chunk.length)})`).bind(id, ...chunk).run();
    removed += r.meta?.changes ?? chunk.length;
  }
  await db.prepare(`UPDATE albums SET updated_at = ${NOW} WHERE id = ?`).bind(id).run();
  return { ok: true, added, removed };
}

const reply = (r) => json(r, r.error ? r.status || 400 : 200);

/** /api/family-albums… for anyone signed in. Returns null for other paths. */
export async function familyAlbumRoutes(request, url, env) {
  const res = await familyAlbumRoute(request, url, env);
  // The Albums page list is kept a few minutes (src/albums.js): a change to a hand-made album shows at once.
  if (res && request.method !== 'GET') await forgetCached(env, ALBUMS_CACHE_KEY);
  return res;
}

async function familyAlbumRoute(request, url, env) {
  const db = env.DB;
  const path = url.pathname;
  const method = request.method;
  const body = method === 'GET' || method === 'DELETE' ? {} : await request.json().catch(() => ({}));
  if (path === '/api/favorites') {
    if (method !== 'POST') return null;
    const id = await favoritesId(db);
    const r = await changePhotos(db, id, body);
    return reply(r.error ? r : { ...r, album: { id, key: familyKey(id) } });
  }
  if (path === '/api/family-albums') {
    if (method === 'GET') {
      const many = url.searchParams.get('photos');
      return json({ albums: many !== null ? await listFamilyAlbumsFor(db, many.split(',')) : await listFamilyAlbums(db, url.searchParams.get('photo')) });
    }
    if (method === 'POST') return reply(await createAlbum(db, body));
    return null;
  }
  const m = path.match(/^\/api\/family-albums\/(\d{1,9})(\/photos)?$/);
  if (!m) return null;
  const id = Number(m[1]);
  if (m[2]) return method === 'POST' ? reply(await changePhotos(db, id, body)) : null;
  if (method === 'PUT') return reply(await editAlbum(db, id, body));
  if (method === 'DELETE') return reply(await deleteAlbum(db, id));
  return null;
}
