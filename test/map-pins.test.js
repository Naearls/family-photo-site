// The map draws only pins (where each photo was taken, and its small picture) and fetches the full photos
// when a pin is tapped. Drawing it used to read every located photo with its tags, people and hearts.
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
  db.raw.exec("INSERT INTO people (id, name) VALUES (1, 'Emma')");
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source, lat, lon, caption, faces_processed)
    VALUES (?, ?, ?, ?, ?, 'exif', ?, ?, ?, 1)`);
  for (let i = 0; i < 30; i++) {
    const located = i % 3 !== 0;
    add.run(`p${i}`, `originals/p${i}.jpg`, i % 5 ? `thumbs/p${i}.jpg` : null, i === 10 ? 'video/mp4' : 'image/jpeg',
      `2024-01-${String(i + 1).padStart(2, '0')}T10:00:00`, located ? 40 + i / 100 : null, located ? -83 : null, `Photo ${i}`);
  }
  db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p3', 'beach')");
  env = { DB: db, PHOTOS: { get: async () => null }, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a' };
});

async function get(path) {
  const cookie = (await makeSessionCookie(env, 'family')).split(';')[0];
  const res = await worker.fetch(new Request(`https://x.test${path}`, { headers: { Cookie: cookie } }), env, {});
  return res.json();
}

describe('map pins', () => {
  it('sends only the located photos, newest first, with just what a pin needs', async () => {
    const { pins, photos } = await get('/api/photos?geo=1');
    expect(photos).toBeUndefined();
    expect(pins.map((p) => p.id)).toEqual(['p29', 'p28', 'p26', 'p25', 'p23', 'p22', 'p20', 'p19', 'p17', 'p16', 'p14', 'p13', 'p11', 'p10', 'p8', 'p7', 'p5', 'p4', 'p2', 'p1']);
    expect(pins.find((p) => p.id === 'p29')).toEqual({ id: 'p29', lat: 40.29, lon: -83, thumb_key: 'thumbs/p29.jpg', content_type: 'image/jpeg' });
    // No small picture yet: the pin shows the full file.
    expect(pins.find((p) => p.id === 'p25')).toMatchObject({ thumb_key: null, r2_key: 'originals/p25.jpg' });
  });

  it('reads pins from one index, not whole photos', async () => {
    await get('/api/photos?geo=1');
    const sql = seen.find((q) => /p\.lat, p\.lon/.test(q));
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(5001, 0).map((r) => r.detail);
    expect(plan.join('\n')).toMatch(/USING COVERING INDEX photos_map_pins/);
    expect(plan.filter((d) => /^SCAN photos\b(?!.*COVERING INDEX photos_map_pins)/.test(d))).toEqual([]);
    expect(seen.some((q) => /FROM tags|photo_people|hearts|comments/.test(q))).toBe(false);
  });

  it('a search narrows the pins', async () => {
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p4', 'beach')");
    const { pins } = await get('/api/photos?geo=1&q=beach');
    expect(pins.map((p) => p.id)).toEqual(['p4']); // p3 is a beach photo too, but has no location
  });

  it('a tapped pin fetches its photos in full', async () => {
    db.raw.exec("INSERT INTO photo_people (photo_id, person_id) VALUES ('p4', 1)");
    const { photos } = await get('/api/photos?ids=p4,p29,gone');
    expect(photos.map((p) => p.id)).toEqual(['p29', 'p4']);
    expect(photos[1]).toMatchObject({ caption: 'Photo 4', people: [{ id: 1, name: 'Emma' }], r2_key: 'originals/p4.jpg' });
  });
});
