// Cloudflare's free plan allows 5 million database rows read a day. The lookups that run for every photo,
// or over and over in open tabs, must read only the rows they need, not every photo on the site.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { claimChecks, checksLeft, checksTotal, saveCheck, LEFT_CAP } from '../src/photo-checks.js';
import { heicPending } from '../src/heic.js';
import { labelsPending, claimLabels, labelsLeft, releaseLabels } from '../src/labels.js';
import { saveFingerprint, lookAlikeCandidates, distance, MATCH_BITS, FP_BANDS } from '../src/near-dupes.js';
import { cachedRead, forgetCached, allTags } from '../src/read-cache.js';
import { applyBirthdayTags } from '../src/birthday-tags.js';

const NOW = new Date('2026-12-09T12:00:00Z');
let db, seen;

/** memoryD1 that remembers every statement prepared. */
function watched() {
  const d = memoryD1();
  const prepare = d.prepare;
  d.prepare = (sql) => { seen.push(sql); return prepare(sql); };
  return d;
}

/** Plan lines that read through every photo (a partial index holds only the photos still to do). */
function fullScans(sql) {
  return db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail)
    .filter((d) => /^SCAN photos\b/.test(d) && !/photos_needs_check|photos_heic_todo/.test(d));

}

beforeEach(() => {
  seen = [];
  db = watched();
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at, faces_processed)
    VALUES (?, ?, ?, ?, 'exif', ?, ?)`);
  for (let i = 0; i < 150; i++) {
    const t = `2024-01-01T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`;
    add.run(`p${i}`, `originals/p${i}.jpg`, i % 10 ? 'image/jpeg' : 'image/heic', t, `2026-12-01T00:00:${String(i % 60).padStart(2, '0')}Z`, i < 20 ? 1 : 0);
  }
});

describe('reading few rows', () => {
  it('the background helper, iPhone copies, "what\'s in it" and look-alike checks don\'t read every photo', async () => {
    await claimChecks(db, { now: NOW });
    await checksLeft(db);
    await checksTotal(db);
    await heicPending(db, 20);
    await labelsPending(db, { limit: 20 });
    await claimLabels(db, { now: NOW });
    await claimLabels(db, { now: NOW, count: 'exact' });
    await labelsLeft(db);
    await saveFingerprint({ DB: db, PHOTOS: { get: async () => null } }, 'p21', '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f');
    const reads = seen.filter((sql) => /^\s*(SELECT|WITH)/i.test(sql) && /\bphotos\b/.test(sql));
    expect(reads.length).toBeGreaterThan(5);
    for (const sql of reads) expect(fullScans(sql), sql).toEqual([]);
  });

  it('#birthday tagging, which runs after most changes, reads only photos taken on someone\'s birthday', async () => {
    db.raw.exec(`INSERT INTO people (id, name, birthday) VALUES (1, 'Emma', '2019-01-01');
      INSERT INTO photo_people (photo_id, person_id) VALUES ('p5', 1), ('p6', 1);`);
    expect(await applyBirthdayTags(db)).toBe(2);
    expect(await applyBirthdayTags(db, { photoIds: ['p5'] })).toBe(0); // tagged once only
    for (const sql of seen.filter((q) => /birthday_tagged/.test(q) && /^\s*SELECT/.test(q))) {
      const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array((sql.match(/\?/g) || []).length).fill('p5')).map((r) => r.detail);
      expect(plan.filter((d) => /^SCAN (p|pp|photos|photo_people)\b/.test(d)), sql).toEqual([]);
    }
  });

  it('a finished check leaves the to-do list, and "left" stops counting at the cap', async () => {
    expect(await checksLeft(db)).toBe(LEFT_CAP); // 130 waiting, counted up to the cap
    expect(await checksTotal(db)).toBe(130);     // the exact number, for the helper's badge
    const { photos } = await claimChecks(db, { now: NOW });
    await saveCheck(db, photos[0].id, { width: 10, height: 10 }, NOW);
    expect(db.raw.prepare('SELECT needs_check FROM photos WHERE id = ?').get(photos[0].id).needs_check).toBe(0);
    db.raw.exec("UPDATE photos SET faces_processed = 1 WHERE id NOT IN ('p140', 'p141', 'p142')");
    expect(await checksLeft(db)).toBe(3);
  });

  it('look-alikes a second apart by the camera are still found', async () => {
    db.raw.exec(`UPDATE photos SET taken_at = '2024-01-01T10:00:59' WHERE id = 'p30';
      UPDATE photos SET taken_at = '2024-01-01T10:01:00' WHERE id = 'p31';`);
    const env = { DB: db, PHOTOS: { get: async () => null } };
    await saveFingerprint(env, 'p30', '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f');
    const r = await saveFingerprint(env, 'p31', '0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0e');
    expect(r.merged?.dropped?.length).toBe(1);
  });
});

describe('look-alikes by fingerprint pieces', () => {
  const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
  /** `fp` with `bits` different bits, at random places. */
  function flip(fp, bits) {
    const b = fp.split('').map((c) => parseInt(c, 16));
    const spots = new Set();
    while (spots.size < bits) spots.add(Math.floor(Math.random() * 128));
    for (const s of spots) b[s >> 2] ^= 1 << (s & 3);
    return b.map((x) => x.toString(16)).join('');
  }

  it('the pieces cover the whole fingerprint, one more piece than the bits allowed to differ', () => {
    expect(FP_BANDS.length).toBe(MATCH_BITS + 1);
    let next = 1;
    for (const [start, len] of FP_BANDS) { expect(start).toBe(next); next += len; }
    expect(next).toBe(33);
  });

  it('finds every photo up to MATCH_BITS bits away, without a camera date or with one, and reads few others', async () => {
    db.raw.exec("UPDATE photos SET taken_at_source = 'sent' WHERE id >= 'p100'");
    const setFp = db.raw.prepare('UPDATE photos SET fp = ? WHERE id = ?');
    for (let i = 0; i < 150; i++) setFp.run(hex(32), `p${i}`);
    for (let trial = 0; trial < 300; trial++) {
      const fp = hex(32), bits = trial % (MATCH_BITS + 1);
      const other = `p${101 + (trial % 40)}`;
      const near = flip(fp, bits);
      setFp.run(near, other);
      const row = { id: 'p0', taken_at: '2024-01-01T10:00:00', taken_at_source: trial % 2 ? 'exif' : 'sent' };
      const found = await lookAlikeCandidates(db, row, fp);
      expect(distance(fp, near)).toBe(bits);
      expect(found.map((r) => r.id), `${bits} bits`).toContain(other);
      expect(found.length).toBeLessThan(20);
      setFp.run(hex(32), other);
    }
  });

  it('a WhatsApp copy with no camera date merges into the camera original', async () => {
    db.raw.exec("UPDATE photos SET taken_at = '2026-12-05T09:00:00', taken_at_source = 'sent' WHERE id = 'p120'");
    const env = { DB: db, PHOTOS: { get: async () => null } };
    await saveFingerprint(env, 'p25', 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
    const r = await saveFingerprint(env, 'p120', 'a1b2c3d4e5f60718293a4b5c6d7e8f9f');
    expect(r.merged?.dropped?.length).toBe(1);
    const kept = db.raw.prepare('SELECT taken_at_source FROM photos WHERE id = ?').get(r.merged.kept);
    expect(kept.taken_at_source).toBe('exif');
  });

  it('the lookup reads by the piece indexes, not every photo', async () => {
    seen = [];
    await lookAlikeCandidates(db, { id: 'p0', taken_at: '2024-01-01T10:00:00', taken_at_source: 'sent' }, hex(32));
    const sql = seen.find((q) => /substr\(fp/.test(q));
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail);
    expect(plan.filter((d) => /^SCAN photos\b/.test(d))).toEqual([]);
    expect(plan.filter((d) => /photos_fp_band\d/.test(d))).toHaveLength(FP_BANDS.length);
  });
});

describe('answers kept a few minutes', () => {
  it('works a slow answer out once, until it is cleared, separately for each database', async () => {
    let n = 0;
    const env = { DB: db };
    const count = () => cachedRead(env, 'k', 60, async () => ++n);
    expect([await count(), await count()]).toEqual([1, 1]);
    await forgetCached(env, 'k');
    expect(await count()).toBe(2);
    expect(await cachedRead({ DB: memoryD1() }, 'k', 60, async () => 'other')).toBe('other');
  });

  it('keeps the tag list for reading searches', async () => {
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p1', 'beach')");
    expect(await allTags({ DB: db })).toEqual(['beach']);
  });
});

describe('searching and scrolling', () => {
  it('pages through search results from one search, with the same photos as before', async () => {
    const { default: worker } = await import('../src/index.js');
    const { withSettings } = await import('../src/settings.js');
    const { makeSessionCookie } = await import('../src/auth.js');
    db.raw.exec("INSERT INTO tags (photo_id, tag) SELECT id, 'beach' FROM photos WHERE CAST(substr(id, 2) AS INTEGER) < 100");
    const env = { DB: db, FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', ASSETS: { fetch: async () => new Response('') } };
    const cookie = (await makeSessionCookie(await withSettings(env), 'family')).split(';')[0];
    const get = async (path) => (await worker.fetch(new Request(`https://x.test${path}`, { headers: { Cookie: cookie } }), env, {})).json();
    const one = await get('/api/photos?q=beach');
    seen = [];
    const two = await get(`/api/photos?q=beach&offset=${one.nextOffset}`);
    expect(one.photos.length + two.photos.length).toBe(100);
    expect(two.nextOffset).toBe(null);
    expect(new Set([...one.photos, ...two.photos].map((p) => p.id)).size).toBe(100);
    expect(two.photos[0].taken_at <= one.photos.at(-1).taken_at).toBe(true);
    expect(seen.some((sql) => /tag = \?/.test(sql))).toBe(false); // the second page didn't search again
  });

  it('keeps picture guesses (looks=1) to the people and dates typed, without what the words already found', async () => {
    const { default: worker } = await import('../src/index.js');
    const { withSettings } = await import('../src/settings.js');
    const { makeSessionCookie } = await import('../src/auth.js');
    db.raw.exec("INSERT INTO people (id, name) VALUES (1, 'Emma')");
    db.raw.exec("INSERT INTO photo_people (photo_id, person_id) VALUES ('p1', 1), ('p2', 1)");
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p1', 'beach')");
    const env = { DB: db, FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', ASSETS: { fetch: async () => new Response('') } };
    const cookie = (await makeSessionCookie(await withSettings(env), 'family')).split(';')[0];
    const ids = async (q) => (await (await worker.fetch(new Request(`https://x.test/api/photos?${q}&looks=1&ids=p1,p2,p3`, { headers: { Cookie: cookie } }), env, {})).json()).photos.map((p) => p.id).sort();
    expect(await ids('q=beach')).toEqual(['p2', 'p3']);
    expect(await ids('q=Emma+beach')).toEqual(['p2']);
    expect(await ids('q=beach+2023')).toEqual([]);
    expect(await ids('q=beach&type=video')).toEqual([]);
  });
});

