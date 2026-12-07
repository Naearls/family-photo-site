// Site settings for a new family's copy (src/settings.js) and the Getting started page (src/setup.js).
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { withSettings, learnSiteUrl, noteEmail, loadSettings } from '../src/settings.js';
import { makeSessionCookie } from '../src/auth.js';

let db, env;
const saved = async () => loadSettings(db, { fresh: true });

beforeEach(() => {
  db = memoryD1();
  env = { DB: db, FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', ASSETS: { fetch: async (req) => new Response(`asset ${new URL(req.url).pathname}`) } };
});

async function call(role, method, path, body, host = 'smith.example') {
  const full = await withSettings(env);
  const cookie = (await makeSessionCookie(full, role)).split(';')[0];
  const res = await worker.fetch(new Request(`https://${host}${path}`, {
    method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe('site settings', () => {
  it('makes a login secret once and keeps it', async () => {
    const a = await withSettings(env);
    const b = await withSettings(env);
    expect(a.SESSION_SECRET).toMatch(/^[A-Za-z0-9+/=]{40,}$/);
    expect(b.SESSION_SECRET).toBe(a.SESSION_SECRET);
    expect((await saved()).session_secret).toBe(a.SESSION_SECRET);
  });

  it('uses a SESSION_SECRET secret when one is set', async () => {
    expect((await withSettings({ ...env, SESSION_SECRET: 'mine' })).SESSION_SECRET).toBe('mine');
    expect((await saved()).session_secret).toBeUndefined();
  });

  it('prefers names saved on Getting started over variables, with plain defaults', async () => {
    expect((await withSettings(env)).SITE_NAME).toBe('Family Photos');
    expect((await withSettings(env)).ADMIN_NAME).toBe('Admin');
    expect((await withSettings({ ...env, SITE_NAME: 'Old name' })).SITE_NAME).toBe('Old name');
    await call('admin', 'PUT', '/api/admin/setup', { site_name: '  The Smith   Photos ', admin_name: 'Sam' });
    const s = await withSettings({ ...env, SITE_NAME: 'Old name' });
    expect(s.SITE_NAME).toBe('The Smith Photos');
    expect(s.ADMIN_NAME).toBe('Sam');
  });

  it('learns its address from the first visit on its own domain, moving on from workers.dev', async () => {
    await learnSiteUrl(env, new URL('http://localhost:8787/'));
    expect((await saved()).site_url).toBeUndefined();
    await learnSiteUrl(env, new URL('https://smith-photos.sam.workers.dev/admin'));
    expect((await saved()).site_url).toBe('https://smith-photos.sam.workers.dev');
    await learnSiteUrl(env, new URL('https://smithfamilyphotos.com/'));
    expect((await saved()).site_url).toBe('https://smithfamilyphotos.com');
    await learnSiteUrl(env, new URL('https://smith-photos.sam.workers.dev/'));
    expect((await saved()).site_url).toBe('https://smithfamilyphotos.com');
    expect((await withSettings(env)).SITE_URL).toBe('https://smithfamilyphotos.com');
  });

  it('leaves the address alone when SITE_URL is set, and SITE_URL wins', async () => {
    await learnSiteUrl({ ...env, SITE_URL: 'https://set.example' }, new URL('https://other.example/'));
    expect((await saved()).site_url).toBeUndefined();
    await learnSiteUrl(env, new URL('https://learned.example/'));
    expect((await withSettings({ ...env, SITE_URL: 'https://set.example' })).SITE_URL).toBe('https://set.example');
  });

  it('learns the photo address from email, and sends from that domain', async () => {
    await noteEmail(db, { to: 'Photos@SmithFamilyPhotos.com', from: 'grandma@example.com', allowed: false });
    const s = await withSettings(env);
    expect(s.MAIL_DOMAIN).toBe('smithfamilyphotos.com');
    expect(s.SITE_URL).toBe('https://smithfamilyphotos.com'); // until a visit says otherwise
    expect(JSON.parse((await saved()).last_turned_away).from).toBe('grandma@example.com');
  });
});

describe('Getting started page', () => {
  it('is admin only', async () => {
    expect((await call('family', 'GET', '/api/admin/setup')).status).toBe(403);
    expect((await call('family', 'PUT', '/api/admin/setup', { site_name: 'x' })).status).toBe(403);
  });

  it('ticks steps off from what the site can see', async () => {
    let { body } = await call('admin', 'GET', '/api/admin/setup', null, 'smith-photos.sam.workers.dev');
    expect(body.done).toBe(0);
    expect(body.total).toBe(6);
    expect(body.steps.domain.currentHost).toBe('smith-photos.sam.workers.dev');

    await call('admin', 'PUT', '/api/admin/setup', { site_name: 'Smith Photos', admin_name: 'Sam' });
    await noteEmail(db, { to: 'photos@smithfamilyphotos.com', from: 'grandma@example.com', allowed: false });
    db.raw.exec(`INSERT INTO people (name, descriptors) VALUES ('Emma', '[[1,2]]'), ('Rex', '[]');
      INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('a', 'originals/a.jpg', 'image/jpeg', '2024-01-01T00:00:00', 'exif');`);
    ({ body } = await call('admin', 'GET', '/api/admin/setup'));
    expect(body.steps.names.done).toBe(true);
    expect(body.steps.domain.done).toBe(true);
    expect(body.steps.email).toMatchObject({ done: true, address: 'photos@smithfamilyphotos.com' });
    expect(body.steps.senders).toMatchObject({ done: false, turnedAway: { from: 'grandma@example.com' } });
    expect(body.steps.people).toMatchObject({ done: true, count: 2, withFaces: 1 });
    expect(body.done).toBe(5);

    await call('admin', 'POST', '/api/admin/senders', { email: 'grandma@example.com', name: 'Grandma' });
    ({ body } = await call('admin', 'GET', '/api/admin/setup'));
    expect(body.steps.senders).toMatchObject({ done: true, count: 1, turnedAway: null });
    expect(body.done).toBe(6);
  });

  it('refuses empty names', async () => {
    expect((await call('admin', 'PUT', '/api/admin/setup', { site_name: '   ' })).status).toBe(400);
  });
});

describe('email', () => {
  it('notes the photo address even when the sender is turned away', async () => {
    const rejected = [];
    await worker.email({
      from: 'Stranger <stranger@example.com>', to: 'photos@smithfamilyphotos.com',
      raw: new ReadableStream(), headers: new Headers(), setReject: (r) => rejected.push(r),
    }, env, { waitUntil() {} });
    expect(rejected).toHaveLength(1);
    expect((await saved()).photo_address).toBe('photos@smithfamilyphotos.com');
  });
});
