import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { shareApiRoutes, sharedRoutes, createShare, byteRange, removeEndedFiles, removeStrayFiles } from '../src/share.js';
import { mergeIntoStatements, splitMerge } from '../src/near-dupes.js';

function memoryR2() {
  const files = new Map();
  const obj = (k, bytes) => ({
    size: bytes.byteLength,
    writeHttpMetadata: (h) => h.set('Content-Type', files.get(k).type),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    body: bytes,
  });
  return {
    files,
    put: async (k, bytes, type) => { files.set(k, { bytes: new Uint8Array(bytes), type: typeof type === 'string' ? type : type?.httpMetadata?.contentType, uploaded: new Date(NOW) }); },
    head: async (k) => (files.has(k) ? { ...obj(k, files.get(k).bytes), httpMetadata: { contentType: files.get(k).type } } : null),
    delete: async (keys) => { for (const k of [].concat(keys)) files.delete(k); },
    list: async ({ prefix }) => ({ objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, uploaded: files.get(key).uploaded })), truncated: false }),
    get: async (k, opts) => {
      if (!files.has(k)) return null;
      const b = files.get(k).bytes;
      return obj(k, opts?.range ? b.subarray(opts.range.offset, opts.range.offset + opts.range.length) : b);
    },
  };
}

