// The same picture sent as different files: an original from the camera, and a copy that a phone,
// WhatsApp, Facebook or an email app shrank and stripped of its date and place. Exact copies are
// caught on arrival by their SHA-256 (see saveMedia in ingest.js); these are caught by the picture's
// fingerprint (public/fingerprint.js), which a family member's browser makes the first time it shows
// the photo.
//
// When two photos match, they become one, whichever arrived first:
//   - the sharper file (more pixels) is the one kept and shown;
//   - the date comes from whichever copy has the camera's own date (then a typed-in one, then the
//     earliest send date), and the place from whichever copy has one;
//   - tags, people, captions, hearts, comments and hand-made album places from both are kept.
// The merged-away copy's files stay in storage and the admin page lists every merge, so a wrong one
// can be split apart again.
import { mergeStatements } from './duplicates.js';
import { deletePhotoFacesStatements } from './photo-faces.js';

/** Fingerprints this close (bits out of 128) are the same picture. Re-saved copies differ by 0-4. */
export const MATCH_BITS = 8;
export const FP_RE = /^([0-9a-f]{32}|flat)$/;
// Two photos the camera dated more than this far apart are different shots, however alike.
const MAX_CAMERA_GAP_MS = 2000;
const MAX_PLACE_GAP_KM = 0.5;
const HEADER_BYTES = 256 * 1024;

const POP = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
/** Number of differing bits between two fingerprints. */
export function distance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += POP[parseInt(a[i], 16) ^ parseInt(b[i], 16)];
  return d;
}

/** Pixel size from the start of an image file (JPEG, PNG, GIF, WebP, HEIC/AVIF), or null. */
export function imageSize(u8) {
  const u16 = (i) => (u8[i] << 8) | u8[i + 1];
  const u32 = (i) => ((u8[i] << 24) >>> 0) + (u8[i + 1] << 16) + (u8[i + 2] << 8) + u8[i + 3];
  const le16 = (i) => u8[i] | (u8[i + 1] << 8);
  const le24 = (i) => u8[i] | (u8[i + 1] << 8) | (u8[i + 2] << 16);
  const ascii = (i, n) => String.fromCharCode(...u8.subarray(i, i + n));
  if (u8[0] === 0xff && u8[1] === 0xd8) {
    let i = 2;
    while (i + 9 < u8.length) {
      if (u8[i] !== 0xff) { i++; continue; }
      const m = u8[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: u16(i + 7), height: u16(i + 5) };
      i += 2 + u16(i + 2);
    }
    return null;
  }
  if (u8[0] === 0x89 && ascii(1, 3) === 'PNG') return { width: u32(16), height: u32(20) };
  if (ascii(0, 4) === 'GIF8') return { width: le16(6), height: le16(8) };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const kind = ascii(12, 4);
    if (kind === 'VP8X') return { width: le24(24) + 1, height: le24(27) + 1 };
    if (kind === 'VP8 ') return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
    if (kind === 'VP8L') { const b = u32(21); const v = ((b & 0xff) << 24) | ((b >> 8 & 0xff) << 16) | ((b >> 16 & 0xff) << 8) | (b >>> 24);
      return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
    return null;
  }
  if (ascii(4, 4) === 'ftyp') {
    // HEIC/AVIF: the biggest "ispe" (image size) box is the full picture; the others are tiles or previews.
    let best = null;
    for (let i = 8; i + 16 < u8.length; i++) {
      if (u8[i] === 0x69 && ascii(i, 4) === 'ispe') {
        const width = u32(i + 8), height = u32(i + 12);
        if (width && height && (!best || width * height > best.width * best.height)) best = { width, height };
      }
    }
    return best;
  }
  return null;
}

/** Pixel size and file size of a photo's stored file, read once and remembered. */
async function fileSize(env, row) {
  if (row.width && row.height && row.bytes) return { width: row.width, height: row.height, bytes: row.bytes };
  const obj = await env.PHOTOS.get(row.original_key || row.r2_key, { range: { offset: 0, length: HEADER_BYTES } });
  if (!obj) return { width: null, height: null, bytes: null };
  const dims = imageSize(new Uint8Array(await obj.arrayBuffer())) || {};
  const size = { width: dims.width || null, height: dims.height || null, bytes: obj.size ?? null };
  await env.DB.prepare('UPDATE photos SET width = ?, height = ?, bytes = ? WHERE id = ?').bind(size.width, size.height, size.bytes, row.id).run();
  return size;
}

