// "Add from a link" on the Upload page: paste an iCloud shared album link, a Google Photos album,
// a Google Drive, OneDrive or WeTransfer link (src/link-services/), or a Dropbox or iCloud Mail Drop
// file link, and its photos come straight onto the site, without saving them to the phone first. Anyone signed in can use it, like the Upload button.
//
// The page asks /api/upload/link/look what's behind the link, then asks /api/upload/link/fetch for
// one item at a time. One item per request keeps each request small and quick, and lets the page show
// progress, carry on after a dropped connection, and stop part way.
// Every item fetched is remembered in link_imports (migration 0024), so pasting the same album again
// later brings in only what was added since. Photos already on the site from anywhere else are also
// skipped, by the same file check every upload gets.
import { parseAlbumLink, isOtherICloudLink, listAlbum, openItem, AlbumError } from './icloud.js';
import { classify, fetchLink } from './links.js';
import { saveMedia, mediaType, originalKey, naive } from './ingest.js';
import { dateFromStored } from './redate.js';
import { findService, LinkError } from './link-services/index.js';

const IN_MEMORY_BYTES = 90 * 1024 * 1024; // bigger files go straight into storage without being held in memory
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

const NOT_ALBUM = 'That’s an iCloud link to a few photos, not a shared album. Ask whoever sent it to put the photos in a Shared Album and send that link instead (in Photos: Albums, then Shared Albums, then the album, then Invite by link).';
const UNKNOWN = 'That link isn’t one the site can read. It understands iCloud Shared Albums, Google Photos shared albums, Google Drive, Dropbox and OneDrive folders and files, WeTransfer, and iCloud Mail Drop.';

/**
 * What's behind a link: { kind, title, total, already, items } or { error }. `grows` is true for an
 * album or folder that may list more photos a little later (src/link-services/index.js).
 */
export async function lookLink(env, url, fetchImpl = fetch) {
  const found = findService(url);
  if (found) return lookService(env, found, fetchImpl);
  const album = parseAlbumLink(url);
  if (album) {
    try {
      const { title, items, utcDates } = await listAlbum(album, fetchImpl);
      const have = await imported(env.DB, items.map((i) => `icloud:${i.source}`));
      const fresh = items.filter((i) => !have.has(`icloud:${i.source}`));
      return { kind: 'album', title, total: items.length, already: items.length - fresh.length, items: fresh, utcDates: !!utcDates, grows: true };
    } catch (err) {
      if (err instanceof AlbumError) return { error: err.message };
      throw err;
    }
  }
  if (isOtherICloudLink(url) && !classify(url)) return { error: NOT_ALBUM };
  const link = classify(url);
  if (!link) return { error: UNKNOWN };
  if (link.album) return { error: UNKNOWN };
  if (link.folder) return { error: `That’s a shared ${link.provider} folder, which the site can’t open yet. Send links to the photos themselves, or save them and use “Choose files”.` };
  const have = await imported(env.DB, [`link:${link.key}`]);
  const items = have.size ? [] : [{ id: 'file', source: link.key, video: false, size: 0, name: '' }];
  return { kind: 'file', title: link.provider, total: 1, already: have.size, items };
}

/**
 * Brings in one item. meta is the usual upload details (name, tags, people, batch).
 * Answers { id, taken_at, needsDate } for a new photo, { duplicate, id } for one already here, or { error }.
 */
export async function fetchLinkItem(env, store, { url, item = {} }, meta, { fetchImpl = fetch, now = new Date() } = {}) {
  const service = findService(url);
  const album = service ? null : parseAlbumLink(url);
  const link = album || service ? null : classify(url);
  if (!album && !service && (!link || link.folder || link.album)) return { error: UNKNOWN };
  const source = service ? `${service.service.id}:${String(item.source || '').slice(0, 200)}`
    : album ? `icloud:${String(item.source || '').slice(0, 120)}` : `link:${link.key}`;
  const prior = await env.DB.prepare('SELECT photo_id FROM link_imports WHERE source = ?').bind(source).first();
  if (prior) return { duplicate: true, id: prior.photo_id };

  let got;
  if (service) {
    try {
      got = await service.service.open(service.link, item, { fetchImpl, env });
    } catch (err) {
      if (err instanceof LinkError) return { error: err.message };
      throw err;
    }
    if (!got.date && LOCAL_DATE.test(item.localDate || '')) got.date = item.localDate;
  } else if (album) {
    try {
      got = await openItem(album, item, fetchImpl);
    } catch (err) {
      if (err instanceof AlbumError) return { error: err.message };
      throw err;
    }
    // Old-style albums only know the moment in UTC; the page turns it into local time before sending.
    if (!got.date && LOCAL_DATE.test(item.localDate || '')) got.date = item.localDate;
  } else {
    const r = await fetchLink(link, fetchImpl);
    if (r.error) return { error: `That ${link.provider} link ${r.error}` };
    got = { bytes: r.bytes, contentType: r.contentType, filename: r.filename, size: r.bytes.byteLength };
  }
  return saveGot(env, store, got, { item, meta, now, source, from: service?.service.name || (album ? 'iCloud' : link.provider) });
}

