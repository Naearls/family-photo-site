// The phone app: installable manifest with Android sharing, and upload links for the iPhone share button.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { withSettings } from '../src/settings.js';
import { makeSessionCookie } from '../src/auth.js';
import { batchFor, BATCH_MINUTES } from '../src/phone-app.js';

let db, env, stored;
beforeEach(() => {
  db = memoryD1();
  stored = new Map();
  env = {
    DB: db, FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', SITE_NAME: 'Smith Photos',
    ASSETS: { fetch: async () => new Response('asset') },
    PHOTOS: { put: async (key, bytes) => { stored.set(key, bytes); } },
  };
});

const site = 'https://smith.example';
async function call(role, method, path, body, headers = {}) {
  const h = { ...headers };
  if (role) h.Cookie = (await makeSessionCookie(await withSettings(env), role)).split(';')[0];
  if (body && !(body instanceof FormData) && !(body instanceof Uint8Array)) { h['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  const res = await worker.fetch(new Request(`${site}${path}`, { method, headers: h, body, redirect: 'manual' }), env, {});
  return { status: res.status, location: res.headers.get('Location'), type: res.headers.get('Content-Type'), body: await res.json().catch(() => null) };
}

// A tiny valid JPEG-looking file is enough: the site keeps whatever is sent.
const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...crypto.getRandomValues(new Uint8Array(64)), 0xff, 0xd9]);
const form = (bytes, name = 'IMG_0001.JPG', type = 'image/jpeg') => {
  const f = new FormData();
  f.append('file', new File([bytes], name, { type }));
  return f;
};

describe('manifest', () => {
  it('is readable without logging in, with the site name, icons and the Android share target', async () => {
    const r = await call(null, 'GET', '/manifest.webmanifest');
    expect(r.status).toBe(200);
    expect(r.type).toContain('application/manifest+json');
    expect(r.body.name).toBe('Smith Photos');
    expect(r.body.short_name).toBe('Smith Photos');
    expect(r.body.display).toBe('standalone');
    expect(r.body.icons.map((i) => i.sizes)).toContain('512x512');
    expect(r.body.share_target).toMatchObject({ action: '/share-target', method: 'POST', enctype: 'multipart/form-data' });
  });

  it('sends a share that missed the app helper to the Upload page with a note', async () => {
    const r = await call(null, 'POST', '/share-target', form(jpeg()));
    expect(r.status).toBe(303);
    expect(r.location).toBe(`${site}/upload?shared=none`);
  });

  it('comes back to Upload after logging in, when photos were shared before logging in', async () => {
    expect((await call(null, 'GET', '/upload')).location).toBe(`${site}/login?next=upload`);
    const f = new FormData(); f.append('password', 'f'); f.append('next', 'upload');
    const r = await call(null, 'POST', '/login', f);
    expect(r.location).toBe('/upload');
  });
});

describe('upload links for the iPhone share button', () => {
  it('adds a photo with the link and no password, from that person, and says when it is already there', async () => {
    const made = await call('family', 'POST', '/api/phone-keys', { name: '  Grandma  ' });
    expect(made.body.link).toMatch(/^https:\/\/smith\.example\/api\/phone-upload\/[\w-]{32}$/);
    const path = new URL(made.body.link).pathname;
    const bytes = jpeg();
    const r = await call(null, 'POST', path, form(bytes));
    expect(r.status).toBe(200);
    expect(r.body.message).toBe('Added to the family photos');
    const photo = await db.prepare('SELECT sender, batch_id FROM photos WHERE id = ?').bind(r.body.id).first();
    expect(photo.sender).toBe('Grandma');
    expect(stored.size).toBe(1);

    const again = await call(null, 'POST', path, form(bytes));
    expect(again.body).toMatchObject({ ok: true, duplicate: true });
    // The second photo of the same share goes in the same Review batch.
    const second = await call(null, 'POST', path, form(jpeg(), 'IMG_0002.HEIC', 'image/heic'));
    const p2 = await db.prepare('SELECT batch_id FROM photos WHERE id = ?').bind(second.body.id).first();
    expect(p2.batch_id).toBe(photo.batch_id);

    const list = await call('family', 'GET', '/api/phone-keys');
    expect(list.body.keys).toEqual([expect.objectContaining({ name: 'Grandma', uploads: 2 })]);
    // Only a hash of the link is kept.
    expect(JSON.stringify(db.raw.prepare('SELECT * FROM phone_keys').all())).not.toContain(path.split('/').pop());
  });

  it('takes the file as the whole request body too', async () => {
    const { body } = await call('family', 'POST', '/api/phone-keys', { name: 'Ann' });
    const r = await call(null, 'POST', `${new URL(body.link).pathname}?name=x.jpg`, jpeg(), { 'Content-Type': 'image/jpeg' });
    expect(r.body.ok).toBe(true);
  });

  it('refuses a wrong or turned-off link, and anything that is not a photo, video or PDF', async () => {
    const { body } = await call('family', 'POST', '/api/phone-keys', { name: 'Ann' });
    const path = new URL(body.link).pathname;
    expect((await call(null, 'POST', path, form(new Uint8Array([1, 2, 3]), 'notes.txt', 'text/plain'))).status).toBe(400);
    expect((await call(null, 'POST', '/api/phone-upload/' + 'x'.repeat(32), form(jpeg()))).status).toBe(403);
    expect((await call('family', 'DELETE', `/api/phone-keys/${body.id}`)).status).toBe(200);
    expect((await call(null, 'POST', path, form(jpeg()))).status).toBe(403);
    expect((await call('family', 'GET', '/api/phone-keys')).body.keys).toEqual([]);
  });

  it('needs a name, and a login to make or list links', async () => {
    expect((await call('family', 'POST', '/api/phone-keys', { name: ' ' })).status).toBe(400);
    expect((await call(null, 'GET', '/api/phone-keys')).status).toBe(401);
  });
});

describe('batchFor', () => {
  it('keeps one batch for photos shared close together, and starts a new one later', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    const recent = { last_batch: 'phone-a', last_used_at: '2026-12-12T11:50:00Z' };
    expect(batchFor(recent, now)).toBe('phone-a');
    const old = { last_batch: 'phone-a', last_used_at: new Date(now - (BATCH_MINUTES + 1) * 60_000).toISOString() };
    expect(batchFor(old, now)).not.toBe('phone-a');
    expect(batchFor(null, now)).toMatch(/^phone-/);
  });
});

describe('sending shared photos on', () => {
  it('says which photo each already-uploaded file is, so the Upload page can make a link for them', async () => {
    const { body } = await call('family', 'POST', '/api/phone-keys', { name: 'Ann' });
    const added = await call(null, 'POST', new URL(body.link).pathname, form(jpeg()));
    const { hash } = await db.prepare('SELECT hash FROM photos WHERE id = ?').bind(added.body.id).first();
    const r = await call('family', 'POST', '/api/upload/check', { hashes: [hash] });
    expect(r.body.ids).toEqual({ [hash]: added.body.id });
    const share = await call('family', 'POST', '/api/shares', { kind: 'list', photoIds: [added.body.id], days: 30, name: 'Ann' });
    expect(share.body.share.url).toMatch(/\/s\//);
  });
});
