// "Add from a link" for Google Drive folders, Google Photos albums, OneDrive and WeTransfer
// (src/link-services/), each against a fake service that answers the way the real one is known to.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { findService } from '../src/link-services/index.js';
import { parseFolderPage } from '../src/link-services/google-drive.js';
import { parseBatch } from '../src/link-services/google-photos.js';
import { shareId } from '../src/link-services/onedrive.js';
import { lookLink, fetchLinkItem } from '../src/link-import.js';
import { findLinks } from '../src/links.js';

const withExif = new Uint8Array(readFileSync(new URL('./fixtures/with-exif.jpg', import.meta.url)));
const noExif = new Uint8Array(readFileSync(new URL('./fixtures/no-exif.jpg', import.meta.url)));
const file = (bytes, type = 'image/jpeg', name = '') => new Response(bytes, { headers: { 'Content-Type': type,
  'Content-Length': String(bytes.byteLength), ...(name ? { 'Content-Disposition': `attachment; filename="${name}"` } : {}) } });

function siteEnv() {
  const DB = memoryD1();
  const env = { DB, PHOTOS: { put: async () => {} } };
  const store = {
    putObject: async () => {},
    listPeople: async () => [],
    findByHash: async (hash) => (await DB.prepare('SELECT id FROM photos WHERE hash = ?').bind(hash).first())?.id || null,
    insertPhoto: async (row) => {
      await DB.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, caption, sender, hash, batch_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(row.id, row.r2_key, row.content_type, row.taken_at, row.taken_at_source,
        row.lat, row.lon, row.caption, row.sender, row.hash, row.batch_id).run();
    },
    mergeInto: async () => {},
  };
  return { env, store };
}
const meta = { tags: [], personIds: [], sender: 'Sam', batchId: 'b1' };

/** Looks at a link, then brings in everything it listed. */
async function bringAll(env, store, url, fake) {
  const found = await lookLink(env, url, fake);
  const results = [];
  for (const item of found.items || []) results.push(await fetchLinkItem(env, store, { url, item }, meta, { fetchImpl: fake }));
  return { found, results };
}

describe('which service a link belongs to', () => {
  it('recognizes each kind of link', () => {
    const id = (u) => findService(u)?.service.id || null;
    expect(id('https://drive.google.com/drive/folders/1AbCdEfGhIjK?usp=sharing')).toBe('gdrive');
    expect(id('https://drive.google.com/file/d/1AbCdEfGhIjK/view')).toBe('gdrive');
    expect(id('https://photos.app.goo.gl/AbCd1234')).toBe('gphotos');
    expect(id('https://photos.google.com/share/AF1QipAbcdefghij?key=xyz')).toBe('gphotos');
    expect(id('https://photos.google.com/share/AF1QipAbcdefghij')).toBe(null); // no key: not shared by link
    expect(id('https://1drv.ms/f/c/918879c9b833df87/IQDLN?e=x')).toBe('onedrive');
    expect(id('https://onedrive.live.com/?redeem=abc')).toBe('onedrive');
    expect(id('https://acme-my.sharepoint.com/:i:/g/personal/x/abc')).toBe('onedrive');
    expect(id('https://we.tl/t-AbCdEf123')).toBe('wetransfer');
    expect(id('https://wetransfer.com/downloads/abc123/def456')).toBe('wetransfer');
    expect(id('https://wetransfer.com/downloads/abc123/rcpt/def456')).toBe('wetransfer');
    expect(id('https://wetransfer.com/pricing')).toBe(null);
    expect(id('https://example.com/x.jpg')).toBe(null);
  });

  it('looks again only at albums and folders that can still be filling up', () => {
    const grows = (u, kind) => { const { service, link } = findService(u); return !!service.grows?.(link, kind); };
    expect(grows('https://drive.google.com/drive/folders/1AbCdEfGhIjK', 'album')).toBe(true);
    expect(grows('https://drive.google.com/file/d/1AbCdEfGhIjK/view', 'file')).toBe(false);
    expect(grows('https://photos.app.goo.gl/AbCd1234', 'file')).toBe(true); // an album with one photo so far
    expect(grows('https://1drv.ms/i/c/918879c9b833df87/IQDLN?e=x', 'file')).toBe(false);
    expect(grows('https://www.dropbox.com/scl/fo/abc/HASH?rlkey=k&dl=0', 'album')).toBe(true);
    expect(grows('https://www.dropbox.com/scl/fo/abc/HASH?rlkey=k&dl=0&preview=a.jpg', 'file')).toBe(false);
    expect(grows('https://we.tl/t-AbCdEf123', 'album')).toBe(false);
  });

  it('puts emailed albums and folders in the link queue', () => {
    const links = findLinks('https://photos.app.goo.gl/AbCd1234 https://we.tl/t-AbCdEf123 https://drive.google.com/drive/folders/1AbCdEfGhIjK', '');
    expect(links.map((l) => [l.provider, !!l.album])).toEqual([['Google Photos', true], ['WeTransfer', true], ['Google Drive folder', true]]);
  });
});

