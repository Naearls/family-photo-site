import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { fingerprintFromPixels } from '../public/fingerprint.js';
import { distance, imageSize, saveFingerprint, listMerges, splitMerge, MATCH_BITS } from '../src/near-dupes.js';

// ---- Fingerprints -------------------------------------------------------------
/** RGBA pixels of a made-up scene, drawn at any size, with optional noise (like JPEG re-saving). */
function scene(w, h, { seed = 1, noise = 0 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  let r = seed;
  const rand = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h;
    const base = seed === 1
      ? 128 + 80 * Math.sin(u * 7) * Math.cos(v * 5) + (u > 0.4 && u < 0.6 && v > 0.3 ? 60 : 0)
      : 128 + 90 * Math.cos(u * 3 + v * 9) - (v > 0.7 ? 50 : 0);
    const g = base + (rand() - 0.5) * noise;
    data.set([g, g * 0.9, g * 0.8, 255], (y * w + x) * 4);
  }
  return data;
}

describe('picture fingerprints', () => {
  it('match for the same picture at another size and with re-save noise', () => {
    const big = fingerprintFromPixels(scene(256, 192), 256, 192);
    const small = fingerprintFromPixels(scene(80, 60, { noise: 12 }), 80, 60);
    expect(big).toMatch(/^[0-9a-f]{32}$/);
    expect(distance(big, small)).toBeLessThanOrEqual(MATCH_BITS);
  });
  it('differ for a different picture', () => {
    const a = fingerprintFromPixels(scene(256, 192), 256, 192);
    const b = fingerprintFromPixels(scene(256, 192, { seed: 2 }), 256, 192);
    expect(distance(a, b)).toBeGreaterThan(MATCH_BITS * 3);
  });
  it('marks a plain picture as too flat to compare', () => {
    const data = new Uint8ClampedArray(64 * 64 * 4).fill(20);
    expect(fingerprintFromPixels(data, 64, 64)).toBe('flat');
  });
});

describe('reading a file\'s pixel size', () => {
  it('reads JPEG photos', () => {
    const s = imageSize(new Uint8Array(readFileSync(new URL('./fixtures/with-exif.jpg', import.meta.url))));
    expect(s.width).toBeGreaterThan(0);
    expect(s.height).toBeGreaterThan(0);
  });
  it('reads PNG and HEIC sizes', () => {
    const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47], 0); png.set([0, 0, 4, 0, 0, 0, 3, 0], 16);
    expect(imageSize(png)).toEqual({ width: 1024, height: 768 });
    const heic = new Uint8Array(200); heic.set([...'ftypheic'].map((c) => c.charCodeAt(0)), 4);
    const ispe = (at, w, h) => { heic.set([...'ispe'].map((c) => c.charCodeAt(0)), at); heic.set([0, 0, 0, 0, 0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255], at + 4); };
    ispe(40, 512, 512); ispe(100, 4032, 3024);
    expect(imageSize(heic)).toEqual({ width: 4032, height: 3024 });
  });
});

// ---- Merging ------------------------------------------------------------------
const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

let db, env, files;
const FP = '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f';
const NEAR = '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0e'; // 1 bit off
const FAR = 'f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0';

beforeEach(() => {
  db = memoryD1();
  files = new Map();
  env = { DB: db, PHOTOS: { get: async (k) => (files.has(k) ? { size: files.get(k).size, arrayBuffer: async () => files.get(k).head.buffer } : null) } };
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack');`);
});

