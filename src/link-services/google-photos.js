// Google Photos shared albums (photos.app.goo.gl/… or photos.google.com/share/…?key=…).
// Google has no way in for shared albums any more (its Photos Library API stopped reading them in
// 2025), so this reads what the album's own web page reads: the "batchexecute" calls that list the
// album (snAcKc, a page at a time) and give each item's file name, size, caption and date (fDcn4b).
// Each item is downloaded full size from its googleusercontent address: "=d" gives the original photo,
// "=dv" the video. Anyone with the link can do this, without signing in.
import { LinkError, MAX_ITEMS, isMediaFile, isVideoName, reach, download } from './common.js';

const NAME = 'Google Photos';
const RPC = 'https://photos.google.com/_/PhotosUi/data/batchexecute';
const CANT_OPEN = 'That Google Photos album couldn’t be opened. Check the link is complete and the album is still shared with a link.';
const MAX_PAGES = 100;

function match(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (host === 'photos.app.goo.gl') return /^\/[\w-]{4,}/.test(u.pathname) ? { short: u.toString() } : null;
  if (host === 'goo.gl' && u.pathname.startsWith('/photos/')) return { short: u.toString() };
  if (host === 'photos.google.com') {
    const id = u.pathname.match(/\/share\/([\w-]{10,})/)?.[1];
    const key = u.searchParams.get('key');
    return id && key ? { id, key } : null;
  }
  return null;
}

/** The album's id and key, following a short link to the album page if need be. */
async function resolve(link, fetchImpl) {
  if (link.id) return link;
  const res = await reach(fetchImpl, link.short, {}, NAME);
  res.body?.cancel?.();
  const found = match(res.url || '') || match(res.headers.get('Location') || '');
  if (!found?.id) throw new LinkError(CANT_OPEN);
  return found;
}

async function list(link, { fetchImpl = fetch } = {}) {
  const { id, key } = await resolve(link, fetchImpl);
  let title = '', token = null;
  const entries = [];
  for (let page = 0; page < MAX_PAGES && entries.length < MAX_ITEMS; page++) {
    const data = (await rpc(fetchImpl, [['snAcKc', [id, token, null, key]]]))[0];
    if (!data) throw new LinkError(CANT_OPEN);
    if (!title) title = String(data[3]?.[1] || '');
    for (const it of data[1] || []) {
      const url = it?.[1]?.[0];
      if (typeof it?.[0] === 'string' && typeof url === 'string') entries.push({ id: it[0], url, at: Number(it[2]) || null });
    }
    token = data[2] || null;
    if (!token) break;
  }
  // Names, sizes, captions and dates, many at a time.
  const items = [];
  for (let i = 0; i < entries.length; i += 250) {
    const part = entries.slice(i, i + 250);
    const infos = await rpc(fetchImpl, part.map((e) => ['fDcn4b', [e.id, null, key]]));
    part.forEach((e, k) => {
      const info = infos[k]?.[0] || [];
      const name = typeof info[2] === 'string' ? info[2] : '';
      if (name && !isMediaFile(name)) return;
      const at = Number(info[3]) || e.at;
      items.push({ source: e.id, url: e.url, name, video: isVideoName(name), size: Number(info[5]) || 0,
        caption: typeof info[1] === 'string' ? info[1] : '', date: at ? new Date(at).toISOString() : undefined });
    });
  }
  items.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  return { title, items, utcDates: true };
}

async function open(link, item, { fetchImpl = fetch } = {}) {
  const base = String(item.url || '');
  if (!/^https:\/\/[\w.-]+\.googleusercontent\.com\//.test(base)) throw new LinkError(CANT_OPEN);
  return download(fetchImpl, `${base}=${item.video ? 'dv' : 'd'}`, NAME, { filename: item.name, size: item.size });
}

/**
 * Calls one or more batchexecute functions in one request; answers each one's parsed result, in order
 * (null for any that didn't answer).
 */
export async function rpc(fetchImpl, calls) {
  const freq = JSON.stringify([calls.map(([fn, args], i) => [fn, JSON.stringify(args), null, String(i + 1)])]);
  const res = await reach(fetchImpl, RPC, { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: new URLSearchParams({ 'f.req': freq }).toString() }, NAME);
  if (!res.ok) { res.body?.cancel?.(); throw new LinkError(CANT_OPEN); }
  return parseBatch(await res.text(), calls.length);
}

/** Reads a batchexecute answer: ")]}'" then JSON arrays, sometimes with a length line before each. */
export function parseBatch(text, count) {
  const out = new Array(count).fill(null);
  const rows = [];
  for (const line of String(text).replace(/^\)\]\}'/, '').split('\n')) {
    const s = line.trim();
    if (!s.startsWith('[')) continue;
    try { rows.push(...JSON.parse(s)); } catch { /* a part split over lines: handled below */ }
  }
  if (!rows.length) {
    try { rows.push(...JSON.parse(String(text).replace(/^\)\]\}'/, '').trim())); } catch { /* nothing usable */ }
  }
  let n = 0;
  for (const r of rows) {
    if (!Array.isArray(r) || r[0] !== 'wrb.fr' || typeof r[2] !== 'string') continue;
    const i = r[6] ? Number(r[6]) - 1 : n;
    n++;
    try { if (i >= 0 && i < count) out[i] = JSON.parse(r[2]); } catch { /* leave null */ }
  }
  return out;
}

export default { id: 'gphotos', name: NAME, match, list, open, grows: () => true };
