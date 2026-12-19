// WeTransfer links (we.tl/t-… or wetransfer.com/downloads/…): every photo and video in the transfer.
// WeTransfer closed its public API, so this does what its download page does: asks
// /api/v4/transfers/<id>/prepare-download for the list of files, then /download for a short-lived
// address for each file ("single_file"). Transfers expire after a few days; after that the link
// says so.
import { LinkError, isMediaFile, isVideoName, reach, download } from './common.js';

const NAME = 'WeTransfer';
const API = 'https://wetransfer.com/api/v4/transfers';
const CANT_OPEN = 'That WeTransfer link couldn’t be opened. Transfers only last a few days, so it may have expired; ask for a new link.';

function match(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (host === 'we.tl') return /^\/[\w-]{4,}/.test(u.pathname) ? { short: u.toString() } : null;
  if (host === 'wetransfer.com' || host.endsWith('.wetransfer.com')) return parsePath(u.pathname) || null;
  return null;
}

/** /downloads/<transfer>/<hash> or /downloads/<transfer>/<recipient>/<hash>. */
function parsePath(path) {
  const parts = path.replace(/^\/downloads\//, '').split('/').filter(Boolean);
  if (!path.startsWith('/downloads/') || parts.length < 2 || parts.length > 3) return null;
  const [id, ...rest] = parts;
  return rest.length === 2 ? { id, recipient: rest[0], hash: rest[1] } : { id, hash: rest[0] };
}

async function resolve(link, fetchImpl) {
  if (link.id) return link;
  const res = await reach(fetchImpl, link.short, {}, NAME);
  res.body?.cancel?.();
  let found = null;
  try { found = parsePath(new URL(res.url || res.headers.get('Location') || '').pathname); } catch { /* not a transfer */ }
  if (!found) throw new LinkError(CANT_OPEN);
  return found;
}

/** The site's own page hands out a CSRF token and session cookie that the API calls want. */
async function session(fetchImpl) {
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Origin: 'https://wetransfer.com', Referer: 'https://wetransfer.com/' };
  try {
    const res = await reach(fetchImpl, 'https://wetransfer.com/', {}, NAME);
    const html = await res.text();
    const csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1];
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const cookies = (res.headers.getSetCookie?.() || [res.headers.get('Set-Cookie')].filter(Boolean)).map((c) => c.split(';')[0]);
    if (cookies.length) headers.Cookie = cookies.join('; ');
  } catch (err) {
    if (!(err instanceof LinkError)) throw err;
  }
  return headers;
}

async function post(fetchImpl, url, body, headers) {
  const res = await reach(fetchImpl, url, { method: 'POST', headers, body: JSON.stringify(body) }, NAME);
  const data = await res.json().catch(() => null);
  return res.ok ? data : null;
}

const who = (t) => ({ security_hash: t.hash, ...(t.recipient ? { recipient_id: t.recipient } : {}) });

async function list(link, { fetchImpl = fetch } = {}) {
  const t = await resolve(link, fetchImpl);
  const headers = await session(fetchImpl);
  const data = await post(fetchImpl, `${API}/${t.id}/prepare-download`, who(t), headers);
  if (!data) throw new LinkError(CANT_OPEN);
  if (data.state && data.state !== 'downloadable') throw new LinkError(CANT_OPEN);
  if (data.password_protected) throw new LinkError('That WeTransfer is password protected, which the site can’t open. Download it, then use “Choose files”.');
  const files = data.items || data.files || [];
  const items = files.filter((f) => f?.id && isMediaFile(f.name, f.content_type))
    .map((f) => ({ source: `${t.id}/${f.id}`, file: f.id, name: f.name || '', video: isVideoName(f.name), size: Number(f.size) || 0 }));
  return { title: String(data.display_name || data.message || "").slice(0, 120), items };
}

async function open(link, item, { fetchImpl = fetch } = {}) {
  const t = await resolve(link, fetchImpl);
  const headers = await session(fetchImpl);
  const data = await post(fetchImpl, `${API}/${t.id}/download`, { ...who(t), intent: 'single_file', file_ids: [item.file] }, headers);
  if (!data?.direct_link) throw new LinkError(CANT_OPEN);
  return download(fetchImpl, data.direct_link, NAME, { filename: item.name, size: item.size });
}

export default { id: 'wetransfer', name: NAME, match, list, open };
