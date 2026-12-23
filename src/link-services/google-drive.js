// Google Drive: a shared folder (every photo and video in it, and in folders inside it) or one file.
// The folder must be shared as "Anyone with the link". Folders are listed from Drive's own
// "embedded folder view" page, which needs no sign-in or key; files come from Drive's download address.
import { LinkError, MAX_ITEMS, isMediaFile, isVideoName, reach, download } from './common.js';

const NAME = 'Google Drive';
const MAX_FOLDERS = 60;   // folders inside folders: plenty for a family, a stop for anything huge
const MAX_DEPTH = 4;

function match(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (!['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com'].includes(host)) return null;
  const rk = u.searchParams.get('resourcekey') || '';
  const folder = u.pathname.match(/\/folders\/([\w-]{10,})/)?.[1]
    || (/^\/(folderview|embeddedfolderview)$/.test(u.pathname) && u.searchParams.get('id'));
  if (folder) return { folder, rk };
  const file = u.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([\w-]{10,})/)?.[1] || u.searchParams.get('id');
  return file && /^[\w-]{10,}$/.test(file) ? { file, rk } : null;
}

async function list(link, { fetchImpl = fetch } = {}) {
  if (link.file) return { title: '', items: [{ source: link.file, name: '', video: false, size: 0 }] };
  const items = [];
  const seen = new Set([link.folder]);
  let title = '', folders = 0;
  const walk = async (id, rk, depth) => {
    const page = await folderPage(id, rk, fetchImpl);
    if (!title) title = page.title;
    for (const f of page.files) {
      if (items.length >= MAX_ITEMS) return;
      if (!isMediaFile(f.name)) continue;
      items.push({ source: f.id, name: f.name, video: isVideoName(f.name), size: 0 });
    }
    if (depth >= MAX_DEPTH) return;
    for (const sub of page.folders) {
      if (seen.has(sub.id) || ++folders > MAX_FOLDERS) continue;
      seen.add(sub.id);
      try { await walk(sub.id, sub.rk, depth + 1); } catch (err) { if (!(err instanceof LinkError)) throw err; }
    }
  };
  await walk(link.folder, link.rk, 0);
  return { title, items };
}

/** One folder's files and folders, read from Drive's embedded folder view. */
export async function folderPage(id, rk, fetchImpl) {
  const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}${rk ? `&resourcekey=${encodeURIComponent(rk)}` : ''}`;
  const res = await reach(fetchImpl, url, {}, NAME);
  const html = res.ok ? await res.text() : '';
  if (!res.ok || !/flip-entry|folder-view/i.test(html)) {
    throw new LinkError('That Google Drive folder couldn’t be opened. In Drive, set its sharing to “Anyone with the link”, then try again.');
  }
  return parseFolderPage(html);
}

export function parseFolderPage(html) {
  const files = [], folders = [];
  const title = decode(html.match(/<title>([^<]*)<\/title>/i)?.[1] || '').trim();
  for (const m of html.matchAll(/<div[^>]+class="flip-entry"[^>]*id="entry-([\w-]+)"[\s\S]*?<a[^>]+href="([^"]+)"[\s\S]*?class="flip-entry-title">([^<]*)</g)) {
    const [, id, href, name] = m;
    const link = decode(href);
    if (/\/folders\//.test(link)) folders.push({ id, rk: rkOf(link) });
    else files.push({ id, name: decode(name).trim() });
  }
  return { title, files, folders };
}

function rkOf(href) {
  try { return new URL(href, 'https://drive.google.com').searchParams.get('resourcekey') || ''; } catch { return ''; }
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, '\'')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

async function open(link, item, { fetchImpl = fetch } = {}) {
  const id = item.source;
  const rk = link.file ? link.rk : '';
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t${rk ? `&resourcekey=${encodeURIComponent(rk)}` : ''}`;
  try {
    return await download(fetchImpl, url, NAME, { filename: item.name });
  } catch (err) {
    if (!(err instanceof LinkError) || !link.file) throw err;
    throw new LinkError('That Google Drive file is private. In Drive, set its sharing to “Anyone with the link”, then try again.');
  }
}

export default { id: 'gdrive', name: NAME, match, list, open, grows: (link) => !!link.folder };
