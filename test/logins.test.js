// More logins (Admin › Passwords): named family or admin passwords (src/passwords.js loginRoutes).
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { withSettings } from '../src/settings.js';
import { makeSessionCookie } from '../src/auth.js';

let env;
beforeEach(() => {
  env = { DB: memoryD1(), FAMILY_PASSWORD: 'family-main', ADMIN_PASSWORD: 'admin-main', ASSETS: { fetch: async () => new Response('asset') } };
});

const cookieFor = async (role) => (await makeSessionCookie(await withSettings(env), role)).split(';')[0];
async function call(cookie, method, path, body) {
  const res = await worker.fetch(new Request(`https://smith.example${path}`, {
    method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function login(password) {
  const form = new FormData(); form.set('password', password);
  const res = await worker.fetch(new Request('https://smith.example/login', { method: 'POST', body: form }), env, {});
  if (res.headers.get('Location')?.includes('wrong')) return null;
  return (res.headers.get('Set-Cookie') || '').match(/fp_session=[^;]+/)[0];
}
const me = async (cookie) => (await call(cookie, 'GET', '/api/me'));

describe('more logins', () => {
  it('adds a family login that works like the family password', async () => {
    const admin = await cookieFor('admin');
    const add = await call(admin, 'POST', '/api/admin/logins', { name: 'Grandma and Grandpa', password: 'porch-swing', role: 'family' });
    expect(add.status).toBe(200);
    expect(add.body.login).toMatchObject({ name: 'Grandma and Grandpa', role: 'family' });
    expect(add.body.login.hash).toBeUndefined();
    const cookie = await login('porch-swing');
    expect(cookie).toMatch(/^fp_session=L1\./);
    expect((await me(cookie)).body.role).toBe('family');
    expect((await call(cookie, 'GET', '/api/admin/logins')).status).toBe(403);
    expect(await login('family-main')).toBeTruthy();
  });

  it('adds an admin login that can open admin pages and add logins, under its own name', async () => {
    const admin = await cookieFor('admin');
    await call(admin, 'POST', '/api/admin/logins', { name: 'Sarah', password: 'sarah-admin', role: 'admin' });
    const sarah = await login('sarah-admin');
    expect((await me(sarah)).body).toMatchObject({ role: 'admin', adminName: 'Sarah' });
    expect((await call(sarah, 'POST', '/api/admin/logins', { name: 'Cousins', password: 'cousins-1' })).status).toBe(200);
    expect((await call(sarah, 'GET', '/api/admin/logins')).body.logins.map((l) => l.name)).toEqual(['Sarah', 'Cousins']);
    // …but not the main passwords, which only Cloudflare changes.
    expect((await call(sarah, 'PUT', '/api/admin/passwords', { role: 'admin', password: 'taken-over' })).status).toBe(403);
  });

  it('changes level without signing out, and a new password or removing signs that login out only', async () => {
    const admin = await cookieFor('admin');
    await call(admin, 'POST', '/api/admin/logins', { name: 'Aunt Jo', password: 'jo-family', role: 'family' });
    await call(admin, 'POST', '/api/admin/logins', { name: 'Cousins', password: 'cousins-1' });
    const jo = await login('jo-family');
    const cousins = await login('cousins-1');
    expect((await call(admin, 'PATCH', '/api/admin/logins/1', { role: 'admin' })).status).toBe(200);
    expect((await me(jo)).body.role).toBe('admin');
    await call(admin, 'PATCH', '/api/admin/logins/1', { password: 'jo-new-one' });
    expect((await me(jo)).status).toBe(401);
    expect(await login('jo-family')).toBeNull();
    expect((await me(await login('jo-new-one'))).body.role).toBe('admin');
    expect((await me(cousins)).body.role).toBe('family');
    expect((await call(admin, 'DELETE', '/api/admin/logins/2')).status).toBe(200);
    expect((await me(cousins)).status).toBe(401);
    expect(await login('cousins-1')).toBeNull();
    expect((await me(admin)).body.role).toBe('admin');
  });

  it('refuses passwords already in use, short ones, duplicate names and blank names', async () => {
    const admin = await cookieFor('admin');
    await call(admin, 'POST', '/api/admin/logins', { name: 'Sarah', password: 'sarah-pass' });
    expect((await call(admin, 'POST', '/api/admin/logins', { name: 'Bob', password: 'family-main' })).body.error).toMatch(/family password/);
    expect((await call(admin, 'POST', '/api/admin/logins', { name: 'Bob', password: 'sarah-pass' })).body.error).toMatch(/Sarah’s password/);
    expect((await call(admin, 'POST', '/api/admin/logins', { name: 'Bob', password: 'abc' })).status).toBe(400);
    expect((await call(admin, 'POST', '/api/admin/logins', { name: 'sarah', password: 'other-pass' })).status).toBe(400);
    expect((await call(admin, 'POST', '/api/admin/logins', { name: '  ', password: 'other-pass' })).status).toBe(400);
    expect((await call(admin, 'POST', '/api/admin/logins', { name: 'Bob', password: 'other-pass', role: 'boss' })).status).toBe(400);
    // The demo password can't take a login's password either.
    expect((await call(admin, 'PUT', '/api/admin/passwords', { role: 'demo', password: 'sarah-pass' })).body.error).toMatch(/Sarah’s password/);
  });

  it('is admin only and off in the demo', async () => {
    expect((await call(await cookieFor('family'), 'POST', '/api/admin/logins', { name: 'Me', password: 'mine-now', role: 'admin' })).status).toBe(403);
    Object.assign(env, { DEMO_PASSWORD: 'try-it', DEMO_DB: memoryD1(), DEMO_PHOTOS: { get: async () => null, put: async () => {}, list: async () => ({ objects: [] }) } });
    expect((await call(await cookieFor('demo'), 'POST', '/api/admin/logins', { name: 'Me', password: 'mine-now', role: 'admin' })).status).toBe(403);
  });
});