describe('Google Drive folders', () => {
  const page = (title, entries) => `<html><head><title>${title}</title></head><body><div class="folder-view">${entries.map(([id, name, folder]) =>
    `<div class="flip-entry" id="entry-${id}" tabindex="0"><div class="flip-entry-info"><a href="https://drive.google.com/${folder ? `drive/folders/${id}` : `file/d/${id}/view?usp=drive_web`}" target="_blank">` +
    `<div class="flip-entry-title">${name}</div></a></div></div>`).join('')}</div></body></html>`;

  it('reads the embedded folder view', () => {
    const p = parseFolderPage(page('Beach &amp; pool', [['FILE1aaaaaa', 'IMG_1.JPG'], ['SUBaaaaaaaa', 'More', true]]));
    expect(p).toEqual({ title: 'Beach & pool', files: [{ id: 'FILE1aaaaaa', name: 'IMG_1.JPG' }], folders: [{ id: 'SUBaaaaaaaa', rk: '' }] });
  });

  it('brings in photos and videos from the folder and folders inside it, skipping other files', async () => {
    const { env, store } = siteEnv();
    const calls = [];
    const fake = async (url) => {
      calls.push(url);
      if (url.includes('embeddedfolderview?id=TOPaaaaaaaaa')) return new Response(page('Lake 2026', [['FILE1aaaaaa', 'IMG_1.JPG'], ['DOCaaaaaaaa', 'notes.docx'], ['SUBaaaaaaaa', 'Day 2', true]]));
      if (url.includes('embeddedfolderview?id=SUBaaaaaaaa')) return new Response(page('Day 2', [['FILE2aaaaaa', 'IMG_2.JPG'], ['VIDaaaaaaaa', 'clip.MOV']]));
      if (url.includes('download?id=FILE1aaaaaa')) return file(withExif, 'image/jpeg', 'IMG_1.JPG');
      if (url.includes('download?id=FILE2aaaaaa')) return file(noExif, 'application/octet-stream', 'IMG_2.JPG');
      if (url.includes('download?id=VIDaaaaaaaa')) return file(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), 'video/quicktime', 'clip.MOV');
      return new Response('nope', { status: 404 });
    };
    const url = 'https://drive.google.com/drive/folders/TOPaaaaaaaaa?usp=sharing';
    const { found, results } = await bringAll(env, store, url, fake);
    expect(found).toMatchObject({ kind: 'album', title: 'Lake 2026', total: 3, already: 0 });
    expect(found.items.map((i) => [i.name, i.video])).toEqual([['IMG_1.JPG', false], ['IMG_2.JPG', false], ['clip.MOV', true]]);
    expect(results.every((r) => r.id && !r.error)).toBe(true);
    expect(calls.some((u) => u.includes('notes.docx') || u.includes('DOCaaaaaaaa'))).toBe(false);
    // Pasting it again: nothing new.
    const again = await lookLink(env, url, fake);
    expect(again).toMatchObject({ total: 3, already: 3, items: [] });
  });

  it('explains a folder that isn’t shared', async () => {
    const { env } = siteEnv();
    const fake = async () => new Response('<html>Sign in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    expect((await lookLink(env, 'https://drive.google.com/drive/folders/TOPaaaaaaaaa', fake)).error).toContain('Anyone with the link');
  });
});

