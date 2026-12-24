// "Add from a link" (src/link-import.js, src/icloud.js): iCloud shared albums, new and old style,
// with a fake iCloud that answers like the real one did on 2026-12-09.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { parseAlbumLink, streamHost, readBplist, ckDate, ckPlace, ckResource } from '../src/icloud.js';
import { lookLink, fetchLinkItem } from '../src/link-import.js';
import { findLinks, fetchLink } from '../src/links.js';
import { queueLink, runLinkQueue, listJobs, setNote, recheckDue, checkNow, stopChecking, stopJob, pauseJob, resumeJob, retryJob, cancelJob, anyQueued, localIn } from '../src/link-queue.js';

const withExif = new Uint8Array(readFileSync(new URL('./fixtures/with-exif.jpg', import.meta.url)));
const noExif = new Uint8Array(readFileSync(new URL('./fixtures/no-exif.jpg', import.meta.url)));

/** A binary plist holding { lat, lon }, like an album's locationEnc. */
function placePlist(lat, lon) {
  const parts = [];
  const offsets = [];
  let at = 8;
  const add = (bytes) => { offsets.push(at); parts.push(bytes); at += bytes.length; };
  const real = (v) => { const b = new Uint8Array(9); b[0] = 0x23; new DataView(b.buffer).setFloat64(1, v); return b; };
  add(Uint8Array.from([0xd2, 1, 2, 3, 4]));
  add(Uint8Array.from([0x53, ...new TextEncoder().encode('lat')]));
  add(Uint8Array.from([0x53, ...new TextEncoder().encode('lon')]));
  add(real(lat));
  add(real(lon));
  const table = at;
  const trailer = new Uint8Array(32);
  const dv = new DataView(trailer.buffer);
  trailer[6] = 1; trailer[7] = 1;
  dv.setBigUint64(8, 5n); dv.setBigUint64(16, 0n); dv.setBigUint64(24, BigInt(table));
  const all = [new TextEncoder().encode('bplist00'), ...parts, Uint8Array.from(offsets), trailer];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return btoa(String.fromCharCode(...out));
}

const ZONE = { zoneName: 'SharedCollection-TEST', ownerRecordName: '_owner', zoneType: 'REGULAR_CUSTOM_ZONE' };
const res = (url, size, type) => ({ value: { downloadURL: url, size, fileChecksum: 'x' } });

function asset(name, master, { date = Date.UTC(2026, 11, 6, 16, 55, 6), offset = -18000, place = true, edited = null } = {}) {
  return { recordName: name, recordType: 'CPLAsset', fields: {
    assetDate: { value: date }, timeZoneOffset: { value: offset },
    masterRef: { value: { recordName: master } },
    ...(place ? { locationEnc: { value: placePlist(41.5, -71.25) } } : {}),
    ...(edited ? { resJPEGFullRes: res(edited, 1000), resJPEGFullFileType: { value: 'public.jpeg' } } : {}),
  } };
}
function master(name, { type = 'public.jpeg', file = 'IMG_0001.JPG', url } = {}) {
  return { recordName: name, recordType: 'CPLMaster', fields: {
    itemType: { value: type }, resOriginalFileType: { value: type }, filenameEnc: { value: btoa(file) },
    resOriginalRes: res(url || `https://cvws.icloud-content.com/B/${name}/\${f}?o=1`, 2000),
    resJPEGThumbRes: res('https://cvws.icloud-content.com/thumb/${f}', 10),
  } };
}

/** A fake iCloud for one new-style album; `files` maps download URL to bytes. */
function fakeICloud(records, files, calls = []) {
  return async (url, init = {}) => {
    calls.push(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.includes('/public/records/resolve')) {
      return Response.json({ results: [{ zoneID: ZONE, share: { fields: { 'cloudkit.title': { value: 'Beach week' } } },
        anonymousPublicAccess: { token: 'TOKEN', databasePartition: 'https://p107-ckdatabasews.icloud.com:443' } }] });
    }
    if (url.startsWith('https://p107-ckdatabasews.icloud.com/') && url.includes('/shared/records/query')) {
      expect(url).toContain('publicAccessAuthToken=TOKEN');
      // Two pages, like the real one (200 records a page).
      if (!body.continuationMarker) return Response.json({ records: records.slice(0, 2), continuationMarker: 'MORE' });
      return Response.json({ records: records.slice(2) });
    }
    if (url.includes('/shared/records/lookup')) {
      return Response.json({ records: body.records.map((r) => records.find((x) => x.recordName === r.recordName)) });
    }
    for (const [u, bytes] of Object.entries(files)) {
      if (url.startsWith(u)) return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) } });
    }
    return new Response('nope', { status: 404 });
  };
}

