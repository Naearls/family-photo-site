// Changing passwords from the admin page (src/passwords.js) instead of the Cloudflare dashboard.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { withSettings } from '../src/settings.js';
import { makeSessionCookie } from '../src/auth.js';

let db, env;
beforeEach(() => {
  db = memoryD1();
  env = { DB: db, FAMILY_PASSWORD: 'family-old', ADMIN_PASSWORD: 'admin-old', ASSETS: { fetch: async () => new Response('asset') } };
});

const cookieFor = async (role) => (await makeSessionCookie(await withSettings(env), role)).split(';')[0];
async function call(cookie, method, path, body) {
  const res = await worker.fetch(new Request(`https://smith.example${path}`, {
    method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}
async function login(password) {
  const form = new FormData(); form.set('password', password);
  const res = await worker.fetch(new Request('https://smith.example/login', { method: 'POST', body: form }), env, {});
  return res.headers.get('Location')?.includes('wrong') ? null : (res.headers.get('Set-Cookie') || '').match(/fp_session=([^.]+)/)?.[1];
}

describe('passwords', () => {
  it('starts with the Cloudflare secrets', async () => {
    const admin = await cookieFor('admin');
    expect((await call(admin, 'GET', '/api/admin/passwords')).body.sources).toEqual({ family: 'cloudflare', admin: 'cloudflare', demo: null });
    expect(await login('family-old')).toBe('family');
  });

  it('changes the family password, signing out only family logins', async () => {
    const admin = await cookieFor('admin');
    const family = await cookieFor('family');
    expect((await call(admin, 'PUT', '/api/admin/passwords', { role: 'family', password: 'blue-pancake' })).status).toBe(200);
    expect(await login('family-old')).toBeNull();
    expect(await login('blue-pancake')).toBe('family');
    expect((await call(family, 'GET', '/api/photos')).status).toBe(401);
    expect((await call(admin, 'GET', '/api/admin/passwords')).body.sources.family).toBe('site');
    expect((await call(await cookieFor('family'), 'GET', '/api/photos')).status).toBe(200);
  });

  it('refuses short passwords and one that is already another role’s', async () => {
    const admin = await cookieFor('admin');
    expect((await call(admin, 'PUT', '/api/admin/passwords', { role: 'family', password: 'abc' })).status).toBe(400);
    expect((await call(admin, 'PUT', '/api/admin/passwords', { role: 'family', password: 'admin-old' })).body.error).toMatch(/admin password/);
  });

  it('is admin only', async () => {
    expect((await call(await cookieFor('family'), 'PUT', '/api/admin/passwords', { role: 'family', password: 'mine-now' })).status).toBe(403);
  });

  it('lets a new ADMIN_PASSWORD set in Cloudflare win, for a forgotten password', async () => {
    await call(await cookieFor('admin'), 'PUT', '/api/admin/passwords', { role: 'admin', password: 'forgotten-one' });
    expect(await login('admin-old')).toBeNull();
    expect(await login('forgotten-one')).toBe('admin');
    env.ADMIN_PASSWORD = 'reset-in-cloudflare';
    expect(await login('forgotten-one')).toBeNull();
    expect(await login('reset-in-cloudflare')).toBe('admin');
  });

  it('turns the demo password on and off', async () => {
    const admin = await cookieFor('admin');
    await call(admin, 'PUT', '/api/admin/passwords', { role: 'demo', password: 'try-it-out' });
    expect((await call(admin, 'GET', '/api/admin/passwords')).body.sources.demo).toBe('site');
    await call(admin, 'DELETE', '/api/admin/passwords', { role: 'demo' });
    expect((await call(admin, 'GET', '/api/admin/passwords')).body.sources.demo).toBeNull();
    expect((await call(admin, 'DELETE', '/api/admin/passwords', { role: 'family' })).status).toBe(400);
  });
});

describe('in the demo', () => {
  it('testers can’t change the real passwords or open Getting started', async () => {
    Object.assign(env, { DEMO_PASSWORD: 'try-it', DEMO_DB: memoryD1(), DEMO_PHOTOS: { get: async () => null, put: async () => {}, list: async () => ({ objects: [] }) } });
    const demo = await cookieFor('demo');
    expect((await call(demo, 'PUT', '/api/admin/passwords', { role: 'family', password: 'hijacked' })).status).toBe(403);
    expect((await call(demo, 'GET', '/api/admin/setup')).status).toBe(403);
    expect(await login('family-old')).toBe('family');
  });
});
