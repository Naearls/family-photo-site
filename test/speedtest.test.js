// The speed test page's timing requests (src/speedtest.js).
import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { speedRoutes, MAX_DOWN_MB } from '../src/speedtest.js';

const req = (path) => Object.assign(new Request(`https://x.test${path}`), { cf: undefined });
const bucket = (files) => ({ get: async (k) => (files[k] ? { arrayBuffer: async () => new TextEncoder().encode(files[k]).buffer } : null) });

describe('speed test', () => {
  it('answers a ping without touching the database', async () => {
    const env = { DB: { prepare: () => { throw new Error('no database here'); } } };
    const r = await (await speedRoutes(req('/api/speed/ping'), '/api/speed/ping', env, 7)).json();
    expect(r).toMatchObject({ ok: true, before: 7 });
  });

  it('times database reads and a small photo from storage', async () => {
    const db = memoryD1();
    db.raw.exec(`INSERT INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source) VALUES ('a', 'originals/a.jpg', 'thumbs/a.jpg', 'image/jpeg', '2024-01-01', 'exif')`);
    const env = { DB: db, PHOTOS: bucket({ 'thumbs/a.jpg': 'jpegbytes' }) };
    const d = await (await speedRoutes(req('/api/speed/db'), '/api/speed/db', env)).json();
    expect(d).toMatchObject({ waiting: 1 });
    expect(typeof d.first).toBe('number');
    const s = await (await speedRoutes(req('/api/speed/storage'), '/api/speed/storage', env)).json();
    expect(s).toMatchObject({ key: 'thumbs/a.jpg', bytes: 9 });
  });

  it('sends the asked-for number of megabytes, at most the limit', async () => {
    const r = await speedRoutes(req('/api/speed/down?mb=2'), '/api/speed/down', {});
    expect((await r.arrayBuffer()).byteLength).toBe(2 * 1024 * 1024);
    const big = await speedRoutes(req('/api/speed/down?mb=999'), '/api/speed/down', {});
    expect(big.headers.get('Content-Length')).toBe(String(MAX_DOWN_MB * 1024 * 1024));
  });

  it('is behind the login like the rest of the site', async () => {
    const { default: w } = await import('../src/index.js');
    const env = { DB: memoryD1(), FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', ASSETS: { fetch: async () => new Response('') } };
    for (const p of ['/api/speed/ping', '/api/speed/down?mb=1']) {
      expect((await w.fetch(new Request(`https://x.test${p}`), env, {})).status).toBe(401);
    }
  });
});
