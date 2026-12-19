// Admin › Photo scanning priorities: the family's own things for the in-browser picture model to spot
// (public/look-for.js scores each photo; public/admin-look-for.js is the admin page). Browsers work out
// the numbers; the site keeps the list and the photos where each one was spotted.
// Each priority is also a tag: photos ticked on the admin page get it as a real tag, and every photo
// tagged with it (by anyone, anywhere) becomes an example it learns from (refreshExamples, hourly).
import { cleanLabel, validVector } from './labels.js';
import { cachedRead, forgetCached, noteTags } from './read-cache.js';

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
    ON CONFLICT(label) DO UPDATE SET phrase = excluded.phrase, vec = excluded.vec, examples = excluded.examples, examples_n = NULL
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
 * Saves the photos someone ticked as showing one priority: matches = [[photo_id, score]]. Each gets the
 * priority as a real tag (so it shows like any tag and teaches the priority what it looks like).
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
    // The tag replaces the spotted label, which would only repeat it.
    await env.DB.batch(list.flatMap(([pid]) => [
      env.DB.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM photos WHERE id = ?1)').bind(String(pid), row.label),
      env.DB.prepare("DELETE FROM photo_labels WHERE photo_id = ? AND label = ? AND kind = 'look' AND hidden = 0").bind(String(pid), row.label),
    ]));
    await noteTags(env, [row.label]);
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

const DIMS = 512; // the picture model's numbers per photo (public/scenes.js)
const MAX_EXAMPLES = 500; // newest tagged photos averaged per priority

/** Unpacks a photo's numbers (public/scenes.js packVector: 512 signed bytes, base64) to unit length. */
function unpackUnit(s) {
  const bin = atob(s), v = new Float32Array(DIMS);
  let n = 0;
  for (let k = 0; k < DIMS; k++) { v[k] = (bin.charCodeAt(k) << 24) >> 24; n += v[k] * v[k]; }
  n = Math.sqrt(n) || 1;
  for (let k = 0; k < DIMS; k++) v[k] /= n;
  return v;
}
/** Packs numbers the same way public/scenes.js packVector does. */
function packVector(v) {
  let max = 0, bin = '';
  for (let k = 0; k < DIMS; k++) max = Math.max(max, Math.abs(v[k]));
  for (let k = 0; k < DIMS; k++) bin += String.fromCharCode(Math.round((v[k] / (max || 1)) * 127) & 255);
  return btoa(bin);
}

/**
 * Hourly: each priority learns from every photo now tagged with it, so tagging in Review or on the photo
 * screen sharpens it with nobody coming back to the admin page. Cheap when nothing changed: one count per
 * priority; the photos' numbers are only read when that count moved. Returns how many were redone.
 */
export async function refreshExamples(env) {
  const items = (await env.DB.prepare('SELECT id, label, examples_n FROM look_for').all()).results;
  let redone = 0;
  for (const it of items) {
    const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM tags t JOIN photo_vectors v ON v.photo_id = t.photo_id
      WHERE t.tag = ?`).bind(it.label).first();
    const count = Math.min(n, MAX_EXAMPLES);
    if (count === it.examples_n) continue;
    let examples = null;
    if (count) {
      const rows = (await env.DB.prepare(`SELECT v.vec FROM tags t JOIN photo_vectors v ON v.photo_id = t.photo_id
        WHERE t.tag = ? ORDER BY v.updated_at DESC LIMIT ?`).bind(it.label, MAX_EXAMPLES).all()).results;
      const sum = new Float32Array(DIMS);
      let used = 0;
      for (const r of rows) {
        if (!validVector(r.vec)) continue;
        const u = unpackUnit(r.vec);
        for (let k = 0; k < DIMS; k++) sum[k] += u[k];
        used++;
      }
      if (used) examples = packVector(sum);
    }
    await env.DB.prepare('UPDATE look_for SET examples = COALESCE(?, examples), examples_n = ? WHERE id = ?').bind(examples, count, it.id).run();
    redone++;
  }
  if (redone) await forgetCached(env, CACHE);
  return redone;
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