describe('more pages that used to read every photo', () => {
  async function worker() {
    const { default: w } = await import('../src/index.js');
    const { withSettings } = await import('../src/settings.js');
    const { makeSessionCookie } = await import('../src/auth.js');
    const env = { DB: db, FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', ASSETS: { fetch: async () => new Response('') } };
    const cookie = (await makeSessionCookie(await withSettings(env), 'admin')).split(';')[0];
    return async (path) => {
      const res = await w.fetch(new Request(`https://x.test${path}`, { headers: { Cookie: cookie } }), env, {});
      return JSON.parse(await res.text());
    };
  }
  const plans = (sql, n) => db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(n).fill(1)).map((r) => r.detail);

  it('"more photos from this location" looks only at photos near that spot', async () => {
    const { nearSql } = await import('../src/nearby.js');
    const { sql, args } = nearSql(40, -83);
    const plan = plans(`SELECT COUNT(*) AS n FROM photos p WHERE ${sql} AND p.id != ?`, args.length + 1);
    expect(plan.filter((d) => /^SCAN p\b/.test(d))).toEqual([]);
  });

  it('"Surprise me" picks a photo without sorting them all', async () => {
    const get = await worker();
    seen = [];
    const { photos } = await get('/api/photos?random=1');
    expect(photos.length).toBe(1);
    expect(seen.some((sql) => /random\(\)/.test(sql) && !/p\.id = \?/.test(sql))).toBe(false);
    const { randomPhotoId } = await import('../src/index.js');
    expect(await randomPhotoId(db, () => 0)).toBe('p0');
    expect(await randomPhotoId(db, () => 0.9999)).toBe('p149');
    db.raw.exec("DELETE FROM photos WHERE id = 'p149'");
    expect(await randomPhotoId(db, () => 0.9999)).toBe('p148'); // past the last one: the one before
  });

  it('a shuffled photo frame reads a sample of photos, not all of them', async () => {
    const { slideshowPhotos } = await import('../src/slideshow.js');
    seen = [];
    const { photos } = await (await slideshowPhotos(new URL('https://x/api/slideshow?show=shuffle&limit=10'), { DB: db })).json();
    expect(photos.length).toBeGreaterThan(0);
    expect(photos.length).toBeLessThanOrEqual(10);
    const sql = seen.find((q) => /random\(\)/.test(q));
    expect(sql).toMatch(/rowid IN/);
  });

  it('the calendar counts its months once, not for every month shown', async () => {
    const get = await worker();
    seen = [];
    await get('/api/calendar');
    await get('/api/calendar?month=2024-01');
    expect(seen.filter((q) => /GROUP BY month/.test(q)).length).toBe(1);
  });

  it('the face samples list passes stored samples through as they are', async () => {
    db.raw.exec(`INSERT INTO people (id, name, descriptors, sample_years, pet) VALUES (1, 'Emma', '[[0.1,0.2]]', '[2024]', 0), (2, 'Rex', '[]', '[]', 1)`);
    const get = await worker();
    const { people } = await get('/api/admin/people?lite=1');
    expect(people.find((p) => p.name === 'Emma')).toMatchObject({ id: 1, pet: false, descriptors: [[0.1, 0.2]], sample_years: [2024], sample_photo_ids: [] });
    expect(people.find((p) => p.name === 'Rex')).toMatchObject({ pet: true, descriptors: [] });
    const full = await get('/api/admin/people');
    expect(full.people.find((p) => p.name === 'Emma').photo_count).toBe(0);
  });

  it('Review\'s family list skips the photo counts and rebuilds stale samples after answering', async () => {
    db.raw.exec(`INSERT INTO people (id, name, descriptors, sample_years, pet, samples_stale) VALUES (1, 'Emma', '[[0.1,0.2]]', '[2024]', 0, 1)`);
    const get = await worker();
    seen = [];
    const r = await get('/api/admin/people?review=1');
    expect(r.people[0]).toMatchObject({ name: 'Emma', photo_count: null, sample_photo_ids: [] });
    expect(r.recent).toEqual([]);
    expect(seen.some((q) => /FROM photo_people WHERE person_id = people\.id/.test(q))).toBe(false);
    // No waitUntil in this test, so the rebuild ran before answering; on the site it runs after.
    expect(db.raw.prepare('SELECT samples_stale FROM people WHERE id = 1').get().samples_stale).toBe(0);
  });

  it('iPhone photos a browser couldn\'t convert can be left out of its list', async () => {
    const { heicPending } = await import('../src/heic.js');
    const all = await heicPending(db, 3);
    const rest = await heicPending(db, 3, [all.photos[0].id]);
    expect(rest.photos.map((p) => p.id)).not.toContain(all.photos[0].id);
    expect(rest.photos.length).toBe(3);
  });
});

