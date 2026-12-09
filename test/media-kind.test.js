// The timeline's "Show: All / Photos / Videos / PDFs" filter: only that kind of file, read from its own
// index (migrations/0034_media_kind.sql), combined with a search, and offered only for kinds the site has.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';
import { mediaKindSql } from '../src/media-kind.js';

let env, db, seen;
const TYPES = { 0: 'video/mp4', 1: 'video/quicktime', 2: 'application/pdf', 3: 'image/heic' };

beforeEach(() => {
  seen = [];
  db = memoryD1();
  const prepare = db.prepare;
  db.prepare = (sql) => { seen.push(sql); return prepare(sql); };
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed)
    VALUES (?, ?, ?, ?, 'exif', 1)`);
  for (let i = 0; i < 20; i++) {
    add.run(`p${i}`, `originals/p${i}`, TYPES[i % 5] || 'image/jpeg', `2024-01-${String(i + 1).padStart(2, '0')}T10:00:00`);
  }
  db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p5', 'beach'), ('p10', 'beach'), ('p4', 'beach')");
  env = { DB: db, PHOTOS: { get: async () => null }, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a' };
});

async function get(path) {
  const cookie = (await makeSessionCookie(env, 'family')).split(';')[0];
  const res = await worker.fetch(new Request(`https://x.test${path}`, { headers: { Cookie: cookie } }), env, {});
  return res.json();
}
const ids = async (path) => (await get(path)).photos.map((p) => p.id);

describe('Show: photos, videos or PDFs', () => {
  it('shows only that kind, newest first', async () => {
    expect(await ids('/api/photos?type=video')).toEqual(['p16', 'p15', 'p11', 'p10', 'p6', 'p5', 'p1', 'p0']);
    expect(await ids('/api/photos?type=pdf')).toEqual(['p17', 'p12', 'p7', 'p2']);
    // HEIC and JPEG are both photos.
    expect(await ids('/api/photos?type=photo')).toEqual(['p19', 'p18', 'p14', 'p13', 'p9', 'p8', 'p4', 'p3']);
    expect(await ids('/api/photos')).toHaveLength(20);
    expect(await ids('/api/photos?type=nonsense')).toHaveLength(20);
  });

  it('combines with a search', async () => {
    expect(await ids('/api/photos?q=beach&type=video')).toEqual(['p10', 'p5']);
    expect(await ids('/api/photos?q=beach&type=photo')).toEqual(['p4']);
    expect(await ids('/api/photos?q=beach&type=pdf')).toEqual([]);
  });

  it('reads the files of that kind from their own index, not every photo', async () => {
    await get('/api/photos?type=pdf');
    const sql = seen.find((q) => /p\.caption/.test(q));
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('pdf', 51, 0).map((r) => r.detail);
    expect(plan.join('\n')).toMatch(/USING INDEX photos_media_kind/);
    expect(plan.filter((d) => /^SCAN p\b/.test(d))).toEqual([]);
    expect(plan.join('\n')).not.toMatch(/TEMP B-TREE FOR ORDER BY/);
  });

  it('the index and the query use the same expression', () => {
    const migration = readFileSync(new URL('../migrations/0034_media_kind.sql', import.meta.url), 'utf8');
    expect(migration).toContain(mediaKindSql('p').replaceAll('p.content_type', 'content_type'));
  });

  it('tells the page which kinds there are, with one index lookup each', async () => {
    expect((await get('/api/filters')).types).toEqual(['photo', 'video', 'pdf']);
    db.raw.exec("DELETE FROM photos WHERE content_type = 'application/pdf'");
    expect((await get('/api/filters')).types).toEqual(['photo', 'video']);
    const lookups = seen.filter((q) => /LIMIT 1$/.test(q) && /'pdf'/.test(q));
    expect(lookups.length).toBeGreaterThan(0);
    for (const sql of lookups) {
      const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('pdf').map((r) => r.detail);
      expect(plan.join('\n')).toMatch(/COVERING INDEX photos_media_kind/);
    }
  });
});
