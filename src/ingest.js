// Turns an incoming email into photos on the timeline.
import PostalMime from 'postal-mime';
import exifr from 'exifr';
import { findLinks, fetchLink } from './links.js';

// exifr 7.1 skips HEIC files whose first box ("ftyp") is longer than 50 bytes. Newer iPhones
// (iOS 26) list more formats there, so their photos came in with no date or place. Allow a
// longer list; the rest of exifr's HEIC reading works on these files unchanged.
for (const kind of ['heic', 'avif']) {
  const Parser = exifr.fileParsers?.get(kind);
  if (!Parser) continue;
  Parser.canHandle = function canHandle(file, offset) {
    if (offset !== 0) return false;
    const len = file.getUint32(0);
    if (len < 16 || len > 1024 || file.getString(4, 4) !== 'ftyp') return false;
    const brands = [file.getString(8, 4)];
    for (let at = 16; at + 4 <= len; at += 4) brands.push(file.getString(at, 4));
    return brands.includes(this.type);
  };
}

const MEDIA_EXT = /\.(jpe?g|png|heic|heif|webp|gif|tiff?|mp4|m4v|mov|3gp|pdf)$/i;
const EXT_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic',
  heif: 'image/heif', webp: 'image/webp', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', '3gp': 'video/3gpp',
  pdf: 'application/pdf',
};
export const PDF = 'application/pdf';
export const isPdfType = (type) => String(type || '').toLowerCase() === PDF;

/**
 * Normalizes one tag: lowercase words separated by single spaces ("beach day").
 * Dashes and underscores count as spaces, so #beach-day and #beach_day match "beach day".
 * Returns '' if unusable.
 */