describe('"what\'s in it" catch-up in the background (src/labels.js claimLabels)', () => {
  beforeEach(() => db.raw.exec('UPDATE photos SET needs_check = 0 WHERE faces_processed = 1'));

  it('hands each photo to one browser, skips new photos still being checked, and counts what is left', async () => {
    const a = await claimLabels(db, { now: NOW, limit: 2 });
    const b = await claimLabels(db, { now: NOW, limit: 2 });
    expect(a.photos).toHaveLength(2);
    expect(b.photos).toHaveLength(2);
    expect(new Set([...a.photos, ...b.photos].map((p) => p.id)).size).toBe(4);
    // Only the 20 already-checked photos are for the catch-up (the other 130 get scanned by their check).
    expect(a.left).toBe(20);
    expect((await claimLabels(db, { now: NOW, count: 'none' })).left).toBe(null);
    for (const p of a.photos) expect(p.needs_labels).toBe(true);
  });

  it('a saved scan leaves the list; a photo given up on 3 times is not handed out again', async () => {
    const { photos: [p] } = await claimLabels(db, { now: NOW });
    const { saveLabels } = await import('../src/labels.js');
    const { LABELS_VERSION } = await import('../public/labels.js');
    await saveLabels(db, p.id, { labels: [], version: LABELS_VERSION });
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM label_claims WHERE photo_id = ?').get(p.id).n).toBe(0);
    expect(await labelsLeft(db)).toBe(19);

    db.raw.exec("UPDATE photos SET labels_version = 999 WHERE needs_check = 0 AND id <> 'p3'");
    for (let i = 0; i < 3; i++) {
      const { photos } = await claimLabels(db, { now: NOW });
      expect(photos.map((x) => x.id)).toEqual(['p3']);
      await releaseLabels(db, { failed: ['p3'] });
    }
    expect((await claimLabels(db, { now: NOW })).photos).toEqual([]);
    expect(await labelsLeft(db)).toBe(0);
  });

  it('a page closed mid-photo hands it back at once; a stale claim can be taken over', async () => {
    db.raw.exec("UPDATE photos SET labels_version = 999 WHERE needs_check = 0 AND id <> 'p3'");
    expect((await claimLabels(db, { now: NOW })).photos).toHaveLength(1);
    expect((await claimLabels(db, { now: NOW })).photos).toHaveLength(0); // someone has it
    await releaseLabels(db, { ids: ['p3'] });
    expect((await claimLabels(db, { now: NOW })).photos).toHaveLength(1);
    const later = new Date(NOW.getTime() + 11 * 60_000);
    expect((await claimLabels(db, { now: later })).photos).toHaveLength(1);
  });
});
