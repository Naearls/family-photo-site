// Shared Dropbox folders (src/link-services/dropbox.js), pasted on Upload or emailed in, with a fake
// Dropbox API that answers like the documented endpoints.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { match, problemFrom, SETUP } from '../src/link-services/dropbox.js';
import { findService } from '../src/link-services/index.js';
import { lookLink, fetchLinkItem } from '../src/link-import.js';
import { classify, findLinks } from '../src/links.js';
import { queueLink, runLinkQueue, recheckDue, listJobs } from '../src/link-queue.js';
import { ingestEmail } from '../src/ingest.js';
import { confirmationText } from '../src/reply.js';
import { dropboxLinksAdmin } from '../src/link-services/dropbox-admin.js';

const withExif = new Uint8Array(readFileSync(new URL('./fixtures/with-exif.jpg', import.meta.url)));
const noExif = new Uint8Array(readFileSync(new URL('./fixtures/no-exif.jpg', import.meta.url)));

const FOLDER = 'https://www.dropbox.com/scl/fo/i0016w0mcv8hhrwuu0661/AMrksnYRQcoowVkCqwVPUG4?rlkey=e3an4gj9pbpyxfs4dmtp1vol8&st=rlex9gmv&dl=0';
const CLEAN = 'https://www.dropbox.com/scl/fo/i0016w0mcv8hhrwuu0661/AMrksnYRQcoowVkCqwVPUG4?rlkey=e3an4gj9pbpyxfs4dmtp1vol8&dl=0';

const file = (name, id, size = 1000) => ({ '.tag': 'file', name, id, size, is_downloadable: true });
const folder = (name) => ({ '.tag': 'folder', name, id: `id:${name}` });

/** A fake Dropbox: `tree` maps a folder path inside the shared link to its entries; `files` maps a path to bytes. */
function fakeDropbox({ tree, files = {}, name = '2021 Family photos', link = CLEAN, page = 2000, calls = [], tokens = { n: 0 } }) {
  return async (url, init = {}) => {
    const body = typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : null;
    calls.push({ url, body, arg: init.headers?.['Dropbox-API-Arg'] });
    if (url.endsWith('/oauth2/token')) {
      if (init.headers.Authorization !== `Basic ${btoa('key123:secret456')}`) return Response.json({ error: 'invalid_client' }, { status: 400 });
      tokens.n++;
      return Response.json({ access_token: `tok${tokens.n}`, token_type: 'bearer', expires_in: 14400 });
    }
    if (!/^Bearer tok\d+$/.test(init.headers?.Authorization || '')) return new Response('bad token', { status: 401 });
    if (url.endsWith('/2/files/list_folder')) {
      if (body.shared_link.url !== link) return Response.json({ error_summary: 'shared_link_not_found/..' }, { status: 409 });
      const entries = tree[body.path];
      if (!entries) return Response.json({ error_summary: 'path/not_found/..' }, { status: 409 });
      return Response.json({ entries: entries.slice(0, page), has_more: entries.length > page, cursor: `${body.path}|${page}` });
    }
    if (url.endsWith('/2/files/list_folder/continue')) {
      const [path, from] = body.cursor.split('|');
      const entries = tree[path].slice(Number(from), Number(from) + page);
      const next = Number(from) + page;
      return Response.json({ entries, has_more: tree[path].length > next, cursor: `${path}|${next}` });
    }
    if (url.endsWith('/2/sharing/get_shared_link_metadata')) return Response.json({ '.tag': 'folder', name, url: body.url });
    if (url.endsWith('/2/sharing/get_shared_link_file')) {
      const arg = JSON.parse(init.headers['Dropbox-API-Arg']);
      if (arg.url !== link) return Response.json({ error_summary: 'shared_link_not_found/' }, { status: 409 });
      const bytes = files[arg.path];
      if (!bytes) return Response.json({ error_summary: 'path/not_found/' }, { status: 409 });
      return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) } });
    }
    return new Response('nope', { status: 404 });
  };
}