/** How trustworthy a photo's date is: the camera's own, then typed in by a person, then when it was sent. */
export const dateRank = (source) => (source === 'exif' || source === 'video' ? 3 : source === 'manual' ? 2 : 1);
const hasPlace = (r) => r.lat != null && r.lon != null;

function km(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * 6371;
}

/** False when the details prove two look-alike photos are different shots (e.g. a burst). */
export function couldBeSameShot(a, b, sa, sb) {
  if (a.taken_at_source === 'exif' && b.taken_at_source === 'exif'
    && Math.abs(Date.parse(a.taken_at + 'Z') - Date.parse(b.taken_at + 'Z')) > MAX_CAMERA_GAP_MS) return false;
  if (hasPlace(a) && hasPlace(b) && km(a, b) > MAX_PLACE_GAP_KM) return false;
  if (sa.width && sa.height && sb.width && sb.height) {
    // Compare shapes either way round: a phone may store a portrait photo sideways plus a "rotate" note.
    const ra = Math.max(sa.width, sa.height) / Math.min(sa.width, sa.height);
    const rb = Math.max(sb.width, sb.height) / Math.min(sb.width, sb.height);
    if (Math.abs(ra - rb) / rb > 0.03) return false;
  }
  return true;
}

/** Which of two copies to keep and show: the sharper file; if about the same, the one with real details. */
export function pickKeeper(a, b, sa, sb) {
  const pa = (sa.width || 0) * (sa.height || 0), pb = (sb.width || 0) * (sb.height || 0);
  if (pa && pb && Math.max(pa, pb) / Math.min(pa, pb) > 1.1) return pa > pb ? a : b;
  const score = (r) => (dateRank(r.taken_at_source) === 3 ? 2 : 0) + (hasPlace(r) ? 1 : 0);
  if (score(a) !== score(b)) return score(a) > score(b) ? a : b;
  if ((sa.bytes || 0) !== (sb.bytes || 0)) return (sa.bytes || 0) > (sb.bytes || 0) ? a : b;
  return a.created_at <= b.created_at ? a : b;
}

/** The date the merged photo should have: the better of the two copies' dates. */
export function bestDate(keep, drop) {
  const rk = dateRank(keep.taken_at_source), rd = dateRank(drop.taken_at_source);
  if (rd > rk || (rd === 1 && rk === 1 && drop.taken_at < keep.taken_at)) {
    return { taken_at: drop.taken_at, taken_at_source: drop.taken_at_source, date_precision: drop.date_precision ?? null };
  }
  return null;
}

/** Statements that fold photo `drop` into photo `keep`. */
export function mergeIntoStatements(db, keep, drop, { dropTags, dropPeople, keepTags, keepPeople, dist }) {
  const date = bestDate(keep, drop);
  const before = { taken_at: keep.taken_at, taken_at_source: keep.taken_at_source, date_precision: keep.date_precision ?? null,
    lat: keep.lat, lon: keep.lon, caption: keep.caption, tags: keepTags, personIds: keepPeople };
  const snapshot = { photo: drop, tags: dropTags, personIds: dropPeople, keptBefore: before };
  const move = (table, conflict) => [
    db.prepare(`UPDATE ${conflict ? 'OR IGNORE ' : ''}${table} SET photo_id = ? WHERE photo_id = ?`).bind(keep.id, drop.id),
    ...(conflict ? [db.prepare(`DELETE FROM ${table} WHERE photo_id = ?`).bind(drop.id)] : []),
  ];
  return [
    db.prepare('INSERT INTO photo_merges (kept_id, dropped_id, snapshot, distance) VALUES (?, ?, ?, ?)')
      .bind(keep.id, drop.id, JSON.stringify(snapshot), dist),
    ...mergeStatements(db, keep.id, { tags: dropTags, personIds: dropPeople, caption: drop.caption }),
    ...(date ? [db.prepare('UPDATE photos SET taken_at = ?, taken_at_source = ?, date_precision = ? WHERE id = ?')
      .bind(date.taken_at, date.taken_at_source, date.date_precision, keep.id)] : []),
    ...(hasPlace(drop) && !hasPlace(keep) ? [db.prepare('UPDATE photos SET lat = ?, lon = ? WHERE id = ?').bind(drop.lat, drop.lon, keep.id)] : []),
    ...move('hearts', true), ...move('comments'), ...move('suggestions'), ...move('growing_picks'), ...move('face_sample_photos', true),
    ...move('photo_hashes'), ...move('album_photos', true), ...move('quote_items', true),
    ...(drop.hash ? [db.prepare('INSERT OR REPLACE INTO photo_hashes (hash, photo_id) VALUES (?, ?)').bind(drop.hash, keep.id)] : []),
    db.prepare('UPDATE photo_merges SET kept_id = ? WHERE kept_id = ? AND split_at IS NULL').bind(keep.id, drop.id),
    ...deletePhotoFacesStatements(db, drop.id),
    db.prepare('DELETE FROM tags WHERE photo_id = ?').bind(drop.id),
    db.prepare('DELETE FROM photo_people WHERE photo_id = ?').bind(drop.id),
    db.prepare('DELETE FROM photos WHERE id = ?').bind(drop.id),
  ];
}

