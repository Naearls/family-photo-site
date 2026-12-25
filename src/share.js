// Share links: a secret link to one photo or video, or one album, that works without the family
// password, so a photo can be texted to a friend or a relative who doesn't have the password.
//   /s/<token>                 the shared page (one photo, an album's photos, or a hand-picked list)
//   /s/<token>/full/<photo>    the picture or video itself
//   /s/<token>/thumb/<photo>   its small picture (albums)
// A link shows only what it was made for: no menus, names of who is in it, tags, comments,
// or links to the rest of the site. Files go out exactly as stored, with their camera details
// (keep all the metadata). Anyone signed in can make a link or stop one
// (/api/shares); links can end by themselves after a while. Like the rest of the site, these
// pages tell search engines to stay away.
//
// Share without adding to the site: from the Upload page, photos and videos can go
// straight into a link. They're stored under shared/ and in share_files, never in photos, so nothing
// else on the site sees them. Their link is kind 'list', target 'upload'. When the link is stopped or
// ends, the files are deleted from storage (removeEndedFiles, daily).
import { albumWhere, albumContext, listAlbums } from './albums.js';
import { mediaType } from './ingest.js';
import { isHeicType } from './heic.js';
import { friendlyDate, NEEDS_DATE_SOURCES } from '../public/date-input.js';

export const EXPIRY_DAYS = [7, 30, 365, 0]; // 0 = until someone stops it
const ALBUM_LIMIT = 600;
export const LIST_LIMIT = 300; // photos in one hand-picked list
export const UPLOAD_TARGET = 'upload'; // share_links.target of files shared without adding them to the site
export const UPLOAD_LIMIT = 100;       // files in one share-only link
const SMALL_FILE_LIMIT = 95 * 1024 * 1024; // bigger files come in pieces
const SHARED_KEY = /^shared\/[\w-]{36}(?:-view)?\.[a-z0-9]{1,5}$/;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/**
 * SQL for the photo a stored photo id stands for now. A shared photo can still be waiting in Review, and when
 * the same picture is on the site twice the two become one photo under one of their ids (src/near-dupes.js):
 * links made to the other id follow it there, and go back by themselves if the two are split apart again.
 * The merges are only looked at when the id itself is gone.
 */
const photoNow = (id) => `COALESCE((SELECT id FROM photos WHERE id = ${id}), (SELECT kept_id FROM photo_merges WHERE dropped_id = ${id} AND split_at IS NULL))`;
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);
const nowIso = (now = Date.now()) => new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** 22 random characters: far too many to guess. */
export function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---- Signed-in side: make, list and stop links ----

/** Routes under /api/shares for anyone signed in. Returns null when the path isn't one of these. */
export async function shareApiRoutes(request, url, env, now = Date.now()) {
  const path = url.pathname;
  if (path === '/api/shares' && request.method === 'GET') return json({ shares: await listShares(env, url, now) });
  if (path === '/api/shares' && request.method === 'POST') {
    const r = await createShare(env, await request.json().catch(() => ({})), now);
    return r.error ? json({ error: r.error }, r.status || 400) : json({ share: { ...r, url: shareUrl(env, url, r.token) } });
  }
  if (path.startsWith('/api/shares/files')) return shareFileRoutes(request, url, env);
  const m = path.match(/^\/api\/shares\/((?:demo\.)?[\w-]{10,64})$/);
  if (m && request.method === 'DELETE') {
    await env.DB.prepare('UPDATE share_links SET revoked_at = ? WHERE token = ? AND revoked_at IS NULL').bind(nowIso(now), m[1]).run();
    // Files shared without adding them to the site go with their link.
    await removeEndedFiles(env, now, m[1]).catch((err) => console.warn('share file clean-up failed', err));
    return json({ ok: true });
  }
  return null;
}

// ---- Files shared without adding them to the site ----

/** A new storage key under shared/ for a chosen file, or null if it isn't a photo, video or PDF. */
export function sharedKey(filename, type, view = false) {
  const ct = view ? 'image/jpeg' : mediaType(type, filename);
  if (!ct) return null;
  const ext = view ? 'jpg' : (String(filename || '').match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase() || ct.split('/')[1].replace(/[^a-z0-9]/g, '').slice(0, 5) || 'bin');
  return { key: `shared/${crypto.randomUUID()}${view ? '-view' : ''}.${ext}`, contentType: ct };
}

