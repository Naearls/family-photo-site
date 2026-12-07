// Admin › Updates, for families running their own copy (see SETUP.md). The site never updates on
// its own: it checks the public copy it came from (release.json "source") for newer versions and
// shows the admin what's in them. The admin installs one, or goes back to the version before, by
// running the "Get updates" workflow in their own GitHub copy; Cloudflare then publishes it.
// On the original site (no "source") there is nothing to check.
import release from '../release.json';
import { loadSettings, saveSetting } from './settings.js';

const CHECK_HOURS = 6;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Compares "2026.12.07" style versions (any number of dot-separated numbers). */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export const currentVersion = (rel = release) => rel.versions?.[0]?.version || null;

/** The versions in `latest` newer than `current`, newest first, each with its notes. */
export const newerVersions = (latest, current) =>
  (latest?.versions || []).filter((v) => v?.version && compareVersions(v.version, current) > 0)
    .map((v) => ({ version: String(v.version), notes: (v.notes || []).map(String).slice(0, 30) }));

async function buildInfo(env) {
  try {
    const res = await env.ASSETS.fetch(new Request('https://assets.local/vendor/build-info.json'));
    return res.ok ? await res.json() : {};
  } catch { return {}; }
}

/** The public copy's release.json, read at most every few hours unless asked to look again. */
async function latestRelease(env, source, refresh, fetcher = fetch) {
  const saved = await loadSettings(env.DB).catch(() => ({}));
  let cached = null;
  try { cached = JSON.parse(saved.update_check || 'null'); } catch { /* ignore */ }
  if (!refresh && cached?.source === source && Date.now() - Date.parse(cached.checkedAt) < CHECK_HOURS * 3600e3) return cached;
  const result = { source, checkedAt: new Date().toISOString(), release: null, error: null };
  try {
    const res = await fetcher(`https://raw.githubusercontent.com/${source}/main/release.json`, { headers: { 'User-Agent': 'family-photos-site' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    result.release = await res.json();
  } catch (err) {
    result.error = `Couldn’t check for updates: ${err.message}`;
  }
  await saveSetting(env.DB, 'update_check', JSON.stringify(result)).catch(() => {});
  return result;
}

export async function updateStatus(env, { refresh = false, rel = release, fetcher } = {}) {
  const current = currentVersion(rel);
  const source = /^[\w.-]+\/[\w.-]+$/.test(rel.source || '') ? rel.source : null;
  if (!source) return { current, original: true };
  const info = await buildInfo(env);
  const check = await latestRelease(env, source, refresh, fetcher);
  const newer = newerVersions(check.release, current);
  const repo = /^[\w.-]+\/[\w.-]+$/.test(info.repo || '') ? info.repo : null;
  return {
    current,
    previous: rel.versions?.[1]?.version || null,
    latest: newer[0]?.version || current,
    newer,
    checkedAt: check.checkedAt,
    error: check.error,
    // Where the admin presses "Run workflow"; without the repo name, their GitHub home.
    updatePage: repo ? `https://github.com/${repo}/actions/workflows/get-updates.yml` : 'https://github.com',
    // Cloudflare keeps earlier versions too, for switching back at once in an emergency.
    cloudflarePage: info.worker ? `https://dash.cloudflare.com/?to=/:account/workers/services/view/${info.worker}/production/deployments` : 'https://dash.cloudflare.com/?to=/:account/workers-and-pages',
  };
}

export async function updateRoutes(request, url, env) {
  if (request.method !== 'GET') return json({ error: 'Not found' }, 404);
  return json(await updateStatus(env, { refresh: url.searchParams.get('refresh') === '1' }));
}
