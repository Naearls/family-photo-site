// The demo site: its own database and bucket, never the family's (src/demo.js).
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';
import { demoEnv, demoStep, demoStatus, resetDemo, nightlyDemoReset, MARKER_KEY } from '../src/demo.js';
import { demoPhotos, PEOPLE } from '../src/demo-seed.js';
import { schemaModule } from '../scripts/demo-schema.mjs';
import { findHome, km, MIN_ALBUM } from '../src/albums.js';

/** An empty D1 stand-in with exec(), which (like D1's) runs one statement per line. */
function blankD1() {
  const d1 = memoryD1();
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
    _exec: () => (/^\s*PRAGMA/i.test(sql) ? db.exec(sql) : db.prepare(sql).run(...args)),
  });
  return {
    ...d1, raw: db, prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { list.forEach((s) => s._exec()); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return list.map(() => ({ success: true }));
    },
    exec: async (sql) => { for (const line of sql.split('\n')) if (line.trim()) db.prepare(line).run(); return { count: 1 }; },
  };
}

/** An R2 bucket stand-in. */
function memoryR2(seed = {}) {
  const files = new Map(Object.entries(seed));
  return {
    files,
    put: async (key, body) => { files.set(key, body); },
    get: async (key) => (files.has(key) ? { body: files.get(key), writeHttpMetadata: () => {}, httpEtag: '"x"' } : null),
    head: async (key) => (files.has(key) ? { key } : null),
    delete: async (keys) => { for (const k of [].concat(keys)) files.delete(k); },
    list: async ({ prefix = '', limit = 1000, cursor } = {}) => {
      const all = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(cursor || 0);
      const objects = all.slice(start, start + limit).map((key) => ({ key }));
      const truncated = start + limit < all.length;
      return { objects, truncated, cursor: truncated ? String(start + limit) : undefined };
    },
  };
}

const okFetch = async () => new Response(new Uint8Array([0xff, 0xd8, 0xff]), { headers: { 'Content-Type': 'image/jpeg' } });

async function fillDemo(db, bucket, fetchFn = okFetch) {
  let s, n = 0;
  do { s = await demoStep(db, bucket, { fetchFn }); } while (!s.ready && ++n < 100);
  return s;
}

describe('demo seed', () => {
  it('has about 200 photos, each with a date, a place and two or three tags', () => {
    const photos = demoPhotos();
    expect(photos.length).toBeGreaterThanOrEqual(200);
    expect(new Set(photos.map((p) => p.pexelsId)).size).toBe(photos.length);
    for (const p of photos) {
      expect(p.tags.length, p.pexelsId).toBeGreaterThanOrEqual(2);
      expect(p.tags.length, p.pexelsId).toBeLessThanOrEqual(3);
      expect(p.taken_at).toMatch(/^20\d\d-\d\d-\d\dT\d\d:\d\d:00$/);
      expect(Number.isFinite(p.lat) && Number.isFinite(p.lon)).toBe(true);
    }
  });

  it('groups photos in themes big enough for albums, with trips far from home', () => {
    const photos = demoPhotos();
    const count = (tag) => photos.filter((p) => p.tags.includes(tag)).length;
    for (const tag of ['christmas', 'birthday', 'halloween', 'thanksgiving', 'easter', 'beach', 'camping', 'hiking', 'snow', 'soccer', 'dog', 'first day of school']) {
      expect(count(tag), tag).toBeGreaterThanOrEqual(MIN_ALBUM);
    }
    const home = findHome(photos.map((p) => ({ day: p.taken_at.slice(0, 10), lat: p.lat, lon: p.lon })));
    expect(km(home, { lat: 40.04, lon: -83.02 })).toBeLessThan(5); // Columbus
    expect(photos.filter((p) => km(home, p) > 100).length).toBeGreaterThan(30); // beach, Smokies, Rockies
  });

  it('only names people of the made-up family', () => {
    const names = new Set(PEOPLE.map((p) => p.name));
    for (const p of demoPhotos()) for (const n of p.people) expect(names.has(n)).toBe(true);
  });
});