function siteEnv({ setUp = true } = {}) {
  const DB = memoryD1();
  if (setUp) {
    DB.raw.exec("INSERT INTO backup_settings (key, value) VALUES ('app_key', 'key123'), ('links_app_secret', 'secret456')");
  }
  const objects = new Map();
  const env = { DB, PHOTOS: { put: async (k, v) => { objects.set(k, v); } } };
  const store = {
    putObject: async (key, bytes) => { objects.set(key, bytes); },
    listPeople: async () => [],
    findByHash: async (hash) => (await DB.prepare('SELECT id FROM photos WHERE hash = ?').bind(hash).first())?.id || null,
    insertPhoto: async (row, tags) => {
      await DB.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, caption, sender, hash, batch_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(row.id, row.r2_key, row.content_type, row.taken_at, row.taken_at_source,
        row.lat, row.lon, row.caption, row.sender, row.hash, row.batch_id).run();
      for (const t of tags) await DB.prepare('INSERT INTO tags (photo_id, tag) VALUES (?, ?)').bind(row.id, t).run();
    },
    mergeInto: async () => {},
  };
  return { env, store, objects };
}

const meta = { sender: 'Grandma', tags: [], personIds: [], batchId: 'batch-1234', caption: null };
const TREE = {
  '': [file('Photo Nov 18, 9 13 19 PM.jpg', 'id:a'), file('SLD_5388.jpg', 'id:b'), file('notes.txt', 'id:t'), folder('Beach')],
  '/Beach': [file('IMG_0001.MOV', 'id:v', 5000), folder('Empty')],
  '/Beach/Empty': [],
};
const FILES = { '/Photo Nov 18, 9 13 19 PM.jpg': withExif, '/SLD_5388.jpg': noExif, '/Beach/IMG_0001.MOV': new Uint8Array(5000).fill(7) };

