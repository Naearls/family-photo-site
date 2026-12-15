// Review's "Sort by" (date uploaded / date taken, oldest or newest first) and "Group by upload".
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';
import { reviewListSql, placeGroups } from '../src/review-order.js';
import { PENDING_COLUMNS } from '../src/photo-checks.js';

let env, db;

// Two emails and a lone upload, taken on dates that don't follow the order they arrived in.
//   batch A (an email, arrived first): a1 taken 2024-05, a2 taken 2023-01
//   lone    (no batch, arrived second): b taken 2024-01
//   batch C (an upload, arrived last): c1 taken 2022-06, c2 taken 2024-08
const PHOTOS = [
  ['a1', 'A', '2024-05-01T10:00:00', '2025-01-01T09:00:00'],
  ['a2', 'A', '2023-01-01T10:00:00', '2025-01-01T09:00:01'],
  ['b', null, '2024-01-01T10:00:00', '2025-01-02T09:00:00'],
  ['c1', 'C', '2022-06-01T10:00:00', '2025-01-03T09:00:00'],
  ['c2', 'C', '2024-08-01T10:00:00', '2025-01-03T09:00:01'],
  ['done', 'C', '2021-01-01T10:00:00', '2024-01-01T09:00:00'], // already approved: never in the list
];

beforeEach(() => {
  db = memoryD1();
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed, created_at, batch_id, sender)
    VALUES (?, ?, 'image/jpeg', ?, 'exif', ?, ?, ?, ?)`);
  for (const [id, batch, taken, created] of PHOTOS) add.run(id, `originals/${id}`, taken, id === 'done' ? 1 : 0, created, batch, batch === 'A' ? 'gran@example.com' : 'Pat');
  db.raw.exec("INSERT INTO senders (email, name) VALUES ('gran@example.com', 'Gran')");
  env = { DB: db, PHOTOS: { get: async () => null }, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a' };
});

async function pending(query = '') {
  const cookie = (await makeSessionCookie(env, 'family')).split(';')[0];
  const res = await worker.fetch(new Request(`https://x.test/api/admin/pending${query}`, { headers: { Cookie: cookie } }), env, {});
  return res.json();
}
const ids = async (q) => (await pending(q)).photos.map((p) => p.id);

describe('Review sort', () => {
  it('is oldest upload first by default, as before', async () => {
    expect(await ids('')).toEqual(['a1', 'a2', 'b', 'c1', 'c2']);
    expect(await ids('?sort=nonsense')).toEqual(['a1', 'a2', 'b', 'c1', 'c2']);
  });

  it('sorts by date uploaded or date taken, either way round', async () => {
    expect(await ids('?sort=added-new')).toEqual(['c2', 'c1', 'b', 'a2', 'a1']);
    expect(await ids('?sort=taken')).toEqual(['c1', 'a2', 'b', 'a1', 'c2']);
    expect(await ids('?sort=taken-new')).toEqual(['c2', 'a1', 'b', 'a2', 'c1']);
  });

  it('keeps the total and works with the Just uploaded batch', async () => {
    expect((await pending('?sort=taken')).total).toBe(5);
    expect(await ids('?batch=C&sort=taken-new')).toEqual(['c2', 'c1', 'done']);
  });
});

describe('Group by upload', () => {
  it('keeps each batch together, groups in order of their first photo', async () => {
    expect(await ids('?group=1')).toEqual(['a1', 'a2', 'b', 'c1', 'c2']);
    expect(await ids('?group=1&sort=added-new')).toEqual(['c2', 'c1', 'b', 'a2', 'a1']);
    // By date taken: batch C's earliest is 2022, A's is 2023, the lone photo 2024.
    expect(await ids('?group=1&sort=taken')).toEqual(['c1', 'c2', 'a2', 'a1', 'b']);
    // Newest taken first: C has 2024-08, A has 2024-05, lone 2024-01.
    expect(await ids('?group=1&sort=taken-new')).toEqual(['c2', 'c1', 'a1', 'a2', 'b']);
  });

  it('says which group each photo is in and who sent it', async () => {
    const { photos } = await pending('?group=1');
    const a1 = photos.find((p) => p.id === 'a1');
    expect(a1).toMatchObject({ group_id: 'A', batch_id: 'A', sender_name: 'Gran', created_at: '2025-01-01T09:00:00' });
    expect(photos.find((p) => p.id === 'b').group_id).toBe('b');
    expect(photos.find((p) => p.id === 'c1').sender_name).toBeNull();
  });

  it('combines with Show and search filters', async () => {
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('a2', 'beach'), ('c1', 'beach')");
    expect(await ids('?group=1&sort=taken&q=beach')).toEqual(['c1', 'a2']);
  });
});

