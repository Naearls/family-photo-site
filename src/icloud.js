// Reads iCloud shared albums from their public link, so the family can paste an album link on the
// Upload page instead of saving every photo and uploading it again.
//
// Two kinds of link exist:
//   https://photos.icloud.com/shared/album/<key>   iOS 27 and later ("new"). Served by CloudKit:
//       records/resolve turns the key into a short-lived access token, records/query lists the album,
//       records/lookup gets fresh download links. Full-size originals, with date, time zone and place.
//   https://www.icloud.com/sharedalbum/#<token>     iOS 26 and earlier ("old", needs "Public Website"
//       turned on). Served by sharedstreams: webstream lists it, webasseturls gives download links.
//       Photos are at most 2048 px and videos 720p, and Apple strips most of the file's details.
// Neither is a documented Apple API. They are what icloud.com itself calls, checked against a real
// new-style album on 2026-12-09. If Apple changes them, the Upload page says the link couldn't be read.

const CONTAINER = 'com.apple.photos.cloud';
const CK = 'https://ckdatabasews.icloud.com';
const CK_HEADERS = { 'Content-Type': 'text/plain', Origin: 'https://photos.icloud.com', Referer: 'https://photos.icloud.com/' };
const STREAM_HEADERS = { 'Content-Type': 'text/plain', Origin: 'https://www.icloud.com', Referer: 'https://www.icloud.com/sharedalbum/' };
const MAX_ITEMS = 5000;

/** Recognizes an iCloud shared album link. Returns { kind: 'ck', key } or { kind: 'stream', token }, or null. */
export function parseAlbumLink(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (host === 'photos.icloud.com') {
    const key = u.pathname.match(/^\/shared\/album\/([\w-]{10,})/)?.[1];
    return key ? { kind: 'ck', key } : null;
  }
  if (host === 'www.icloud.com' || host === 'icloud.com') {
    if (!/^\/sharedalbum\b/.test(u.pathname)) return null;
    const token = decodeURIComponent(u.hash.replace(/^#/, '')).match(/^[A-Za-z0-9]{10,}(;[A-Za-z0-9]+)?$/)?.[0];
    return token ? { kind: 'stream', token } : null;
  }
  return null;
}

/** A link to some iCloud photos that isn't a shared album (e.g. "Copy iCloud Link"). */
export function isOtherICloudLink(raw) {
  try {
    const host = new URL(String(raw).trim()).hostname.toLowerCase();
    return host === 'share.icloud.com' || host.endsWith('.icloud.com') || host === 'icloud.com';
  } catch { return false; }
}

export class AlbumError extends Error {}
const CANT_OPEN = 'That album couldn’t be opened. Check the link is complete, and that the album is still shared.';

/** The album's name and every photo and video in it, oldest first: { title, items: [...] }. */
export async function listAlbum(link, fetchImpl = fetch) {
  return link.kind === 'ck' ? ckList(link.key, fetchImpl) : streamList(link.token, fetchImpl);
}

/**
 * Starts downloading one item. Resolves to { res, contentType, filename, size, date, lat, lon }:
 * res is the open response, date the local date and time it was taken ("YYYY-MM-DDTHH:MM:SS") or null.
 */
export async function openItem(link, item, fetchImpl = fetch) {
  return link.kind === 'ck' ? ckOpen(link.key, item, fetchImpl) : streamOpen(link.token, item, fetchImpl);
}

/** What the dedupe table remembers this item by: the same photo in two albums has the same key. */
export const sourceKey = (item) => `icloud:${item.source}`;

// ---- New-style albums (CloudKit) ------------------------------------------------------

async function ckPost(url, body, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers: CK_HEADERS, body: JSON.stringify(body) });
  } catch { throw new AlbumError('iCloud couldn’t be reached. Please try again in a minute.'); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new AlbumError(CANT_OPEN);
  return data;
}

