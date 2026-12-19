// Finds share links in an email (Google Drive, Dropbox, iCloud Mail Drop) and downloads them.
// Whole albums and folders (iCloud shared albums, Dropbox and Drive folders, Google Photos albums,
// OneDrive and WeTransfer links) go into the link queue instead.
import { parseAlbumLink } from './icloud.js';
import { findService } from './link-services/index.js';
// Gmail turns attachments over 25 MB into Google Drive links; iPhone Mail does the same with Mail Drop.

const MAX_LINKS = 40;
const DROPBOX_HOSTS = new Set(['www.dropbox.com', 'dropbox.com', 'm.dropbox.com', 'dl.dropbox.com', 'dl.dropboxusercontent.com']);
const MAX_BYTES = 90 * 1024 * 1024; // the Worker holds a file in memory; bigger ones go through the Upload button

/** Returns [{ provider, url, download }] for every share link we know how to fetch, plus folders we can't. */
export function findLinks(text = '', html = '') {
  const hrefs = [...String(html).matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => decodeEntities(m[1]));
  const bare = [...`${text}\n${html}`.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)].map((m) => decodeEntities(m[0]));
  const seen = new Set(), out = [];
  for (const raw of [...hrefs, ...bare]) {
    const link = classify(raw.replace(/[.,;]+$/, ''));
    if (!link || seen.has(link.key)) continue;
    seen.add(link.key);
    out.push(link);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&#x3d;|&#61;/gi, '=').replace(/&quot;/g, '"');
}

export function classify(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();

  // A whole iCloud shared album: too many photos to fetch while answering an email, so the reply
  // points to "Add from a link" on the Upload page (src/link-import.js).
  if (parseAlbumLink(raw)) return { provider: 'iCloud shared album', key: `album:${raw}`, url: raw, album: true };

  if (host === 'drive.google.com' || host === 'docs.google.com' || host === 'drive.usercontent.google.com') {
    if (/\/drive\/(u\/\d+\/)?folders\//.test(u.pathname)) {
      return { provider: 'Google Drive folder', key: `svc:${u.pathname}`, url: raw, album: true };
    }
    const id = u.pathname.match(/\/file\/d\/([\w-]{10,})/)?.[1] || u.searchParams.get('id');
    if (!id) return null;
    return { provider: 'Google Drive', key: `gd:${id}`, url: raw,
      download: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t` };
  }

  // A shared Dropbox folder, Google Photos album, OneDrive or WeTransfer link: brought in through the
  // link queue like an album (src/link-services/).
  const service = findService(raw);
  if (service) return { provider: service.service.name, key: `svc:${raw}`, url: raw, album: true };

  if (DROPBOX_HOSTS.has(host)) {
    // One file: www.dropbox.com/scl/fi/<id>/<name>?rlkey=…, older /s/<id>/<name>, or a direct dl. link.
    const direct = host.startsWith('dl.');
    if (!direct && !/^\/(s|scl\/fi)\//.test(u.pathname)) return null;
    const d = new URL(u);
    if (!direct) d.hostname = 'www.dropbox.com';
    d.searchParams.delete('raw');
    d.searchParams.delete('st');
    d.searchParams.set('dl', '1');
    return { provider: 'Dropbox', key: `db:${u.pathname}`, url: raw, download: d.toString(),
      filename: safeDecode(u.pathname.split('/').pop() || '') };
  }

  if (host === 'www.icloud.com' && u.pathname.startsWith('/attachment')) {
    const direct = u.searchParams.get('u');
    if (!direct) return null;
    return { provider: 'iCloud Mail Drop', key: `md:${direct}`, url: raw, download: direct, filename: u.searchParams.get('f') };
  }
  return null;
}

/**
 * Downloads one link. Resolves to { bytes, contentType, filename } or { error } with a
 * plain-language reason that goes into the confirmation email.
 */
export async function fetchLink(link, fetchImpl = fetch) {
  if (link.album) return { error: 'is a whole album. To add every photo in it, open the Upload page on the site, paste the link into “Add from a link”, and press Get photos.' };
  if (link.folder) return { error: `is a shared ${link.provider} folder. Please send links to the individual photos, or use the Upload button.` };
  let res;
  try {
    res = await fetchImpl(link.download, { redirect: 'follow', headers: { 'User-Agent': 'FamilyPhotos/1.0' } });
  } catch {
    return { error: `couldn’t be reached. Please try again later or use the Upload button.` };
  }
  const type = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!res.ok || type === 'text/html') {
    res.body?.cancel?.();
    return link.provider === 'Google Drive'
      ? { error: 'is private. In Google Drive, set sharing to “Anyone with the link,” then send it again, or use the Upload button.' }
      : { error: 'couldn’t be opened. It may have expired or be private. Please use the Upload button instead.' };
  }
  const len = Number(res.headers.get('Content-Length') || 0);
  if (len > MAX_BYTES) {
    res.body?.cancel?.();
    return { error: 'is too big to fetch from an email. Please use the Upload button on the site.' };
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return { error: 'is too big to fetch from an email. Please use the Upload button on the site.' };
  return { bytes, contentType: type, filename: filenameFrom(res.headers.get('Content-Disposition')) || link.filename || '' };
}

function filenameFrom(cd) {
  if (!cd) return '';
  const star = cd.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fall through */ } }
  return cd.match(/filename\s*=\s*"?([^";]+)"?/i)?.[1]?.trim() || '';
}
