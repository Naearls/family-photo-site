// Admin › "Things to look for": the family's own things for the in-browser picture model to spot
// (public/look-for.js scores each photo; public/admin-look-for.js is the admin section). Browsers work
// out the numbers; the site only keeps the list and the photos where each one was spotted.
import { cleanLabel, validVector } from './labels.js';
import { cachedRead, forgetCached } from './read-cache.js';

const MAX_ITEMS = 60;
const CACHE = 'look-for';

/** The list, kept ten minutes: [{ id, label, phrase, vec, examples }]. */
export const lookForList = (env) => cachedRead(env, CACHE, 600, async () =>
  (await env.DB.prepare('SELECT id, label, phrase, vec, examples FROM look_for ORDER BY label').all()).results);

export async function addLookFor(env, { label, phrase, vec, examples = null } = {}, by = null) {
  label = cleanLabel(String(label || '').slice(0, 40));
  phrase = String(phrase || '').replace(/\s+/g, ' ').trim().slice(0, 200) || label;
  if (!label) return { error: 'Type what to look for', status: 400 };
  if (!validVector(vec)) return { error: 'The picture model’s numbers are missing (reload the page and try again)', status: 400 };
  if (examples != null && !validVector(examples)) examples = null;
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM look_for').first()).n;
  if (n >= MAX_ITEMS) return { error: `At most ${MAX_ITEMS} things to look for`, status: 400 };
  const row = await env.DB.prepare(`INSERT INTO look_for (label, phrase, vec, examples, added_by) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(label) DO UPDATE SET phrase = excluded.phrase, vec = excluded.vec, examples = excluded.examples
    RETURNING id, label, phrase`).bind(label, phrase, vec, examples, by).first();
  // A changed description starts over: its old spots go (ones someone took off stay off).
  await env.DB.prepare("DELETE FROM photo_labels WHERE kind = 'look' AND label = ? AND hidden = 0").bind(label).run();
  await forgetCached(env, CACHE);
  return { ok: true, item: row };
}

export async function removeLookFor(env, id) {
  const row = await env.DB.prepare('SELECT label FROM look_for WHERE id = ?').bind(id).first();
  if (!row) return { error: 'Not found', status: 404 };
  await env.DB.batch([
    env.DB.prepare("DELETE FROM photo_labels WHERE kind = 'look' AND label = ? AND hidden = 0").bind(row.label),
    env.DB.prepare('DELETE FROM look_for WHERE id = ?').bind(id),
  ]);
  await forgetCached(env, CACHE);
  return { ok: true };
}

const goodId = (x) => /^[\w-]{1,80}$/.test(String(x));

/**
 * Saves where one thing was spotted among the photos already on the site: matches = [[photo_id, score]].
 * `rejects` are photo ids someone said it isn't in: kept off (also when the built-in scan spotted the same
 * word, such as playground), so a later scan doesn't add it back.
 */
export async function applyLookFor(env, id, matches = [], rejects = []) {
  const row = await env.DB.prepare('SELECT label FROM look_for WHERE id = ?').bind(id).first();
  if (!row) return { error: 'Not found', status: 404 };
  const list = (Array.isArray(matches) ? matches : []).slice(0, 500)
    .filter((m) => Array.isArray(m) && goodId(m[0]) && Number.isFinite(Number(m[1])));
  const off = (Array.isArray(rejects) ? rejects : []).slice(0, 500).filter(goodId).map(String);
  if (list.length) {
    await env.DB.batch(list.map(([pid, score]) => env.DB.prepare(`INSERT OR IGNORE INTO photo_labels (photo_id, label, kind, score)
      SELECT ?1, ?2, 'look', ?3 WHERE EXISTS (SELECT 1 FROM photos WHERE id = ?1) AND NOT EXISTS (SELECT 1 FROM tags WHERE photo_id = ?1 AND tag = ?2)`)
      .bind(String(pid), row.label, Math.max(0, Math.min(1, Number(score))))));
  }
  if (off.length) {
    await env.DB.batch(off.map((pid) => env.DB.prepare(`INSERT INTO photo_labels (photo_id, label, kind, hidden)
      SELECT ?1, ?2, 'look', 1 WHERE EXISTS (SELECT 1 FROM photos WHERE id = ?1)
      ON CONFLICT(photo_id, label) DO UPDATE SET hidden = 1`).bind(pid, row.label)));
  }
  return { ok: true, saved: list.length, kept_off: off.length };
}

/** Photos the scan already marked with a word (any kind but words read in the photo, not taken off). */
export async function spottedAs(env, label) {
  label = cleanLabel(String(label || '').slice(0, 40));
  if (!label) return [];
  return (await env.DB.prepare("SELECT photo_id FROM photo_labels WHERE label = ? AND hidden = 0 AND kind != 'text' LIMIT 2000").bind(label).all()).results.map((r) => r.photo_id);
}

/** Photos already tagged with a word (examples for a thing to look for). */
export async function taggedWith(env, tag) {
  tag = cleanLabel(String(tag || '').slice(0, 40));
  if (!tag) return [];
  return (await env.DB.prepare('SELECT photo_id FROM tags WHERE tag = ? LIMIT 2000').bind(tag).all()).results.map((r) => r.photo_id);
}

/** GET /api/look-for (anyone signed in: scanning needs it) and the admin routes. Null when not one of them. */
export async function lookForRoutes(request, url, env, role) {
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.pathname === '/api/look-for' && request.method === 'GET') return json({ items: await lookForList(env) });
  if (!url.pathname.startsWith('/api/admin/look-for')) return null;
  if (role !== 'admin') return json({ error: 'Admin password required' }, 403);
  if (url.pathname === '/api/admin/look-for' && request.method === 'POST') {
    const r = await addLookFor(env, await request.json().catch(() => ({})), 'admin');
    return json(r, r.error ? r.status : 200);
  }
  if (url.pathname === '/api/admin/look-for/examples' && request.method === 'GET') {
    const tag = url.searchParams.get('tag');
    return json({ ids: await taggedWith(env, tag), spotted: await spottedAs(env, tag) });
  }
  let m = url.pathname.match(/^\/api\/admin\/look-for\/(\d+)$/);
  if (m && request.method === 'DELETE') { const r = await removeLookFor(env, Number(m[1])); return json(r, r.error ? r.status : 200); }
  m = url.pathname.match(/^\/api\/admin\/look-for\/(\d+)\/apply$/);
  if (m && request.method === 'POST') {
    const { matches, rejects } = await request.json().catch(() => ({}));
    const r = await applyLookFor(env, Number(m[1]), matches, rejects);
    return json(r, r.error ? r.status : 200);
  }
  return null;
}
