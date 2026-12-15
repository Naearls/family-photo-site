import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { familyAlbumRoutes, createAlbum, changePhotos, editAlbum, deleteAlbum, listFamilyAlbums, favoriteColumn, favoritesId } from '../src/family-albums.js';
import { listAlbums, addAlbumFilter } from '../src/albums.js';
import { slideshowPhotos } from '../src/slideshow.js';
import { moveToTrash, restoreFromTrash } from '../src/trash.js';
import { mergeIntoStatements } from '../src/near-dupes.js';
import { createShare } from '../src/share.js';

let db, env;
beforeEach(() => {
  db = memoryD1();
  env = { DB: db };
  for (const [id, d] of [['a', '2024-06-03'], ['b', '2024-06-01'], ['c', '2024-06-02'], ['d', '2024-06-04']]) {
    db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES (?, ?, 'image/jpeg', ?, 'exif')`).run(id, `originals/${id}.jpg`, `${d}T10:00:00`);
  }
});

const call = async (method, path, body) => {
  const url = new URL(`https://x${path}`);
  const req = new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) });
  const res = await familyAlbumRoutes(req, url, env);
  return { status: res.status, data: await res.json() };
};

describe('family albums', () => {
  it('makes an album with photos, skipping ones not on the site', async () => {
    const r = await createAlbum(db, { title: '  Summer   at the lake ', photoIds: ['a', 'b', 'gone', 'a'], name: 'Grandma' });
    expect(r.album.title).toBe('Summer at the lake');
    expect(r.album.key).toBe(`family:${r.album.id}`);
    expect(r.added).toBe(2);
    expect((await createAlbum(db, { title: '   ' })).error).toBeTruthy();
  });

  it('shows on Albums even while empty, and lists photos in the order they were taken', async () => {
    const empty = (await createAlbum(db, { title: 'Empty one' })).album;
    const full = (await createAlbum(db, { title: 'Beach', note: 'Our week away', photoIds: ['a', 'b', 'c'] })).album;
    const { albums } = await (await listAlbums(env)).json();
    const fam = albums.filter((x) => x.kind === 'family');
    expect(fam[0]).toMatchObject({ title: 'Favorites', special: 'favorites', count: 0 }); // always first
    expect(fam.map((x) => x.title).sort()).toEqual(['Beach', 'Empty one', 'Favorites']);
    expect(fam.find((x) => x.key === empty.key).count).toBe(0);
    const beach = fam.find((x) => x.key === full.key);
    expect(beach.subtitle).toBe('Our week away · 3 photos');
    expect(beach.cover.id).toBeTruthy();

    const where = [], args = [];
    expect(await addAlbumFilter(db, full.key, where, args)).toBeTruthy();
    const ids = db.raw.prepare(`SELECT p.id FROM photos p WHERE ${where.join(' AND ')} ORDER BY p.taken_at`).all(...args).map((r) => r.id);
    expect(ids).toEqual(['b', 'c', 'a']);

    const res = await slideshowPhotos(new URL(`https://x/api/slideshow?show=album&album=${encodeURIComponent(full.key)}`), env);
    expect((await res.json()).photos.map((p) => p.id)).toEqual(['b', 'c', 'a']);
    expect(await addAlbumFilter(db, 'family:999', [], [])).toBe(false);
  });

  it('adds, takes out, renames and deletes through the API', async () => {
    const { data } = await call('POST', '/api/family-albums', { title: 'Firsts' });
    const id = data.album.id;
    expect((await call('POST', `/api/family-albums/${id}/photos`, { add: ['a', 'd'] })).data.added).toBe(2);
    expect((await call('POST', `/api/family-albums/${id}/photos`, { add: ['a'] })).data.added).toBe(0);
    expect((await call('GET', '/api/family-albums?photo=d')).data.albums[0]).toMatchObject({ title: 'Favorites', special: 'favorites' });
    expect((await call('GET', '/api/family-albums?photo=d')).data.albums[1]).toMatchObject({ title: 'Firsts', count: 2, has: true });
    expect((await call('POST', `/api/family-albums/${id}/photos`, { remove: ['d'] })).data.removed).toBe(1);
    expect((await call('GET', '/api/family-albums?photo=d')).data.albums[1]).toMatchObject({ count: 1, has: false });
    expect((await call('PUT', `/api/family-albums/${id}`, { title: 'First steps' })).data.album.title).toBe('First steps');
    expect((await call('PUT', `/api/family-albums/${id}`, { title: '' })).status).toBe(400);
    expect((await call('DELETE', `/api/family-albums/${id}`)).status).toBe(200);
    expect((await call('DELETE', `/api/family-albums/${id}`)).status).toBe(404);
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM photos').get().n).toBe(4); // photos stay
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM album_photos').get().n).toBe(0);
  });

  it('tells how many of several photos are in each album, and counts only real take-outs', async () => {
    const lake = (await createAlbum(db, { title: 'Lake', photoIds: ['a', 'b'] })).album;
    const zoo = (await createAlbum(db, { title: 'Zoo', photoIds: ['c'] })).album;
    const { albums } = (await call('GET', '/api/family-albums?photos=a,b,d,bad%20id')).data;
    expect(albums.find((x) => x.id === lake.id)).toMatchObject({ inCount: 2, has: true, count: 2 });
    expect(albums.find((x) => x.id === zoo.id)).toMatchObject({ inCount: 0, has: false });
    expect(albums.find((x) => x.special === 'favorites').inCount).toBe(0);
    expect((await call('POST', `/api/family-albums/${lake.id}/photos`, { remove: ['a', 'b', 'd'] })).data.removed).toBe(2);
  });

  it('a trashed photo leaves its albums and comes back to them, unless the album was deleted', async () => {
    const one = (await createAlbum(db, { title: 'One', photoIds: ['a'] })).album;
    const two = (await createAlbum(db, { title: 'Two', photoIds: ['a'] })).album;
    await moveToTrash(db, { photoIds: ['a'] });
    expect((await listFamilyAlbums(db)).every((x) => x.count === 0)).toBe(true);
    await deleteAlbum(db, two.id);
    await restoreFromTrash(db, { photoIds: ['a'] });
    expect(db.raw.prepare('SELECT album_id FROM album_photos').all().map((r) => r.album_id)).toEqual([one.id]);
  });

  it('merged copies keep the album places of both', async () => {
    const al = (await createAlbum(db, { title: 'Dupes', photoIds: ['b'] })).album;
    await createAlbum(db, { title: 'Both', photoIds: ['a', 'b'] });
    const keep = db.raw.prepare('SELECT * FROM photos WHERE id = ?').get('a');
    const drop = db.raw.prepare('SELECT * FROM photos WHERE id = ?').get('b');
    await db.batch(mergeIntoStatements(db, keep, drop, { dropTags: [], dropPeople: [], keepTags: [], keepPeople: [], dist: 1 }));
    const rows = db.raw.prepare('SELECT album_id, photo_id FROM album_photos ORDER BY album_id').all();
    expect(rows.every((r) => r.photo_id === 'a')).toBe(true);
    expect(rows.map((r) => r.album_id)).toContain(al.id);
    expect(rows.length).toBe(2);
  });

  it('can be shared like any album', async () => {
    const al = (await createAlbum(db, { title: 'Share me', photoIds: ['a'] })).album;
    const s = await createShare(env, { kind: 'album', target: al.key, days: 7 });
    expect(s.title).toBe('Share me');
    expect((await editAlbum(db, al.id, { note: 'x' })).album.title).toBe('Share me');
    expect((await changePhotos(db, 999, { add: ['a'] })).status).toBe(404);
  });
});

