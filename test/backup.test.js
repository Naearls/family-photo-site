import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  runBackup, dropboxPath, requestsFor, monthlyReport, backupAdmin, startConnect, buildMime, setSettings, getSettings,
} from '../src/backup.js';

// A small D1 look-alike on top of Node's built-in SQLite, with all migrations applied.
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => { for (const s of list) await s.run(); }, raw: db };
}

function fakeR2(objects) {
  const wrap = (bytes) => ({ size: bytes.length, body: new Blob([bytes]).stream() });
  return {
    head: async (k) => (objects[k] ? { size: objects[k].length } : null),
    get: async (k, opts) => {
      const b = objects[k];
      if (!b) return null;
      return wrap(opts?.range ? b.subarray(opts.range.offset, opts.range.offset + opts.range.length) : b);
    },
  };
}

// Records Dropbox calls and answers like Dropbox does.
function fakeDropbox({ failUploads = false, tokenError = null } = {}) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const arg = init.headers?.['Dropbox-API-Arg'] ? JSON.parse(init.headers['Dropbox-API-Arg']) : null;
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? await new Response(init.body).text() : null;
    calls.push({ url, arg, body });
    if (url.includes('oauth2/token')) {
      if (tokenError) return Response.json({ error: tokenError }, { status: 400 });
      return Response.json(body.grant_type === 'authorization_code' ? { access_token: 'at', refresh_token: 'rt-new' } : { access_token: 'at' });
    }
    if (url.includes('get_current_account')) return Response.json({ name: { display_name: 'Sam Smith' }, email: 'sam@example.com' });
    if (failUploads) return new Response('{"error_summary": "too_many_requests"}', { status: 429 });
    if (url.endsWith('upload_session/start')) return Response.json({ session_id: 'S1' });
    return Response.json({});
  };
  return { calls, fetchFn, uploads: () => calls.filter((c) => c.url.includes('content.dropboxapi.com')) };
}

const enc = (s) => new TextEncoder().encode(s);
let env;

function addPhoto(id, takenAt, key = `originals/${takenAt.slice(0, 4)}/${id}.jpg`) {
  env.DB.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at) VALUES (?, ?, 'image/jpeg', ?, 'exif', ?)")
    .run(id, key, takenAt, `2026-11-0${env.DB.raw.prepare('SELECT COUNT(*) AS n FROM photos').get().n + 1}T00:00:00Z`);
}

beforeEach(async () => {
  env = { DB: fakeD1(), SITE_URL: 'https://photos.test' };
  env.PHOTOS = fakeR2({
    'originals/2024/a.jpg': enc('photo-a'),
    'originals/2025/b.jpg': enc('photo-b'),
  });
  addPhoto('a', '2024-06-15T10:00:00');
  addPhoto('b', '2025-01-02T08:00:00');
  env.DB.raw.prepare("INSERT INTO people (name) VALUES ('Emma')").run();
  await setSettings(env, { app_key: 'abc123def456', refresh_token: 'secret-refresh-token', report_to: 'sam@example.com' });
});