// A JPEG with an EXIF block holding Orientation = 6 and a GPS-ish marker string, plus picture data.
function jpegWithExif(orientation = 6) {
  const le = (n) => [n & 255, n >> 8];
  const tiff = [0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, ...le(1), ...le(0x0112), ...le(3), 1, 0, 0, 0, ...le(orientation), 0, 0, 0, 0, 0, 0,
    ...[...'GPS-SECRET-PLACE'].map((c) => c.charCodeAt(0))];
  const app1 = [...[...'Exif'].map((c) => c.charCodeAt(0)), 0, 0, ...tiff];
  const jfif = [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  return new Uint8Array([0xff, 0xd8,
    0xff, 0xe0, 0, jfif.length + 2, ...jfif,
    0xff, 0xe1, 0, app1.length + 2, ...app1,
    0xff, 0xfe, 0, 7, ...[...'hello'].map((c) => c.charCodeAt(0)),
    0xff, 0xda, 0, 2, 1, 2, 3, 4, 0xff, 0xd9]);
}
const text = (b) => String.fromCharCode(...b);

let env;
const NOW = Date.parse('2026-12-03T12:00:00Z');
beforeEach(async () => {
  env = { DB: memoryD1(), PHOTOS: memoryR2(), SITE_URL: 'https://photos.test' };
  const add = (id, day, type = 'image/jpeg') => env.DB.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, caption)
    VALUES (?, ?, ?, ?, 'exif', ?)`).run(id, `originals/2024/${id}.${type === 'video/mp4' ? 'mp4' : 'jpg'}`, type, `2024-06-${day}T10:00:00`, `Caption ${id}`);
  for (const [i, id] of ['a', 'b', 'c', 'd', 'e'].entries()) {
    add(id, String(10 + i));
    env.DB.raw.prepare("INSERT INTO tags (photo_id, tag) VALUES (?, 'beach')").run(id);
    await env.PHOTOS.put(`originals/2024/${id}.jpg`, jpegWithExif(), 'image/jpeg');
  }
  add('secret', '20');
  add('v', '21', 'video/mp4');
  await env.PHOTOS.put('originals/2024/secret.jpg', jpegWithExif(), 'image/jpeg');
  await env.PHOTOS.put('originals/2024/v.mp4', new Uint8Array(1000).map((_, i) => i % 256), 'video/mp4');
  env.DB.raw.prepare("INSERT INTO people (id, name) VALUES (1, 'Emma')").run();
  env.DB.raw.prepare('INSERT INTO photo_people (photo_id, person_id) VALUES (?, 1)').run('a');
});

const api = (method, path, body) => {
  const url = new URL(`https://photos.test${path}`);
  return shareApiRoutes(new Request(url, { method, body: body && JSON.stringify(body) }), url, env, NOW);
};
const visit = (path, { headers = {}, now = NOW } = {}) => {
  const url = new URL(`https://photos.test${path}`);
  return sharedRoutes(new Request(url, { headers }), url, env, now);
};

describe('share links', () => {
  it('makes a link to one photo that works without logging in, and shows nothing else', async () => {
    const res = await api('POST', '/api/shares', { kind: 'photo', target: 'a', days: 30, name: 'Grandma' });
    const { share } = await res.json();
    expect(share.token).toMatch(/^[\w-]{22}$/);
    expect(share.url).toBe(`https://photos.test/s/${share.token}`);
    expect(share.expires_at).toBe('2027-01-02T12:00:00Z');

    const page = await visit(`/s/${share.token}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Caption a');
    expect(html).toContain(`/s/${share.token}/full/a`);
    expect(html).toContain('noindex');
    expect(html).not.toContain('Emma'); // who is in it stays private
    expect(html).not.toMatch(/href="\/(?!s\/|favicon\.svg)/); // no links into the rest of the site

    // The picture goes out exactly as stored, camera details and all.
    const pic = await visit(`/s/${share.token}/full/a`);
    expect(pic.status).toBe(200);
    const bytes = new Uint8Array(await pic.arrayBuffer());
    expect([...bytes]).toEqual([...jpegWithExif()]);
    expect(text(bytes)).toContain('GPS-SECRET-PLACE');

    // Another photo can't be reached through this link.
    expect((await visit(`/s/${share.token}/full/secret`)).status).toBe(404);
    expect((await visit(`/s/${share.token}/full/b`)).status).toBe(404);

    const { shares } = await (await api('GET', '/api/shares')).json();
    expect(shares).toHaveLength(1);
    expect(shares[0]).toMatchObject({ kind: 'photo', target: 'a', created_by: 'Grandma', views: 1, photo_exists: true });
  });

  it('stops working when stopped, when it runs out, or when the photo is deleted', async () => {
    const { share } = await (await api('POST', '/api/shares', { kind: 'photo', target: 'a', days: 7 })).json();
    expect((await visit(`/s/${share.token}`, { now: NOW + 8 * 86400_000 })).status).toBe(410);
    expect((await visit(`/s/${share.token}/full/a`, { now: NOW + 8 * 86400_000 })).status).toBe(410);
    expect((await visit(`/s/${share.token}`)).status).toBe(200);

    env.DB.raw.prepare("DELETE FROM tags WHERE photo_id = 'a'").run();
    env.DB.raw.prepare("DELETE FROM photo_people WHERE photo_id = 'a'").run();
    env.DB.raw.prepare("DELETE FROM photos WHERE id = 'a'").run();
    expect((await visit(`/s/${share.token}`)).status).toBe(410);
    expect((await visit(`/s/${share.token}/full/a`)).status).toBe(404);

    const { share: s2 } = await (await api('POST', '/api/shares', { kind: 'photo', target: 'b', days: 0 })).json();
    expect(s2.expires_at).toBe(null);
    expect((await visit(`/s/${s2.token}`, { now: NOW + 3650 * 86400_000 })).status).toBe(200);
    expect((await api('DELETE', `/api/shares/${s2.token}`)).status).toBe(200);
    expect((await visit(`/s/${s2.token}`)).status).toBe(410);
    const { shares } = await (await api('GET', '/api/shares?kind=photo&target=b')).json();
    expect(shares).toHaveLength(0);
  });

  it('refuses made-up tokens, unknown photos and odd expiry choices', async () => {
    expect((await visit('/s/not-a-real-token-at-all')).status).toBe(410);
    expect((await visit('/s/x')).status).toBe(410);
    expect((await api('POST', '/api/shares', { kind: 'photo', target: 'nope' })).status).toBe(404);
    expect((await api('POST', '/api/shares', { kind: 'photo', target: 'a', days: 5 })).status).toBe(400);
    expect((await api('POST', '/api/shares', { kind: 'everything', target: 'a' })).status).toBe(400);
  });

  it('shares an album: its photos only', async () => {
    const { share } = await (await api('POST', '/api/shares', { kind: 'album', target: 'tag:beach', days: 30 })).json();
    expect(share.title).toBe('#beach');
    const html = await (await visit(`/s/${share.token}`)).text();
    expect(html).toContain('5 photos');
    for (const id of ['a', 'b', 'c', 'd', 'e']) expect(html).toContain(`/s/${share.token}/full/${id}`);
    expect(html).not.toContain('secret');
    expect((await visit(`/s/${share.token}/thumb/c`)).status).toBe(200);
    expect((await visit(`/s/${share.token}/full/secret`)).status).toBe(404);
    expect((await api('POST', '/api/shares', { kind: 'album', target: 'tag:nothing' })).status).toBe(404);
  });

  it('shares a hand-picked list: those photos only, in the order picked', async () => {
    const res = await api('POST', '/api/shares', { kind: 'list', photoIds: ['c', 'secret', 'a', 'gone', 'a'], title: '  Summer  picks ', days: 7, name: 'Sam' });
    const { share } = await res.json();
    expect(share).toMatchObject({ kind: 'list', title: 'Summer picks', photo_count: 3 });
    const html = await (await visit(`/s/${share.token}`)).text();
    expect(html).toContain('Summer picks');
    expect(html).toContain('3 photos · from Sam');
    const order = ['c', 'secret', 'a'].map((id) => html.indexOf(`/s/${share.token}/full/${id}`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(html).not.toContain(`/full/b`);
    expect((await visit(`/s/${share.token}/full/secret`)).status).toBe(200);
    expect((await visit(`/s/${share.token}/full/b`)).status).toBe(404);

    const { shares } = await (await api('GET', '/api/shares')).json();
    expect(shares[0]).toMatchObject({ kind: 'list', photo_count: 3, photo_exists: true, r2_key: 'originals/2024/c.jpg' });

    // A photo deleted later just drops out of the list.
    env.DB.raw.prepare("DELETE FROM tags WHERE photo_id = 'c'").run();
    env.DB.raw.prepare("DELETE FROM photos WHERE id = 'c'").run();
    expect(await (await visit(`/s/${share.token}`)).text()).toContain('2 photos');

    expect((await api('POST', '/api/shares', { kind: 'list', photoIds: ['nope'] })).status).toBe(400);
    expect((await api('POST', '/api/shares', { kind: 'list', photoIds: Array.from({ length: 301 }, (_, i) => `p${i}`) })).status).toBe(400);
  });

  it('shares a photo still waiting in Review, and the link keeps working once it is approved', async () => {
    env.DB.raw.prepare("UPDATE photos SET faces_processed = 0 WHERE id = 'a'").run();
    const { share } = await (await api('POST', '/api/shares', { kind: 'photo', target: 'a', days: 7 })).json();
    expect(await (await visit(`/s/${share.token}`)).text()).toContain('/full/a"');
    env.DB.raw.prepare("UPDATE photos SET faces_processed = 1, caption = 'Named in Review' WHERE id = 'a'").run();
    const html = await (await visit(`/s/${share.token}`)).text();
    expect(html).toContain('/full/a"');
    expect(html).toContain('Named in Review');
    expect((await visit(`/s/${share.token}/full/a`)).status).toBe(200);
  });

  it('follows a photo that was merged into a copy, and goes back when they are split apart', async () => {
    const one = (await (await api('POST', '/api/shares', { kind: 'photo', target: 'a', days: 7 })).json()).share;
    const list = (await (await api('POST', '/api/shares', { kind: 'list', photoIds: ['a', 'b', 'c'], days: 7 })).json()).share;
    const get = (id) => env.DB.raw.prepare('SELECT * FROM photos WHERE id = ?').get(id);
    const none = { dropTags: [], dropPeople: [], keepTags: [], keepPeople: [], dist: 1 };
    await env.DB.batch(mergeIntoStatements(env.DB, get('b'), get('a'), none));

    expect(await (await visit(`/s/${one.token}`)).text()).toContain('/full/b"');
    expect((await visit(`/s/${one.token}/full/b`)).status).toBe(200);
    expect((await visit(`/s/${one.token}/full/a`)).status).toBe(200); // a page left open
    expect((await visit(`/s/${one.token}/full/secret`)).status).toBe(404);
    expect(await (await visit(`/s/${list.token}`)).text()).toContain('2 photos'); // a and b are one photo now
    expect((await visit(`/s/${list.token}/full/a`)).status).toBe(200);
    expect((await visit(`/s/${list.token}/full/secret`)).status).toBe(404);

    // The kept photo lists the link, Shared links shows its picture, and the old id can still be shared.
    const mine = (await (await api('GET', '/api/shares?kind=photo&target=b')).json()).shares;
    expect(mine.map((x) => x.token)).toEqual([one.token]);
    const all = (await (await api('GET', '/api/shares')).json()).shares;
    expect(all.find((x) => x.token === one.token)).toMatchObject({ photo_exists: true, r2_key: 'originals/2024/b.jpg' });
    expect(all.find((x) => x.token === list.token).photo_count).toBe(2);
    expect((await createShare(env, { kind: 'photo', target: 'a', days: 7 }, NOW)).target).toBe('b');
    expect((await createShare(env, { kind: 'list', photoIds: ['a', 'b', 'c'], days: 7 }, NOW)).photo_count).toBe(2);

    // Merged once more into a third copy: still found.
    await env.DB.batch(mergeIntoStatements(env.DB, get('d'), get('b'), none));
    expect(await (await visit(`/s/${one.token}`)).text()).toContain('/full/d"');

    const { id } = env.DB.raw.prepare("SELECT id FROM photo_merges WHERE dropped_id = 'a'").get();
    await splitMerge(env.DB, id);
    expect(await (await visit(`/s/${one.token}`)).text()).toContain('/full/a"');
  });

  it('sends videos in pieces when the phone asks', async () => {
    const s = await createShare(env, { kind: 'photo', target: 'v', days: 30 }, NOW);
    const whole = await visit(`/s/${s.token}/full/v`);
    expect(whole.status).toBe(200);
    expect((await whole.arrayBuffer()).byteLength).toBe(1000);
    const part = await visit(`/s/${s.token}/full/v`, { headers: { Range: 'bytes=0-1' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe('bytes 0-1/1000');
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([0, 1]);
    const dl = await visit(`/s/${s.token}/full/v?download`);
    expect(dl.headers.get('Content-Disposition')).toContain('attachment');
  });
});

describe('share without adding to the site', () => {
  const putFile = async (name, type, bytes, view = false) => {
    const url = new URL(`https://photos.test/api/shares/files?${new URLSearchParams({ name, type, ...(view ? { view: '1' } : {}) })}`);
    return shareApiRoutes(new Request(url, { method: 'PUT', body: bytes }), url, env, NOW);
  };
  const count = (sql) => env.DB.raw.prepare(sql).get().n;

  it('puts files in a link without adding them to the site', async () => {
    const photosBefore = count('SELECT COUNT(*) AS n FROM photos');
    const a = await (await putFile('beach.jpg', 'image/jpeg', jpegWithExif())).json();
    expect(a.key).toMatch(/^shared\/[\w-]{36}\.jpg$/);
    const heic = await (await putFile('IMG_1.HEIC', 'image/heic', new Uint8Array([1, 2, 3]))).json();
    const view = await (await putFile('IMG_1.HEIC.jpg', 'image/jpeg', jpegWithExif(1), true)).json();
    expect(view.key).toMatch(/-view\.jpg$/);
    expect((await putFile('notes.txt', 'text/plain', new Uint8Array([1]))).status).toBe(400);

    const res = await api('POST', '/api/shares', { kind: 'upload', name: 'Grandma', days: 7,
      files: [{ key: a.key, name: 'beach.jpg', type: 'image/jpeg' }, { key: heic.key, viewKey: view.key, name: 'IMG_1.HEIC', type: 'image/heic' }] });
    const { share } = await res.json();
    expect(share).toMatchObject({ kind: 'list', target: 'upload', photo_count: 2, created_by: 'Grandma' });
    // Nothing went onto the site.
    expect(count('SELECT COUNT(*) AS n FROM photos')).toBe(photosBefore);

    const html = await (await visit(`/s/${share.token}`)).text();
    expect(html).toContain('2 photos');
    const [id1, id2] = env.DB.raw.prepare('SELECT id FROM share_files ORDER BY position').all().map((r) => r.id);
    // Exactly as chosen, camera details and all.
    expect([...new Uint8Array(await (await visit(`/s/${share.token}/full/${id1}`)).arrayBuffer())]).toEqual([...jpegWithExif()]);
    // iPhone photo: shown as the JPEG copy, downloaded as the original.
    expect([...new Uint8Array(await (await visit(`/s/${share.token}/full/${id2}`)).arrayBuffer())]).toEqual([...jpegWithExif(1)]);
    const dl = await visit(`/s/${share.token}/full/${id2}?download`);
    expect([...new Uint8Array(await dl.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(dl.headers.get('Content-Disposition')).toContain('IMG_1.HEIC');
    // Site photos can't be reached through it.
    expect((await visit(`/s/${share.token}/full/a`)).status).toBe(404);

    // Listed on Shared links with a picture.
    const { shares } = await (await api('GET', '/api/shares')).json();
    expect(shares[0]).toMatchObject({ token: share.token, target: 'upload', photo_count: 2, preview: id1, preview_type: 'image/jpeg' });

    // The same files can't be put in a second link.
    expect((await api('POST', '/api/shares', { kind: 'upload', files: [{ key: a.key }] })).status).toBe(400);

    // Stopping the link deletes the files.
    await api('DELETE', `/api/shares/${share.token}`);
    expect([...env.PHOTOS.files.keys()].filter((k) => k.startsWith('shared/'))).toEqual([]);
    expect((await visit(`/s/${share.token}`)).status).toBe(410);
  });

  it('one file gets the single-photo page; ended links lose their files; leftovers are cleaned up', async () => {
    const a = await (await putFile('clip.mov', 'video/quicktime', new Uint8Array(50))).json();
    const s = await createShare(env, { kind: 'upload', days: 7, files: [{ key: a.key, name: 'clip.mov' }] }, NOW);
    const html = await (await visit(`/s/${s.token}`)).text();
    expect(html).toContain('<video');
    expect(html).toContain('/video-sound.js'); // quiet sound is turned up
    expect(html).toContain('Download');

    expect(await removeEndedFiles(env, NOW)).toBe(0);
    expect(await removeEndedFiles(env, NOW + 8 * 86400_000)).toBe(1);
    expect(env.PHOTOS.files.has(a.key)).toBe(false);

    const stray = await (await putFile('x.jpg', 'image/jpeg', jpegWithExif())).json();
    expect(await removeStrayFiles(env, NOW + 3600_000)).toBe(0); // too new: it may still be on its way into a link
    expect(await removeStrayFiles(env, NOW + 2 * 86400_000)).toBe(1);
    expect(env.PHOTOS.files.has(stray.key)).toBe(false);
    expect(env.PHOTOS.files.has('originals/2024/a.jpg')).toBe(true);
  });

  it('only takes files that finished uploading under shared/', async () => {
    expect((await api('POST', '/api/shares', { kind: 'upload', files: [] })).status).toBe(400);
    expect((await api('POST', '/api/shares', { kind: 'upload', files: [{ key: 'originals/2024/a.jpg' }] })).status).toBe(400);
    expect((await api('POST', '/api/shares', { kind: 'upload', files: [{ key: 'shared/00000000-0000-0000-0000-000000000000.jpg' }] })).status).toBe(400);
  });
});

describe('byteRange', () => {
  it('reads Range headers', () => {
    expect(byteRange(null, 100)).toBe(null);
    expect(byteRange('bytes=0-', 100)).toEqual({ offset: 0, length: 100 });
    expect(byteRange('bytes=10-19', 100)).toEqual({ offset: 10, length: 10 });
    expect(byteRange('bytes=-10', 100)).toEqual({ offset: 90, length: 10 });
    expect(byteRange('bytes=90-500', 100)).toEqual({ offset: 90, length: 10 });
    expect(byteRange('bytes=200-', 100)).toBe('bad');
  });
});