/**
 * Sending the files, before the link is made (POST /api/shares with kind 'upload' then names them):
 *   PUT  /api/shares/files?name=&type=[&view=1]   one file up to ~95 MB as the body → { key }
 *   POST /api/shares/files/start { name, type }    a big video, in pieces → { key, uploadId }
 *   PUT  /api/shares/files/part?key=&uploadId=&part=
 *   POST /api/shares/files/complete { key, uploadId, parts }
 */
async function shareFileRoutes(request, url, env) {
  const path = url.pathname.slice('/api/shares/files'.length);
  const q = url.searchParams;
  if (path === '' && request.method === 'PUT') {
    const k = sharedKey(q.get('name'), q.get('type'), q.get('view') === '1');
    if (!k) return json({ error: 'Only photos, videos and PDFs can be shared.' }, 400);
    if (Number(request.headers.get('Content-Length') || 0) > SMALL_FILE_LIMIT) return json({ error: 'File too big' }, 413);
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: 'Empty file' }, 400);
    await env.PHOTOS.put(k.key, bytes, { httpMetadata: { contentType: k.contentType } });
    return json({ key: k.key });
  }
  if (path === '/start' && request.method === 'POST') {
    const b = await request.json().catch(() => ({}));
    const k = sharedKey(b.name, b.type);
    if (!k) return json({ error: 'Only photos, videos and PDFs can be shared.' }, 400);
    const mpu = await env.PHOTOS.createMultipartUpload(k.key, { httpMetadata: { contentType: k.contentType } });
    return json({ key: k.key, uploadId: mpu.uploadId });
  }
  if (path === '/part' && request.method === 'PUT') {
    const key = q.get('key'), uploadId = q.get('uploadId'), part = Number(q.get('part'));
    if (!SHARED_KEY.test(key || '') || !uploadId || !(part >= 1 && part <= 10000)) return json({ error: 'Bad request' }, 400);
    if (Number(request.headers.get('Content-Length') || 0) > SMALL_FILE_LIMIT) return json({ error: 'Piece too big' }, 413);
    try {
      const done = await env.PHOTOS.resumeMultipartUpload(key, uploadId).uploadPart(part, request.body);
      return json({ partNumber: done.partNumber, etag: done.etag });
    } catch (err) {
      if (/NoSuchUpload|does not exist|not found|10024/i.test(String(err?.message || err))) return json({ error: 'This upload expired. Starting it again.' }, 410);
      throw err;
    }
  }
  if (path === '/complete' && request.method === 'POST') {
    const { key, uploadId, parts } = await request.json().catch(() => ({}));
    if (!SHARED_KEY.test(key || '') || !uploadId || !Array.isArray(parts)) return json({ error: 'Bad request' }, 400);
    if (!(await env.PHOTOS.head(key))) {
      try {
        await env.PHOTOS.resumeMultipartUpload(key, uploadId).complete(parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })));
      } catch (err) {
        if (!(await env.PHOTOS.head(key))) return json({ error: 'This upload expired. Starting it again.' }, 410);
      }
    }
    return json({ key });
  }
  return json({ error: 'Not found' }, 404);
}

