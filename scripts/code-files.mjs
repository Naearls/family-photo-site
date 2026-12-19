// Writes src/code-files.js: the site's own scripts and style sheet (the files named in "run_worker_first" in
// wrangler.jsonc), what each script imports, and one version code for the lot.
//
// Pages then load them from /v/<version>/app.js, a name that changes whenever any of them changes, so
// browsers can keep them for a year instead of asking Cloudflare about every file on every visit. And
// each page lists every file it will need up front (<link rel="modulepreload">), so they load side by
// side rather than one import after another (src/code-files-serve.js). Run at build time by
// scripts/vendor.mjs; test/code-files.test.js checks the committed copy is current.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

/** Code files served without the Worker, from wrangler.jsonc (top-level .js and .css only; sw.js stays put). */
export function codeFileNames() {
  const patterns = JSON.parse(read('wrangler.jsonc').match(/"run_worker_first"\s*:\s*(\[[^\]]*\])/)[1]);
  return patterns.filter((p) => /^!\/[\w.-]+\.(js|css)$/.test(p)).map((p) => p.slice(2))
    .filter((f) => f !== 'sw.js' && existsSync(new URL(`public/${f}`, root))).sort();
}

// `import ... from './x.js'` and `import './x.js'` at the top of a module (not import('./x.js'), which loads later).
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?:[^'"]*?\sfrom\s+)?['"]\.\/([\w.-]+\.js)['"]/gm;

export function codeFiles() {
  const names = codeFileNames();
  const hash = createHash('sha256');
  const imports = {};
  for (const f of names) {
    const text = read(`public/${f}`);
    hash.update(`${f}\0${text}\0`);
    if (f.endsWith('.js')) imports[f] = [...new Set([...text.matchAll(STATIC_IMPORT)].map((m) => m[1]))].filter((d) => names.includes(d));
  }
  return { version: hash.digest('hex').slice(0, 12), files: names, imports };
}

export function codeFilesModule() {
  const { version, files, imports } = codeFiles();
  return '// Made by scripts/code-files.mjs from public/ and wrangler.jsonc: do not edit by hand.\n'
    + `export const CODE_VERSION = ${JSON.stringify(version)};\n`
    + `export const CODE_FILES = ${JSON.stringify(files)};\n`
    + `export const CODE_IMPORTS = ${JSON.stringify(imports, null, 0)};\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(new URL('src/code-files.js', root), codeFilesModule());
  console.log('Code file list written to src/code-files.js');
}