describe('reads', () => {
  const plan = (sql) => db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(5).map((r) => r.detail);
  it('ungrouped sorts read the waiting pile in order from an index, so they stop after the photos shown', () => {
    for (const sort of ['added', 'added-new', 'taken', 'taken-new']) {
      const p = plan(reviewListSql(PENDING_COLUMNS, 'faces_processed = 0', { sort }));
      expect(p.filter((d) => /^SCAN photos\b/.test(d) && !/USING (COVERING )?INDEX/.test(d)), sort).toEqual([]);
      // Only "LAST TERM" re-sorts (the ids already picked); the pile itself is never sorted.
      expect(p.filter((d) => /TEMP B-TREE FOR ORDER BY/.test(d)), sort).toEqual([]);
      if (sort.startsWith('taken')) expect(p.join('\n'), sort).toMatch(/photos_review_taken/);
    }
  });
  it('grouped lists use the review index, not the whole library', () => {
    for (const sort of ['added', 'taken']) {
      const p = plan(reviewListSql(PENDING_COLUMNS, 'faces_processed = 0', { sort, group: true }));
      expect(p.filter((d) => /^SCAN photos\b/.test(d) && !/USING (COVERING )?INDEX/.test(d)), sort).toEqual([]);
    }
  });
});

describe('Group by place', () => {
  // a1 and c2 were taken at the same spot (different emails, 40 m apart); b and c1 are both "Indianapolis" but
  // 5 km apart; a2 has no location.
  beforeEach(() => {
    const spot = db.raw.prepare('UPDATE photos SET lat = ?, lon = ? WHERE id = ?');
    spot.run(38.1249, -86.9150, 'a1');
    spot.run(38.1252, -86.9152, 'c2');
    spot.run(39.7684, -86.1581, 'b');
    spot.run(39.8130, -86.1581, 'c1');
    // Named afterwards, as src/places.js does (changing the position clears the name).
    db.raw.exec(`UPDATE photos SET place_label = 'Holiday World, Santa Claus, Indiana' WHERE id = 'a1';
      UPDATE photos SET place_label = 'Indianapolis, Indiana' WHERE id IN ('b', 'c1')`);
  });

  it('keeps photos from one spot together, splits spots across a city, no-location photos last', async () => {
    // Oldest upload first: a1's spot (with c2), then b, then c1 on its own, then a2 (no place).
    expect(await ids('?group=place')).toEqual(['a1', 'c2', 'b', 'c1', 'a2']);
    expect(await ids('?group=place&sort=added-new')).toEqual(['c2', 'a1', 'c1', 'b', 'a2']);
    // By date taken: c1 (2022), b (2024-01), a1's spot (2024-05), no place last.
    expect(await ids('?group=place&sort=taken')).toEqual(['c1', 'b', 'a1', 'c2', 'a2']);
  });

  it('says which group each photo is in and names it from the photos', async () => {
    const { photos, total } = await pending('?group=place');
    expect(total).toBe(5);
    const by = Object.fromEntries(photos.map((p) => [p.id, p]));
    expect(by.a1.group_id).toBe(by.c2.group_id);
    expect(by.b.group_id).not.toBe(by.c1.group_id);
    expect(by.c2.group_place).toBe('Holiday World, Santa Claus, Indiana'); // c2's own name isn't looked up yet
    expect(by.b.group_place).toBe('Indianapolis, Indiana');
    expect(by.a2.group_id).toBe('none');
    expect(by.a1).toMatchObject({ lat: 38.1249, sender_name: 'Gran' });
  });

  it('combines with search', async () => {
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('c2', 'beach'), ('a2', 'beach')");
    expect(await ids('?group=place&q=beach')).toEqual(['c2', 'a2']);
  });

  it('still takes the old group=1 as Group by upload', async () => {
    expect(await ids('?group=1&sort=taken')).toEqual(await ids('?group=upload&sort=taken'));
  });
});

describe('placeGroups', () => {
  const at = (id, lat, lon, t) => ({ id, lat, lon, at: t });
  it('groups photos within a mile, and does not chain across town', () => {
    // 0.5 and 0.9 miles north of the first: one group. Then steps of 0.6 miles further on: each a mile+ from
    // the first, so a new group, even though each is near the one before.
    const rows = [at('w1', 39.7684, -86.1581, '1'), at('w2', 39.7756, -86.1581, '2'), at('w3', 39.7814, -86.1581, '3'),
      at('far', 39.7920, -86.1581, '4')];
    const g = placeGroups(rows);
    expect(new Set(g.slice(0, 3).map((r) => r.group_id)).size).toBe(1);
    expect(g[3].group_id).not.toBe(g[0].group_id);
  });

  it('names a group after the zoo or park rather than the town', () => {
    const rows = [{ ...at('z1', 39.7593, -86.1786, '1'), place_label: 'Indianapolis, Indiana' },
      { ...at('z2', 39.7594, -86.1787, '2'), place_label: 'Indianapolis, Indiana' },
      { ...at('z3', 39.7595, -86.1786, '3'), place_label: 'Indianapolis Zoo, Indianapolis, Indiana' }];
    expect(placeGroups(rows).map((r) => r.group_place)).toEqual(Array(3).fill('Indianapolis Zoo, Indianapolis, Indiana'));
  });
});