async function ckAccess(key, fetchImpl) {
  const url = `${CK}/database/1/${CONTAINER}/production/public/records/resolve?remapEnums=true&sharing_url_key=${encodeURIComponent(key)}`;
  const data = await ckPost(url, { shortGUIDs: [{ value: key }] }, fetchImpl);
  const r = data.results?.[0];
  const access = r?.anonymousPublicAccess;
  if (!r?.zoneID || !access?.token || !/^https:\/\/p\d+-ckdatabasews\.icloud\.com(:443)?$/.test(access.databasePartition || '')) {
    throw new AlbumError(r?.requireAppleLogin ? 'That album is only shared with certain people, so the site can’t open it. In Photos, turn on sharing by link for anyone, then try again.' : CANT_OPEN);
  }
  const base = `${access.databasePartition.replace(/:443$/, '')}/database/1/${CONTAINER}/production/shared/records/`;
  const qs = `?remapEnums=true&sharing_url_key=${encodeURIComponent(key)}&publicAccessAuthToken=${encodeURIComponent(access.token)}`;
  return {
    zoneID: r.zoneID,
    title: r.share?.fields?.['cloudkit.title']?.value || '',
    post: (what, body) => ckPost(base + what + qs, { ...body, zoneID: r.zoneID }, fetchImpl),
  };
}

const QUERY = { recordType: 'CPLAssetAndMasterByAssetDateWithoutHiddenOrDeleted',
  filterBy: [{ fieldName: 'direction', comparator: 'EQUALS', fieldValue: { value: 'ASCENDING', type: 'STRING' } }] };

async function ckList(key, fetchImpl) {
  const ck = await ckAccess(key, fetchImpl);
  const masters = new Map(), assets = [];
  let marker = null;
  for (let page = 0; page < 100; page++) {
    const data = await ck.post('query', { query: QUERY, resultsLimit: 200, ...(marker ? { continuationMarker: marker } : {}) });
    for (const r of data.records || []) {
      if (r.recordType === 'CPLMaster') masters.set(r.recordName, r);
      else if (r.recordType === 'CPLAsset') assets.push(r);
    }
    marker = data.continuationMarker;
    if (!marker || assets.length >= MAX_ITEMS) break;
  }
  const items = [];
  for (const a of assets) {
    const m = masters.get(a.fields?.masterRef?.value?.recordName);
    const pick = m && ckResource(a, m);
    if (!pick) continue;
    items.push({ id: a.recordName, master: m.recordName, source: m.recordName, video: pick.video,
      size: pick.size, name: pick.filename, date: ckDate(a) });
  }
  return { title: ck.title, items };
}

async function ckOpen(key, item, fetchImpl) {
  if (!/^[\w./+=-]{1,100}$/.test(item.id || '') || !/^[\w./+=-]{1,100}$/.test(item.master || '')) throw new AlbumError('Bad item');
  const ck = await ckAccess(key, fetchImpl);
  const data = await ck.post('lookup', { records: [{ recordName: item.id }, { recordName: item.master }] });
  const a = data.records?.find((r) => r.recordType === 'CPLAsset');
  const m = data.records?.find((r) => r.recordType === 'CPLMaster');
  const pick = a && m && ckResource(a, m);
  if (!pick) throw new AlbumError('That photo is no longer in the album.');
  const res = await download(pick.url.replace('${f}', encodeURIComponent(pick.filename)), fetchImpl);
  return { res, contentType: pick.contentType, filename: pick.filename, size: pick.size, date: ckDate(a), ...ckPlace(a) };
}

const UTI_TYPES = {
  'public.heic': ['image/heic', 'HEIC'], 'public.heif': ['image/heif', 'HEIF'], 'public.jpeg': ['image/jpeg', 'JPG'],
  'public.png': ['image/png', 'PNG'], 'com.compuserve.gif': ['image/gif', 'GIF'], 'public.tiff': ['image/tiff', 'TIFF'],
  'org.webmproject.webp': ['image/webp', 'WEBP'], 'com.apple.quicktime-movie': ['video/quicktime', 'MOV'],
  'public.mpeg-4': ['video/mp4', 'MP4'], 'public.3gpp': ['video/3gpp', '3GP'],
};

/**
 * Which file to take: the edited version when there is one (so crops and fixes come along),
 * otherwise the original. The moving part of a Live Photo is left out.
 */
