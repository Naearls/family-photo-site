// Serving the site's scripts and style sheet so pages load fast (list made by scripts/code-files.mjs).
//
// Before: each page loaded /app.js, which imported ./common.js, which imported ./heic.js ... up to five
// steps one after another, and the browser asked Cloudflare whether every file had changed on every visit
// (a round trip each, 200-350 ms on a slow line).
//
// Now pages are rewritten on the way out so their scripts load from /v/<version>/app.js. The version changes
// whenever any code file changes, so these are kept by the browser for a year and not asked about again;
// imports inside them ("./common.js") resolve to the same /v/<version>/ folder. Each script tag also gets
// <link rel="modulepreload"> tags for everything it imports, however deep, so the browser fetches them all
// at once.
import { CODE_VERSION, CODE_FILES, CODE_IMPORTS } from './code-files.js';

const KNOWN = new Set(CODE_FILES);
export const VERSIONED = /^\/v\/([\w-]+)\/([\w.-]+\.(?:js|css))$/;
const YEAR = 'public, max-age=31536000, immutable';

/**
 * /v/<version>/<file> for one of the site's code files (which are public anyway, see "run_worker_first").
 * The current version is kept for a year; an older one (a page opened before an update) gets today's file,
 * not kept. Returns null for anything else.
 */
export async function versionedCode(path, url, env) {
  const m = path.match(VERSIONED);
  if (!m || !KNOWN.has(m[2])) return null;
  const res = await env.ASSETS.fetch(new Request(new URL(`/${m[2]}`, url)));
  if (!res.ok) return res;
  const out = new Response(res.body, res);
  out.headers.delete('ETag');
  out.headers.set('Cache-Control', m[1] === CODE_VERSION ? YEAR : 'no-store');
  return out;
}

/** Every file `file` imports, however deep, in no particular order (not `file` itself). */
export function importsOf(file, seen = new Set()) {
  for (const d of CODE_IMPORTS[file] || []) {
    if (seen.has(d)) continue;
    seen.add(d);
    importsOf(d, seen);
  }
  return seen;
}

const versioned = (file) => `/v/${CODE_VERSION}/${file}`;
const ownFile = (src) => {
  const m = /^\/([\w.-]+\.(?:js|css))$/.exec(src || '');
  return m && KNOWN.has(m[1]) ? m[1] : null;
};

/** A page (HTML) with its scripts and style sheet pointed at /v/<version>/ and its imports preloaded. */
export function withVersionedCode(res) {
  if (typeof HTMLRewriter === 'undefined') return res;
  const preloaded = new Set();
  const out = new HTMLRewriter()
    .on('link[rel="stylesheet"][href]', {
      element(el) {
        const f = ownFile(el.getAttribute('href'));
        if (f) el.setAttribute('href', versioned(f));
      },
    })
    .on('script[src]', {
      element(el) {
        const f = ownFile(el.getAttribute('src'));
        if (!f) return;
        el.setAttribute('src', versioned(f));
        if (el.getAttribute('type') !== 'module') return;
        preloaded.add(f);
        const links = [...importsOf(f)].filter((d) => !preloaded.has(d) && d.endsWith('.js'))
          .map((d) => { preloaded.add(d); return `<link rel="modulepreload" href="${versioned(d)}">`; });
        if (links.length) el.before(links.join(''), { html: true });
      },
    })
    .transform(res);
  // The page now names this version's files: the stored copy's validator no longer says whether it's current.
  out.headers.delete('ETag');
  out.headers.delete('Last-Modified');
  out.headers.set('Cache-Control', 'no-cache');
  return out;
}

/**
 * A page request without "has it changed?" headers, so Cloudflare sends the page itself (to be rewritten)
 * rather than "not modified" for a copy the browser kept from before an update.
 */
export function freshPageRequest(request) {
  const { pathname } = new URL(request.url);
  if (request.method !== 'GET' || pathname.startsWith('/api/') || pathname.startsWith('/media/') || /\.(?!html$)\w+$/.test(pathname)) return request;
  if (!request.headers.has('If-None-Match') && !request.headers.has('If-Modified-Since')) return request;
  const headers = new Headers(request.headers);
  headers.delete('If-None-Match');
  headers.delete('If-Modified-Since');
  return new Request(request, { headers });
}
