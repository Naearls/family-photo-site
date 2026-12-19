// Small grid copies ("tiles", public/tiles.js): stored beside the thumbnail, made by browsers, and handed
// out as the thumbnail until they exist.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker, { media } from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';
import { tileKey } from '../src/tiles.js';
import { tileUrl } from '../public/tiles.js';

let env, db, stored, seen;

const object = (key, body) => ({ key, body, size: body.length, httpEtag: `"${key}"`, writeHttpMetadata: (h) => h.set('Content-Type', 'image/jpeg') });

beforeEach(() => {
  seen = [];
  db = memoryD1();
  const prepare = db.prepare;
  db.prepare = (sql) => { seen.push(sql); return prepare(sql); };
  const add = db.raw.prepare(`INSERT INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source)
    VALUES (?, ?, ?, 'image/jpeg', ?, 'exif')`);
  for (let i = 0; i < 30; i++) add.run(`p${i}`, `originals/p${i}.jpg`, i % 5 ? `thumbs/2024/p${i}.jpg` : null, `2024-01-${String(i + 1).padStart(2, '0')}T10:00:00`);
  stored = new Map([['thumbs/2024/p1.jpg', 'big'], ['thumbs/2024/p2.jpg', 'big2']]);
  env = {
    DB: db, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a',
    PHOTOS: {
      get: async (key) => (stored.has(key) ? object(key, stored.get(key)) : null),
      put: async (key, bytes) => { stored.set(key, new TextDecoder().decode(bytes)); },
    },
  };
});

async function call(path, init = {}) {
  const cookie = (await makeSessionCookie(env, 'family')).split(';')[0];
  return worker.fetch(new Request(`https://x.test${path}`, { ...init, headers: { Cookie: cookie } }), env, {});
}

describe('grid tiles', () => {
  it('live beside the thumbnail', () => {
    expect(tileKey('thumbs/2024/p1.jpg')).toBe('tiles/2024/p1.jpg');
    expect(tileKey(null)).toBeNull();
    expect(tileUrl({ thumb_key: 'thumbs/2024/p1.jpg' })).toBe('/media/tiles/2024/p1.jpg');
    expect(tileUrl({ thumb_key: null })).toBeNull();
  });

  it('hand out the thumbnail, briefly cached, until the tile is made', async () => {
    let res = await media('tiles/2024/p1.jpg', env);
    expect(await res.text()).toBe('big');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=600');
    stored.set('tiles/2024/p1.jpg', 'small');
    res = await media('tiles/2024/p1.jpg', env);
    expect(await res.text()).toBe('small');
    expect(res.headers.get('Cache-Control')).toMatch(/immutable/);
    expect((await media('tiles/2024/nothing.jpg', env)).status).toBe(404);
  });

  it('any family browser can list the photos still to do and save tiles', async () => {
    let { photos } = await (await call('/api/admin/tiles?limit=3')).json();
    expect(photos.map((p) => [p.id, p.thumb_key])).toEqual([['p29', 'thumbs/2024/p29.jpg'], ['p28', 'thumbs/2024/p28.jpg'], ['p27', 'thumbs/2024/p27.jpg']]);
    const res = await call('/api/admin/photos/p29/tile', { method: 'PUT', body: 'tile!' });
    expect(res.status).toBe(200);
    expect(stored.get('tiles/2024/p29.jpg')).toBe('tile!');
    ({ photos } = await (await call('/api/admin/tiles?limit=1')).json());
    expect(photos[0].id).toBe('p28');
    // No thumbnail yet, so nowhere to put a tile.
    expect((await call('/api/admin/photos/p25/tile', { method: 'PUT', body: 'x' })).status).toBe(409);
  });

  it('a new thumbnail puts the tile back on the list', async () => {
    await call('/api/admin/photos/p29/tile', { method: 'PUT', body: 'tile!' });
    await call('/api/admin/photos/p29/thumb', { method: 'PUT', body: 'new thumb' });
    const { photos } = await (await call('/api/admin/tiles?limit=1')).json();
    expect(photos[0].id).toBe('p29');
  });

  it('the to-do list reads only the photos still to do', async () => {
    await call('/api/admin/tiles?limit=20');
    const sql = seen.find((q) => /photos_tile_todo/.test(q));
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(20).map((r) => r.detail);
    expect(plan.join('\n')).toMatch(/USING INDEX photos_tile_todo/);
  });
});
