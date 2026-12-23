// iPhone photos often arrive as HEIC, which only Safari can show. A browser that can read them
// (Safari natively, any other through a bundled converter) sends back a JPEG copy. From then on the
// site shows the JPEG everywhere, and the HEIC file stays in storage as the original.

export const MAX_JPEG_BYTES = 25_000_000;
const HEIC_TYPE = /^image\/hei[cf]/i;

export const isHeicType = (type) => HEIC_TYPE.test(type || '');

/** Storage key for the JPEG copy: next to the original, with a .jpg ending. */
export function jpegKey(r2Key) {
  const base = r2Key.replace(/\.[a-z0-9]+$/i, '');
  return `${base}.jpg` === r2Key ? `${base}-view.jpg` : `${base}.jpg`;
}

/**
 * Saves the JPEG copy of a HEIC photo and switches the photo to it.
 * Resolves to { r2_key } or { error, status }.
 */
export async function saveJpegCopy(db, bucket, id, bytes) {
  const u8 = new Uint8Array(bytes);
  if (!u8.byteLength || u8.byteLength > MAX_JPEG_BYTES) return { error: 'Bad photo', status: 400 };
  if (u8[0] !== 0xff || u8[1] !== 0xd8 || u8[2] !== 0xff) return { error: 'Not a JPEG', status: 400 };
  const photo = await db.prepare('SELECT r2_key, content_type, original_key FROM photos WHERE id = ?').bind(id).first();
  if (!photo) return { error: 'Not found', status: 404 };
  // Already done (someone else's browser got there first): nothing to change.
  if (photo.original_key || !isHeicType(photo.content_type)) return { r2_key: photo.r2_key, already: true };
  const key = jpegKey(photo.r2_key);
  await bucket.put(key, u8, { httpMetadata: { contentType: 'image/jpeg' } });
  await db.prepare(`UPDATE photos SET original_key = r2_key, r2_key = ?, content_type = 'image/jpeg'
    WHERE id = ? AND original_key IS NULL`).bind(key, id).run();
  return { r2_key: key };
}

/**
 * HEIC photos that still need a JPEG copy, for the admin's browser to work through. Both queries read only
 * those photos (index photos_heic_todo), and `total` stops counting at 500. `before` (an ISO time) leaves out
 * photos added after it: the Upload page is probably still making those copies itself.
 */
export async function heicPending(db, limit = 50, skip = [], before = '9999') {
  const ids = skip.filter((id) => /^[\w-]{1,80}$/.test(id)).slice(0, 50);
  const notIn = ids.length ? `AND id NOT IN (${ids.map(() => '?').join(',')})` : '';
  const { total } = await db.prepare(`SELECT COUNT(*) AS total FROM (SELECT 1 FROM photos
    WHERE content_type LIKE 'image/hei%' AND original_key IS NULL AND created_at < ? LIMIT 500)`).bind(before).first();
  const { results } = await db.prepare(`SELECT id, r2_key, content_type FROM photos
    WHERE content_type LIKE 'image/hei%' AND original_key IS NULL AND created_at < ? ${notIn} ORDER BY created_at, id LIMIT ?`).bind(before, ...ids, limit).all();
  return { total, photos: results };
}