describe('dropbox backup', () => {
  it('names files by date so the folder is easy to browse', () => {
    expect(dropboxPath({ id: 'a', r2_key: 'originals/2024/a.JPG', taken_at: '2024-06-15T10:00:00' })).toBe('/Photos/2024/2024-06/2024-06-15 a.jpg');
    expect(requestsFor(5e6)).toBe(1);
    expect(requestsFor(300 * 1024 * 1024)).toBe(4); // start + append + finish... in 128 MB pieces
  });

  it('copies new originals once, and the database once a day without the Dropbox token', async () => {
    const dbx = fakeDropbox();
    const now = new Date('2026-11-18T03:23:00Z');
    const r = await runBackup(env, { fetchFn: dbx.fetchFn, now });
    expect(r).toMatchObject({ copied: 2, waiting: 0, error: null, snapshot: true });
    const ups = dbx.uploads();
    expect(ups.map((c) => c.arg.path)).toEqual([
      '/Photos/2024/2024-06/2024-06-15 a.jpg', '/Photos/2025/2025-01/2025-01-02 b.jpg',
      '/Database/family-photos-latest.json', '/Database/monthly/2026-11.json',
    ]);
    expect(ups[0].body).toBe('photo-a');
    const snap = JSON.parse(ups[2].body);
    expect(snap.tables.people[0].name).toBe('Emma');
    expect(snap.tables.backup_settings).toBeUndefined();
    expect(ups[2].body).not.toContain('secret-refresh-token');

    // Next hour: nothing new, so no Dropbox calls at all.
    const again = fakeDropbox();
    expect(await runBackup(env, { fetchFn: again.fetchFn, now: new Date('2026-11-18T04:23:00Z') })).toMatchObject({ copied: 0, error: null });
    expect(again.calls).toEqual([]);

    // A new photo arrives: only it is copied.
    env.PHOTOS = fakeR2({ 'originals/2026/c.jpg': enc('photo-c') });
    addPhoto('c', '2026-11-17T12:00:00');
    const third = fakeDropbox();
    await runBackup(env, { fetchFn: third.fetchFn, now: new Date('2026-11-18T05:23:00Z') });
    expect(third.uploads().map((c) => c.arg.path)).toEqual(['/Photos/2026/2026-11/2026-11-17 c.jpg']);
  });

  it('stops within the request budget and catches up on the next run', async () => {
    const dbx = fakeDropbox();
    const r = await runBackup(env, { fetchFn: dbx.fetchFn, budget: 4 }); // token + 1 photo + 2 for the database
    expect(r).toMatchObject({ copied: 1, waiting: 1, snapshot: true });
    const next = await runBackup(env, { fetchFn: fakeDropbox().fetchFn, budget: 4 });
    expect(next).toMatchObject({ copied: 1, waiting: 0 });
  });

  it('sends big videos up in pieces', async () => {
    const big = new Uint8Array(300 * 1024 * 1024);
    env.PHOTOS = fakeR2({ 'originals/2026/v.mp4': big });
    env.DB.raw.exec('DELETE FROM photos');
    addPhoto('v', '2026-11-01T00:00:00', 'originals/2026/v.mp4');
    const dbx = fakeDropbox();
    const r = await runBackup(env, { fetchFn: dbx.fetchFn });
    expect(r.copied).toBe(1);
    const steps = dbx.uploads().filter((c) => c.url.includes('session'));
    expect(steps.map((c) => c.url.split('/').pop())).toEqual(['start', 'append_v2', 'finish']);
    expect(steps.map((c) => c.body.length)).toEqual([128 * 1024 * 1024, 128 * 1024 * 1024, 44 * 1024 * 1024]);
    expect(steps[2].arg).toMatchObject({ cursor: { session_id: 'S1', offset: 256 * 1024 * 1024 }, commit: { path: '/Photos/2026/2026-11/2026-11-01 v.mp4' } });
  });

  it('records problems, keeps photos waiting, and marks missing originals', async () => {
    env.PHOTOS = fakeR2({ 'originals/2025/b.jpg': enc('photo-b') }); // a's original is gone
    const r = await runBackup(env, { fetchFn: fakeDropbox({ failUploads: true }).fetchFn });
    expect(r.error).toMatch(/slow down/);
    expect(r).toMatchObject({ copied: 0, missing: 1, waiting: 1 });
    expect((await getSettings(env)).last_error).toMatch(/slow down/);
    const runs = env.DB.raw.prepare('SELECT * FROM backup_runs').all();
    expect(runs).toHaveLength(1);
  });

  it('explains when Dropbox access was removed', async () => {
    const r = await runBackup(env, { fetchFn: fakeDropbox({ tokenError: 'invalid_grant' }).fetchFn });
    expect(r.error).toMatch(/Connect Dropbox again/);
  });

  it('emails a warning after 2 days of failures, at most weekly', async () => {
    const sent = [];
    env.BACKUP_MAIL = { send: async (m) => sent.push(m) };
    await setSettings(env, { last_ok_at: '2026-11-10T00:00:00Z' });
    const fail = fakeDropbox({ tokenError: 'invalid_grant' }).fetchFn;
    await runBackup(env, { fetchFn: fail, now: new Date('2026-11-18T00:00:00Z') });
    await runBackup(env, { fetchFn: fail, now: new Date('2026-11-18T01:00:00Z') });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('sam@example.com');
    expect(sent[0].from).toBe('backup@photos.test');
  });
});

describe('monthly summary', () => {
  it('says all good with last month’s numbers', async () => {
    await runBackup(env, { fetchFn: fakeDropbox().fetchFn, now: new Date('2026-10-20T03:00:00Z') });
    const now = new Date('2026-11-01T14:00:00Z');
    await setSettings(env, { last_ok_at: '2026-11-01T13:23:00Z' });
    const { subject, text, ok } = await monthlyReport(env, now);
    expect(ok).toBe(true);
    expect(subject).toBe('Backup all good: October 2026');
    expect(text).toContain('In October 2026: 2 photos and videos copied');
  });

  it('says it needs a look when Dropbox isn’t connected', async () => {
    await setSettings(env, { refresh_token: null });
    const { subject, text } = await monthlyReport(env, new Date('2026-11-01T14:00:00Z'));
    expect(subject).toMatch(/needs a look/);
    expect(text).toContain('Connect Dropbox');
    expect(text).toContain('Waiting to be copied: 2 items');
  });

  it('builds a plain email', () => {
    const mime = buildMime({ from: 'backup@photos.test', to: 'n@x.test', subject: 'Backup all good', text: 'Hi', now: new Date(0), id: 'm1' });
    expect(mime).toContain('Subject: Backup all good');
    expect(mime).toContain('Auto-Submitted: auto-generated');
    expect(mime).toContain(btoa('Hi'));
  });
});

