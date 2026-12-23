// OneDrive shared links: a folder (every photo and video in it, and in folders inside it) or one file.
//
// Personal OneDrive (1drv.ms/…, onedrive.live.com/…): read the way OneDrive's own page reads a link
// for someone who isn't signed in. It asks for a short-lived guest ("Badger") pass, then reads the
// share from my.microsoftpersonalcontent.com with the documented OneDrive "shares" calls. The older
// api.onedrive.com address is tried if that fails (it stopped working for many links in 2024).
// Work or school OneDrive and SharePoint (….sharepoint.com): single files only, with "download=1",
// because their folders need the person to sign in.
import { LinkError, MAX_ITEMS, isMediaFile, isVideoName, reach, download } from './common.js';

const NAME = 'OneDrive';
const BADGER = 'https://api-badgerp.svc.ms/v1.0/token';
const BADGER_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2'; // OneDrive web's own app id for guests
const APIS = ['https://my.microsoftpersonalcontent.com/_api/v2.0', 'https://api.onedrive.com/v1.0'];
const CANT_OPEN = 'That OneDrive link couldn’t be opened. Check it’s shared with “Anyone with the link” and hasn’t expired.';
const MAX_FOLDERS = 60;
const MAX_DEPTH = 4;

function match(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host === 'www.onedrive.live.com') return { personal: true, url: u.toString() };
  if (host.endsWith('.sharepoint.com')) {
    // /:f:/ is a folder; /:i:/ an image, /:v:/ a video, /:u:/ and /:b:/ other files.
    const kind = u.pathname.match(/^\/:([a-z]):\//)?.[1] || '';
    return { personal: false, url: u.toString(), folder: kind === 'f' };
  }
  return null;
}

/** The share's encoded id, as the OneDrive "shares" calls take it. */
export function shareId(url) {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(url)));
  return `u!${b64.replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-')}`;
}

async function guestPass(fetchImpl) {
  try {
    const res = await fetchImpl(BADGER, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appId: BADGER_APP }) });
    const data = res.ok ? await res.json() : null;
    return data?.token || null;
  } catch { return null; }
}

/** Calls the shares API: the guest pass at the new address first, then the old one with none. */
async function api(fetchImpl, path, state) {
  const tries = state.base ? [[state.base, state.auth]] : [[APIS[0], 'badger'], [APIS[1], null]];
  for (const [base, auth] of tries) {
    const headers = { Accept: 'application/json', Prefer: 'autoredeem' };
    if (auth) {
      state.token ??= await guestPass(fetchImpl);
      if (!state.token) continue;
      headers.Authorization = `Badger ${state.token}`;
    }
    const res = await reach(fetchImpl, path.startsWith('http') ? path : `${base}${path}`, { headers }, NAME);
    const data = res.ok ? await res.json().catch(() => null) : (res.body?.cancel?.(), null);
    if (data) { state.base = base; state.auth = auth; return data; }
  }
  throw new LinkError(CANT_OPEN);
}

const isMedia = (it) => it.file && isMediaFile(it.name, it.file.mimeType);
const shape = (it) => ({ source: it.id, name: it.name || '', video: !!it.video || isVideoName(it.name) || /^video\//.test(it.file?.mimeType || ''),
  size: Number(it.size) || 0, download: it['@content.downloadUrl'] || it['@microsoft.graph.downloadUrl'] || '' });

async function list(link, { fetchImpl = fetch } = {}) {
  if (!link.personal) {
    if (link.folder) throw new LinkError('That’s a work or school OneDrive folder, which needs a sign-in to open. Send links to the photos themselves, or save them and use “Choose files”.');
    return { title: '', items: [{ source: link.url.split('?')[0], name: '', video: false, size: 0 }] };
  }
  const state = {};
  const sid = shareId(link.url);
  const root = await api(fetchImpl, `/shares/${sid}/driveitem?$expand=children`, state);
  if (root.file) return { title: '', items: isMedia(root) ? [shape(root)].map(({ download: _, ...it }) => it) : [] };
  const items = [];
  let folders = 0;
  const walk = async (folderId, first, depth) => {
    let page = first || await api(fetchImpl, `/shares/${sid}/items/${encodeURIComponent(folderId)}/children?$top=200`, state);
    for (let n = 0; page && n < 100; n++) {
      for (const it of page.value || page.children || []) {
        if (items.length >= MAX_ITEMS) return;
        if (isMedia(it)) items.push(shape(it));
        else if (it.folder && depth < MAX_DEPTH && ++folders <= MAX_FOLDERS) await walk(it.id, null, depth + 1);
      }
      const next = page['@odata.nextLink'] || page['children@odata.nextLink'];
      page = next ? await api(fetchImpl, next, state) : null;
    }
  };
  // The first page of children came with the folder; more pages, if any, are fetched as usual.
  await walk(root.id, { value: root.children || [], '@odata.nextLink': root['children@odata.nextLink'] }, 0);
  return { title: root.name || '', items: items.map(({ download: _, ...it }) => it) };
}

async function open(link, item, { fetchImpl = fetch } = {}) {
  if (!link.personal) {
    const u = new URL(link.url);
    u.searchParams.set('download', '1');
    try {
      return await download(fetchImpl, u.toString(), NAME, { filename: item.name });
    } catch (err) {
      if (err instanceof LinkError) throw new LinkError(CANT_OPEN);
      throw err;
    }
  }
  // Download addresses only last about an hour, so a fresh one is asked for each item.
  const state = {};
  const sid = shareId(link.url);
  let it;
  try {
    it = await api(fetchImpl, `/shares/${sid}/items/${encodeURIComponent(item.source)}`, state);
  } catch (err) {
    // A link to one file: its own item is the share's root.
    if (!(err instanceof LinkError)) throw err;
    it = await api(fetchImpl, `/shares/${sid}/driveitem`, {});
    if (it.id !== item.source) throw err;
  }
  const url = shape(it).download;
  if (!url) throw new LinkError(CANT_OPEN);
  return download(fetchImpl, url, NAME, { filename: it.name || item.name, size: Number(it.size) || 0 });
}

export default { id: 'onedrive', name: NAME, match, list, open, grows: (link, kind) => kind === 'album' };