function siteEnv() {
  const DB = memoryD1();
  const objects = new Map();
  const env = { DB, PHOTOS: { put: async (k, v) => { objects.set(k, v); }, delete: async (keys) => { for (const k of [].concat(keys)) objects.delete(k); } } };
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

describe('iCloud album links', () => {
  it('recognizes new and old album links, and nothing else', () => {
    expect(parseAlbumLink('https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz')).toEqual({ kind: 'ck', key: '0757B_abcDEF123_xyz' });
    expect(parseAlbumLink(' https://www.icloud.com/sharedalbum/#B0aGWZuqDGTkZp ')).toEqual({ kind: 'stream', token: 'B0aGWZuqDGTkZp' });
    expect(parseAlbumLink('https://www.icloud.com/sharedalbum/en-us/#A0aGWZuqDGTkZp')).toEqual({ kind: 'stream', token: 'A0aGWZuqDGTkZp' });
    expect(parseAlbumLink('https://www.icloud.com/photos/')).toBeNull();
    expect(parseAlbumLink('https://evil.example/shared/album/0757B_abcDEF123')).toBeNull();
    expect(streamHost('B0aGWZuqDGTkZp')).toBe('p36-sharedstreams.icloud.com');
    expect(streamHost('A1xyz1234567')).toBe('p01-sharedstreams.icloud.com');
    expect(streamHost('B1QGWZuqDGTkZp')).toBe('p88-sharedstreams.icloud.com');
  });

  it('reads the place, local time and best file from an album record', () => {
    const a = asset('A1', 'M1');
    expect(readBplist(Uint8Array.from(atob(placePlist(1.5, -2.25)), (c) => c.charCodeAt(0)))).toEqual({ lat: 1.5, lon: -2.25 });
    expect(ckPlace(a)).toEqual({ lat: 41.5, lon: -71.25 });
    expect(ckPlace(asset('A2', 'M1', { place: false }))).toEqual({ lat: null, lon: null });
    // 16:55 UTC in a UTC-5 time zone is 11:55 where it was taken.
    expect(ckDate(a)).toBe('2026-12-06T11:55:06');
    expect(ckResource(a, master('M1', { type: 'public.heic', file: 'IMG_4970.HEIC' }))).toMatchObject({ contentType: 'image/heic', filename: 'IMG_4970.HEIC', video: false });
    expect(ckResource(asset('A3', 'M1', { edited: 'https://cvws.icloud-content.com/edited/${f}' }), master('M1', { type: 'public.heic' })))
      .toMatchObject({ url: 'https://cvws.icloud-content.com/edited/${f}', contentType: 'image/jpeg', filename: 'IMG_0001.JPG' });
    expect(ckResource(a, master('M1', { type: 'com.apple.quicktime-movie', file: 'IMG_1.MOV' }))).toMatchObject({ contentType: 'video/quicktime', video: true });
    expect(ckResource(a, master('M1', { type: 'com.example.unknown' }))).toBeNull();
  });

  it('lists a new-style album across pages, then brings photos in once each', async () => {
    const { env, store } = siteEnv();
    const records = [master('M1'), asset('A1', 'M1'), master('M2', { file: 'IMG_0002.JPG' }), asset('A2', 'M2', { place: false })];
    const files = { 'https://cvws.icloud-content.com/B/M1/': noExif, 'https://cvws.icloud-content.com/B/M2/': withExif };
    const calls = [];
    const fake = fakeICloud(records, files, calls);
    const url = 'https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz';

    const look = await lookLink(env, url, fake);
    expect(look).toMatchObject({ kind: 'album', title: 'Beach week', total: 2, already: 0 });
    expect(look.items.map((i) => i.id)).toEqual(['A1', 'A2']);

    // No date or place in the file: the album's own date (local time) and place are used.
    const one = await fetchLinkItem(env, store, { url, item: look.items[0] }, meta, { fetchImpl: fake });
    expect(one).toMatchObject({ taken_at: '2026-12-06T11:55:06', needsDate: false });
    const row = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(one.id).first();
    expect(row).toMatchObject({ taken_at_source: 'icloud', lat: 41.5, lon: -71.25, sender: 'Grandma', batch_id: 'batch-1234' });
    expect(row.r2_key).toMatch(/^originals\/2026\/[\w-]+\.jpg$/);
    expect(calls.some((c) => c.includes('IMG_0001.JPG'))).toBe(true);

    // The file's own date wins when it has one.
    const two = await fetchLinkItem(env, store, { url, item: look.items[1] }, meta, { fetchImpl: fake });
    const row2 = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(two.id).first();
    expect(row2.taken_at_source).toBe('exif');

    // Asking again: nothing new, and fetching an item again doesn't download it.
    const again = await lookLink(env, url, fake);
    expect(again).toMatchObject({ total: 2, already: 2, items: [] });
    const before = calls.length;
    expect(await fetchLinkItem(env, store, { url, item: look.items[0] }, meta, { fetchImpl: fake })).toEqual({ duplicate: true, id: one.id });
    expect(calls.length).toBe(before);
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM photos').first()).n).toBe(2);
  });

  it('skips a photo that is already on the site from somewhere else', async () => {
    const { env, store } = siteEnv();
    const records = [master('M1'), asset('A1', 'M1'), master('M2'), asset('A2', 'M2')];
    // Two album items with identical files (e.g. the same photo saved twice).
    const files = { 'https://cvws.icloud-content.com/B/M1/': withExif, 'https://cvws.icloud-content.com/B/M2/': withExif };
    const fake = fakeICloud(records, files);
    const url = 'https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz';
    const look = await lookLink(env, url, fake);
    const a = await fetchLinkItem(env, store, { url, item: look.items[0] }, meta, { fetchImpl: fake });
    const b = await fetchLinkItem(env, store, { url, item: look.items[1] }, { ...meta, batchId: 'other-batch' }, { fetchImpl: fake });
    expect(b).toMatchObject({ duplicate: true, id: a.id, mine: false });
  });

  it('explains private albums and links it can’t read', async () => {
    const { env } = siteEnv();
    const shut = async () => Response.json({ results: [{ zoneID: ZONE, requireAppleLogin: true }] });
    expect((await lookLink(env, 'https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz', shut)).error).toContain('sharing by link');
    const down = async () => new Response('', { status: 500 });
    expect((await lookLink(env, 'https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz', down)).error).toContain('couldn’t be opened');
    expect((await lookLink(env, 'https://share.icloud.com/photos/0abcDEF')).error).toContain('not a shared album');
    expect((await lookLink(env, 'https://example.com/x.jpg')).error).toContain('isn’t one the site can read');
    expect((await lookLink(env, 'https://drive.google.com/drive/folders/1ZzAbCdEfGhIj', down)).error).toContain('Anyone with the link');
  });

  it('reads old-style albums, following Apple’s move to another server', async () => {
    const { env, store } = siteEnv();
    const calls = [];
    const fake = async (url, init = {}) => {
      calls.push(url);
      if (url.startsWith('https://p36-sharedstreams.icloud.com/')) return Response.json({ 'X-Apple-MMe-Host': 'p42-sharedstreams.icloud.com' }, { status: 330 });
      if (url.endsWith('/webstream')) {
        return Response.json({ streamName: 'Old album', photos: [
          { photoGuid: 'GUID0001', dateCreated: '2020-07-04T23:30:00Z', caption: 'Fireworks', derivatives: {
            '342': { checksum: 'small', fileSize: '100' }, '2049': { checksum: 'big', fileSize: '5000' } } },
          { photoGuid: 'GUID0002', mediaAssetType: 'video', dateCreated: '2020-07-05T10:00:00Z', derivatives: {
            PosterFrame: { checksum: 'poster', fileSize: '99999' }, '720p': { checksum: 'vid', fileSize: '4000' } } },
        ] });
      }
      if (url.endsWith('/webasseturls')) {
        expect(JSON.parse(init.body)).toEqual({ photoGuids: ['GUID0001'] });
        return Response.json({ items: { big: { url_location: 'cvws.icloud-content.com', url_path: '/S/abc/IMG_9.JPG?o=1' } } });
      }
      if (url.startsWith('https://cvws.icloud-content.com/S/abc/')) return new Response(noExif, { headers: { 'Content-Type': 'image/jpeg' } });
      return new Response('', { status: 404 });
    };
    const url = 'https://www.icloud.com/sharedalbum/#B0aGWZuqDGTkZp';
    const look = await lookLink(env, url, fake);
    expect(look).toMatchObject({ kind: 'album', title: 'Old album', total: 2, utcDates: true });
    expect(look.items.map((i) => [i.source, i.video])).toEqual([['big', false], ['vid', true]]);
    expect(calls[1]).toContain('p42-sharedstreams');
    // The page sends the local time; the album's caption comes along.
    const r = await fetchLinkItem(env, store, { url, item: { ...look.items[0], localDate: '2020-07-04T19:30:00' } }, meta, { fetchImpl: fake });
    const row = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(r.id).first();
    expect(row).toMatchObject({ taken_at: '2020-07-04T19:30:00', taken_at_source: 'icloud', caption: 'Fireworks' });
  });

  it('brings in a single Dropbox photo from a pasted link, once', async () => {
    const { env, store } = siteEnv();
    const fake = async () => new Response(withExif, { headers: { 'Content-Type': 'image/jpeg' } });
    const url = 'https://www.dropbox.com/scl/fi/abc/beach.jpg?rlkey=xyz&dl=0';
    const look = await lookLink(env, url, fake);
    expect(look).toMatchObject({ kind: 'file', total: 1, items: [{ id: 'file' }] });
    const r = await fetchLinkItem(env, store, { url, item: look.items[0] }, meta, { fetchImpl: fake });
    expect(r.id).toBeTruthy();
    expect(await lookLink(env, url, fake)).toMatchObject({ already: 1, items: [] });
  });

  it('points emailed album links to the Upload page', async () => {
    const links = findLinks('our trip https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz', '');
    expect(links).toHaveLength(1);
    expect((await fetchLink(links[0])).error).toContain('Add from a link');
  });
});

describe('queued links (brought in by the server, no page needed)', () => {
  const url = 'https://photos.icloud.com/shared/album/0757B_abcDEF123_xyz';
  const album = (n) => {
    const records = [], files = {};
    for (let i = 1; i <= n; i++) {
      records.push(master(`M${i}`, { file: `IMG_${i}.JPG` }), asset(`A${i}`, `M${i}`));
      // Different bytes each, so the file check doesn't call them the same photo.
      files[`https://cvws.icloud-content.com/B/M${i}/`] = Uint8Array.from([...noExif.slice(0, -2), i, 0xff, 0xd9]);
    }
    return { records, files };
  };
  const noPause = async () => {};

  it('queues a link, then brings it all in across runs, and finishes it', async () => {
    const { env, store } = siteEnv();
    const { records, files } = album(5);
    const fake = fakeICloud(records, files);
    const q = await queueLink(env, url, meta, { fetchImpl: fake });
    expect(q.job).toMatchObject({ title: 'Beach week', status: 'waiting', total: 5, left: 5, batchId: 'batch-1234', by: 'Grandma' });
    expect(await anyQueued(env.DB)).toBe(true);
    // Queuing the same link again while it's on its way gives back the same one.
    expect((await queueLink(env, url, { ...meta, batchId: 'batch-other' }, { fetchImpl: fake })).job.id).toBe(q.job.id);

    expect(await runLinkQueue(env, store, { maxItems: 3, fetchImpl: fake, pause: noPause })).toEqual({ done: 3, more: true });
    let [job] = await listJobs(env.DB);
    expect(job).toMatchObject({ status: 'running', added: 3, left: 2 });
    expect(await runLinkQueue(env, store, { fetchImpl: fake, pause: noPause })).toMatchObject({ done: 2, more: false });
    [job] = await listJobs(env.DB);
    expect(job).toMatchObject({ status: 'done', added: 5, left: 0 });
    expect(job.finishedAt).toBeTruthy();
    expect(await anyQueued(env.DB)).toBe(false);
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM link_job_items').get().n).toBe(0);
    expect(env.DB.raw.prepare("SELECT COUNT(*) n FROM photos WHERE batch_id = 'batch-1234'").get().n).toBe(5);
    // Pasting it again afterwards: nothing new.
    expect(await queueLink(env, url, meta, { fetchImpl: fake })).toMatchObject({ nothing: true, total: 5 });
  });

  it('works through several links oldest first, and several runners never fetch one item twice', async () => {
    const { env, store } = siteEnv();
    const a = album(4);
    const fake = fakeICloud(a.records, a.files);
    const dropbox = 'https://www.dropbox.com/scl/fi/abc/beach.jpg?rlkey=xyz&dl=0';
    const both = async (u, init) => (u.includes('dropbox') ? new Response(withExif, { headers: { 'Content-Type': 'image/jpeg' } }) : fake(u, init));
    const first = (await queueLink(env, url, meta, { fetchImpl: both, now: new Date(Date.now() - 1000) })).job;
    const second = (await queueLink(env, dropbox, { ...meta, batchId: 'batch-5678' }, { fetchImpl: both })).job;
    const runs = await Promise.all([1, 2, 3].map(() => runLinkQueue(env, store, { fetchImpl: both, pause: noPause })));
    expect(runs.reduce((n, r) => n + r.done, 0)).toBe(5);
    const jobs = await listJobs(env.DB);
    expect(jobs.find((j) => j.id === first.id)).toMatchObject({ status: 'done', added: 4, dup: 0 });
    expect(jobs.find((j) => j.id === second.id)).toMatchObject({ status: 'done', added: 1 });
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM photos').get().n).toBe(5);
  });

  it('picks up an item a runner left behind, and stops a link part way', async () => {
    const { env, store } = siteEnv();
    const { records, files } = album(6);
    const fake = fakeICloud(records, files);
    const { job } = await queueLink(env, url, meta, { fetchImpl: fake });
    // A runner claimed item 0 and then vanished (closed tab, timed out).
    env.DB.raw.prepare("UPDATE link_job_items SET status = 'working', tries = 1, claimed_at = '2020-01-01T00:00:00Z' WHERE n = 0").run();
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: fake, pause: noPause });
    // Waiting items go first; the left-behind one once none are waiting.
    expect((await listJobs(env.DB))[0]).toMatchObject({ added: 1, left: 5 });
    expect(env.DB.raw.prepare("SELECT status FROM link_job_items WHERE n = 0").get().status).toBe('working');
    expect(await stopJob(env.DB, job.id)).toMatchObject({ status: 'stopped', left: 5 });
    expect(await runLinkQueue(env, store, { fetchImpl: fake, pause: noPause })).toMatchObject({ done: 0 });
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM link_job_items').get().n).toBe(0);
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM photos').get().n).toBe(1);

    // Pasting it again brings in the rest, the left-behind item too.
    const again = (await queueLink(env, url, meta, { fetchImpl: fake })).job;
    expect(again).toMatchObject({ total: 5 });
    env.DB.raw.prepare("UPDATE link_job_items SET status = 'working', tries = 1, claimed_at = '2020-01-01T00:00:00Z' WHERE n = 0").run();
    expect(await runLinkQueue(env, store, { fetchImpl: fake, pause: noPause })).toMatchObject({ done: 5, more: false });
    expect((await listJobs(env.DB)).find((j) => j.id === again.id)).toMatchObject({ status: 'done', added: 5 });
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM photos').get().n).toBe(6);
  });

  it('counts an item that keeps failing, and carries on with the rest', async () => {
    const { env, store } = siteEnv();
    const { records, files } = album(2);
    delete files['https://cvws.icloud-content.com/B/M1/'];
    const fake = fakeICloud(records, files);
    await queueLink(env, url, meta, { fetchImpl: fake });
    await runLinkQueue(env, store, { fetchImpl: fake, pause: noPause });
    const [job] = await listJobs(env.DB);
    expect(job).toMatchObject({ status: 'done', added: 1, failed: 1 });
    expect(job.error).toContain('couldn’t be downloaded');
  });

  it('turns old-style albums’ UTC dates into the time zone of whoever queued them', () => {
    expect(localIn('2020-07-04T23:30:00Z', 'America/New_York')).toBe('2020-07-04T19:30:00');
    expect(localIn('2020-01-04T23:30:00Z', 'America/New_York')).toBe('2020-01-04T18:30:00');
    expect(localIn('nope', 'UTC')).toBeUndefined();
    expect(localIn('2020-01-04T23:30:00Z', 'Not/AZone')).toBeUndefined();
  });

  it('finds the next item and the open links without reading through the queue', () => {
    const { env } = siteEnv();
    const plan = (sql, n) => env.DB.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(n).fill('x')).map((r) => r.detail);
    expect(plan(`SELECT n FROM link_job_items WHERE job_id = ? AND status = 'waiting' ORDER BY n LIMIT 1`, 1).join()).toMatch(/link_job_items_todo|PRIMARY/);
    expect(plan(`SELECT id, meta FROM link_jobs INDEXED BY link_jobs_open WHERE status IN ('waiting', 'running') ORDER BY created_at LIMIT 5`, 0).join()).toContain('link_jobs_open');
    expect(plan(`SELECT n FROM link_job_items WHERE job_id = ? AND status = 'waiting' ORDER BY n LIMIT 1`, 1).some((d) => /^SCAN/.test(d))).toBe(false);
    expect(plan(`SELECT id FROM link_jobs INDEXED BY link_jobs_line WHERE status IN ('waiting', 'running') ORDER BY line LIMIT 5`, 0).join()).toContain('link_jobs_line');
    expect(plan(`SELECT id FROM link_jobs INDEXED BY link_jobs_paused WHERE status = 'paused' ORDER BY line LIMIT 5`, 0).join()).toContain('link_jobs_paused');
  });
});

