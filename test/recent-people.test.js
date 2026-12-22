// Review's "Who is in this photo?" list puts the people tagged lately near the top. Finding them must
// read only the last few approved photos, not every photo (Cloudflare's free plan counts rows read).
import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { recentlyTagged, peopleTogether, peopleNear } from '../src/recent-people.js';

function seed() {
  const db = memoryD1();
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed, reviewed_at)
    VALUES (?, ?, 'image/jpeg', '2024-01-01T10:00:00', 'exif', ?, ?)`);
  for (let i = 0; i < 200; i++) add.run(`p${i}`, `o/p${i}.jpg`, i < 5 ? 0 : 1, i < 5 ? null : `2026-12-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`);
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'A'), (2, 'B'), (3, 'C'), (4, 'D');
    INSERT INTO photo_people (photo_id, person_id) VALUES ('p199', 2), ('p150', 3), ('p150', 2), ('p10', 1), ('p2', 4);`);
  return db;
}

describe('recently tagged people', () => {
  it('lists people from the newest approved photos first, skipping photos not approved yet', async () => {
    const db = seed();
    expect(await recentlyTagged(db)).toEqual([2, 3]); // p10 is older than the last 60 approved photos
    expect(await recentlyTagged(db, { photos: 500 })).toEqual([2, 3, 1]); // p2 isn't approved yet
  });

  it('reads through the reviewed_at index, not every photo', async () => {
    const db = seed();
    let sql = '';
    const prepare = db.prepare;
    db.prepare = (q) => { sql = q; return prepare(q); };
    await recentlyTagged(db);
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(60, 30).map((r) => r.detail);
    expect(plan.filter((d) => /^SCAN (photos|pp|photo_people)\b/.test(d)), plan.join('\n')).toEqual([]);
  });
});

describe('people often together', () => {
  it('counts photos per person and per pair, leaving out pairs seen fewer than three times', async () => {
    const db = seed();
    db.raw.exec(`DELETE FROM photo_people; INSERT INTO photo_people (photo_id, person_id) VALUES
      ('p20', 1), ('p20', 2), ('p21', 1), ('p21', 2), ('p22', 1), ('p22', 2), ('p23', 1), ('p23', 3);`);
    expect(await peopleTogether({ DB: db })).toEqual({ 1: { n: 4, with: { 2: 3 } }, 2: { n: 3, with: { 1: 3 } } });
  });
});

describe('people usually at a place', () => {
  it('counts tagged photos within 1 km, through the location index', async () => {
    const db = seed();
    db.raw.exec(`DELETE FROM photo_people;
      UPDATE photos SET lat = 40.001, lon = -83 WHERE id IN ('p20', 'p21', 'p22', 'p23', 'p24');
      UPDATE photos SET lat = 41, lon = -83 WHERE id = 'p25';
      INSERT INTO photo_people (photo_id, person_id) VALUES
      ('p20', 1), ('p21', 1), ('p22', 1), ('p23', 1), ('p23', 2), ('p25', 1), ('p26', 1);`);
    let sql = '', args = [];
    const prepare = db.prepare;
    db.prepare = (q) => { const st = prepare(q); if (/WITH near/.test(q)) { sql = q; const bind = st.bind; st.bind = (...a) => { args = a; return bind.apply(st, a); }; } return st; };
    expect(await peopleNear({ DB: db }, 'p24')).toEqual({ n: 4, with: { 1: 4 } }); // p24 has no one tagged
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail);
    expect(plan.filter((d) => /^SCAN (p|pp|x)\b/.test(d)), plan.join('\n')).toEqual([]);
    expect(await peopleNear({ DB: db }, 'p30')).toBeNull(); // no location
  });
});