export function cleanTag(raw) {
  const t = String(raw).toLowerCase().replace(/[’‘]/g, "'").replace(/^\s*#/, '')
    .replace(/[\s_-]+/g, ' ').replace(/[^\p{L}\p{N}' ]/gu, '').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '');
  if (!t || t.length > 40 || /^\d+$/.test(t)) return '';
  return t;
}

// A #tag or @name runs until the next marker, comma, sentence end, or line end.
// If that is more than this many words it is probably a sentence, so only the first word counts.
const MAX_MARKER_WORDS = 4;
const MARKER = /(?<=^|[\s(,;])([#@])([^#@,.;!?\n\r]*)/gmu;

/** Splits text after a # or @ into the words it covers, following the rule above. */
function markerWords(segment) {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return words.length > MAX_MARKER_WORDS ? words.slice(0, 1) : words;
}

/** Finds every #tag or @name in text. Returns [{ kind: '#'|'@', words: [...] }]. */
export function findMarkers(text) {
  const out = [];
  for (const m of String(text).matchAll(MARKER)) {
    const words = markerWords(m[2]);
    if (words.length) out.push({ kind: m[1], words });
  }
  return out;
}

/**
 * Finds tags in the subject and body. Two styles are understood:
 *   #beach day #grandma's house     (hashtags anywhere; spaces allowed, see the rule above)
 *   Tags: beach, grandma's house    (a line starting with "tags:")
 */
export function parseTags(subject = '', body = '') {
  const tags = new Set();
  const text = `${subject}\n${stripQuoted(body)}`;
  const tagLines = /^\s*tags?\s*:\s*(.+)$/gim;
  for (const mk of findMarkers(text.replace(tagLines, ''))) {
    if (mk.kind !== '#') continue;
    const t = cleanTag(mk.words.join(' '));
    if (t) tags.add(t);
  }
  for (const m of text.matchAll(tagLines)) {
    for (const part of m[1].split(/[,;]/)) {
      const t = cleanTag(part);
      if (t) tags.add(t);
    }
  }
  return [...tags];
}

/**
 * Matches @mentions against the family list. "@Emma" matches a person named "Emma" or
 * "Emma Smith"; "@Emma Jane" prefers a person named "Emma Jane".
 */
export function parsePeople(subject = '', body = '', people = []) {
  const text = `${subject}\n${stripQuoted(body)}`;
  const found = new Map();
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  for (const mk of findMarkers(text)) {
    if (mk.kind !== '@') continue;
    for (let n = mk.words.length; n > 0; n--) {
      const want = norm(mk.words.slice(0, n).join(' '));
      const hit = people.find((p) => norm(p.name) === want)
        || people.find((p) => norm(p.name).split(' ')[0] === want);
      if (hit) { found.set(hit.id, hit); break; }
    }
  }
  return [...found.values()];
}

/** Subject line minus hashtags and "Fwd:"/"Re:" prefixes, used as the photo caption. */
export function captionFromSubject(subject = '') {
  let c = String(subject).replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').replace(/^\s*tags?\s*:.*$/i, '');
  c = c.replace(MARKER, (all, kind, rest) => {
    if (kind === '@') return rest; // keep the name, drop the @
    // Drop the words that became the tag; keep the rest of the sentence.
    const words = markerWords(rest);
    return rest.trim().split(/\s+/).slice(words.length).join(' ');
  });
  c = c.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
  return c || null;
}

/** Drops quoted replies and signatures so old tags in a reply chain aren't picked up. */
function stripQuoted(body) {
  const lines = [];
  for (const line of String(body).split(/\r?\n/)) {
    if (/^\s*>/.test(line)) continue;
    if (/^(-- ?|_{5,}|-{5,}\s*original message)/i.test(line.trim())) break;
    if (/^on .+ wrote:\s*$/i.test(line.trim())) break;
    if (/^sent from my /i.test(line.trim())) break;
    lines.push(line);
  }
  return lines.join('\n');
}

/** Formats a Date as "YYYY-MM-DDTHH:MM:SS" using its UTC fields. */
function naive(d) {
  return d.toISOString().slice(0, 19);
}

/**
 * Reads the date taken and GPS position from the photo's metadata.
 * EXIF dates have no time zone; Workers run in UTC, so exifr's Date carries
 * the camera's local wall-clock time in its UTC fields, which is what we store.
 */
export async function readPhotoMeta(bytes) {
  let meta = null;
  try {
    meta = await exifr.parse(bytes, {
      pick: ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized', 'ModifyDate', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'],
      gps: true,
    });
  } catch {
    meta = null;
  }
  const date = meta && [meta.DateTimeOriginal, meta.CreateDate, meta.DateTimeDigitized]
    .find((d) => d instanceof Date && !isNaN(d) && d.getUTCFullYear() > 1900);
  const lat = meta?.latitude, lon = meta?.longitude;
  const hasGps = Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0);
  return {
    takenAt: date ? naive(date) : null,
    lat: hasGps ? Math.round(lat * 1e6) / 1e6 : null,
    lon: hasGps ? Math.round(lon * 1e6) / 1e6 : null,
  };
}

/**
 * The recording date inside an MP4/MOV file (the "mvhd" box), or null. It is in UTC, so only the
 * day is shown for videos. Phones fill it in; files that were edited or re-saved may not have it.
 */
export function readVideoDate(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const type = (at) => String.fromCharCode(u8[at + 4], u8[at + 5], u8[at + 6], u8[at + 7]);
  const find = (start, end, want) => {
    for (let at = start; at + 8 <= end;) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1 && at + 16 <= end) { size = Number(view.getBigUint64(at + 8)); header = 16; }
      if (size === 0) size = end - at;
      if (size < header) return null;
      if (type(at) === want) return { at, body: at + header, end: Math.min(at + size, end) };
      at += size;
    }
    return null;
  };
  try {
    const moov = find(0, u8.byteLength, 'moov');
    const mvhd = moov && find(moov.body, moov.end, 'mvhd');
    if (!mvhd) return null;
    const version = u8[mvhd.body];
    const secs = version === 1 ? Number(view.getBigUint64(mvhd.body + 4)) : view.getUint32(mvhd.body + 4);
    const d = new Date((secs - 2082844800) * 1000); // seconds since 1904-01-01
    return secs && d.getUTCFullYear() > 1970 && d <= new Date(Date.now() + 86400000) ? d : null;
  } catch {
    return null;
  }
}

/**
 * When a PDF was made (its CreationDate, or the XMP CreateDate), or null. For a scan that's the day it
 * was scanned; for a school report or certificate, the day it was produced. Kept as the wall-clock time
 * written in the file, like photo dates. Dates inside compressed parts of the file aren't found; the
 * email or upload date is used then.
 */
export function readPdfDate(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const LIMIT = 1024 * 1024;
  const text = (from, to) => new TextDecoder('latin1').decode(u8.subarray(from, to));
  // The document info is normally near the end (or near the start of a "fast web view" file).
  const parts = u8.byteLength <= 2 * LIMIT ? [text(0, u8.byteLength)] : [text(u8.byteLength - LIMIT, u8.byteLength), text(0, LIMIT)];
  for (const t of parts) {
    const m = t.match(/\/CreationDate\s*\(\s*(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/)
      || t.match(/<xmp:CreateDate>\s*(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) continue;
    const [y, mo = '01', d = '01', h = '00', mi = '00', s = '00'] = m.slice(1).map((v) => v || undefined);
    const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
    if (isNaN(date) || date.getUTCFullYear() < 1990 || date > new Date(Date.now() + 86400000)) continue;
    if (date.getUTCMonth() !== +mo - 1) continue; // e.g. month 13
    return date;
  }
  return null;
}

function isMedia(att) {
  const type = (att.mimeType || '').toLowerCase();
  if (type.startsWith('image/') || type.startsWith('video/') || type === PDF) return true;
  return MEDIA_EXT.test(att.filename || '');
}

function contentTypeFor(att) {
  const type = (att.mimeType || '').toLowerCase();
  if (type.startsWith('image/') || type.startsWith('video/') || type === PDF) return type;
  const ext = (att.filename || '').split('.').pop().toLowerCase();
  return EXT_TYPES[ext] || 'application/octet-stream';
}

/** Returns the bare lowercase address from "Name <a@b.c>" or "a@b.c". */
export function bareAddress(addr) {
  const m = String(addr || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(addr || '')).trim().toLowerCase();
}

/** Hex SHA-256 of the file, used to spot the same photo sent twice. */
export { naive };

export async function sha256(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Saves one photo or video: skips it if the same file is already on the site (adding the
 * new tags, people and, if it has none, caption to the existing one), reads the date and place from the file,
 * stores the original, and records it. Used by both email intake and the Upload page.
 */
export async function saveMedia(store, { bytes, contentType, filename, caption = null, tags = [], personIds = [],
  sender = null, batchId = null, fallbackDate = null, fallbackSource = 'email', now = new Date(), newId = () => crypto.randomUUID(),
  knownDate = null, knownSource = 'icloud', knownLat = null, knownLon = null }) {
  const hash = await sha256(bytes);
  const existing = await store.findByHash(hash);
  if (existing) {
    await store.mergeInto(existing, tags, personIds, caption);
    return { duplicateOf: existing };
  }
  const meta = contentType.startsWith('image/') ? await readPhotoMeta(bytes) : { takenAt: null, lat: null, lon: null };
  let takenAt = meta.takenAt, source = 'exif';
  // A date and place the photo came with from elsewhere (an iCloud album records both, with the
  // time zone, even when the file itself doesn't say). Better than a video's own clock, which is UTC.
  if (!takenAt && knownDate) { takenAt = knownDate; source = knownSource; }
  if (meta.lat == null && knownLat != null && knownLon != null) { meta.lat = knownLat; meta.lon = knownLon; }
  if (!takenAt && contentType.startsWith('video/')) {
    const d = readVideoDate(bytes);
    if (d) { takenAt = naive(d); source = 'video'; }
  }
  if (!takenAt && isPdfType(contentType)) {
    const d = readPdfDate(bytes);
    if (d) { takenAt = naive(d); source = 'pdf'; }
  }
  if (!takenAt && fallbackDate && !isNaN(fallbackDate)) { takenAt = naive(fallbackDate); source = fallbackSource; }
  if (!takenAt) { takenAt = naive(now); source = 'received'; }
  const id = newId();
  const key = originalKey(takenAt, id, filename, contentType);
  await store.putObject(key, bytes, contentType);
  const row = { id, r2_key: key, content_type: contentType, taken_at: takenAt, taken_at_source: source, lat: meta.lat, lon: meta.lon, caption, sender, hash, batch_id: batchId };
  await store.insertPhoto(row, tags, personIds);
  return { row: { ...row, tags } };
}

export function originalKey(takenAt, id, filename, contentType) {
  const ext = (filename || '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || contentType.split('/')[1] || 'bin';
  return `originals/${takenAt.slice(0, 4)}/${id}.${ext}`;
}

/** Content type for a file, falling back to its extension when the type is missing or generic. */
export function mediaType(mimeType, filename) {
  const att = { mimeType, filename };
  return isMedia(att) ? contentTypeFor(att) : null;
}

/**
 * Parses a raw email and saves every photo, video and PDF attachment.
 * `store` provides: listPeople(), findByHash(hash), putObject(key, bytes, type),
 * insertPhoto(row, tags, personIds), mergeInto(id, tags, personIds, caption).
 * Returns a summary used for the confirmation email.
 */
export async function ingestEmail(raw, { sender, store, now = new Date(), newId = () => crypto.randomUUID(), fetchImpl = fetch, queueLink = null }) {
  const email = await PostalMime.parse(raw);
  const subject = email.subject || '';
  const body = email.text || (email.html || '').replace(/<[^>]+>/g, ' ');
  const tags = parseTags(subject, body);
  const people = parsePeople(subject, body, await store.listPeople());
  const personIds = people.map((p) => p.id);
  const caption = captionFromSubject(subject);
  const emailDate = email.date ? new Date(email.date) : null;
  const batchId = newId();
  const saved = [], duplicates = [], linkProblems = [], queued = [];

  const save = async (file) => {
    const r = await saveMedia(store, { ...file, caption, tags, personIds, sender, batchId, fallbackDate: emailDate, now, newId });
    if (r.duplicateOf) duplicates.push(r.duplicateOf); else saved.push(r.row);
  };

  // Attachments. Tiny images are usually signature logos or icons, not family photos.
  // A PDF can be small (a one-page letter), so any size is kept.
  for (const att of email.attachments || []) {
    if (!isMedia(att)) continue;
    if (!isPdfType(contentTypeFor(att)) && byteLength(att.content) <= 20_000) continue;
    await save({ bytes: toUint8(att.content), contentType: contentTypeFor(att), filename: att.filename });
  }

  // Share links (Gmail turns big attachments into Google Drive links).
  for (const link of findLinks(email.text, email.html)) {
    // A whole folder or album (a shared Dropbox folder, an iCloud shared album) goes into the same
    // queue as links pasted on the Upload page (src/link-queue.js), so it can take as long as it needs.
    if (link.album && queueLink) {
      let r;
      try {
        r = await queueLink(link.url, { tags, personIds, caption, sender, batchId });
      } catch (err) {
        console.error('Queueing an emailed link failed', err);
        r = { error: 'couldn’t be opened just now. Please try again later, or paste it on the Upload page.' };
      }
      if (r.error) linkProblems.push(/^[A-Z]/.test(r.error) ? `${link.provider} link: ${r.error}` : `A ${link.provider} link ${r.error}`);
      else if (r.nothing) queued.push({ provider: link.provider, title: r.title || '', total: r.total || 0, nothing: true });
      else queued.push({ provider: link.provider, title: r.job?.title || '', total: r.job?.total || 0 });
      continue;
    }
    const got = await fetchLink(link, fetchImpl);
    if (got.error) { linkProblems.push(`A ${link.provider} link ${got.error}`); continue; }
    const file = { mimeType: got.contentType, filename: got.filename };
    if (!isMedia(file)) { linkProblems.push(`A ${link.provider} link wasn’t a photo, video or PDF${got.filename ? ` (${got.filename})` : ''}, so we skipped it.`); continue; }
    await save({ bytes: got.bytes, contentType: contentTypeFor(file), filename: got.filename });
  }

  return {
    subject, messageId: email.messageId || null, saved, duplicates, tags, linkProblems, queued,
    people: people.map((p) => p.name),
    videos: saved.filter((r) => r.content_type.startsWith('video/')).length,
    pdfs: saved.filter((r) => isPdfType(r.content_type)).length,
  };
}

function byteLength(c) {
  if (typeof c === 'string') return c.length;
  return c?.byteLength ?? 0;
}

function toUint8(c) {
  if (c instanceof Uint8Array) return c;
  if (c instanceof ArrayBuffer) return new Uint8Array(c);
  return new TextEncoder().encode(String(c));
}