describe('Google Photos shared albums', () => {
  const answer = (parts) => `)]}'\n\n${parts.map(([id, data, n]) => {
    const row = JSON.stringify([['wrb.fr', id, JSON.stringify(data), null, null, null, String(n)]]);
    return `${row.length}\n${row}`;
  }).join('\n')}\n`;

  it('reads batchexecute answers, with or without length lines', () => {
    expect(parseBatch(answer([['snAcKc', [1, 2], 1]]), 1)).toEqual([[1, 2]]);
    expect(parseBatch(`)]}'\n${JSON.stringify([['wrb.fr', 'x', '"a"', null, null, null, '2'], ['wrb.fr', 'x', '"b"', null, null, null, '1']])}`, 2)).toEqual(['b', 'a']);
  });

  it('follows the short link, lists every page, and brings in originals with captions', async () => {
    const { env, store } = siteEnv();
    const base = 'https://lh3.googleusercontent.com/pw/';
    const fake = async (url, init = {}) => {
      if (url === 'https://photos.app.goo.gl/AbCd1234') {
        const r = new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
        Object.defineProperty(r, 'url', { value: 'https://photos.google.com/share/AF1QipAlbum1234?key=KEY1' });
        return r;
      }
      if (url.includes('batchexecute')) {
        const req = JSON.parse(new URLSearchParams(init.body).get('f.req'))[0];
        if (req[0][0] === 'snAcKc') {
          const [id, token, , key] = JSON.parse(req[0][1]);
          expect([id, key]).toEqual(['AF1QipAlbum1234', 'KEY1']);
          if (!token) return new Response(answer([['snAcKc', [null, [['P1', [`${base}one`, 4000, 3000], 1765000000000]], 'NEXT', ['AF1QipAlbum1234', 'Fall hike']], 1]]));
          return new Response(answer([['snAcKc', [null, [['V1', [`${base}vid`, 1920, 1080], 1765100000000]], null, ['AF1QipAlbum1234', 'Fall hike']], 1]]));
        }
        return new Response(answer(req.map(([, args], i) => {
          const [pid] = JSON.parse(args);
          return ['fDcn4b', [pid === 'P1' ? [pid, 'At the top!', 'IMG_100.JPG', 1765000000000, null, 5000] : [pid, null, 'MOV_7.MOV', 1765100000000, null, 9000]], i + 1];
        })));
      }
      if (url === `${base}one=d`) return file(noExif, 'image/jpeg');
      if (url === `${base}vid=dv`) return file(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), 'video/mp4');
      return new Response('nope', { status: 404 });
    };
    const url = 'https://photos.app.goo.gl/AbCd1234';
    const found = await lookLink(env, url, fake);
    expect(found.grows).toBe(true);
    expect(found).toMatchObject({ kind: 'album', title: 'Fall hike', total: 2, utcDates: true });
    expect(found.items.map((i) => [i.name, i.video, i.caption, i.date])).toEqual([
      ['IMG_100.JPG', false, 'At the top!', '2025-12-06T05:46:40.000Z'], ['MOV_7.MOV', true, '', '2025-12-07T09:33:20.000Z']]);
    // The queue turns the UTC moment into local time before fetching (like old iCloud albums).
    const r = await fetchLinkItem(env, store, { url, item: { ...found.items[0], localDate: '2025-12-06T00:46:40' } }, meta, { fetchImpl: fake });
    expect(r.id).toBeTruthy();
    const row = await env.DB.prepare('SELECT caption, taken_at FROM photos WHERE id = ?').bind(r.id).first();
    expect(row).toEqual({ caption: 'At the top!', taken_at: '2025-12-06T00:46:40' });
    expect((await fetchLinkItem(env, store, { url, item: found.items[1] }, meta, { fetchImpl: fake })).id).toBeTruthy();
  });

  it('won’t download from anywhere but Google’s photo servers', async () => {
    const { env, store } = siteEnv();
    const r = await fetchLinkItem(env, store, { url: 'https://photos.app.goo.gl/AbCd1234', item: { source: 'X', url: 'https://evil.example/x' } }, meta, { fetchImpl: async () => file(noExif) });
    expect(r.error).toContain('couldn’t be opened');
  });
});

