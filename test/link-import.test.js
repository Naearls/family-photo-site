// "Add from a link" (src/link-import.js, src/icloud.js): iCloud shared albums, new and old style,
// with a fake iCloud that answers like the real one did on 2026-12-09.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { parseAlbumLink, streamHost, readBplist, ckDate, ckPlace, ckResource } from '../src/icloud.js';
import { lookLink, fetchLinkItem } from '../src/link-import.js';
import { findLinks, fetchLink } from '../src/links.js';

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
    expect((await lookLink(env, 'https://drive.google.com/drive/folders/1Zz')).error).toContain('folder');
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
