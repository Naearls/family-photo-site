// API answers carry Server-Timing: database time and query count, and the Worker's whole time.
import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { withDbTiming, timingHeader, REAL } from '../src/db-timing.js';
import worker from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';

describe('database timing', () => {
  it('counts plain, bound and batched queries and still returns their answers', async () => {
    const db = memoryD1();
    const t = { queries: 0, ms: 0 };
    const env = withDbTiming({ DB: db, OTHER: 1 }, t);
    expect(env.OTHER).toBe(1);
    expect(env.DB[REAL]).toBe(db);
    expect((await env.DB.prepare('SELECT 1 AS n').first()).n).toBe(1);
    expect((await env.DB.prepare('SELECT ? AS n').bind(5).all()).results[0].n).toBe(5);
    await env.DB.batch([env.DB.prepare('SELECT 1'), env.DB.prepare('SELECT ?').bind(2)]);
    expect(t.queries).toBe(3);
    expect(timingHeader({ queries: 1, ms: 4 }, 9)).toBe('db;desc="1 query";dur=4, worker;dur=9');
  });

  it('is on API answers', async () => {
    const env = { DB: memoryD1(), PHOTOS: { get: async () => null }, SESSION_SECRET: 's', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a' };
    const cookie = (await makeSessionCookie(env, 'family')).split(';')[0];
    const res = await worker.fetch(new Request('https://x.test/api/photos', { headers: { Cookie: cookie } }), env, {});
    expect(res.headers.get('Server-Timing')).toMatch(/^db;desc="\d+ quer[^"]*";dur=\d+, worker;dur=\d+$/);
  });
});