describe('Dropbox folder links', () => {
  it('recognizes folder links in every form, and leaves single files to the plain download', () => {
    expect(match(FOLDER)).toEqual({ url: CLEAN, root: CLEAN, sub: '', preview: '' });
    expect(match('https://www.dropbox.com/scl/fo/abc/HASH/Footsteps/digital?rlkey=k&dl=0&subfolder_nav_tracking=1'))
      .toEqual({ url: 'https://www.dropbox.com/scl/fo/abc/HASH/Footsteps/digital?rlkey=k&dl=0',
        root: 'https://www.dropbox.com/scl/fo/abc/HASH?rlkey=k&dl=0', sub: '/Footsteps/digital', preview: '' });
    expect(match('https://dropbox.com/sh/abc123/AAAhash?dl=0')).toMatchObject({ url: 'https://www.dropbox.com/sh/abc123/AAAhash?dl=0', sub: '' });
    expect(match(`${FOLDER}&preview=SLD_5388.jpg`).preview).toBe('SLD_5388.jpg');
    expect(match('https://www.dropbox.com/scl/fi/xyz/IMG_1.jpg?rlkey=k&dl=0')).toBeNull();
    expect(match('https://evil.example/scl/fo/a/b')).toBeNull();
    expect(findService(FOLDER).service.name).toBe('Dropbox');
  });

  it('emails and pasted links: folders go to the queue, single files still download directly', () => {
    expect(classify(FOLDER)).toMatchObject({ provider: 'Dropbox', album: true });
    const one = classify('https://www.dropbox.com/scl/fi/xyz/IMG_1.jpg?rlkey=k&st=s&dl=0');
    expect(one.download).toBe('https://www.dropbox.com/scl/fi/xyz/IMG_1.jpg?rlkey=k&dl=1');
    expect(one.filename).toBe('IMG_1.jpg');
    expect(classify('https://dl.dropbox.com/s/abc/pic.jpg?raw=1').download).toBe('https://dl.dropbox.com/s/abc/pic.jpg?dl=1');
    expect(classify('https://www.dropbox.com/home/Photos')).toBeNull();
    const html = `<a href="${FOLDER.replace(/&/g, '&amp;')}">2021 Family photos</a>`;
    expect(findLinks('', html)).toHaveLength(1);
  });

  it('asks for the one-time setup when no app secret is saved', async () => {
    const { env } = siteEnv({ setUp: false });
    expect(await lookLink(env, FOLDER, fakeDropbox({ tree: TREE }))).toEqual({ error: SETUP });
  });

  it('lists every photo and video in the folder and the folders inside it', async () => {
    const { env } = siteEnv();
    const calls = [];
    const r = await lookLink(env, FOLDER, fakeDropbox({ tree: TREE, calls }));
    expect(r).toMatchObject({ kind: 'album', title: '2021 Family photos (Dropbox)', total: 3, already: 0 });
    expect(r.items.map((i) => [i.path, i.video])).toEqual([['/Photo Nov 18, 9 13 19 PM.jpg', false], ['/SLD_5388.jpg', false], ['/Beach/IMG_0001.MOV', true]]);
    expect(calls.filter((c) => c.url.endsWith('/oauth2/token')).length).toBeLessThanOrEqual(1);
  });

  it('follows has_more pages', async () => {
    const { env } = siteEnv();
    const many = { '': Array.from({ length: 7 }, (_, i) => file(`p${i}.jpg`, `id:${i}`)) };
    const r = await lookLink(env, FOLDER, fakeDropbox({ tree: many, page: 3 }));
    expect(r.total).toBe(7);
  });

  it('brings the photos in through the queue, and only new ones the second time', async () => {
    const { env, store, objects } = siteEnv();
    const fake = fakeDropbox({ tree: TREE, files: FILES });
    const q = await queueLink(env, FOLDER, meta, { fetchImpl: fake });
    expect(q.job).toMatchObject({ kind: 'album', total: 3 });
    expect(q.job.recheckAt).toBeTruthy(); // looked at again, in case more were still uploading
    const run = await runLinkQueue(env, store, { fetchImpl: fake, pause: async () => {} });
    expect(run.done).toBe(3);
    const { results } = await env.DB.prepare('SELECT content_type, taken_at_source FROM photos ORDER BY content_type').all();
    expect(results.map((p) => p.content_type)).toEqual(['image/jpeg', 'image/jpeg', 'video/quicktime']);
    expect(results.some((p) => p.taken_at_source === 'exif')).toBe(true);
    expect(objects.size).toBeGreaterThanOrEqual(3);
    expect(await queueLink(env, FOLDER, meta, { fetchImpl: fake })).toMatchObject({ nothing: true, total: 3 });
  });

  it('adds photos that finish uploading to the folder later to the same group', async () => {
    const { env, store } = siteEnv();
    const some = { ...TREE, '': TREE[''].filter((e) => e.name !== 'SLD_5388.jpg') };
    const { job } = await queueLink(env, FOLDER, meta, { fetchImpl: fakeDropbox({ tree: some, files: FILES }) });
    await runLinkQueue(env, store, { fetchImpl: fakeDropbox({ tree: some, files: FILES }), pause: async () => {} });
    const now = new Date(Date.now() + 6 * 60000);
    expect(await recheckDue(env, { fetchImpl: fakeDropbox({ tree: TREE, files: FILES }), now })).toBe(true);
    expect((await listJobs(env.DB)).find((j) => j.id === job.id)).toMatchObject({ status: 'waiting', total: 3, left: 1, late: 1 });
  });

  it('a link to a folder inside the shared folder falls back to the top link plus a path', async () => {
    const { env, store } = siteEnv();
    const sub = 'https://www.dropbox.com/scl/fo/i0016w0mcv8hhrwuu0661/OTHERHASH/Beach?rlkey=e3an4gj9pbpyxfs4dmtp1vol8&dl=0';
    const fake = fakeDropbox({ tree: TREE, files: FILES, link: 'https://www.dropbox.com/scl/fo/i0016w0mcv8hhrwuu0661/OTHERHASH?rlkey=e3an4gj9pbpyxfs4dmtp1vol8&dl=0' });
    const r = await lookLink(env, sub, fake);
    expect(r).toMatchObject({ title: 'Beach (Dropbox)', total: 1 });
    const got = await fetchLinkItem(env, store, { url: sub, item: r.items[0] }, meta, { fetchImpl: fake });
    expect(got.id).toBeTruthy();
  });

  it('?preview= brings in just that one photo', async () => {
    const { env } = siteEnv();
    const r = await lookLink(env, `${FOLDER}&preview=SLD_5388.jpg`, fakeDropbox({ tree: TREE }));
    expect(r.items.map((i) => i.name)).toEqual(['SLD_5388.jpg']);
  });

  it('says plainly when a folder is gone or private', async () => {
    const { env } = siteEnv();
    const gone = await lookLink(env, FOLDER, fakeDropbox({ tree: TREE, link: 'https://other' }));
    expect(gone.error).toMatch(/doesn’t work any more/);
    expect(problemFrom(409, '{"error_summary":"shared_link_access_denied/.."}')).toMatch(/Anyone with the link/);
    expect(problemFrom(400, 'Error in call: Your app is not permitted to access this endpoint because it does not have the required scope \'sharing.read\'')).toMatch(/sharing\.read/);
  });

  it('a folder link emailed in is queued, and the reply says so', async () => {
    const { env, store } = siteEnv();
    const fake = fakeDropbox({ tree: TREE, files: FILES });
    const raw = [`From: grandma@example.com`, 'To: photos@example.com', 'Subject: Christmas #holidays', 'Content-Type: text/plain', '',
      `Here they are ${FOLDER}`].join('\r\n');
    const summary = await ingestEmail(new TextEncoder().encode(raw), { sender: 'grandma@example.com', store,
      queueLink: (url, m) => queueLink(env, url, m, { fetchImpl: fake }) });
    expect(summary.queued).toEqual([{ provider: 'Dropbox', title: '2021 Family photos (Dropbox)', total: 3 }]);
    expect(summary.linkProblems).toEqual([]);
    const job = await env.DB.prepare('SELECT meta FROM link_jobs').first();
    expect(JSON.parse(job.meta)).toMatchObject({ tags: ['holidays'], sender: 'grandma@example.com' });
    const text = confirmationText(summary, 'https://photos.example');
    expect(text).toContain('We’re bringing in 3 photos and videos from “2021 Family photos (Dropbox)”');
    expect(text).toContain('Tags: holidays');
  });

  it('an emailed folder link before setup gets the setup note in the reply', async () => {
    const { env, store } = siteEnv({ setUp: false });
    const raw = ['From: a@example.com', 'To: photos@example.com', 'Subject: hi', 'Content-Type: text/plain', '', FOLDER].join('\r\n');
    const summary = await ingestEmail(new TextEncoder().encode(raw), { sender: 'a@example.com', store,
      queueLink: (url, m) => queueLink(env, url, m, { fetchImpl: fakeDropbox({ tree: TREE }) }) });
    expect(summary.linkProblems).toEqual([`Dropbox link: ${SETUP}`]);
  });

  it('admin: saves the key and secret only once Dropbox accepts them, and never sends the secret back', async () => {
    const { env } = siteEnv({ setUp: false });
    const fake = fakeDropbox({ tree: TREE });
    const put = (body) => dropboxLinksAdmin(new Request('https://x/api/admin/dropbox-links', { method: 'PUT', body: JSON.stringify(body) }),
      new URL('https://x/api/admin/dropbox-links'), env, fake);
    expect((await put({ appKey: 'key123', appSecret: 'wrong' })).status).toBe(400);
    const ok = await (await put({ appKey: 'key123', appSecret: 'secret456' })).json();
    expect(ok).toMatchObject({ ready: true, appKey: 'key123', saved: true });
    expect(JSON.stringify(ok)).not.toContain('secret456');
    expect((await lookLink(env, FOLDER, fake)).total).toBe(3);
  });
});
