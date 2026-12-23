// Shared Dropbox folders: every photo, video and PDF in the folder (and the folders inside it) comes in.
//
// Links to one Dropbox file don't need this: they download with ?dl=1 like any web file (src/links.js).
// A folder can't be listed that way, so this uses Dropbox's official API with an "app-only" sign-in:
// the site's Dropbox app key and app secret (Admin › Dropbox folder links) get a short-lived token
// (grant_type=client_credentials), which can read any shared link it is given but nobody's Dropbox.
//   files/list_folder + list_folder/continue  (shared_link, one folder level at a time)
//   sharing/get_shared_link_file               (one file, by its path inside the shared folder)
//   sharing/get_shared_link_metadata           (the folder's name, for the Upload page)
// The app needs the files.metadata.read and sharing.read permissions ticked in the Dropbox App Console.
import { LinkError } from './common.js';
import { getSettings } from '../backup.js';
// ingest.js is loaded when first needed: it imports links.js, which imports this file.
const mediaTypeOf = async () => (await import('../ingest.js')).mediaType;

const API = 'https://api.dropboxapi.com';
const CONTENT = 'https://content.dropboxapi.com';
const HOSTS = new Set(['dropbox.com', 'www.dropbox.com', 'm.dropbox.com']);
const MAX_ITEMS = 3000;
const MAX_CALLS = 30; // listing calls per folder link; each is one outside request

export const SETUP = 'Dropbox folders need a one-time setup on the site first: an admin opens Admin › Dropbox folder links and pastes the Dropbox app key and secret. Until then, send links to single photos, or save the photos and use “Choose files”.';
const GONE = 'That Dropbox folder link doesn’t work any more (it may have been deleted or turned off). Ask whoever shared it for a new link.';
const PRIVATE = 'That Dropbox folder isn’t shared with “Anyone with the link”, or it needs a password. Ask whoever shared it to change the link to “Anyone with the link” and send it again.';
const BAD_APP = 'Dropbox didn’t accept the site’s Dropbox app key and secret. An admin can check them under Admin › Dropbox folder links.';
const SCOPES = 'The site’s Dropbox app is missing a permission. In the Dropbox App Console, on the app’s Permissions tab, tick files.metadata.read and sharing.read, press Submit, then try again.';
const BUSY = 'Dropbox asked the site to slow down. Please try again in a few minutes.';

/**
 * A shared folder link, in any of the forms Dropbox hands out:
 *   www.dropbox.com/scl/fo/<id>/<hash>?rlkey=…&st=…&dl=0     (2023 and later)
 *   www.dropbox.com/scl/fo/<id>/<hash>/Sub/Folder?rlkey=…    (a folder inside one, from clicking around)
 *   www.dropbox.com/sh/<id>/<hash>?dl=0                       (older links)
 *   …?preview=IMG_1234.jpg                                    (one photo picked inside the folder)
 */
export function match(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!HOSTS.has(u.hostname.toLowerCase())) return null;
  const parts = u.pathname.split('/').filter(Boolean).map(decode);
  let head;
  if (parts[0] === 'scl' && parts[1] === 'fo' && parts.length >= 4) head = 4;
  else if (parts[0] === 'sh' && parts.length >= 3) head = parts[2] ? 3 : 2;
  else return null;
  const keep = new URLSearchParams();
  if (u.searchParams.get('rlkey')) keep.set('rlkey', u.searchParams.get('rlkey'));
  keep.set('dl', '0');
  const build = (segs) => `https://www.dropbox.com/${segs.map(encodeURIComponent).join('/')}?${keep}`;
  const sub = parts.slice(head);
  return {
    url: build(parts),                       // the link as given, tidied
    root: build(parts.slice(0, head)),       // the shared folder itself
    sub: sub.length ? `/${sub.join('/')}` : '', // where in it the given link points
    preview: u.searchParams.get('preview') || '',
  };
}

function decode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** Every photo, video and PDF behind the link: { title, items }. */
export async function list(link, { fetchImpl = fetch, env } = {}) {
  const auth = await signIn(env, fetchImpl);
  const mediaType = await mediaTypeOf();
  // Dropbox may only know the shared folder itself, not a folder inside it: then list from the top.
  let base = 0, start = '';
  let first = await call(auth, fetchImpl, `${API}/2/files/list_folder`, { path: '', shared_link: { url: link.url }, limit: 2000 });
  if (first.problem && link.url !== link.root) {
    base = 1; start = link.sub;
    first = await call(auth, fetchImpl, `${API}/2/files/list_folder`, { path: start, shared_link: { url: link.root }, limit: 2000 });
  }
  if (first.problem) throw new LinkError(first.problem);
  const url = base ? link.root : link.url;

  const items = [];
  const folders = [];
  let calls = 1;
  const take = (dir, page) => {
    for (const e of page.entries || []) {
      const path = `${dir}/${e.name}`;
      if (e['.tag'] === 'folder') { folders.push(path); continue; }
      if (e['.tag'] !== 'file' || e.is_downloadable === false) continue;
      const type = mediaType(null, e.name);
      if (!type) continue;
      if (link.preview && (dir !== start || e.name !== link.preview)) continue;
      items.push({ source: e.id || `${url}${path}`, name: e.name, path, u: base, video: type.startsWith('video/'), size: e.size || 0 });
    }
  };
  const walk = async (dir, page) => {
    take(dir, page);
    while (page.has_more && calls < MAX_CALLS && items.length < MAX_ITEMS) {
      calls++;
      page = await call(auth, fetchImpl, `${API}/2/files/list_folder/continue`, { cursor: page.cursor });
      if (page.problem) throw new LinkError(page.problem);
      take(dir, page);
    }
  };
  await walk(start, first);
  // Folders inside it, unless the link picked one photo.
  while (!link.preview && folders.length && calls < MAX_CALLS && items.length < MAX_ITEMS) {
    const dir = folders.shift();
    calls++;
    const page = await call(auth, fetchImpl, `${API}/2/files/list_folder`, { path: dir, shared_link: { url }, limit: 2000 });
    if (page.problem) continue; // one folder we can't open shouldn't stop the rest
    await walk(dir, page);
  }

  if (link.preview && !items.length) throw new LinkError(`Couldn’t find ${link.preview} in that Dropbox folder.`);
  let title = (start || link.sub).split('/').filter(Boolean).pop() || '';
  if (!title) {
    const meta = await call(auth, fetchImpl, `${API}/2/sharing/get_shared_link_metadata`, { url });
    title = meta.problem ? '' : meta.name || '';
  }
  return { title: title ? `${title} (Dropbox)` : 'Dropbox folder', items: items.slice(0, MAX_ITEMS) };
}

