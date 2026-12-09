// Review's search box: a name finds photos waiting for review where a face is guessed (or marked) as that
// person, not only photos already tagged with them; words, tags and the Show filter work as on the timeline.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';

let env, db, seen;

beforeEach(() => {
  seen = [];
  db = memoryD1();
  const prepare = db.prepare;
  db.prepare = (sql) => { seen.push(sql); return prepare(sql); };
  db.raw.exec("INSERT INTO people (id, name) VALUES (1, 'Rosie Smith'), (2, 'Max'), (3, 'Biscuit')");
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed, created_at, reviewed_at)
    VALUES (?, ?, ?, ?, 'exif', ?, ?, ?)`);
  for (let i = 0; i < 12; i++) {
    const done = i >= 8;
    add.run(`p${i}`, `originals/p${i}`, i === 3 ? 'video/mp4' : 'image/jpeg', `2024-0${1 + (i % 9)}-10T10:00:00`, done ? 1 : 0,
      `2025-01-${String(10 + i).padStart(2, '0')}T00:00:00`, done ? `2025-02-${String(10 + i).padStart(2, '0')}T00:00:00` : null);
  }
  const face = db.raw.prepare("INSERT INTO photo_faces (photo_id, idx, box, descriptor, person_id, suggested_id) VALUES (?, ?, '{}', '[]', ?, ?)");
  face.run('p1', 0, null, 1); // guessed Rosie, not approved yet
  face.run('p2', 0, 1, null); // marked Rosie
  face.run('p3', 0, null, 1); // a video guessed Rosie
  face.run('p4', 0, null, 2); // guessed Max
  face.run('p9', 0, 1, 1); // approved photo with Rosie
  db.raw.exec("INSERT INTO photo_people (photo_id, person_id) VALUES ('p5', 1), ('p9', 1)");
  db.raw.exec("INSERT INTO photo_pets (photo_id, idx, box, descriptor, suggested_id) VALUES ('p6', 0, '{}', '[]', 3)");
  db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p1', 'beach'), ('p7', 'beach')");
  env = { DB: db, PHOTOS: { get: async () => null }, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a' };
});

async function admin(path) {
  const cookie = (await makeSessionCookie(env, 'family')).split(';')[0];
  const res = await worker.fetch(new Request(`https://x.test/api/admin${path}`, { headers: { Cookie: cookie } }), env, {});
  return res.json();
}
const ids = async (path) => (await admin(path)).photos.map((p) => p.id);

describe('Review search', () => {
  it('a name finds faces guessed or marked as them, and photos tagged with them', async () => {
    const { total, photos } = await admin('/pending?q=rosie');
    expect(photos.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p5']);
    expect(total).toBe(4);
    expect(await ids('/pending?q=Max')).toEqual(['p4']);
    expect(await ids('/pending?q=biscuit')).toEqual(['p6']); // a pet's guess
  });

  it('combines with Show and with other words', async () => {
    expect(await ids('/pending?q=rosie&type=video')).toEqual(['p3']);
    expect(await ids('/pending?q=rosie&type=photo')).toEqual(['p1', 'p2', 'p5']);
    expect(await ids('/pending?q=rosie%20beach')).toEqual(['p1']);
    expect(await ids('/pending?q=beach')).toEqual(['p1', 'p7']);
  });

  it('works on Recently approved too', async () => {
    expect(await ids('/reviewed?q=rosie')).toEqual(['p9']);
    expect(await ids('/reviewed')).toEqual(['p11', 'p10', 'p9', 'p8']);
  });

  it('no search shows the whole pile', async () => {
    expect((await admin('/pending')).total).toBe(8);
    expect((await admin('/pending?q=%20%20')).total).toBe(8);
  });

  it('looks guesses up by index, without reading every photo', async () => {
    await admin('/pending?q=rosie');
    const sql = seen.find((q) => /ORDER BY created_at, id LIMIT/.test(q));
    const n = (sql.match(/\?/g) || []).length;
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(n).fill(1)).map((r) => r.detail).join('\n');
    expect(plan).toMatch(/photo_faces_suggested/);
    expect(plan).toMatch(/photo_pets_suggested/);
    expect(plan).toMatch(/photo_people_person/);
    expect(plan.split('\n').filter((d) => /^SCAN (photos|p|photo_faces|photo_pets|photo_people)\b/.test(d.trim()))).toEqual([]);
  });
});
