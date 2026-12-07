import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { nearbyCount, nearSql, NEARBY_METERS } from '../src/nearby.js';

// Points a set distance north / east of a spot (at about 40° north, like most of the US).
const BASE = [40, -83];
const north = (m) => [BASE[0] + m / 111320, BASE[1]];
const east = (m) => [BASE[0], BASE[1] + m / (111320 * Math.cos((40 * Math.PI) / 180))];

async function setup(points) {
  const db = memoryD1();
  for (const [id, at] of Object.entries(points)) {
    db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon) VALUES (?, ?, 'image/jpeg', '2024-01-01T00:00:00', 'exif', ?, ?)")
      .run(id, `originals/${id}.jpg`, at?.[0] ?? null, at?.[1] ?? null);
  }
  return db;
}

describe('photos from the same location', () => {
  it('counts other photos within the radius, north/south and east/west alike', async () => {
    const db = await setup({ a: BASE, b: north(NEARBY_METERS - 20), c: east(NEARBY_METERS - 20), d: north(NEARBY_METERS + 40), e: east(NEARBY_METERS + 40), f: null });
    expect(await nearbyCount(db, 'a')).toBe(2);
    expect(await nearbyCount(db, 'f')).toBe(0); // no location
    expect(await nearbyCount(db, 'missing')).toBe(0);
  });

  it('is 0 when a photo is the only one taken there', async () => {
    const db = await setup({ a: BASE, b: north(5000) });
    expect(await nearbyCount(db, 'a')).toBe(0);
  });

  it('matches the photo itself in a search', async () => {
    const db = await setup({ a: BASE, b: east(100) });
    const { sql, args } = nearSql(...BASE);
    const ids = db.raw.prepare(`SELECT id FROM photos p WHERE ${sql} ORDER BY id`).all(...args).map((r) => r.id);
    expect(ids).toEqual(['a', 'b']);
  });
});