describe('OneDrive', () => {
  it('encodes the share id the way the shares API wants', () => {
    expect(shareId('https://1drv.ms/f/s!AbC?e=x')).toBe('u!aHR0cHM6Ly8xZHJ2Lm1zL2YvcyFBYkM_ZT14');
  });

  it('gets a guest pass, lists the folder and folders inside it, and fetches fresh download links', async () => {
    const { env, store } = siteEnv();
    const url = 'https://1drv.ms/f/c/918879c9b833df87/AbCdEf?e=x';
    const sid = shareId(url);
    const api = 'https://my.microsoftpersonalcontent.com/_api/v2.0';
    let passes = 0;
    const fake = async (u, init = {}) => {
      if (u === 'https://api-badgerp.svc.ms/v1.0/token') { passes++; return Response.json({ token: 'GUEST' }); }
      if (u.startsWith(api)) {
        expect(init.headers.Authorization).toBe('Badger GUEST');
        if (u === `${api}/shares/${sid}/driveitem?$expand=children`) {
          return Response.json({ id: 'ROOT', name: 'Christmas', folder: {}, children: [
            { id: 'A', name: 'IMG_1.JPG', size: 10, file: { mimeType: 'image/jpeg' } },
            { id: 'D', name: 'list.xlsx', size: 10, file: { mimeType: 'application/vnd.ms-excel' } },
            { id: 'SUB', name: 'Eve', folder: { childCount: 1 } }] });
        }
        if (u === `${api}/shares/${sid}/items/SUB/children?$top=200`) return Response.json({ value: [{ id: 'B', name: 'VID.MP4', size: 20, file: { mimeType: 'video/mp4' }, video: {} }] });
        if (u === `${api}/shares/${sid}/items/A`) return Response.json({ id: 'A', name: 'IMG_1.JPG', size: 10, '@content.downloadUrl': 'https://dl.example/A' });
      }
      if (u === 'https://dl.example/A') return file(withExif, 'image/jpeg');
      return new Response('nope', { status: 401 });
    };
    const found = await lookLink(env, url, fake);
    expect(found.grows).toBe(true);
    expect(found).toMatchObject({ kind: 'album', title: 'Christmas', total: 2 });
    expect(found.items.map((i) => [i.source, i.video])).toEqual([['A', false], ['B', true]]);
    expect(found.items[0].download).toBeUndefined(); // short-lived: asked for again when fetching
    const r = await fetchLinkItem(env, store, { url, item: found.items[0] }, meta, { fetchImpl: fake });
    expect(r.id).toBeTruthy();
    expect(passes).toBe(2);
  });

  it('explains work or school folders', async () => {
    const { env } = siteEnv();
    expect((await lookLink(env, 'https://acme-my.sharepoint.com/:f:/g/personal/x/abc', async () => new Response(''))).error).toContain('work or school');
  });
});

describe('WeTransfer', () => {
  it('follows the short link, lists the files and fetches each one on its own', async () => {
    const { env, store } = siteEnv();
    const posts = [];
    const fake = async (u, init = {}) => {
      if (u === 'https://we.tl/t-AbCdEf123') {
        const r = new Response('');
        Object.defineProperty(r, 'url', { value: 'https://wetransfer.com/downloads/TRANSFER1/HASH1' });
        return r;
      }
      if (u === 'https://wetransfer.com/') {
        return new Response('<meta name="csrf-token" content="TOKEN">', { headers: { 'Set-Cookie': '_session=S1; path=/; HttpOnly' } });
      }
      if (u.startsWith('https://wetransfer.com/api/v4/transfers/TRANSFER1/')) {
        const body = JSON.parse(init.body);
        posts.push([u.split('/').pop(), body, init.headers['X-CSRF-Token'], init.headers.Cookie]);
        if (u.endsWith('/prepare-download')) return Response.json({ state: 'downloadable', display_name: 'Wedding', items: [
          { id: 'F1', name: 'DSC_1.JPG', size: 100 }, { id: 'F2', name: 'readme.txt', size: 1 }, { id: 'F3', name: 'first dance.mp4', size: 200 }] });
        if (u.endsWith('/download')) return Response.json({ direct_link: `https://download.wetransfer.com/${body.file_ids[0]}` });
      }
      if (u === 'https://download.wetransfer.com/F1') return file(withExif, 'image/jpeg', 'DSC_1.JPG');
      return new Response('nope', { status: 404 });
    };
    const url = 'https://we.tl/t-AbCdEf123';
    const found = await lookLink(env, url, fake);
    expect(found.grows).toBe(false);
    expect(found).toMatchObject({ kind: 'album', title: 'Wedding', total: 2 });
    expect(found.items.map((i) => [i.name, i.video])).toEqual([['DSC_1.JPG', false], ['first dance.mp4', true]]);
    const r = await fetchLinkItem(env, store, { url, item: found.items[0] }, meta, { fetchImpl: fake });
    expect(r.id).toBeTruthy();
    expect(posts[0]).toEqual(['prepare-download', { security_hash: 'HASH1' }, 'TOKEN', '_session=S1']);
    expect(posts[1][1]).toEqual({ security_hash: 'HASH1', intent: 'single_file', file_ids: ['F1'] });
  });

  it('explains an expired transfer', async () => {
    const { env } = siteEnv();
    const fake = async (u) => (u.includes('/api/') ? Response.json({ state: 'expired' }) : new Response(''));
    expect((await lookLink(env, 'https://wetransfer.com/downloads/T/H', fake)).error).toContain('expired');
  });
});