const tagsOf = async (db, id) => (await db.prepare('SELECT tag FROM tags WHERE photo_id = ? ORDER BY tag').bind(id).all()).results.map((r) => r.tag);
const peopleOf = async (db, id) => (await db.prepare('SELECT person_id FROM photo_people WHERE photo_id = ? ORDER BY person_id').bind(id).all()).results.map((r) => r.person_id);

/**
 * The fingerprint cut into MATCH_BITS + 1 pieces, as [start, length] in hex digits (1-based, as SQL's substr).
 * Two fingerprints at most MATCH_BITS bits apart differ in at most MATCH_BITS pieces, so they share at least
 * one piece exactly. Each piece has its own index (migrations/0032_fingerprint_bands.sql): keep the two alike.
 */
export const FP_BANDS = [[1, 4], [5, 4], [9, 4], [13, 4], [17, 4], [21, 3], [24, 3], [27, 3], [30, 3]];
const bandsOf = (fp) => FP_BANDS.map(([start, len]) => fp.slice(start - 1, start - 1 + len));

// Photos that could be another copy of the photo with fingerprint `fp`: those sharing at least one piece of
// it, read by index rather than every photo on the site for every new photo (FP_BANDS). When both photos have
// a camera date, copies are taken within MAX_CAMERA_GAP_MS of each other (couldBeSameShot), so the rest are
// left out here before their files are looked at.
export async function lookAlikeCandidates(db, row, fp) {
  const { results } = await db.prepare(`SELECT id, fp, taken_at, taken_at_source FROM photos
    WHERE (${FP_BANDS.map(([start, len]) => `substr(fp, ${start}, ${len}) = ?`).join(' OR ')})
    AND fp != 'flat' AND id != ? AND content_type LIKE 'image/%'`).bind(...bandsOf(fp), row.id).all();
  const t = Date.parse(row.taken_at + 'Z');
  if (row.taken_at_source !== 'exif' || Number.isNaN(t)) return results;
  return results.filter((r) => r.taken_at_source !== 'exif'
    || !(Math.abs(Date.parse(r.taken_at + 'Z') - t) > MAX_CAMERA_GAP_MS));
}

/**
 * Saves a photo's fingerprint (only the first one sent counts) and merges it with any photo that is the
 * same picture. Returns { ok, merged? : { kept, dropped: [...], tags, person_ids } } or { error, status }.
 */
export async function saveFingerprint(env, id, fp) {
  const db = env.DB;
  if (!FP_RE.test(fp || '')) return { error: 'Bad fingerprint', status: 400 };
  const row = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!row) return { error: 'Not found', status: 404 };
  if (!row.content_type.startsWith('image/') || row.fp) return { ok: true };
  await db.prepare('UPDATE photos SET fp = ? WHERE id = ? AND fp IS NULL').bind(fp, id).run();
  if (fp === 'flat') return { ok: true };

  const results = await lookAlikeCandidates(db, row, fp);
  const close = results.map((r) => ({ id: r.id, dist: distance(fp, r.fp) })).filter((r) => r.dist <= MATCH_BITS).sort((a, b) => a.dist - b.dist);
  if (!close.length) return { ok: true };
  const apart = new Set((await db.prepare('SELECT a, b FROM not_duplicates WHERE a = ? OR b = ?').bind(id, id).all())
    .results.map((r) => (r.a === id ? r.b : r.a)));

  let keep = { ...row, fp };
  const dropped = [];
  for (const c of close) {
    if (apart.has(c.id)) continue;
    const other = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(c.id).first();
    if (!other) continue;
    const [sk, so] = [await fileSize(env, keep), await fileSize(env, other)];
    if (!couldBeSameShot(keep, other, sk, so)) continue;
    const winner = pickKeeper(keep, other, sk, so);
    const loser = winner.id === keep.id ? other : keep;
    await db.batch(mergeIntoStatements(db, winner, loser, {
      dropTags: await tagsOf(db, loser.id), dropPeople: await peopleOf(db, loser.id),
      keepTags: await tagsOf(db, winner.id), keepPeople: await peopleOf(db, winner.id), dist: c.dist,
    }));
    dropped.push(loser.id);
    keep = await db.prepare('SELECT * FROM photos WHERE id = ?').bind(winner.id).first();
  }
  if (!dropped.length) return { ok: true };
  return { ok: true, merged: { kept: keep.id, dropped, tags: await tagsOf(db, keep.id), person_ids: await peopleOf(db, keep.id) } };
}