function addPhoto({ id, w, h, bytes = w * h, source = 'email', taken = '2025-07-06T10:00:00', lat = null, lon = null, caption = null, hash = `h-${id}`, created = '2025-07-06T10:00:00Z' }) {
  const key = `originals/2025/${id}.jpg`;
  files.set(key, { head: jpeg(w, h), size: bytes });
  db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, caption, hash, created_at)
    VALUES (?, ?, 'image/jpeg', ?, ?, ?, ?, ?, ?, ?)`).run(id, key, taken, source, lat, lon, caption, hash, created);
}
const row = (id) => db.raw.prepare('SELECT * FROM photos WHERE id = ?').get(id);
const tags = (id) => db.raw.prepare('SELECT tag FROM tags WHERE photo_id = ? ORDER BY tag').all(id).map((r) => r.tag);
const people = (id) => db.raw.prepare('SELECT person_id FROM photo_people WHERE photo_id = ? ORDER BY person_id').all(id).map((r) => r.person_id);

describe('merging copies of the same picture', () => {
  it('keeps a later original over an earlier stripped copy, with its date and place, and everyone\'s tags', async () => {
    // Shared by text first: small, no date or place, but tagged and loved.
    addPhoto({ id: 'text', w: 1024, h: 768, source: 'email', taken: '2025-07-06T10:00:00', caption: 'Beach!', created: '2025-07-06T10:00:00Z' });
    db.raw.exec(`INSERT INTO tags VALUES ('text', 'beach'); INSERT INTO photo_people VALUES ('text', 1);
      INSERT INTO hearts (photo_id, name) VALUES ('text', 'Grandma');
      INSERT INTO comments (photo_id, name, body) VALUES ('text', 'Grandma', 'So cute');`);
    await saveFingerprint(env, 'text', FP);
    // The original from the camera comes later.
    addPhoto({ id: 'orig', w: 4032, h: 3024, source: 'exif', taken: '2025-07-04T18:32:10', lat: 40.4, lon: -74.1, created: '2025-07-08T09:00:00Z' });
    db.raw.exec(`INSERT INTO tags VALUES ('orig', 'fourth of july'); INSERT INTO photo_people VALUES ('orig', 2);`);
    const r = await saveFingerprint(env, 'orig', NEAR);

    expect(r.merged).toMatchObject({ kept: 'orig', dropped: ['text'] });
    expect(row('text')).toBeUndefined();
    expect(row('orig')).toMatchObject({ taken_at: '2025-07-04T18:32:10', taken_at_source: 'exif', lat: 40.4, caption: 'Beach!', width: 4032 });
    expect(tags('orig')).toEqual(['beach', 'fourth of july']);
    expect(people('orig')).toEqual([1, 2]);
    expect(db.raw.prepare('SELECT photo_id FROM hearts').get().photo_id).toBe('orig');
    expect(db.raw.prepare('SELECT photo_id FROM comments').get().photo_id).toBe('orig');
    // Sending the texted copy again is recognized.
    expect(db.raw.prepare('SELECT photo_id FROM photo_hashes WHERE hash = ?').get('h-text').photo_id).toBe('orig');
  });

  it('keeps an earlier original when a stripped copy comes later', async () => {
    addPhoto({ id: 'orig', w: 4032, h: 3024, source: 'exif', taken: '2025-07-04T18:32:10', lat: 40.4, lon: -74.1 });
    await saveFingerprint(env, 'orig', FP);
    addPhoto({ id: 'fb', w: 2048, h: 1536, source: 'email', taken: '2025-09-01T08:00:00', caption: 'From Facebook' });
    db.raw.exec(`INSERT INTO tags VALUES ('fb', 'cousins');`);
    const r = await saveFingerprint(env, 'fb', FP);
    expect(r.merged).toMatchObject({ kept: 'orig', dropped: ['fb'] });
    expect(row('orig')).toMatchObject({ taken_at: '2025-07-04T18:32:10', caption: 'From Facebook' });
    expect(tags('orig')).toEqual(['cousins']);
  });

  it('takes the camera date from a smaller copy when the sharper one has none', async () => {
    addPhoto({ id: 'big', w: 4000, h: 3000, source: 'email', taken: '2025-09-01T08:00:00' });
    addPhoto({ id: 'small', w: 1600, h: 1200, source: 'exif', taken: '2025-07-04T18:32:10', lat: 1, lon: 2 });
    await saveFingerprint(env, 'big', FP);
    const r = await saveFingerprint(env, 'small', FP);
    expect(r.merged.kept).toBe('big');
    expect(row('big')).toMatchObject({ taken_at: '2025-07-04T18:32:10', taken_at_source: 'exif', lat: 1, lon: 2 });
  });

  it('leaves alone look-alikes the camera dated apart (a burst), different shapes, and different pictures', async () => {
    addPhoto({ id: 'a', w: 4032, h: 3024, source: 'exif', taken: '2025-07-04T18:32:10' });
    addPhoto({ id: 'b', w: 4032, h: 3024, source: 'exif', taken: '2025-07-04T18:32:20' });
    addPhoto({ id: 'sq', w: 3000, h: 3000 });
    addPhoto({ id: 'c', w: 4032, h: 3024 });
    await saveFingerprint(env, 'a', FP);
    expect((await saveFingerprint(env, 'b', FP)).merged).toBeUndefined();
    expect((await saveFingerprint(env, 'sq', FP)).merged).toBeUndefined();
    expect((await saveFingerprint(env, 'c', FAR)).merged).toBeUndefined();
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM photos').get().n).toBe(4);
  });

  it('ignores flat pictures and a second fingerprint for the same photo', async () => {
    addPhoto({ id: 'a', w: 100, h: 100 });
    addPhoto({ id: 'b', w: 100, h: 100 });
    await saveFingerprint(env, 'a', 'flat');
    expect((await saveFingerprint(env, 'b', 'flat')).merged).toBeUndefined();
    await saveFingerprint(env, 'a', FP);
    expect(row('a').fp).toBe('flat');
    expect((await saveFingerprint(env, 'a', 'nope')).status).toBe(400);
  });

  it('can be split apart again by the admin, and is not merged again', async () => {
    addPhoto({ id: 'orig', w: 4032, h: 3024, source: 'exif', taken: '2025-07-04T18:32:10', caption: 'Mine' });
    db.raw.exec(`INSERT INTO tags VALUES ('orig', 'beach');`);
    addPhoto({ id: 'other', w: 1024, h: 768, source: 'email', taken: '2025-08-01T00:00:00', lat: 5, lon: 6 });
    db.raw.exec(`INSERT INTO tags VALUES ('other', 'lake'); INSERT INTO photo_people VALUES ('other', 2);`);
    await saveFingerprint(env, 'orig', FP);
    await saveFingerprint(env, 'other', FP);
    const [m] = await listMerges(db);
    expect(m).toMatchObject({ kept: { id: 'orig' }, dropped: { id: 'other' } });
    expect(row('orig').lat).toBe(5);

    expect(await splitMerge(db, m.id)).toEqual({ ok: true, restored: 'other' });
    expect(row('other')).toMatchObject({ taken_at: '2025-08-01T00:00:00', lat: 5, fp: FP });
    expect(tags('other')).toEqual(['lake']);
    expect(people('other')).toEqual([2]);
    expect(row('orig')).toMatchObject({ lat: null, caption: 'Mine' });
    expect(tags('orig')).toEqual(['beach']);
    expect(people('orig')).toEqual([]);
    expect(await listMerges(db)).toEqual([]);
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM photo_hashes').get().n).toBe(0);
    // A third copy can still join either one, but these two stay apart.
    db.raw.exec(`UPDATE photos SET fp = NULL WHERE id = 'other'`);
    expect((await saveFingerprint(env, 'other', FP)).merged).toBeUndefined();
  });
});