describe('links come in one at a time, and can be paused, resumed or cancelled', () => {
  const noPause = async () => {};
  // Several albums, each with its own photos (different bytes, so none counts as the same photo).
  const albums = (...sizes) => {
    const records = {}, files = {};
    let k = 0;
    sizes.forEach((n, a) => {
      records[a] = [];
      for (let i = 0; i < n; i++, k++) {
        records[a].push(master(`M${k}`, { file: `IMG_${k}.JPG` }), asset(`A${k}`, `M${k}`));
        files[`https://cvws.icloud-content.com/B/M${k}/`] = Uint8Array.from([...noExif.slice(0, -2), k % 250, Math.floor(k / 250), 0xff, 0xd9]);
      }
    });
    return { urls: sizes.map((_, a) => `https://photos.icloud.com/shared/album/0757B_album${a}_xyz`), records, files };
  };
  async function queueAll(env, set, metaFor = (a) => ({ ...meta, batchId: `batch-${a}` })) {
    const jobs = [];
    for (let a = 0; a < set.urls.length; a++) {
      const fake = fakeICloud(set.records[a], set.files);
      jobs.push((await queueLink(env, set.urls[a], metaFor(a), { fetchImpl: fake, now: new Date(Date.now() - 10000 + a * 1000) })).job);
    }
    return jobs;
  }
  const fetchAll = (set) => fakeICloud(Object.values(set.records).flat(), set.files);
  const items = (env, id) => env.DB.raw.prepare('SELECT COUNT(*) n FROM link_job_items WHERE job_id = ?').get(id).n;

  it('does not start the next link while the one ahead still has items waiting', async () => {
    const { env, store } = siteEnv();
    const set = albums(4, 2);
    const [first, second] = await queueAll(env, set);
    await runLinkQueue(env, store, { maxItems: 3, fetchImpl: fetchAll(set), pause: noPause });
    expect(items(env, second.id)).toBe(2);
    const jobs = await listJobs(env.DB);
    expect(jobs.map((j) => [j.id, j.place, j.status, j.added])).toEqual([[first.id, 1, 'running', 3], [second.id, 2, 'waiting', 0]]);
  });

  it('moves on past items that stopped part way, says why, and tries them again first (or now, with Retry)', async () => {
    const { env, store } = siteEnv();
    const set = albums(3, 2);
    const [first, second] = await queueAll(env, set);
    const fake = fetchAll(set);
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: fake, pause: noPause });
    // Its last 2 items were claimed 3 minutes ago by a runner that stopped part way (a big video).
    const ago = (ms) => new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');
    env.DB.raw.prepare(`UPDATE link_job_items SET status = 'working', tries = 3, claimed_at = ? WHERE job_id = ?`).run(ago(180000), first.id);
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: fake, pause: noPause });
    expect(items(env, second.id)).toBe(1); // the next link started
    let jobs = await listJobs(env.DB);
    expect(jobs[0]).toMatchObject({ id: first.id, added: 1, held: { count: 2 } });
    expect(Date.parse(jobs[0].held.retryAt) - Date.now()).toBeGreaterThan(6 * 60000);
    expect(jobs[1]).toMatchObject({ id: second.id, status: 'running', added: 1 });
    expect(jobs[1].held).toBeUndefined();
    // Retry: they come in next, ahead of the next link, each with another chance.
    await retryJob(env.DB, first.id);
    await runLinkQueue(env, store, { maxItems: 2, fetchImpl: fake, pause: noPause });
    jobs = await listJobs(env.DB);
    expect(jobs.find((j) => j.id === first.id)).toMatchObject({ added: 3, left: 0 });
    expect(items(env, second.id)).toBe(1);
  });

  it('says how many photos from each finished link are still waiting in Review', async () => {
    const { env, store } = siteEnv();
    const set = albums(3, 2);
    const [a, b] = await queueAll(env, set);
    await runLinkQueue(env, store, { fetchImpl: fetchAll(set), pause: noPause });
    let jobs = await listJobs(env.DB);
    expect(jobs.map((j) => [j.id, j.toReview])).toEqual([[b.id, 2], [a.id, 3]]);
    env.DB.raw.prepare("UPDATE photos SET faces_processed = 1 WHERE batch_id = 'batch-1'").run(); // all of b approved
    env.DB.raw.prepare("UPDATE photos SET faces_processed = 1 WHERE id = (SELECT id FROM photos WHERE batch_id = 'batch-0' LIMIT 1)").run();
    jobs = await listJobs(env.DB);
    expect(jobs.map((j) => [j.id, j.toReview])).toEqual([[b.id, 0], [a.id, 2]]);
    const plan = env.DB.raw.prepare(`EXPLAIN QUERY PLAN SELECT batch_id, COUNT(*) FROM photos INDEXED BY photos_batch_pending
      WHERE faces_processed = 0 AND batch_id IN ('x', 'y') GROUP BY batch_id`).all().map((r) => r.detail).join();
    expect(plan).toContain('photos_batch_pending');
  });

  it('does not show items that only just left as held', async () => {
    const { env } = siteEnv();
    const [first] = await queueAll(env, albums(2));
    env.DB.raw.prepare(`UPDATE link_job_items SET status = 'working', tries = 1, claimed_at = ? WHERE job_id = ?`)
      .run(new Date().toISOString().replace(/\.\d+Z$/, 'Z'), first.id);
    expect((await listJobs(env.DB))[0].held).toBeUndefined();
  });

  describe('late photos on an iCloud link', () => {
    const start = Date.now();
    const at = (min) => new Date(start + min * 60000);
    const part = (set, n) => fakeICloud(set.records[0].slice(0, n * 2), set.files); // the album as it lists its first n photos
    const watchedJob = async (env, id) => (await listJobs(env.DB)).find((j) => j.id === id);

    it('looks again by itself, and adds what turned up to the same group', async () => {
      const { env, store } = siteEnv();
      const set = albums(5);
      const { job } = await queueLink(env, set.urls[0], meta, { note: 'Lake', fetchImpl: part(set, 2), now: at(0) });
      expect(job).toMatchObject({ total: 2, recheckAt: at(0).toISOString().replace(/\.\d+Z$/, 'Z') });
      expect(await recheckDue(env, { fetchImpl: part(set, 5), now: at(1) })).toBe(false); // not in yet
      await runLinkQueue(env, store, { fetchImpl: part(set, 2), pause: noPause });
      expect(await recheckDue(env, { fetchImpl: part(set, 5), now: at(1) })).toBe(true); // in: straight away
      expect(await watchedJob(env, job.id)).toMatchObject({ status: 'waiting', total: 5, added: 2, left: 3, late: 3, note: 'Lake' });
      await runLinkQueue(env, store, { fetchImpl: part(set, 5), pause: noPause });
      expect(await watchedJob(env, job.id)).toMatchObject({ status: 'done', added: 5, toReview: 5 });
    });

    it('looks when the link is all in, then 5 minutes after more came in, then every 10, until nothing turned up', async () => {
      const { env, store } = siteEnv();
      const set = albums(5);
      const { job } = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 2), now: at(0) });
      const look = (n, min) => recheckDue(env, { fetchImpl: part(set, n), now: at(min) });
      const bringIn = (min, maxItems = 12) => runLinkQueue(env, store, { maxItems, fetchImpl: part(set, 5), pause: noPause, clock: () => +at(min) });
      await bringIn(8, 1);
      expect(await look(3, 9)).toBe(false); // still coming in
      await bringIn(20);
      expect(await look(3, 20)).toBe(true); // all in: straight away, one more
      expect(await look(4, 26)).toBe(false); // that one isn't in yet
      await bringIn(30);
      expect(await look(4, 34)).toBe(false);
      expect(await look(4, 35)).toBe(true); // 5 minutes after it came in, one more
      await bringIn(36);
      expect(await look(4, 45)).toBe(false);
      expect(await look(4, 46)).toBe(true); // 10 minutes after that one, nothing
      expect(await watchedJob(env, job.id)).toMatchObject({ status: 'done', total: 4, added: 4, late: 2, recheckAt: null });
      expect(await look(5, 90)).toBe(false);
    });

    it('stops after one look when nothing turned up, but gives a look that failed one more try', async () => {
      const { env, store } = siteEnv();
      const set = albums(2, 2);
      const down = async () => new Response('no', { status: 503 });
      const { job } = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 2), now: at(0) });
      await runLinkQueue(env, store, { fetchImpl: part(set, 2), pause: noPause });
      await recheckDue(env, { fetchImpl: part(set, 2), now: at(5) });
      expect((await watchedJob(env, job.id)).recheckAt).toBeNull();
      const b = (await queueLink(env, set.urls[1], meta, { fetchImpl: fakeICloud(set.records[1], set.files), now: at(6) })).job;
      await runLinkQueue(env, store, { fetchImpl: fakeICloud(set.records[1], set.files), pause: noPause });
      await recheckDue(env, { fetchImpl: down, now: at(11) });
      expect((await watchedJob(env, b.id)).recheckAt).toBeTruthy();
      await recheckDue(env, { fetchImpl: async () => { throw new Error('offline'); }, now: at(21) });
      expect((await watchedJob(env, b.id)).recheckAt).toBeNull();
    });

    it('does not add ones still coming in twice, and an early look keeps the planned one', async () => {
      const { env, store } = siteEnv();
      const set = albums(4);
      const { job } = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 3), now: at(0) });
      await runLinkQueue(env, store, { maxItems: 1, fetchImpl: part(set, 3), pause: noPause });
      expect(await checkNow(env, job.id, { fetchImpl: part(set, 4), now: at(1) })).toMatchObject({ found: 1, job: { total: 4, left: 3 } });
      const planned = (await watchedJob(env, job.id)).recheckAt;
      expect(await checkNow(env, job.id, { fetchImpl: part(set, 4), now: at(2) })).toMatchObject({ found: 0, job: { recheckAt: planned } });
      await runLinkQueue(env, store, { fetchImpl: part(set, 4), pause: noPause });
      expect(await watchedJob(env, job.id)).toMatchObject({ status: 'done', added: 4, dup: 0 });
    });

    it('tries ones that failed again, counting them once', async () => {
      const { env, store } = siteEnv();
      const set = albums(2);
      const { job } = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 2), now: at(0) });
      const { [Object.keys(set.files)[1]]: _, ...some } = set.files;
      await runLinkQueue(env, store, { fetchImpl: fakeICloud(set.records[0], some), pause: noPause });
      expect(await watchedJob(env, job.id)).toMatchObject({ added: 1, failed: 1 });
      await recheckDue(env, { fetchImpl: part(set, 2), now: at(6) });
      await runLinkQueue(env, store, { fetchImpl: part(set, 2), pause: noPause });
      expect(await watchedJob(env, job.id)).toMatchObject({ total: 2, added: 2, failed: 0, late: 0, recheckAt: null });
    });

    it('keeps checking an album with nothing new, joins a repeat paste to it, and can stop', async () => {
      const { env } = siteEnv();
      const set = albums(2);
      const first = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 0), now: at(0) });
      expect(first).toMatchObject({ nothing: true, job: { status: 'done', total: 0 } });
      expect(await recheckDue(env, { fetchImpl: part(set, 0), now: at(0.5) })).toBe(false); // given 5 minutes
      const again = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 2), now: at(1) });
      expect(again).toMatchObject({ again: true, found: 2, job: { id: first.job.id, status: 'waiting', total: 2 } });
      expect((await stopChecking(env.DB, first.job.id)).recheckAt).toBeNull();
      expect((await queueLink(env, albums(1, 1).urls[1], meta, { fetchImpl: part(set, 1), now: at(2) })).job.recheckAt).toBeTruthy();
    });

    it('stops checking a cancelled link', async () => {
      const { env } = siteEnv();
      const set = albums(2);
      const { job } = await queueLink(env, set.urls[0], meta, { fetchImpl: part(set, 1), now: at(0) });
      await cancelJob(env.DB, job.id);
      expect(await recheckDue(env, { fetchImpl: part(set, 2), now: at(6) })).toBe(false);
    });
  });

  it('takes a note given with the link', async () => {
    const { env } = siteEnv();
    const set = albums(1);
    const { job } = await queueLink(env, set.urls[0], meta, { note: ' Beach  week ', fetchImpl: fetchAll(set) });
    expect(job.note).toBe('Beach week');
  });

  it('keeps a note on a link, typed while it comes in or after, and clears it', async () => {
    const { env, store } = siteEnv();
    const set = albums(3);
    const [a] = await queueAll(env, set);
    const fake = fetchAll(set);
    expect(a.note).toBe('');
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: fake, pause: noPause });
    expect(await setNote(env.DB, a.id, '  Lake trip\n with cousins ')).toMatchObject({ note: 'Lake trip with cousins', status: 'running' });
    await runLinkQueue(env, store, { fetchImpl: fake, pause: noPause });
    expect((await listJobs(env.DB))[0]).toMatchObject({ status: 'done', added: 3, note: 'Lake trip with cousins' });
    expect((await setNote(env.DB, a.id, 'x'.repeat(500))).note).toHaveLength(200);
    expect((await setNote(env.DB, a.id, ' ')).note).toBe('');
    expect(await setNote(env.DB, 'nope', 'hi')).toBeNull();
  });

  it('pauses a link so the next one comes in, then resumes it just behind the one coming in', async () => {
    const { env, store } = siteEnv();
    const set = albums(4, 2, 2);
    const [a, b, c] = await queueAll(env, set);
    const fake = fetchAll(set);
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: fake, pause: noPause });
    expect(await pauseJob(env.DB, a.id)).toMatchObject({ status: 'paused', added: 1, left: 3 });
    expect(items(env, a.id)).toBe(3); // kept for later
    // Paused links stay listed (after the ones in line), and the next link moves to the front.
    let jobs = await listJobs(env.DB);
    expect(jobs.map((j) => [j.id, j.status, j.place])).toEqual([[b.id, 'waiting', 1], [c.id, 'waiting', 2], [a.id, 'paused', undefined]]);
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: fake, pause: noPause }); // b is now coming in
    expect(await resumeJob(env.DB, a.id)).toMatchObject({ status: 'waiting' });
    jobs = await listJobs(env.DB);
    expect(jobs.map((j) => j.id)).toEqual([b.id, a.id, c.id]);
    expect(await runLinkQueue(env, store, { fetchImpl: fake, pause: noPause })).toMatchObject({ more: false });
    jobs = await listJobs(env.DB);
    for (const j of jobs) expect(j).toMatchObject({ status: 'done', left: 0 });
    expect(jobs.find((j) => j.id === a.id).added).toBe(4);
  });

  it('keeps a paused link listed after two days, and pasting it again gives back the paused one', async () => {
    const { env } = siteEnv();
    const set = albums(2);
    const [a] = await queueAll(env, set);
    await pauseJob(env.DB, a.id);
    const later = new Date(Date.now() + 5 * 86400000);
    expect((await listJobs(env.DB, { now: later })).map((j) => j.id)).toEqual([a.id]);
    expect(await queueLink(env, a.url, meta, { fetchImpl: fetchAll(set) })).toMatchObject({ already: true, job: { id: a.id, status: 'paused' } });
  });

  it('cancels a link, keeping what came in unless asked to remove it', async () => {
    const { env, store } = siteEnv();
    const set = albums(4, 2);
    const [a, b] = await queueAll(env, set);
    await runLinkQueue(env, store, { maxItems: 2, fetchImpl: fetchAll(set), pause: noPause });
    const r = await cancelJob(env.DB, a.id);
    expect(r).toMatchObject({ removed: 0, job: { status: 'stopped', added: 2, left: 2, removed: false } });
    expect(items(env, a.id)).toBe(0);
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM photos').get().n).toBe(2);
    // The next link starts.
    expect((await listJobs(env.DB))[0]).toMatchObject({ id: b.id, place: 1 });
    // Older pages' Stop does the same.
    expect(await stopJob(env.DB, b.id)).toMatchObject({ status: 'stopped' });
  });

  it('cancel and delete: only what the link brought in is deleted for good, named or not', async () => {
    const { env, store, objects } = siteEnv();
    const set = albums(3, 1);
    // Both links came in the same email, with a photo attached to it: they share its batch.
    const [a] = await queueAll(env, set, () => ({ ...meta, batchId: 'email-batch' }));
    env.DB.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, batch_id) VALUES ('attached', 'k', 'image/jpeg', '2020-01-01T00:00:00', 'exif', 'email-batch')`).run();
    await runLinkQueue(env, store, { maxItems: 2, fetchImpl: fetchAll(set), pause: noPause });
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM photos').get().n).toBe(3);
    const fromA = env.DB.raw.prepare('SELECT photo_id FROM link_job_photos WHERE job_id = ?').all(a.id).map((x) => x.photo_id);
    expect(fromA).toHaveLength(2);
    env.DB.raw.prepare(`UPDATE photos SET caption = 'Named already' WHERE id = ?`).run(fromA[0]);
    const r = await cancelJob(env.DB, a.id, { remove: true, bucket: env.PHOTOS });
    expect(r).toMatchObject({ removed: 2, job: { status: 'stopped', removed: true } });
    const left = env.DB.raw.prepare('SELECT id FROM photos ORDER BY id').all().map((x) => x.id);
    expect(left).toEqual(['attached']);
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM trash').get().n).toBe(0); // not in the Trash: gone
    expect(objects.size).toBe(0);
    // Pasting the link again would bring them back.
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM link_imports').get().n).toBe(0);
  });

  it('an item on its way when the link was cancelled with delete is deleted too', async () => {
    const { env, store } = siteEnv();
    const set = albums(2);
    const [a] = await queueAll(env, set);
    const fake = fetchAll(set);
    let cancelled = false;
    // Cancel while the first photo is being downloaded.
    const slow = async (u, init) => {
      if (!cancelled && u.includes('icloud-content')) { cancelled = true; await cancelJob(env.DB, a.id, { remove: true, bucket: env.PHOTOS, now: new Date(Date.now() + 1000) }); }
      return fake(u, init);
    };
    await runLinkQueue(env, store, { maxItems: 1, fetchImpl: slow, pause: noPause });
    expect(cancelled).toBe(true);
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM photos').get().n).toBe(0);
    expect(env.DB.raw.prepare('SELECT COUNT(*) n FROM trash').get().n).toBe(0);
  });
});
