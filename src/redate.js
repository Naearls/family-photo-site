// Reads the "taken" date (and place) back out of a photo or video already in storage.
// Used for big files sent in pieces from the Upload page, and to fix photos that came in
// without a date because the site couldn't read them at the time.
import { readPhotoMeta, readVideoDate, readPdfDate, isPdfType, naive } from './ingest.js';
import { NEEDS_DATE_SQL } from './dates.js';

const HEAD = 2 * 1024 * 1024;          // the start of a file usually holds the date
const TAIL = 8 * 1024 * 1024;          // phone videos often keep it at the end
const WHOLE_PHOTO_LIMIT = 60 * 1024 * 1024;

/**
 * The recording date from an MP4/MOV piece that may not start at a box boundary: looks for the
 * "mvhd" box by name. Returns a Date or null.
 */
export function findVideoDate(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 4; i + 16 <= u8.byteLength; i++) {
    if (u8[i] !== 0x6d || u8[i + 1] !== 0x76 || u8[i + 2] !== 0x68 || u8[i + 3] !== 0x64) continue; // "mvhd"
    const body = i + 4, version = u8[body];
    if (version > 1 || (version === 1 && body + 12 > u8.byteLength)) continue;
    const secs = version === 1 ? Number(view.getBigUint64(body + 4)) : view.getUint32(body + 4);
    const d = new Date((secs - 2082844800) * 1000); // seconds since 1904-01-01
    if (secs && d.getUTCFullYear() > 1970 && d <= new Date(Date.now() + 86400000)) return d;
  }
  return null;
}

async function bytesOf(bucket, key, range) {
  const obj = await bucket.get(key, range ? { range } : undefined);
  return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
}

/** { takenAt, source, lat, lon } from the stored file, or null when it has no date in it. */
export async function dateFromStored(bucket, key, contentType) {
  const head = await bucket.head(key);
  if (!head) return null;
  if (contentType.startsWith('video/')) {
    const start = await bytesOf(bucket, key, { offset: 0, length: Math.min(HEAD, head.size) });
    let d = start && (readVideoDate(start) || findVideoDate(start));
    if (!d && head.size > HEAD) {
      const end = await bytesOf(bucket, key, { suffix: Math.min(TAIL, head.size - HEAD) });
      d = end && findVideoDate(end);
    }
    return d ? { takenAt: naive(d), source: 'video', lat: null, lon: null } : null;
  }
  if (isPdfType(contentType)) {
    const end = await bytesOf(bucket, key, { suffix: Math.min(HEAD, head.size) });
    let d = end && readPdfDate(end);
    if (!d && head.size > HEAD) {
      const start = await bytesOf(bucket, key, { offset: 0, length: HEAD });
      d = start && readPdfDate(start);
    }
    return d ? { takenAt: naive(d), source: 'pdf', lat: null, lon: null } : null;
  }
  if (contentType.startsWith('image/')) {
    const bytes = head.size <= WHOLE_PHOTO_LIMIT
      ? await bytesOf(bucket, key)
      : await bytesOf(bucket, key, { offset: 0, length: HEAD });
    const meta = bytes && await readPhotoMeta(bytes);
    return meta?.takenAt ? { takenAt: meta.takenAt, source: 'exif', lat: meta.lat, lon: meta.lon } : null;
  }
  return null;
}

/**
 * Admin: goes through photos still marked as needing a date, a few at a time, and fills in the
 * ones whose file does say when it was taken. Call again with `after` until `next` is null.
 */
export async function redatePhotos(env, after = '', limit = 6) {
  const { results } = await env.DB.prepare(`SELECT id, r2_key, original_key, content_type FROM photos
    WHERE ${NEEDS_DATE_SQL} AND id > ? ORDER BY id LIMIT ?`).bind(String(after || ''), limit).all();
  let fixed = 0;
  for (const p of results) {
    const key = p.original_key || p.r2_key;
    // The original keeps its own type (HEIC) even after a JPEG copy is made for display.
    const type = p.original_key && p.content_type === 'image/jpeg' ? 'image/heic' : p.content_type;
    let found = null;
    try { found = await dateFromStored(env.PHOTOS, key, type); } catch (err) { console.warn('redate', p.id, err); }
    if (!found) continue;
    await env.DB.prepare(`UPDATE photos SET taken_at = ?, taken_at_source = ?, date_precision = NULL,
      lat = COALESCE(lat, ?), lon = COALESCE(lon, ?) WHERE id = ? AND ${NEEDS_DATE_SQL}`)
      .bind(found.takenAt, found.source, found.lat, found.lon, p.id).run();
    fixed++;
  }
  const { remaining } = await env.DB.prepare(`SELECT COUNT(*) AS remaining FROM photos WHERE ${NEEDS_DATE_SQL} AND id > ?`)
    .bind(results.length ? results[results.length - 1].id : String(after || '')).first();
  return { checked: results.length, fixed, next: results.length === limit && remaining ? results[results.length - 1].id : null, remaining };
}