describe('favorites', () => {
  it('☆ Favorite puts a photo in the Favorites album and takes it out again', async () => {
    const on = await call('POST', '/api/favorites', { add: ['a', 'c'], name: 'Grandma' });
    expect(on.data).toMatchObject({ ok: true, added: 2 });
    const fav = on.data.album;
    expect(fav.key).toBe(`family:${fav.id}`);
    expect((await call('POST', '/api/favorites', { remove: ['c'] })).data.removed).toBe(1);
    expect(db.raw.prepare('SELECT photo_id FROM album_photos WHERE album_id = ?').all(fav.id).map((r) => r.photo_id)).toEqual(['a']);
    const get = new URL('https://x/api/favorites');
    expect(await familyAlbumRoutes(new Request(get), get, env)).toBeNull(); // POST only
  });

  it('marks favorites in photo lists, cheaply', async () => {
    await call('POST', '/api/favorites', { add: ['b'] });
    const rows = db.raw.prepare(`SELECT p.id, ${favoriteColumn('p.id')} FROM photos p ORDER BY p.id`).all();
    expect(rows.filter((r) => r.favorite).map((r) => r.id)).toEqual(['b']);
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN SELECT ${favoriteColumn('p.id')} FROM photos p WHERE p.id = 'b'`).all().map((r) => r.detail).join('\n');
    expect(plan).not.toMatch(/SCAN (albums|album_photos)/);
  });

  it("can't be renamed or deleted, and comes back if it's missing", async () => {
    const id = await favoritesId(db);
    expect((await call('PUT', `/api/family-albums/${id}`, { title: 'Mine' })).status).toBe(400);
    expect((await call('DELETE', `/api/family-albums/${id}`)).status).toBe(400);
    db.raw.prepare('DELETE FROM albums WHERE id = ?').run(id);
    const again = await favoritesId(db);
    expect(again).not.toBe(id);
    expect(await favoritesId(db)).toBe(again);
  });

  it('a favorite added after the album page was read shows at once', async () => {
    const fav = (await call('POST', '/api/favorites', { add: ['a'] })).data.album;
    const w1 = await addAlbumFilter(db, fav.key, [], [], env);
    db.raw.prepare("UPDATE albums SET updated_at = '2099-01-01T00:00:00Z' WHERE id = ?").run(fav.id);
    const w2 = await addAlbumFilter(db, fav.key, [], [], env);
    expect(w1.stamp).not.toBe(w2.stamp);
  });
});