export function ckResource(asset, master) {
  const mf = master.fields || {}, af = asset.fields || {};
  const kind = UTI_TYPES[mf.itemType?.value || mf.resOriginalFileType?.value];
  if (!kind) return null;
  const video = kind[0].startsWith('video/');
  const edited = video ? 'resVidFull' : 'resJPEGFull';
  const [res, typeField] = af[`${edited}Res`]?.value?.downloadURL
    ? [af[`${edited}Res`].value, af[`${edited}FileType`]?.value]
    : [mf.resOriginalRes?.value, mf.resOriginalFileType?.value || mf.itemType?.value];
  if (!res?.downloadURL) return null;
  const [contentType, ext] = UTI_TYPES[typeField] || kind;
  let base = 'IMG';
  try { base = atob(mf.filenameEnc?.value || '').replace(/\.[^.]*$/, '').replace(/[^\w .-]/g, '').trim() || base; } catch { /* keep IMG */ }
  return { url: res.downloadURL, size: Number(res.size) || 0, contentType, video, filename: `${base}.${ext}` };
}

/** The local date and time it was taken, from the time and the camera's time zone offset. */
export function ckDate(asset) {
  const t = Number(asset.fields?.assetDate?.value);
  if (!t) return null;
  const offset = Number(asset.fields?.timeZoneOffset?.value) || 0;
  const d = new Date(t + offset * 1000);
  return isNaN(d) ? null : d.toISOString().slice(0, 19);
}

/** Where it was taken, from the album's own record (it's stored as a small Apple "plist"). */
export function ckPlace(asset) {
  const enc = asset.fields?.locationEnc?.value;
  if (!enc) return { lat: null, lon: null };
  try {
    const loc = readBplist(Uint8Array.from(atob(enc), (c) => c.charCodeAt(0)));
    const lat = Number(loc?.lat), lon = Number(loc?.lon);
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return { lat: null, lon: null };
    return { lat, lon };
  } catch { return { lat: null, lon: null }; }
}

/** A small reader for Apple binary plists ("bplist00"): numbers, text, true/false, lists and dictionaries. */
export function readBplist(u8) {
  if (new TextDecoder('latin1').decode(u8.subarray(0, 8)) !== 'bplist00') throw new Error('not a bplist');
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const uint = (at, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + u8[at + i]; return v; };
  const end = u8.byteLength;
  const offSize = u8[end - 26], refSize = u8[end - 25];
  const count = uint(end - 24, 8), top = uint(end - 16, 8), table = uint(end - 8, 8);
  const offset = (i) => uint(table + i * offSize, offSize);
  const seen = new Set();
  const read = (idx) => {
    if (idx >= count || seen.has(idx)) throw new Error('bad bplist');
    let at = offset(idx);
    const marker = u8[at], hi = marker >> 4, lo = marker & 15;
    const length = () => {
      if (lo !== 15) { at += 1; return lo; }
      const n = 1 << (u8[at + 1] & 15);
      const len = uint(at + 2, n);
      at += 2 + n;
      return len;
    };
    switch (hi) {
      case 0: return lo === 9 ? true : lo === 8 ? false : null;
      case 1: { const n = 1 << lo; return n === 8 ? Number(view.getBigInt64(at + 1)) : uint(at + 1, n); }
      case 2: return lo === 2 ? view.getFloat32(at + 1) : view.getFloat64(at + 1);
      case 3: return new Date((view.getFloat64(at + 1) + 978307200) * 1000);
      case 5: { const n = length(); return new TextDecoder('latin1').decode(u8.subarray(at, at + n)); }
      case 6: { const n = length(); let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(view.getUint16(at + i * 2)); return s; }
      case 10: case 13: {
        const n = length();
        const refs = Array.from({ length: hi === 13 ? n * 2 : n }, (_, i) => uint(at + i * refSize, refSize));
        seen.add(idx);
        const out = hi === 10 ? refs.map(read) : Object.fromEntries(refs.slice(0, n).map((k, i) => [read(k), read(refs[n + i])]));
        seen.delete(idx);
        return out;
      }
      default: return null;
    }
  };
  return read(top);
}

