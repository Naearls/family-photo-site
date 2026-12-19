// Shared pieces for the link services (see index.js).

export class LinkError extends Error {}

// A browser's User-Agent: some of these pages answer differently to anything else.
export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const MAX_ITEMS = 5000;

const VIDEO_EXT = /\.(mov|mp4|m4v|3gp|avi|mkv|webm|mts|m2ts|mpg|mpeg|wmv)$/i;
const MEDIA_EXT = /\.(jpe?g|png|gif|heic|heif|webp|tiff?|bmp|dng|pdf|mov|mp4|m4v|3gp|avi|mkv|webm|mts|m2ts|mpg|mpeg|wmv)$/i;

export const isVideoName = (name) => VIDEO_EXT.test(String(name || ''));

/** Whether a file is worth fetching: a photo, video or PDF by its type or its name. */
export function isMediaFile(name, type = '') {
  const t = String(type || '').toLowerCase();
  if (t.startsWith('image/') || t.startsWith('video/') || t === 'application/pdf') return true;
  return MEDIA_EXT.test(String(name || ''));
}

/** fetch that turns "couldn't connect" into a LinkError naming the service. */
export async function reach(fetchImpl, url, init, serviceName) {
  try {
    return await fetchImpl(url, { redirect: 'follow', ...init, headers: { 'User-Agent': BROWSER_UA, ...(init?.headers || {}) } });
  } catch {
    throw new LinkError(`${serviceName} couldn’t be reached. Please try again in a minute.`);
  }
}

/** Starts a download and checks it's a file, not a sign-in or error page. */
export async function download(fetchImpl, url, serviceName, { headers = {}, filename = '', size = 0 } = {}) {
  const res = await reach(fetchImpl, url, { headers }, serviceName);
  const type = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!res.ok || type === 'text/html') {
    res.body?.cancel?.();
    throw new LinkError(`${serviceName} wouldn’t hand over that file. The link may have expired or stopped being shared.`);
  }
  return { res, contentType: type, filename: filenameFrom(res.headers.get('Content-Disposition')) || filename,
    size: Number(res.headers.get('Content-Length')) || size || 0 };
}

export function filenameFrom(cd) {
  if (!cd) return '';
  const star = cd.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fall through */ } }
  return cd.match(/filename\s*=\s*"?([^";]+)"?/i)?.[1]?.trim() || '';
}
