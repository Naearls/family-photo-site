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

  it('won’t change or remove the main family or admin password from the site', async () => {
    const admin = await cookieFor('admin');
    for (const role of ['family', 'admin']) {
      const put = await call(admin, 'PUT', '/api/admin/passwords', { role, password: 'blue-pancake' });
      expect(put.status).toBe(403);
      expect(put.body.error).toMatch(/Cloudflare/);
      expect((await call(admin, 'DELETE', '/api/admin/passwords', { role })).status).toBe(400);
    }
    expect(await login('blue-pancake')).toBeNull();
    expect(await login('family-old')).toBe('family');
    expect(await login('admin-old')).toBe('admin');
  });

  it('keeps a main password saved on the site by an older version until Cloudflare’s is set again', async () => {
    const { hashPassword } = await import('../src/passwords.js');
    const { saveSetting } = await import('../src/settings.js');
    const fp = async (v) => {
      const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fp-password:${v}`));
      return btoa(String.fromCharCode(...new Uint8Array(d))).slice(0, 16);
    };
    await saveSetting(db, 'admin_password', `${await hashPassword('saved-earlier')}:${await fp('admin-old')}`);
    expect(await login('admin-old')).toBeNull();
    expect(await login('saved-earlier')).toBe('admin');
    expect((await call(await cookieFor('admin'), 'GET', '/api/admin/passwords')).body.sources.admin).toBe('site');
    env.ADMIN_PASSWORD = 'reset-in-cloudflare';
    expect(await login('saved-earlier')).toBeNull();
    expect(await login('reset-in-cloudflare')).toBe('admin');
  });

  it('refuses a short demo password and one that is already a main password', async () => {
    const admin = await cookieFor('admin');
    expect((await call(admin, 'PUT', '/api/admin/passwords', { role: 'demo', password: 'abc' })).status).toBe(400);
    expect((await call(admin, 'PUT', '/api/admin/passwords', { role: 'demo', password: 'admin-old' })).body.error).toMatch(/admin password/);
  });

  it('is admin only', async () => {
    expect((await call(await cookieFor('family'), 'PUT', '/api/admin/passwords', { role: 'demo', password: 'mine-now' })).status).toBe(403);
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