/** One file from the folder, as a download to stream: { res, contentType, filename, size }. */
export async function open(link, item, { fetchImpl = fetch, env } = {}) {
  const auth = await signIn(env, fetchImpl);
  const url = item.u ? link.root : link.url;
  const res = await send(auth, fetchImpl, `${CONTENT}/2/sharing/get_shared_link_file`, {
    method: 'POST', headers: { 'Dropbox-API-Arg': apiArg({ url, path: item.path }) },
  });
  if (!res.ok) throw new LinkError(problemFrom(res.status, await res.text().catch(() => '')) || `Dropbox didn’t send ${item.name} (${res.status}).`);
  const filename = String(item.name || '').slice(0, 200);
  const mediaType = await mediaTypeOf();
  return { res, contentType: mediaType(null, filename) || (res.headers.get('Content-Type') || '').split(';')[0], filename, size: Number(item.size) || 0 };
}

export default { id: 'dropbox', name: 'Dropbox', match, list, open, grows: (link) => !link.preview };

// ---- Signing in as the site's Dropbox app ---------------------------------------------

let cached = null; // { key, token, until }

/** The app key and secret saved on the admin page. */
export async function appCredentials(env) {
  const s = await getSettings(env).catch(() => ({}));
  return { key: s.links_app_key || s.app_key || '', secret: s.links_app_secret || '' };
}

async function signIn(env, fetchImpl, { fresh = false } = {}) {
  const { key, secret } = await appCredentials(env);
  if (!key || !secret) throw new LinkError(SETUP);
  if (!fresh && cached && cached.key === `${key}:${secret}` && cached.until > Date.now()) return { token: cached.token, env, key, secret };
  const token = await appToken(key, secret, fetchImpl);
  return { token, env, key, secret };
}

/** A short-lived app-only token. Throws a LinkError when Dropbox turns the key and secret down. */
export async function appToken(key, secret, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`${API}/oauth2/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${btoa(`${key}:${secret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
  } catch {
    throw new LinkError('Dropbox couldn’t be reached. Please try again in a few minutes.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    if (res.status === 429) throw new LinkError(BUSY);
    throw new LinkError(BAD_APP);
  }
  cached = { key: `${key}:${secret}`, token: data.access_token, until: Date.now() + Math.max(60, (Number(data.expires_in) || 3600) - 300) * 1000 };
  return data.access_token;
}

/** A request with the app's token, signing in again once if Dropbox says the token has run out. */
async function send(auth, fetchImpl, url, init) {
  const go = () => fetchImpl(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${auth.token}` } });
  let res;
  try { res = await go(); } catch { throw new LinkError('Dropbox couldn’t be reached. Please try again in a few minutes.'); }
  if (res.status === 401) {
    res.body?.cancel?.();
    cached = null;
    auth.token = (await signIn(auth.env, fetchImpl, { fresh: true })).token;
    try { res = await go(); } catch { throw new LinkError('Dropbox couldn’t be reached. Please try again in a few minutes.'); }
    if (res.status === 401) throw new LinkError(BAD_APP);
  }
  return res;
}

/** A JSON API call: the answer, or { problem } with what to tell the family. */
async function call(auth, fetchImpl, url, body) {
  const res = await send(auth, fetchImpl, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text().catch(() => '');
  if (res.ok) { try { return JSON.parse(text); } catch { return { problem: 'Dropbox sent an answer the site couldn’t read. Please try again.' }; } }
  return { problem: problemFrom(res.status, text) || `Dropbox said no (${res.status}).` };
}

export function problemFrom(status, text) {
  if (status === 429 || /too_many_requests|too_many_write/.test(text)) return BUSY;
  if (/missing_scope|required_scope|does not have the required scope/i.test(text)) return SCOPES;
  if (/shared_link_not_found|not_found|malformed_path|invalid_url/.test(text)) return GONE;
  if (/shared_link_access_denied|access_denied|email_not_verified|password|no_permission|restricted_content/.test(text)) return PRIVATE;
  if (status === 401) return BAD_APP;
  return '';
}

// Dropbox wants this header as JSON with anything outside plain ASCII escaped.
const apiArg = (obj) => JSON.stringify(obj).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