describe('demo database', () => {
  it('builds the schema from every migration (src/demo-schema.js is up to date)', () => {
    expect(readFileSync(new URL('../src/demo-schema.js', import.meta.url), 'utf8')).toBe(schemaModule());
  });

  it('fills an empty database and bucket with the made-up family', async () => {
    const db = blankD1(), bucket = memoryR2();
    const s = await fillDemo(db, bucket);
    const total = demoPhotos().length;
    expect(s).toMatchObject({ ready: true, done: total, total, failed: 0 });
    const q = (sql) => db.raw.prepare(sql).all();
    expect(q('SELECT COUNT(*) AS n FROM photos')[0].n).toBe(total);
    expect(q("SELECT COUNT(*) AS n FROM tags WHERE tag = 'christmas'")[0].n).toBeGreaterThan(10);
    expect(q("SELECT COUNT(*) AS n FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pe.name = 'Lily'")[0].n).toBeGreaterThan(50);
    expect(q('SELECT COUNT(*) AS n FROM comments')[0].n).toBeGreaterThan(5);
    expect(q('SELECT COUNT(*) AS n FROM senders')[0].n).toBe(4);
    expect(bucket.files.has(MARKER_KEY)).toBe(true);
    expect(bucket.files.has(demoPhotos()[0].r2_key) && bucket.files.has(demoPhotos()[0].thumb_key)).toBe(true);
  });

  it('downloads only a few photos per step, and skips ones that fail', async () => {
    const db = blankD1(), bucket = memoryR2();
    let calls = 0;
    const flaky = async (url) => { calls++; return url.includes('/4005590/') ? new Response('gone', { status: 404 }) : okFetch(); };
    const first = await demoStep(db, bucket, { fetchFn: flaky });
    expect(calls).toBeLessThanOrEqual(16);
    expect(first.ready).toBe(false);
    const s = await fillDemo(db, bucket, flaky);
    expect(s).toMatchObject({ ready: true, failed: 1 });
    expect(db.raw.prepare("SELECT 1 FROM photos WHERE id = 'demo-4005590'").get()).toBeUndefined();
  });

  it('starts over: undoes changes and uploads, keeps the stock photos without downloading again', async () => {
    const db = blankD1(), bucket = memoryR2();
    await fillDemo(db, bucket);
    db.raw.exec("DELETE FROM photos WHERE id = 'demo-11517554'; INSERT INTO people (name) VALUES ('Visitor');");
    await bucket.put('originals/2026/uploaded.jpg', 'x');
    await resetDemo(db, bucket);
    let calls = 0;
    const s = await fillDemo(db, bucket, async () => { calls++; return okFetch(); });
    expect(s.ready).toBe(true);
    expect(calls).toBe(0);
    expect(db.raw.prepare("SELECT 1 AS x FROM photos WHERE id = 'demo-11517554'").get()).toEqual({ x: 1 });
    expect(db.raw.prepare("SELECT 1 FROM people WHERE name = 'Visitor'").get()).toBeUndefined();
    expect(bucket.files.has('originals/2026/uploaded.jpg')).toBe(false);
  });

  it('refuses to touch the family database or bucket', async () => {
    const family = memoryD1(); // has the real migrations and no demo marker
    family.raw.exec("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('x', 'originals/2024/x.jpg', 'image/jpeg', '2024-01-01T00:00:00', 'exif')");
    await expect(resetDemo(family, memoryR2())).rejects.toThrow(/isn’t the demo’s own database/);
    expect(family.raw.prepare('SELECT COUNT(*) AS n FROM photos').get().n).toBe(1);

    const familyBucket = memoryR2({ 'originals/2024/x.jpg': 'real' });
    await expect(resetDemo(blankD1(), familyBucket)).rejects.toThrow(/isn’t the demo’s own bucket/);
    expect(familyBucket.files.has('originals/2024/x.jpg')).toBe(true);
  });

  it('nightly reset does nothing without a demo set up', async () => {
    expect(await nightlyDemoReset({ DB: memoryD1() })).toBe(null);
  });
});

