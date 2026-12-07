// Brings this copy of the site up to date with the public copy it came from (see .template-source).
// Run by the "Get updates" GitHub workflow each week; Cloudflare then deploys the new version.
//   node scripts/get-updates.mjs <folder with the newer public copy>
// Every file from the public copy replaces this copy's file, except:
//   - wrangler.jsonc keeps this family's own Worker, database and storage names and database id,
//   - .github/ is left alone (GitHub won't let a workflow change workflows; the button copy is fine),
// and files the public copy no longer has (listed in the old .template-files) are removed.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keepOwnResources } from './wrangler-config.mjs';

const KEEP = [/^\.github\//];
const readList = (dir) => (existsSync(join(dir, '.template-files'))
  ? readFileSync(join(dir, '.template-files'), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : null);

/** Returns { changed, removed } file lists. */
export function applyUpdate(upstreamDir, ownDir) {
  const newList = readList(upstreamDir);
  if (!newList) throw new Error(`${upstreamDir} has no .template-files; is it the public copy?`);
  const oldList = readList(ownDir) || [];
  const changed = [], removed = [];
  for (const f of newList) {
    if (KEEP.some((re) => re.test(f))) continue;
    let next = readFileSync(join(upstreamDir, f));
    const target = join(ownDir, f);
    const current = existsSync(target) ? readFileSync(target) : null;
    if (f === 'wrangler.jsonc' && current) next = Buffer.from(keepOwnResources(next.toString('utf8'), current.toString('utf8')));
    if (current && current.equals(next)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, next);
    changed.push(f);
  }
  for (const f of oldList) {
    if (newList.includes(f) || KEEP.some((re) => re.test(f))) continue;
    if (existsSync(join(ownDir, f))) { rmSync(join(ownDir, f)); removed.push(f); }
  }
  return { changed, removed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const upstream = process.argv[2];
  if (!upstream) { console.error('Usage: node scripts/get-updates.mjs <folder with the newer public copy>'); process.exit(1); }
  const { changed, removed } = applyUpdate(upstream, process.cwd());
  console.log(`Updated ${changed.length} files, removed ${removed.length}.`);
}