// ---- Old-style albums (sharedstreams) ---------------------------------------------------

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** The server an old-style album lives on, worked out from its token (as icloud.com does). */
export function streamHost(token) {
  const digits = token[0] === 'A' ? token.slice(1, 2) : token.slice(1, 3);
  let n = 0;
  for (const c of digits) n = n * 62 + BASE62.indexOf(c);
  return `p${String(n).padStart(2, '0')}-sharedstreams.icloud.com`;
}

async function streamPost(token, what, body, fetchImpl, host = streamHost(token), hops = 0) {
  let res;
  try {
    res = await fetchImpl(`https://${host}/${token}/sharedstreams/${what}`, { method: 'POST', headers: STREAM_HEADERS, body: JSON.stringify(body) });
  } catch { throw new AlbumError('iCloud couldn’t be reached. Please try again in a minute.'); }
  const data = await res.json().catch(() => null);
  // The album lives on another server: Apple answers 330 and names it.
  const moved = data?.['X-Apple-MMe-Host'];
  if (moved && hops < 2 && /^p\d+-sharedstreams\.icloud\.com$/.test(moved)) return streamPost(token, what, body, fetchImpl, moved, hops + 1);
  if (!res.ok || !data) {
    throw new AlbumError('That album couldn’t be opened. In Photos on the iPhone, open the album, tap the people icon, and turn on “Public Website”, then try again.');
  }
  return data;
}

/** The biggest copy Apple keeps of each item (not a video's still "PosterFrame"). */
function bestDerivative(photo) {
  let best = null;
  for (const [name, d] of Object.entries(photo.derivatives || {})) {
    if (name === 'PosterFrame' || !d?.checksum) continue;
    if (!best || Number(d.fileSize) > Number(best.fileSize)) best = d;
  }
  return best;
}

async function streamList(token, fetchImpl) {
  const data = await streamPost(token, 'webstream', { streamCtag: null }, fetchImpl);
  const items = [];
  for (const p of (data.photos || []).slice(0, MAX_ITEMS)) {
    const d = bestDerivative(p);
    if (!d || !/^[\w-]{8,80}$/.test(p.photoGuid || '')) continue;
    const video = p.mediaAssetType === 'video';
    const date = p.dateCreated && !isNaN(new Date(p.dateCreated)) ? new Date(p.dateCreated).toISOString() : null;
    items.push({ id: p.photoGuid, source: d.checksum, video, size: Number(d.fileSize) || 0, name: '', date,
      caption: String(p.caption || '').slice(0, 500) || null });
  }
  items.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { title: data.streamName || '', items, utcDates: true };
}

async function streamOpen(token, item, fetchImpl) {
  if (!/^[\w-]{8,80}$/.test(item.id || '')) throw new AlbumError('Bad item');
  const data = await streamPost(token, 'webasseturls', { photoGuids: [item.id] }, fetchImpl);
  const loc = data.items?.[item.source];
  if (!loc?.url_location || !loc?.url_path || !/^[\w.-]+\.icloud-content\.com$|^[\w.-]+\.apple\.com$/.test(loc.url_location)) {
    throw new AlbumError('That photo is no longer in the album.');
  }
  const url = `https://${loc.url_location}${loc.url_path}`;
  const res = await download(url, fetchImpl);
  const filename = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
  const contentType = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
    || (item.video ? 'video/quicktime' : 'image/jpeg');
  return { res, contentType, filename, size: Number(res.headers.get('Content-Length')) || item.size, date: null, lat: null, lon: null };
}

// ---- Both ----------------------------------------------------------------------------

async function download(url, fetchImpl) {
  const host = new URL(url).hostname;
  if (!/(^|\.)icloud-content\.com$|(^|\.)icloud\.com$|(^|\.)apple\.com$/.test(host)) throw new AlbumError('Unexpected download address');
  let res;
  try { res = await fetchImpl(url, { headers: { Referer: 'https://photos.icloud.com/' } }); } catch { res = null; }
  if (!res?.ok) {
    res?.body?.cancel?.();
    throw new AlbumError('That photo couldn’t be downloaded from iCloud. Please try again.');
  }
  return res;
}