/** The files named for a share-only link, checked: each must be in storage under shared/ and not used by another link. */
async function checkUploadFiles(env, files) {
  if (!Array.isArray(files) || !files.length) return { error: 'Choose some photos or videos first' };
  if (files.length > UPLOAD_LIMIT) return { error: `Up to ${UPLOAD_LIMIT} files at a time` };
  const out = [];
  for (const f of files) {
    const key = String(f?.key || ''), view = f?.viewKey ? String(f.viewKey) : null;
    if (!SHARED_KEY.test(key) || key.includes('-view.') || (view && !(SHARED_KEY.test(view) && view.includes('-view.')))) return { error: 'Bad file' };
    const head = await env.PHOTOS.head(key);
    if (!head) return { error: 'A file didn’t finish uploading. Please try again.' };
    if (view && !(await env.PHOTOS.head(view))) return { error: 'A file didn’t finish uploading. Please try again.' };
    if (await env.DB.prepare('SELECT 1 FROM share_files WHERE r2_key = ?').bind(key).first()) return { error: 'Bad file' };
    const filename = String(f?.name || '').replace(/[\u0000-\u001f"\\/]/g, '').trim().slice(0, 120) || null;
    const ct = mediaType(head.httpMetadata?.contentType || f?.type, filename || key) || 'application/octet-stream';
    out.push({ id: crypto.randomUUID(), key, view, contentType: ct, filename });
  }
  return { files: out };
}

/**
 * Deletes the stored files of share-only links that were stopped or have ended. One token, or all of them.
 * The share_files rows stay (marked removed) so the link still reads as ended rather than unknown.
 */
export async function removeEndedFiles(env, now = Date.now(), token = null) {
  const { results } = await env.DB.prepare(`SELECT f.id, f.r2_key, f.view_key FROM share_files f JOIN share_links s ON s.token = f.token
    WHERE f.removed_at IS NULL AND (s.revoked_at IS NOT NULL OR (s.expires_at IS NOT NULL AND s.expires_at <= ?))${token ? ' AND s.token = ?' : ''}`)
    .bind(...[nowIso(now), ...(token ? [token] : [])]).all();
  for (const f of results) {
    await env.PHOTOS.delete([f.r2_key, f.view_key].filter(Boolean));
    await env.DB.prepare('UPDATE share_files SET removed_at = ? WHERE id = ?').bind(nowIso(now), f.id).run();
  }
  return results.length;
}

/**
 * Deletes files under shared/ that never became part of a link (the page was closed before the link
 * was made), once they're a day old. Runs daily with removeEndedFiles.
 */
export async function removeStrayFiles(env, now = Date.now()) {
  let cursor, removed = 0;
  do {
    const page = await env.PHOTOS.list({ prefix: 'shared/', cursor, limit: 500 });
    const old = page.objects.filter((o) => new Date(o.uploaded).getTime() < now - 86400_000).map((o) => o.key);
    const stray = [];
    for (const key of old) {
      const used = await env.DB.prepare('SELECT 1 FROM share_files WHERE r2_key = ? OR view_key = ?').bind(key, key).first();
      if (!used) stray.push(key);
    }
    if (stray.length) await env.PHOTOS.delete(stray);
    removed += stray.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return removed;
}

const shareUrl = (env, url, token) => `${(env.SITE_URL || url.origin).replace(/\/$/, '')}/s/${token}`;

/** The id a photo has now (another one if it was merged into a copy), or null when it's gone. */
const currentPhotoId = async (env, id) => (await env.DB.prepare(`SELECT ${photoNow('?1')} AS id`).bind(id).first())?.id || null;

export async function createShare(env, body, now = Date.now()) {
  let kind = ['photo', 'album', 'list', 'upload'].includes(body?.kind) ? body.kind : null;
  let target = String(body?.target || '');
  if (kind === 'list') target = 'list';
  if (kind === 'upload') { kind = 'list'; target = UPLOAD_TARGET; }
  if (!kind || !target || target.length > 200) return { error: 'Nothing to share' };
  const days = Number(body?.days ?? 30);
  if (!EXPIRY_DAYS.includes(days)) return { error: 'Pick how long the link should work' };
  let title = null, photoIds = [], files = [];
  if (target === UPLOAD_TARGET) {
    const r = await checkUploadFiles(env, body?.files);
    if (r.error) return r;
    files = r.files;
    title = String(body?.title || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  } else if (kind === 'list') {
    // A list someone picked by hand, in their order. Photos deleted meanwhile are left out.
    const asked = [...new Set((Array.isArray(body?.photoIds) ? body.photoIds : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)))];
    if (asked.length > LIST_LIMIT) return { error: `A list can have up to ${LIST_LIMIT} photos` };
    for (let i = 0; i < asked.length; i += 90) {
      const chunk = asked.slice(i, i + 90);
      const { results } = await env.DB.prepare(`SELECT id FROM photos WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all();
      const found = new Set(results.map((r) => r.id));
      for (const id of chunk) {
        const now = found.has(id) ? id : await currentPhotoId(env, id);
        if (now && !photoIds.includes(now)) photoIds.push(now);
      }
    }
    if (!photoIds.length) return { error: 'Pick some photos first' };
    title = String(body?.title || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  } else if (kind === 'photo') {
    target = await currentPhotoId(env, target);
    if (!target) return { error: 'That photo is gone', status: 404 };
  } else {
    const { albums } = await (await listAlbums(env)).json();
    const a = albums.find((x) => x.key === target);
    if (!a) return { error: 'Album not found', status: 404 };
    title = a.title;
  }
  // The demo site's links start with "demo." so /s/ knows to look in the demo's own database (src/demo.js).
  const token = (env.SHARE_TOKEN_PREFIX || '') + newToken();
  const expires_at = days ? nowIso(now + days * 86400_000) : null;
  const created_by = cleanName(body?.name) || null;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO share_links (token, kind, target, title, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(token, kind, target, title, created_by, nowIso(now), expires_at),
    ...photoIds.map((id, i) => env.DB.prepare('INSERT INTO share_link_photos (token, photo_id, position) VALUES (?, ?, ?)').bind(token, id, i)),
    ...files.map((f, i) => env.DB.prepare('INSERT INTO share_files (id, token, r2_key, view_key, content_type, filename, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(f.id, token, f.key, f.view, f.contentType, f.filename, i)),
  ]);
  return { token, kind, target, title, created_by, created_at: nowIso(now), expires_at, views: 0,
    ...(kind === 'list' ? { photo_count: files.length || photoIds.length } : {}),
    ...(files.length ? { preview: files[0].id, preview_type: files[0].view ? 'image/jpeg' : files[0].contentType } : {}) };
}

/** Links nobody has stopped, newest first; ?kind=&target= narrows it to the ones still working for one thing. */
async function listShares(env, url, now) {
  const kind = url.searchParams.get('kind'), target = url.searchParams.get('target');
  const where = ['s.revoked_at IS NULL'], args = [];
  if (kind && target) {
    // A photo's links include those made to a copy that was merged into it.
    where.push(kind === 'photo' ? 's.kind = ? AND (s.target = ? OR s.target IN (SELECT dropped_id FROM photo_merges WHERE kept_id = ? AND split_at IS NULL))' : 's.kind = ? AND s.target = ?',
      '(s.expires_at IS NULL OR s.expires_at > ?)');
    args.push(kind, target, ...(kind === 'photo' ? [target] : []), nowIso(now));
  }
  const { results } = await env.DB.prepare(`SELECT s.token, s.kind, s.target, s.title, s.created_by, s.created_at, s.expires_at, s.views, s.last_viewed_at,
      p.r2_key, p.thumb_key, p.content_type, p.caption, p.taken_at, (p.id IS NOT NULL) AS photo_exists,
      CASE WHEN s.target = '${UPLOAD_TARGET}' THEN (SELECT COUNT(*) FROM share_files f WHERE f.token = s.token)
        ELSE (SELECT COUNT(DISTINCT q.id) FROM share_link_photos sl JOIN photos q ON q.id = ${photoNow('sl.photo_id')} WHERE sl.token = s.token) END AS photo_count,
      f1.id AS preview, CASE WHEN f1.view_key IS NOT NULL THEN 'image/jpeg' ELSE f1.content_type END AS preview_type
    FROM share_links s LEFT JOIN photos p ON p.id = CASE s.kind
      WHEN 'photo' THEN ${photoNow('s.target')}
      WHEN 'list' THEN (SELECT q.id FROM share_link_photos sl JOIN photos q ON q.id = ${photoNow('sl.photo_id')} WHERE sl.token = s.token ORDER BY sl.position LIMIT 1)
    END
    LEFT JOIN share_files f1 ON s.target = '${UPLOAD_TARGET}' AND f1.id = (SELECT id FROM share_files WHERE token = s.token ORDER BY position LIMIT 1)
    WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC LIMIT 500`).bind(...args).all();
  return results.map((r) => ({ ...r, photo_exists: !!r.photo_exists, expired: !!r.expires_at && r.expires_at <= nowIso(now), url: shareUrl(env, url, r.token) }));
}

// ---- Public side: what someone with the link sees ----

/** A link that still works, or null. Counts a visit when `visit` is set. */
async function activeShare(env, token, now, visit = false) {
  if (!/^(demo\.)?[\w-]{10,64}$/.test(token)) return null;
  const s = await env.DB.prepare('SELECT * FROM share_links WHERE token = ?').bind(token).first();
  if (!s || s.revoked_at || (s.expires_at && s.expires_at <= nowIso(now))) return null;
  if (visit) await env.DB.prepare('UPDATE share_links SET views = views + 1, last_viewed_at = ? WHERE token = ?').bind(nowIso(now), token).run();
  return s;
}

const PHOTO_COLS = 'p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.taken_at_source, p.date_precision, p.caption';

// A file shared without adding it to the site, shaped like a photo row. r2_key is what browsers show
// (the JPEG copy of an iPhone photo); original_key is the file exactly as chosen, for Download.
const FILE_COLS = `f.id, COALESCE(f.view_key, f.r2_key) AS r2_key, f.view_key AS thumb_key,
  CASE WHEN f.view_key IS NOT NULL THEN 'image/jpeg' ELSE f.content_type END AS content_type,
  NULL AS taken_at, NULL AS taken_at_source, NULL AS date_precision, NULL AS caption, f.r2_key AS original_key, f.filename`;
const isUpload = (s) => s.kind === 'list' && s.target === UPLOAD_TARGET;

/**
 * The photo, if this link covers it (the photo itself, or one of the album's or list's photos).
 * A page left open may still ask by the id the link was made with, so that id works too.
 */
async function sharedPhoto(env, s, photoId) {
  if (isUpload(s)) {
    return env.DB.prepare(`SELECT ${FILE_COLS} FROM share_files f WHERE f.token = ? AND f.id = ? AND f.removed_at IS NULL`).bind(s.token, photoId).first();
  }
  if (s.kind === 'photo') {
    const p = await env.DB.prepare(`SELECT ${PHOTO_COLS} FROM photos p WHERE p.id = ${photoNow('?1')}`).bind(s.target).first();
    return p && (photoId === s.target || photoId === p.id) ? p : null;
  }
  if (s.kind === 'list') {
    return env.DB.prepare(`SELECT ${PHOTO_COLS} FROM photos p JOIN share_link_photos sl ON p.id = ${photoNow('sl.photo_id')} WHERE sl.token = ?1 AND (sl.photo_id = ?2 OR p.id = ?2)`).bind(s.token, photoId).first();
  }
  const w = albumWhere(s.target, await albumContext(env.DB));
  if (!w) return null;
  return env.DB.prepare(`SELECT ${PHOTO_COLS} FROM photos p WHERE ${w.where.join(' AND ')} AND p.id = ?`).bind(...w.args, photoId).first();
}

async function albumPhotos(env, s) {
  if (isUpload(s)) {
    const { results } = await env.DB.prepare(`SELECT ${FILE_COLS} FROM share_files f WHERE f.token = ? AND f.removed_at IS NULL ORDER BY f.position`).bind(s.token).all();
    return results;
  }
  if (s.kind === 'list') {
    const { results } = await env.DB.prepare(`SELECT ${PHOTO_COLS} FROM photos p JOIN share_link_photos sl ON p.id = ${photoNow('sl.photo_id')}
      WHERE sl.token = ? ORDER BY sl.position`).bind(s.token).all();
    const seen = new Set(); // two copies in one list that have since become one photo show once
    return results.filter((p) => !seen.has(p.id) && seen.add(p.id));
  }
  const w = albumWhere(s.target, await albumContext(env.DB));
  if (!w) return null;
  const { results } = await env.DB.prepare(`SELECT ${PHOTO_COLS} FROM photos p WHERE ${w.where.join(' AND ')}
    ORDER BY p.taken_at, p.id LIMIT ${ALBUM_LIMIT}`).bind(...w.args).all();
  return results;
}

/** Everything under /s/. Returns null when the path isn't one of these. */
export async function sharedRoutes(request, url, env, now = Date.now()) {
  const m = url.pathname.match(/^\/s\/([^/]+)(?:\/(full|thumb)\/([\w-]{1,80}))?\/?$/);
  if (!m) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  const [, token, part, photoId] = m;
  const s = await activeShare(env, token, now, !part && request.method === 'GET');
  if (!s) return page(env, 'This link has ended', `<div class="gone"><h1>This link has ended</h1><p>Whoever sent it may have stopped sharing it, or it was only meant to work for a while. Ask them to send a new one.</p></div>`, 410);

  if (part) {
    const p = await sharedPhoto(env, s, photoId);
    if (!p) return new Response('Not found', { status: 404 });
    const download = url.searchParams.has('download');
    const key = part === 'thumb' && p.thumb_key ? p.thumb_key : download && p.original_key ? p.original_key : p.r2_key;
    return serveFile(env, request, key, { download, filename: download ? p.filename : null });
  }

  if (s.kind === 'photo') {
    const p = await sharedPhoto(env, s, s.target);
    if (!p) return page(env, 'This photo is gone', `<div class="gone"><h1>This photo isn't here any more</h1><p>It was taken off the site. Ask whoever sent the link about it.</p></div>`, 410);
    return page(env, p.caption || 'A photo for you', photoPage(token, p));
  }
  const photos = await albumPhotos(env, s);
  // Shared straight from Upload: one file gets the single-photo page.
  if (isUpload(s) && photos.length === 1) return page(env, s.title || 'A photo for you', photoPage(token, photos[0]));
  if (isUpload(s) && !photos.length) return page(env, 'This link has ended', `<div class="gone"><h1>This link has ended</h1><p>Ask whoever sent it to send a new one.</p></div>`, 410);
  if (!photos) return page(env, 'This album is gone', `<div class="gone"><h1>This album isn't here any more</h1></div>`, 410);
  // A hand-made album may have been renamed since the link was made.
  const fam = s.kind === 'album' && /^family:(\d+)$/.exec(s.target);
  if (fam) {
    const a = await env.DB.prepare('SELECT title FROM albums WHERE id = ?').bind(Number(fam[1])).first();
    if (a) s.title = a.title;
  }
  return page(env, s.title || 'Photos for you', albumPage(token, s, photos));
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kindOf = (p) => (p.content_type.startsWith('video/') ? 'video' : p.content_type === 'application/pdf' ? 'pdf' : 'image');
const dateOf = (p) => (!p.taken_at || NEEDS_DATE_SOURCES.includes(p.taken_at_source) ? '' : friendlyDate(p));
const fileUrl = (token, p, part = 'full') => `/s/${token}/${part}/${encodeURIComponent(p.id)}`;

function media(token, p) {
  const src = esc(fileUrl(token, p));
  const alt = esc(p.caption || 'Family photo');
  if (kindOf(p) === 'video') return `<video src="${src}" controls playsinline preload="metadata"${p.thumb_key ? ` poster="${esc(fileUrl(token, p, 'thumb'))}"` : ''}></video>`;
  if (kindOf(p) === 'pdf') return `<a href="${src}" target="_blank" rel="noopener">${p.thumb_key ? `<img src="${esc(fileUrl(token, p, 'thumb'))}" alt="${alt}">` : 'Open the PDF'}</a>`;
  // An iPhone photo shared before its JPEG copy was made only opens in Safari: others get the small picture.
  const small = isHeicType(p.content_type) && p.thumb_key ? ` onerror="this.onerror=null;this.src='${esc(fileUrl(token, p, 'thumb'))}'"` : '';
  return `<img src="${src}" alt="${alt}"${small}>`;
}

function photoPage(token, p) {
  const date = dateOf(p), video = kindOf(p) === 'video';
  return `<main class="one">
    <figure>${media(token, p)}
      <figcaption>${p.caption ? `<strong>${esc(p.caption)}</strong>` : ''}${date ? `<span>${esc(date)}</span>` : ''}</figcaption>
    </figure>
    <p>${video ? '<button type="button" class="button soft" id="louder" hidden></button> ' : ''}<a class="button" href="${esc(fileUrl(token, p))}?download" download>Download</a></p>
  </main>${video ? `
  <script type="module">
    import { louder } from '/video-sound.js'; // turns quiet sound up
    louder(document.querySelector('video'), document.getElementById('louder'));
  </script>` : ''}`;
}

function albumPage(token, s, photos) {
  const list = photos.map((p) => ({ id: p.id, kind: kindOf(p), full: fileUrl(token, p), thumb: fileUrl(token, p, 'thumb'), caption: p.caption || '', date: dateOf(p), hasThumb: !!p.thumb_key || kindOf(p) === 'image' }));
  const tiles = list.map((p, i) => `<button type="button" class="tile" data-i="${i}" aria-label="${esc(p.caption || `Photo ${i + 1}`)}">${p.hasThumb ? `<img loading="lazy" decoding="async" src="${esc(p.thumb)}" alt="">` : ''}${p.kind === 'video' ? '<span class="play">▶</span>' : ''}</button>`).join('');
  const data = JSON.stringify(list).replace(/</g, '\\u003c');
  return `<main class="album">
    <h1>${esc(s.title || (isUpload(s) ? 'Photos for you' : 'Photos'))}</h1>
    <p class="muted">${photos.length} photo${photos.length === 1 ? '' : 's'}${photos.length >= ALBUM_LIMIT ? ' (the first ones)' : ''}${s.kind === 'list' && s.created_by ? ` · from ${esc(s.created_by)}` : ''}</p>
    ${photos.length ? `<div class="grid">${tiles}</div>` : '<p>No photos in this album yet.</p>'}
  </main>
  <dialog id="big">
    <button type="button" class="x" id="close" aria-label="Close">×</button>
    <button type="button" class="nav prev" id="prev" aria-label="Previous">‹</button>
    <button type="button" class="nav next" id="next" aria-label="Next">›</button>
    <div id="stage"></div>
    <p id="info"></p>
  </dialog>
  <script>
    const list = ${data};
    const big = document.getElementById('big'), stage = document.getElementById('stage'), info = document.getElementById('info');
    let at = 0;
    function show(i) {
      if (i < 0 || i >= list.length) return;
      at = i; const p = list[i];
      const el = document.createElement(p.kind === 'video' ? 'video' : 'img');
      el.src = p.kind === 'pdf' ? p.thumb : p.full;
      if (p.kind === 'video') { el.controls = true; el.playsInline = true; el.preload = 'metadata'; }
      else { el.alt = p.caption || 'Family photo'; el.onerror = () => { el.onerror = null; el.src = p.thumb; }; }
      stage.replaceChildren(el);
      if (p.kind === 'video') { // turns quiet sound up
        const b = Object.assign(document.createElement('button'), { type: 'button', className: 'louder', hidden: true });
        stage.append(b);
        import('/video-sound.js').then((m) => m.louder(el, b)).catch(() => {});
      }
      info.replaceChildren();
      if (p.caption) info.append(Object.assign(document.createElement('strong'), { textContent: p.caption }));
      if (p.date) info.append(Object.assign(document.createElement('span'), { textContent: p.date }));
      const dl = Object.assign(document.createElement('a'), { href: p.full + '?download', textContent: p.kind === 'pdf' ? 'Open the PDF' : 'Download' });
      dl.setAttribute('download', '');
      info.append(dl);
      document.getElementById('prev').disabled = i === 0;
      document.getElementById('next').disabled = i === list.length - 1;
      if (!big.open) big.showModal();
    }
    document.querySelectorAll('.tile').forEach((b) => b.addEventListener('click', () => show(+b.dataset.i)));
    document.getElementById('close').onclick = () => big.close();
    document.getElementById('prev').onclick = () => show(at - 1);
    document.getElementById('next').onclick = () => show(at + 1);
    big.addEventListener('close', () => stage.replaceChildren());
    document.addEventListener('keydown', (e) => { if (!big.open) return; if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); });
    let x0 = null;
    big.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    big.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 60) show(at + (dx < 0 ? 1 : -1)); });
  </script>`;
}

const STYLE = `
  :root { color-scheme: light dark; --bg: #fbf7f2; --card: #fff; --text: #2b2420; --muted: #776a60; --accent: #c2603a; --accent-text: #fff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1c1916; --card: #26221e; --text: #f2ebe4; --muted: #b3a597; --accent: #e38461; --accent-text: #1c1916; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 17px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 1100px; margin: 0 auto; padding: 16px; }
  .one figure { margin: 0; display: grid; gap: 10px; justify-items: center; }
  .one img, .one video { max-width: 100%; max-height: 80vh; border-radius: 10px; background: #000; }
  figcaption, #info { display: grid; gap: 2px; text-align: center; }
  .one p { text-align: center; }
  .button { display: inline-block; background: var(--accent); color: var(--accent-text); padding: 0.55em 1.1em; border-radius: 10px; text-decoration: none; font-weight: 600; }
  .button.soft { background: var(--card); color: var(--text); border: 1px solid var(--muted); font: inherit; font-weight: 600; cursor: pointer; }
  .button[hidden], .louder[hidden] { display: none; }
  a { color: var(--accent); }
  .muted { color: var(--muted); }
  h1 { font-size: 1.5em; margin: 0.2em 0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
  @media (max-width: 480px) { .grid { grid-template-columns: repeat(3, 1fr); gap: 3px; } }
  .tile { position: relative; aspect-ratio: 1; padding: 0; border: 0; border-radius: 6px; overflow: hidden; background: #0002; cursor: pointer; }
  .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .play { position: absolute; inset: 0; display: grid; place-items: center; color: #fff; font-size: 2em; text-shadow: 0 0 8px #000; }
  dialog#big { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: #000; color: #fff; }
  dialog#big[open] { display: grid; grid-template-rows: 1fr auto; }
  dialog#big::backdrop { background: #000; }
  #stage { display: grid; place-items: center; min-height: 0; }
  #stage img, #stage video { max-width: 100vw; max-height: calc(100dvh - 90px); }
  .louder { position: absolute; z-index: 1; top: 14px; left: 50%; transform: translateX(-50%); padding: 0.6em 1em; border: 0; border-radius: 999px; background: #0009; color: #fff; font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; }
  #info { padding: 8px 16px 16px; }
  #info a { color: #fff; }
  dialog .x, dialog .nav { position: absolute; z-index: 1; background: #0008; color: #fff; border: 0; border-radius: 50%; width: 44px; height: 44px; font-size: 26px; line-height: 1; cursor: pointer; }
  dialog .x { top: 12px; right: 12px; }
  dialog .nav { top: 40%; }
  dialog .nav:disabled { opacity: 0.25; }
  dialog .prev { left: 10px; } dialog .next { right: 10px; }
  .gone { max-width: 34em; margin: 15vh auto; padding: 16px; text-align: center; }`;

function page(env, title, body, status = 200) {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex">
  <meta name="referrer" content="no-referrer">
  <title>${esc(title)}</title>
  <meta property="og:title" content="${esc(title)}">
  <link rel="icon" href="/favicon.svg">
  <style>${STYLE}</style>
</head>
<body>${body}</body>
</html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
}

// ---- Files ----

/** Sends a stored file as it is; videos can be sent in pieces (phones ask for that). */
async function serveFile(env, request, key, { download = false, filename = null } = {}) {
  const headers = new Headers({ 'Cache-Control': 'private, max-age=600', 'Accept-Ranges': 'bytes' });
  if (download) headers.set('Content-Disposition', `attachment; filename="${(filename || key.split('/').pop()).replace(/[^\w.-]/g, '_')}"`);
  const head = await env.PHOTOS.head(key);
  if (!head) return new Response('Not found', { status: 404 });
  head.writeHttpMetadata?.(headers);
  const range = byteRange(request.headers.get('Range'), head.size);
  if (range === 'bad') {
    headers.set('Content-Range', `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (request.method === 'HEAD') { headers.set('Content-Length', String(head.size)); return new Response(null, { headers }); }
  const obj = await env.PHOTOS.get(key, range ? { range } : undefined);
  if (!obj) return new Response('Not found', { status: 404 });
  if (!range) return new Response(obj.body, { headers });
  headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
  headers.set('Content-Length', String(range.length));
  return new Response(obj.body, { status: 206, headers });
}

/** "bytes=100-199" → { offset: 100, length: 100 }; null for none; 'bad' for one that doesn't fit the file. */
export function byteRange(header, size) {
  const m = String(header || '').match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  let start, end;
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1; } // the last n bytes
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  if (start >= size || end < start) return 'bad';
  return { offset: start, length: end - start + 1 };
}