async function saveGot(env, store, got, { item, meta, now, source, from }) {
  const type = mediaType(got.contentType, got.filename);
  if (!type) {
    got.res?.body?.cancel?.();
    return { error: 'That isn’t a photo, video or PDF, so it was skipped.' };
  }
  const caption = meta.caption || (typeof item.caption === 'string' ? item.caption.trim().slice(0, 300) : '') || null;
  const knownDate = got.date && LOCAL_DATE.test(got.date) ? got.date : null;
  const length = Number(got.res?.headers.get('Content-Length')) || got.size || 0;

  let id, duplicate = false, row;
  if (got.bytes || length <= IN_MEMORY_BYTES) {
    const bytes = got.bytes || new Uint8Array(await got.res.arrayBuffer());
    if (!bytes.byteLength) return { error: `${from} sent an empty file. Please try again.` };
    const r = await saveMedia(store, { bytes, contentType: type, filename: got.filename, caption, tags: meta.tags,
      personIds: meta.personIds, sender: meta.sender, batchId: meta.batchId, now,
      knownDate, knownLat: got.lat ?? null, knownLon: got.lon ?? null });
    if (r.duplicateOf) { id = r.duplicateOf; duplicate = true; } else { id = r.row.id; row = r.row; }
  } else {
    row = await saveLarge(env, store, got, { type, length, knownDate, caption, meta, now });
    id = row.id;
  }
  await env.DB.prepare('INSERT OR IGNORE INTO link_imports (source, photo_id) VALUES (?, ?)').bind(source, id).run();
  if (duplicate) return { duplicate: true, id, mine: await sameBatch(env, id, meta.batchId) };
  return { id, taken_at: row.taken_at, needsDate: ['email', 'file', 'received'].includes(row.taken_at_source) };
}

/** A big video: streamed straight into storage, then its date read from the stored file. */
async function saveLarge(env, store, got, { type, length, knownDate, caption, meta, now }) {
  const id = crypto.randomUUID();
  const key = originalKey(knownDate || naive(now), id, got.filename, type);
  // eslint-disable-next-line no-undef
  const { readable, writable } = new FixedLengthStream(length);
  const piping = got.res.body.pipeTo(writable);
  await env.PHOTOS.put(key, readable, { httpMetadata: { contentType: type } });
  await piping;
  let found = null;
  if (!knownDate) {
    try { found = await dateFromStored(env.PHOTOS, key, type); } catch (err) { console.warn('date read failed', err); }
  }
  const row = { id, r2_key: key, content_type: type, taken_at: knownDate || found?.takenAt || naive(now),
    taken_at_source: knownDate ? 'icloud' : found?.source || 'received', lat: got.lat ?? found?.lat ?? null, lon: got.lon ?? found?.lon ?? null,
    caption, sender: meta.sender, hash: null, batch_id: meta.batchId };
  await store.insertPhoto(row, meta.tags, meta.personIds);
  return row;
}

/** A link to one of the services in src/link-services/: list it and leave out what's already here. */
async function lookService(env, { service, link }, fetchImpl) {
  let listed;
  try {
    listed = await service.list(link, { fetchImpl, env });
  } catch (err) {
    if (err instanceof LinkError) return { error: err.message };
    throw err;
  }
  const { title, items, utcDates } = listed;
  if (!items.length) return { error: `There are no photos or videos behind that ${service.name} link.` };
  const key = (i) => `${service.id}:${String(i.source).slice(0, 200)}`;
  const have = await imported(env.DB, items.map(key));
  const fresh = items.filter((i) => !have.has(key(i)));
  const kind = items.length === 1 && !title ? 'file' : 'album';
  return { kind, title: kind === 'file' ? service.name : title || `${service.name} link`, total: items.length,
    already: items.length - fresh.length, items: fresh, utcDates: !!utcDates, grows: !!service.grows?.(link, kind) };
}

async function imported(db, keys) {
  const have = new Set();
  for (let i = 0; i < keys.length; i += 90) {
    const part = keys.slice(i, i + 90);
    if (!part.length) continue;
    const { results } = await db.prepare(`SELECT source FROM link_imports WHERE source IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    for (const r of results) have.add(r.source);
  }
  return have;
}

async function sameBatch(env, id, batchId) {
  const row = await env.DB.prepare('SELECT batch_id FROM photos WHERE id = ?').bind(id).first();
  return !!batchId && row?.batch_id === batchId;
}
