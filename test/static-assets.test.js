// Code files are served by Cloudflare without running the Worker (and so without the password check);
// everything else must still go through the Worker. See "run_worker_first" in wrangler.jsonc.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const wrangler = readFileSync(join(root, 'wrangler.jsonc'), 'utf8');
const patterns = JSON.parse(wrangler.match(/"run_worker_first"\s*:\s*(\[[^\]]*\])/)[1]);

// Cloudflare's rule: the Worker runs first when a pattern matches and no "!" pattern does; * matches anything.
const toRe = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`);
const include = patterns.filter((p) => !p.startsWith('!')).map(toRe);
const exclude = patterns.filter((p) => p.startsWith('!')).map((p) => toRe(p.slice(1)));
const workerFirst = (path) => include.some((re) => re.test(path)) && !exclude.some((re) => re.test(path));

const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const full = join(dir, f);
  return statSync(full).isDirectory() ? walk(full) : [full];
});
const publicDir = join(root, 'public');
// The site's own files (vendor/ is third-party code copied in at build time, and git-ignored).
const ownFiles = walk(publicDir).map((f) => f.slice(publicDir.length)).filter((f) => !f.startsWith('/vendor/'));

describe('which requests skip the Worker', () => {
  it('keeps pages, photos, data and sign-in behind the Worker', () => {
    for (const path of ['/', '/index.html', '/login', '/admin', '/review', '/upload.html', '/api/photos',
      '/api/admin/people', '/media/photos/abc.jpg', '/media/originals/2025/x.svg', '/media/x.js', '/media/style.css', '/s/a.js', '/s/token', '/build-info.json', '/robots.txt']) {
      expect(workerFirst(path), path).toBe(true);
    }
    for (const f of ownFiles.filter((f) => f.endsWith('.html'))) expect(workerFirst(f), f).toBe(true);
  });

  it('names every one of the site\'s own code files, and nothing else at the top level', () => {
    // A script or style sheet left off the list still works (through the Worker), but costs a request.
    const code = ownFiles.filter((f) => /^\/[^/]+\.(js|css)$/.test(f));
    for (const f of code) expect(workerFirst(f), `add "!${f}" to run_worker_first in wrangler.jsonc`).toBe(false);
    for (const p of patterns.filter((p) => p.startsWith('!') && p !== '!/vendor/*')) {
      expect(ownFiles, `${p} in run_worker_first is not a file in public/`).toContain(p.slice(1));
    }
    expect(patterns.length).toBeLessThanOrEqual(100); // Cloudflare's limit
  });

  it('serves code files directly', () => {
    for (const path of ['/app.js', '/style.css', '/favicon.svg', '/vendor/face-api.esm.js', '/vendor/models/x.bin']) {
      expect(workerFirst(path), path).toBe(false);
    }
  });

  it('only lets code files skip the password', () => {
    const skipped = ownFiles.filter((f) => !workerFirst(f));
    for (const f of skipped) expect(f, f).toMatch(/\.(js|css|svg)$/);
    expect(skipped.length).toBeGreaterThan(10);
  });

  it('keeps names, addresses and secrets out of the files that skip the password', async () => {
    // This family's own words (scripts/make-template.mjs, not in the public copy), its web address and
    // database id, and any email address.
    const own = existsSync(join(root, 'scripts/make-template.mjs')) ? (await import('../scripts/make-template.mjs')).PERSONAL : null;
    const host = wrangler.match(/"SITE_URL"\s*:\s*"https?:\/\/([^"/]+)/)?.[1];
    const dbId = wrangler.match(/"database_id"\s*:\s*"([^"]+)"/)?.[1];
    const email = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
    const personal = { test: (line) => email.test(line) || !!own?.test(line) || (host && line.includes(host)) || (dbId && line.includes(dbId)) };
    const secretish = /(password|secret|token|api[_-]?key)\s*[:=]\s*['"`][^'"`\s]{6,}/i;
    for (const f of ownFiles.filter((f) => !workerFirst(f))) {
      const text = readFileSync(join(publicDir, f), 'utf8');
      text.split('\n').forEach((line, i) => {
        expect(personal.test(line), `${f}:${i + 1}: ${line.trim()}`).toBe(false);
        expect(secretish.test(line), `${f}:${i + 1}: ${line.trim()}`).toBe(false);
      });
    }
  });

  it('builds the build info outside vendor/, behind the password', () => {
    const vendor = readFileSync(join(root, 'scripts/vendor.mjs'), 'utf8');
    expect(vendor).not.toMatch(/vendor\/build-info/);
    expect(workerFirst('/build-info.json')).toBe(true);
  });

  it('sends noindex on the directly served files', () => {
    const headers = readFileSync(join(publicDir, '_headers'), 'utf8');
    expect(headers).toMatch(/^\/\*\n\s+X-Robots-Tag: noindex/m);
  });
});
