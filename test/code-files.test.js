// Pages load the site's scripts from /v/<version>/ (kept for a year) with every import preloaded
// (src/code-files-serve.js). The list they use is made at build time by scripts/code-files.mjs.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { codeFilesModule } from '../scripts/code-files.mjs';
import { CODE_VERSION, CODE_FILES } from '../src/code-files.js';
import { versionedCode, importsOf, freshPageRequest } from '../src/code-files-serve.js';

const env = { ASSETS: { fetch: async (req) => new Response(`code of ${new URL(req.url).pathname}`, { headers: { ETag: '"a"', 'Cache-Control': 'public, max-age=0, must-revalidate' } }) } };
const url = new URL('https://x.test/');

describe('versioned code files', () => {
  it('src/code-files.js is up to date (node scripts/code-files.mjs)', () => {
    expect(readFileSync(new URL('../src/code-files.js', import.meta.url), 'utf8')).toBe(codeFilesModule());
  });

  it('lists every script and the style sheet, but not the service worker', () => {
    expect(CODE_FILES).toContain('app.js');
    expect(CODE_FILES).toContain('style.css');
    expect(CODE_FILES).not.toContain('sw.js');
  });

  it('serves this version for a year, an older one without keeping it, and nothing else', async () => {
    let res = await versionedCode(`/v/${CODE_VERSION}/app.js`, url, env);
    expect(await res.text()).toBe('code of /app.js');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('ETag')).toBeNull();
    res = await versionedCode('/v/old123/app.js', url, env);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await versionedCode(`/v/${CODE_VERSION}/build-info.json`, url, env)).toBeNull();
    expect(await versionedCode(`/v/${CODE_VERSION}/not-a-file.js`, url, env)).toBeNull();
    expect(await versionedCode(`/v/${CODE_VERSION}/../index.html`, url, env)).toBeNull();
  });

  it('knows everything a page script imports, however deep', () => {
    const all = importsOf('app.js');
    expect(all.has('common.js')).toBe(true);
    expect(all.has('heic.js')).toBe(true); // app.js -> common.js -> heic.js
    expect(all.has('app.js')).toBe(false);
  });

  it('asks for pages in full, but leaves other requests alone', () => {
    const h = { 'If-None-Match': '"a"', 'If-Modified-Since': 'x' };
    expect(freshPageRequest(new Request('https://x.test/review', { headers: h })).headers.has('If-None-Match')).toBe(false);
    expect(freshPageRequest(new Request('https://x.test/index.html', { headers: h })).headers.has('If-None-Match')).toBe(false);
    expect(freshPageRequest(new Request('https://x.test/media/thumbs/a.jpg', { headers: h })).headers.has('If-None-Match')).toBe(true);
    expect(freshPageRequest(new Request('https://x.test/app-icon-192.png', { headers: h })).headers.has('If-None-Match')).toBe(true);
  });
});
