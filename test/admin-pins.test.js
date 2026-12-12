// The admin's pinned people are kept on the site so they're the same on every computer.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { withSettings } from '../src/settings.js';
import { makeSessionCookie } from '../src/auth.js';

let db, env;
beforeEach(() => {
  db = memoryD1();
  env = { DB: db, FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', ASSETS: { fetch: async () => new Response('asset') } };
});

async function call(role, method, path, body) {
  const full = await withSettings(env);
  const cookie = (await makeSessionCookie(full, role)).split(';')[0];
  const res = await worker.fetch(new Request(`https://smith.example${path}`, {
    method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe('admin pins on the site', () => {
  it('has none saved at first, then gives back what the admin saved', async () => {
    expect((await call('admin', 'GET', '/api/me')).body.pins).toBeNull();
    const put = await call('admin', 'PUT', '/api/admin/pins', { ids: [4, '2', 4, -1, 'x'] });
    expect(put.body.pins).toEqual([4, 2]);
    expect((await call('admin', 'GET', '/api/me')).body.pins).toEqual([4, 2]);
    await call('admin', 'PUT', '/api/admin/pins', { ids: [] });
    expect((await call('admin', 'GET', '/api/me')).body.pins).toEqual([]);
  });

  it('is admin only, and family logins get no pins', async () => {
    expect((await call('family', 'PUT', '/api/admin/pins', { ids: [1] })).status).toBe(403);
    expect((await call('family', 'GET', '/api/me')).body.pins).toBeUndefined();
  });
});

describe('usePins in the browser', () => {
  const store = new Map();
  beforeEach(() => {
    store.clear();
    globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    vi.resetModules();
  });

  it('takes the site’s pins for the admin and sends each change back', async () => {
    const fetch = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetch;
    store.set('fp_pinned_people', '[9]');
    const pins = await import('../public/pins.js');
    pins.usePins({ role: 'admin', pins: [1, 3] });
    expect([...pins.pinnedIds()]).toEqual([1, 3]);
    expect(fetch).not.toHaveBeenCalled();
    pins.togglePin(5);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ ids: [1, 3, 5] });
  });

  it('starts the site’s list from this device when none is saved, and leaves family pins on the device', async () => {
    const fetch = vi.fn(async () => new Response('{}'));
    globalThis.fetch = fetch;
    store.set('fp_pinned_people', '[2]');
    let pins = await import('../public/pins.js');
    pins.usePins({ role: 'family' });
    pins.togglePin(7);
    expect(fetch).not.toHaveBeenCalled();
    vi.resetModules();
    pins = await import('../public/pins.js');
    pins.usePins({ role: 'admin', pins: null });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ ids: [2, 7] });
  });
});