describe('demo logins', () => {
  let env, familyDb, familyBucket, demoDb, demoBucket;
  beforeEach(async () => {
    familyDb = memoryD1();
    familyDb.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma');
      INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed) VALUES
        ('real-1', 'originals/2024/real-1.jpg', 'image/jpeg', '2024-06-01T10:00:00', 'exif', 1);
      INSERT INTO senders (email, name) VALUES ('grandma@family.test', 'Grandma');`);
    familyBucket = memoryR2({ 'originals/2024/real-1.jpg': 'family photo' });
    demoDb = blankD1(); demoBucket = memoryR2();
    await fillDemo(demoDb, demoBucket);
    env = {
      DB: familyDb, PHOTOS: familyBucket, DEMO_DB: demoDb, DEMO_PHOTOS: demoBucket,
      SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a', DEMO_PASSWORD: 'try-it',
      ADMIN_EMAIL: 'sam@family.test', DIGEST: { send: () => { throw new Error('no email from the demo'); } },
      ASSETS: { fetch: async (req) => new Response(`<html><body>page ${new URL(req.url).pathname}</body></html>`, { headers: { 'Content-Type': 'text/html' } }) },
    };
  });

  const cookieFor = async (role) => (await makeSessionCookie(env, role)).split(';')[0];
  async function call(role, method, path, body) {
    const res = await worker.fetch(new Request(`https://x.test${path}`, {
      method, headers: { ...(role ? { Cookie: await cookieFor(role) } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }), env, {});
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  it('search finds similar words, and exact=1 turns that off', async () => {
    const loose = JSON.parse((await call('demo', 'GET', '/api/photos?q=pets')).text);
    expect(loose.understood.similar.pets).toContain('dog');
    const exact = JSON.parse((await call('demo', 'GET', '/api/photos?q=pets&exact=1')).text);
    expect(exact.understood).toMatchObject({ exact: true, similar: {} });
    expect(exact.photos.length).toBeLessThanOrEqual(loose.photos.length);
  });

  it('the tester password logs in to the demo and marks the browser as in the demo', async () => {
    const form = new FormData(); form.set('password', 'try-it');
    const res = await worker.fetch(new Request('https://x.test/login', { method: 'POST', body: form }), env, {});
    expect(res.status).toBe(303);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith('fp_session=demo.'))).toBe(true);
    expect(cookies.some((c) => c.startsWith('fp_mode=demo;') && !/HttpOnly/i.test(c))).toBe(true);
  });

  it('the tester password does nothing when the demo database or bucket is missing', async () => {
    delete env.DEMO_DB;
    const form = new FormData(); form.set('password', 'try-it');
    const res = await worker.fetch(new Request('https://x.test/login', { method: 'POST', body: form }), env, {});
    expect(res.headers.get('Location')).toContain('wrong=1');
    // And an old demo cookie no longer opens anything.
    expect((await call('demo', 'GET', '/api/photos')).status).toBe(401);
  });

  it('demo visitors see only demo photos, people and senders', async () => {
    const photos = JSON.parse((await call('demo', 'GET', '/api/photos')).text).photos;
    expect(photos.length).toBeGreaterThan(10);
    expect(photos.every((p) => p.id.startsWith('demo-'))).toBe(true);
    const people = JSON.parse((await call('demo', 'GET', '/api/admin/people')).text).people.map((p) => p.name);
    expect(people).toContain('Lily');
    expect(people).not.toContain('Emma');
    const senders = JSON.parse((await call('demo', 'GET', '/api/admin/senders')).text).senders.map((s) => s.email);
    expect(senders).not.toContain('grandma@family.test');
    expect((await call('demo', 'GET', '/media/originals/2024/real-1.jpg')).status).toBe(404);
    expect(JSON.parse((await call('demo', 'GET', '/api/me')).text)).toMatchObject({ role: 'admin', demo: true });
  });

  it('demo visitors can make their own albums, kept in the demo only', async () => {
    const made = await call('demo', 'POST', '/api/family-albums', { title: 'Beach days', photoIds: ['demo-1450353', 'real-1'] });
    expect(made.status).toBe(200);
    const albums = JSON.parse((await call('demo', 'GET', '/api/albums')).text).albums;
    expect(albums.find((a) => a.kind === 'family' && !a.special)?.title).toBe('Beach days');
    expect(familyDb.raw.prepare('SELECT COUNT(*) AS n FROM albums WHERE special IS NULL').get().n).toBe(0);
    expect(demoDb.raw.prepare("SELECT COUNT(*) AS n FROM album_photos WHERE photo_id = 'real-1'").get().n).toBe(0);
  });

  it('a demo built with older tables starts over on the next visit', async () => {
    demoDb.raw.exec("UPDATE demo_meta SET v = 'old' WHERE k = 'schema'");
    expect(await demoStatus(demoDb)).toMatchObject({ ready: false, needsReset: true });
    const s = await demoStep(demoDb, demoBucket);
    expect(s.needsReset).toBe(false);
  });

  it('changes made in the demo never reach the family’s photos', async () => {
    expect((await call('demo', 'DELETE', '/api/admin/photos/real-1')).status).toBe(404);
    await call('demo', 'POST', '/api/admin/senders', { email: 'stranger@evil.test', name: 'X' });
    await call('demo', 'POST', '/api/admin/people', { name: 'Intruder' });
    await call('demo', 'PATCH', '/api/admin/photos/demo-11517554', { caption: 'changed in the demo' });
    await call('demo', 'POST', '/api/admin/trash/purge', {});
    expect(familyDb.raw.prepare('SELECT COUNT(*) AS n FROM photos').get().n).toBe(1);
    expect(familyDb.raw.prepare("SELECT 1 FROM senders WHERE email = 'stranger@evil.test'").get()).toBeUndefined();
    expect(familyDb.raw.prepare("SELECT 1 FROM people WHERE name = 'Intruder'").get()).toBeUndefined();
    expect(demoDb.raw.prepare("SELECT caption FROM photos WHERE id = 'demo-11517554'").get().caption).toBe('changed in the demo');
    expect(familyBucket.files.has('originals/2024/real-1.jpg')).toBe(true);
  });

  it('"more photos from this location" works on demo photos', async () => {
    const all = demoPhotos();
    const id = all[0].id;
    const { count } = JSON.parse((await call('demo', 'GET', `/api/photos/${id}/nearby`)).text);
    expect(count).toBeGreaterThan(0);
    const data = JSON.parse((await call('demo', 'GET', `/api/photos?near=${id}`)).text);
    expect(data.photos.map((p) => p.id)).toContain(id);
    expect(data.photos.length).toBe(Math.min(count + 1, 60));
    expect(data.understood.near.found).toBe(true);
    // The family's own site knows nothing of demo photos.
    expect(JSON.parse((await call('family', 'GET', `/api/photos/${id}/nearby`)).text).count).toBe(0);
  });

  it('old Growing up links open the Growing up view on the timeline', async () => {
    const res = await call('family', 'GET', '/growing-up?person=3&by=age');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://x.test/?person=3&by=age&grow=1');
    expect((await call(null, 'GET', '/growing-up')).headers.get('Location')).toContain('/login');
  });

  it('family logins never see demo photos', async () => {
    const photos = JSON.parse((await call('family', 'GET', '/api/photos')).text).photos;
    expect(photos.map((p) => p.id)).toEqual(['real-1']);
    expect((await call('family', 'GET', '/api/demo/status')).status).toBe(404);
  });

  it('turns off Dropbox backup and adds the demo banner to pages', async () => {
    expect((await call('demo', 'GET', '/api/admin/backup')).status).toBe(403);
    expect((await call('admin', 'GET', '/api/admin/backup')).status).not.toBe(403);
    const page = await call('demo', 'GET', '/upload');
    expect(page.status).toBe(200);
    // HTMLRewriter only exists in Workers; elsewhere the page is sent as it is.
    if (typeof HTMLRewriter !== 'undefined') expect(page.text).toContain('/demo-banner.js');
    expect((await call('family', 'GET', '/upload')).text).not.toContain('demo-banner');
  });

  it('the demo’s share links open demo photos only', async () => {
    const made = JSON.parse((await call('demo', 'POST', '/api/shares', { kind: 'photo', target: 'demo-11517554', days: 7 })).text);
    expect(made.share.token).toMatch(/^demo\./);
    expect(demoDb.raw.prepare('SELECT COUNT(*) AS n FROM share_links').get().n).toBe(1);
    expect(familyDb.raw.prepare('SELECT COUNT(*) AS n FROM share_links').get().n).toBe(0);
    const open = await worker.fetch(new Request(`https://x.test/s/${made.share.token}`), env, {});
    expect(open.status).toBe(200);
    // A family photo id under a demo link finds nothing.
    const sneaky = await worker.fetch(new Request(`https://x.test/s/${made.share.token}/full/real-1`), env, {});
    expect(sneaky.status).toBe(404);
  });

  it('demoEnv carries nothing of the family’s', () => {
    const d = demoEnv(env);
    expect(d.DB).toBe(demoDb);
    expect(d.PHOTOS).toBe(demoBucket);
    for (const k of ['FAMILY_PASSWORD', 'ADMIN_PASSWORD', 'DEMO_PASSWORD', 'ADMIN_EMAIL', 'DIGEST', 'BACKUP_MAIL', 'WEEKLY', 'DEMO_DB', 'DEMO_PHOTOS']) {
      expect(d[k], k).toBeUndefined();
    }
    expect(Object.values(d)).not.toContain(familyDb);
    expect(Object.values(d)).not.toContain(familyBucket);
  });

  it('status says ready', async () => {
    expect((await demoStatus(demoDb)).ready).toBe(true);
  });
});