describe('connecting Dropbox from the admin page', () => {
  const req = (path, init = {}) => {
    const url = new URL(`https://photos.test/api/admin/backup${path}`);
    return [new Request(url, init), url];
  };

  it('sends the admin to Dropbox with PKCE and checks state on the way back', async () => {
    const [r1, u1] = req('/connect');
    const res = await backupAdmin(r1, u1, env);
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get('Location'));
    expect(to.origin).toBe('https://www.dropbox.com');
    expect(to.searchParams.get('client_id')).toBe('abc123def456');
    expect(to.searchParams.get('token_access_type')).toBe('offline');
    expect(to.searchParams.get('redirect_uri')).toBe('https://photos.test/api/admin/backup/callback');
    const cookie = res.headers.get('Set-Cookie').split(';')[0];

    // Wrong state: refused.
    const [bad, ub] = req(`/callback?code=c&state=nope`, { headers: { Cookie: cookie } });
    expect(decodeURIComponent((await backupAdmin(bad, ub, env)).headers.get('Location'))).toMatch(/expired/);

    const dbx = fakeDropbox();
    const [r2, u2] = req(`/callback?code=c&state=${to.searchParams.get('state')}`, { headers: { Cookie: cookie } });
    const back = await backupAdmin(r2, u2, env, dbx.fetchFn);
    expect(back.headers.get('Location')).toBe('/admin?backup=connected#backup');
    const tokenCall = dbx.calls[0].body;
    expect(tokenCall).toMatchObject({ grant_type: 'authorization_code', client_id: 'abc123def456', code: 'c' });
    const challenge = to.searchParams.get('code_challenge');
    const digest = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', enc(tokenCall.code_verifier)))))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(digest).toBe(challenge);
    const s = await getSettings(env);
    expect(s.refresh_token).toBe('rt-new');
    expect(s.account).toBe('Sam Smith (sam@example.com)');
  });

  it('never shows the token in the status', async () => {
    const [r, u] = req('');
    const status = await (await backupAdmin(r, u, env)).json();
    expect(status).toMatchObject({ connected: true, waiting: 2, redirectUri: 'https://photos.test/api/admin/backup/callback' });
    expect(JSON.stringify(status)).not.toContain('secret-refresh-token');
  });

  it('forgets the connection when the app key changes', async () => {
    const [r, u] = req('/settings', { method: 'PUT', body: JSON.stringify({ appKey: 'zzz999zzz999' }) });
    expect((await backupAdmin(r, u, env)).status).toBe(200);
    expect((await getSettings(env)).refresh_token).toBeUndefined();
    const [bad, ub] = req('/settings', { method: 'PUT', body: JSON.stringify({ reportTo: 'not an email' }) });
    expect((await backupAdmin(bad, ub, env)).status).toBe(400);
  });

  it('makes a fresh verifier each time', async () => {
    const a = await startConnect('k', 'https://x/cb');
    const b = await startConnect('k', 'https://x/cb');
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.verifier.length).toBeGreaterThanOrEqual(43);
  });
});

describe('iPhone (HEIC) photos', () => {
  it('copies the HEIC original, not the JPEG the site shows', async () => {
    // original_key comes from the HEIC migration; add it if this branch doesn't have it yet.
    const cols = env.DB.raw.prepare('PRAGMA table_info(photos)').all().map((c) => c.name);
    if (!cols.includes('original_key')) env.DB.raw.exec('ALTER TABLE photos ADD COLUMN original_key TEXT');
    env.DB.raw.exec('DELETE FROM photos');
    env.PHOTOS = fakeR2({ 'originals/2026/h.heic': enc('heic-bytes'), 'originals/2026/h.jpg': enc('jpeg-copy') });
    addPhoto('h', '2026-11-10T09:00:00', 'originals/2026/h.jpg');
    env.DB.raw.prepare("UPDATE photos SET original_key = 'originals/2026/h.heic' WHERE id = 'h'").run();
    const dbx = fakeDropbox();
    await runBackup(env, { fetchFn: dbx.fetchFn });
    const photo = dbx.uploads()[0];
    expect(photo.arg.path).toBe('/Photos/2026/2026-11/2026-11-10 h.heic');
    expect(photo.body).toBe('heic-bytes');
  });
});