/** Merges for the admin page, newest first, with what both copies look like. */
export async function listMerges(db, limit = 60) {
  const { results } = await db.prepare(`SELECT m.id, m.kept_id, m.dropped_id, m.snapshot, m.distance, m.created_at,
      p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption
    FROM photo_merges m LEFT JOIN photos p ON p.id = m.kept_id
    WHERE m.split_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT ?`).bind(limit).all();
  return results.map((r) => {
    const s = JSON.parse(r.snapshot);
    const d = s.photo;
    return {
      id: r.id, distance: r.distance, created_at: r.created_at,
      kept: r.r2_key ? { id: r.kept_id, r2_key: r.r2_key, thumb_key: r.thumb_key, content_type: r.content_type, taken_at: r.taken_at, caption: r.caption } : null,
      dropped: { id: d.id, r2_key: d.r2_key, thumb_key: d.thumb_key, content_type: d.content_type, taken_at: d.taken_at, caption: d.caption, sender: d.sender },
    };
  });
}

/**
 * Splits a wrong merge: the merged-away photo comes back as it was, the kept one gets back its own date,
 * place and caption and loses the tags and people that only came from the other, and the pair is never
 * merged again. Hearts and comments that moved stay where they are.
 */
export async function splitMerge(db, mergeId) {
  const m = await db.prepare('SELECT * FROM photo_merges WHERE id = ? AND split_at IS NULL').bind(mergeId).first();
  if (!m) return { error: 'Not found', status: 404 };
  const s = JSON.parse(m.snapshot);
  const d = s.photo, before = s.keptBefore;
  if (await db.prepare('SELECT 1 FROM photos WHERE id = ?').bind(d.id).first()) return { error: 'Already split', status: 409 };
  const cols = Object.keys(d).filter((k) => /^[a-z_][a-z0-9_]*$/.test(k));
  const stmts = [
    db.prepare(`INSERT INTO photos (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((k) => d[k])),
    ...s.tags.map((t) => db.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) VALUES (?, ?)').bind(d.id, t)),
    ...s.personIds.map((p) => db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(d.id, p)),
    ...(d.hash ? [db.prepare('DELETE FROM photo_hashes WHERE hash = ?').bind(d.hash)] : []),
    db.prepare('INSERT OR IGNORE INTO not_duplicates (a, b) VALUES (?, ?)').bind(...[m.kept_id, d.id].sort()),
    db.prepare("UPDATE photo_merges SET split_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").bind(m.id),
  ];
  if (before && await db.prepare('SELECT 1 FROM photos WHERE id = ?').bind(m.kept_id).first()) {
    stmts.push(db.prepare('UPDATE photos SET taken_at = ?, taken_at_source = ?, date_precision = ?, lat = ?, lon = ?, caption = ? WHERE id = ?')
      .bind(before.taken_at, before.taken_at_source, before.date_precision, before.lat, before.lon, before.caption, m.kept_id));
    for (const t of s.tags.filter((t) => !before.tags.includes(t))) stmts.push(db.prepare('DELETE FROM tags WHERE photo_id = ? AND tag = ?').bind(m.kept_id, t));
    for (const p of s.personIds.filter((p) => !before.personIds.includes(p))) stmts.push(db.prepare('DELETE FROM photo_people WHERE photo_id = ? AND person_id = ?').bind(m.kept_id, p));
  }
  await db.batch(stmts);
  return { ok: true, restored: d.id };
}
