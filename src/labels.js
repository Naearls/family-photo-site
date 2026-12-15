// "Spotted" labels (public/labels.js): what a family member's browser saw in a photo, saved for search.
// Anyone signed in can send them (like fingerprints), take one off, or make one a real tag.
import { LABELS_VERSION } from '../public/labels.js';
import { cleanTag } from './ingest.js';
import { cachedRead } from './read-cache.js';

const MAX_LABELS = 60;
const KINDS = new Set(['thing', 'text', 'look']); // look: one of the family's "Things to look for" (src/look-for.js)
/** Like a tag (src/ingest.js cleanTag), but numbers are allowed: a jersey number read in a photo. */
export const cleanLabel = (raw) => cleanTag(`${String(raw).slice(0, 38)} x`).replace(/ ?x$/, '');
const SCANNABLE = "(content_type LIKE 'image/%' OR content_type LIKE 'video/%')";

/** A photo's 512 numbers as public/scenes.js packVector makes them: 512 bytes in base64. */
export const validVector = (v) => typeof v === 'string' && v.length === 684 && /^[A-Za-z0-9+/]+=*$/.test(v);

/** Photos (and videos) not yet looked at by the current rules, oldest first, for a browser to scan. */
export async function labelsPending(db, { limit = 10, skip = [], withTotal = false, env = null } = {}) {
  const notIn = skip.length ? `AND id NOT IN (${skip.map(() => '?').join(',')})` : '';
  const where = `(labels_version IS NULL OR labels_version < ?) AND ${SCANNABLE}`;
  const [{ results }, count] = await Promise.all([
    db.prepare(`SELECT id, r2_key, thumb_key, content_type FROM photos WHERE ${where} ${notIn}
      ORDER BY +created_at, id LIMIT ?`) // "+": sort the few to do, rather than walk every photo by date
      .bind(LABELS_VERSION, ...skip, limit).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM photos WHERE ${where}`).bind(LABELS_VERSION).first(),
  ]);
  // Counting every photo reads them all, so only the admin page asks for it (?total=1).
  // With `env` it's kept ten minutes (src/read-cache.js).
  const countAll = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM photos WHERE ${SCANNABLE}`).first()).n;
  const total = !withTotal ? null : env ? await cachedRead(env, 'scannable-count', 600, countAll) : await countAll();
  return { photos: results, left: count.n, total, version: LABELS_VERSION };
}

// ---- Background catch-up ------------------------------------------------------------------
// Photos not looked at by the current rules are handed out one browser at a time (table label_claims,
// migration 0047), like new photos are in src/photo-checks.js. New photos still being checked
// (needs_check = 1) are left out: their check scans them too. Reads go through photos_labels_version, so
// only photos still to do are read, never the whole library.
export const LABEL_CLAIM_MINUTES = 10; // a video can take a few minutes on a slow computer
export const LABEL_MAX_TRIES = 3;
export const LABELS_LEFT_CAP = 100;
const TODO = `(labels_version IS NULL OR labels_version < ?) AND needs_check = 0 AND ${SCANNABLE}`;
const NOT_TAKEN = `NOT EXISTS (SELECT 1 FROM label_claims c WHERE c.photo_id = photos.id
  AND (c.tries >= ? OR (c.claimed_at IS NOT NULL AND c.claimed_at >= ?)))`;
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** How many photos the catch-up still has to look at (given-up ones left out), up to `cap` (null: all). */
export async function labelsLeft(db, { cap = LABELS_LEFT_CAP } = {}) {
  const sql = `SELECT 1 FROM photos INDEXED BY photos_labels_version WHERE ${TODO}
    AND NOT EXISTS (SELECT 1 FROM label_claims c WHERE c.photo_id = photos.id AND c.tries >= ?)`;
  const { n } = cap ? await db.prepare(`SELECT COUNT(*) AS n FROM (${sql} LIMIT ?)`).bind(LABELS_VERSION, LABEL_MAX_TRIES, cap).first()
    : await db.prepare(`SELECT COUNT(*) AS n FROM (${sql})`).bind(LABELS_VERSION, LABEL_MAX_TRIES).first();
  return n;
}

/**
 * Hands the next photo(s) not scanned yet to one browser: { photos, left }. `count`: 'exact' counts every photo
 * left (one index entry each), 'none' doesn't count (left is null: the browser counts down by itself), and
 * anything else counts up to LABELS_LEFT_CAP.
 */
export async function claimLabels(db, { limit = 1, count = 'capped', now = new Date() } = {}) {
  limit = Math.min(Math.max(1, Number(limit) || 1), 5);
  const stale = iso(new Date(now.getTime() - LABEL_CLAIM_MINUTES * 60_000));
  const { results } = await db.prepare(`SELECT id, r2_key, thumb_key, content_type FROM photos INDEXED BY photos_labels_version
    WHERE ${TODO} AND ${NOT_TAKEN} LIMIT ?`).bind(LABELS_VERSION, LABEL_MAX_TRIES, stale, limit * 3).all();
  const photos = [];
  for (const r of results) {
    if (photos.length >= limit) break;
    // Only one browser wins each photo, even if two ask at the same moment.
    const won = await db.prepare(`INSERT INTO label_claims (photo_id, claimed_at, tries) VALUES (?, ?, 1)
      ON CONFLICT(photo_id) DO UPDATE SET claimed_at = excluded.claimed_at, tries = label_claims.tries + 1
        WHERE label_claims.tries < ? AND (label_claims.claimed_at IS NULL OR label_claims.claimed_at < ?)
      RETURNING photo_id`).bind(r.id, iso(now), LABEL_MAX_TRIES, stale).first();
    if (won) photos.push({ ...r, needs_labels: true });
  }
  const left = count === 'none' ? null : await labelsLeft(db, { cap: count === 'exact' ? null : LABELS_LEFT_CAP });
  return { photos, left };
}

/**
 * A browser let go of photos: `failed` ones it couldn't open keep their try (after LABEL_MAX_TRIES nobody
 * tries again); `ids` (the page was closed mid-photo) are freed with the try given back.
 */
export async function releaseLabels(db, { ids = [], failed = [] } = {}) {
  const clean = (l) => (Array.isArray(l) ? l : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)).slice(0, 20);
  const stmts = [];
  const a = clean(ids), b = clean(failed);
  if (a.length) stmts.push(db.prepare(`UPDATE label_claims SET claimed_at = NULL, tries = MAX(tries - 1, 0)
    WHERE photo_id IN (${a.map(() => '?').join(',')})`).bind(...a));
  if (b.length) stmts.push(db.prepare(`UPDATE label_claims SET claimed_at = NULL WHERE photo_id IN (${b.map(() => '?').join(',')})`).bind(...b));
  if (stmts.length) await db.batch(stmts);
  return { released: a.length + b.length };
}

/**
 * Saves what a browser saw in a photo, replacing the last scan. Labels someone took off stay off, and a
 * label that is already one of the photo's tags isn't kept twice. `version` older than the current rules is
 * refused, so an old page left open can't undo a re-scan.
 */
export async function saveLabels(db, id, body) {
  const { labels, version, vector } = body || {};
  if (!Array.isArray(labels)) return { error: 'labels must be a list', status: 400 };
  if (Number(version) !== LABELS_VERSION) return { error: 'Please reload the page', status: 409 };
  if (!(await db.prepare('SELECT 1 FROM photos WHERE id = ?').bind(id).first())) return { error: 'Not found', status: 404 };
  const seen = new Map();
  for (const l of labels.slice(0, MAX_LABELS)) {
    const label = cleanLabel(String(l?.label || '').slice(0, 40));
    if (!label || seen.has(label)) continue;
    const score = Number(l.score);
    seen.set(label, { label, kind: KINDS.has(l.kind) ? l.kind : 'thing', score: Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : null });
  }
  await db.batch([
    db.prepare('DELETE FROM photo_labels WHERE photo_id = ? AND hidden = 0').bind(id),
    ...[...seen.values()].map((l) => db.prepare(`INSERT OR IGNORE INTO photo_labels (photo_id, label, kind, score)
      SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM tags WHERE photo_id = ?1 AND tag = ?2)`).bind(id, l.label, l.kind, l.score)),
    db.prepare('UPDATE photos SET labels_version = ? WHERE id = ?').bind(LABELS_VERSION, id),
    db.prepare('DELETE FROM label_claims WHERE photo_id = ?').bind(id),
    ...(validVector(vector) ? [db.prepare(`INSERT INTO photo_vectors (photo_id, vec, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(photo_id) DO UPDATE SET vec = excluded.vec, updated_at = excluded.updated_at`).bind(id, vector, Date.now())] : []),
  ]);
  return { ok: true, labels: await shownLabels(db, id) };
}

/** The labels shown (greyed) on a photo: not taken off, and not already a tag. */
export async function shownLabels(db, id) {
  const { results } = await db.prepare(`SELECT label, kind FROM photo_labels l WHERE photo_id = ?1 AND hidden = 0
    AND NOT EXISTS (SELECT 1 FROM tags WHERE photo_id = ?1 AND tag = l.label) ORDER BY kind = 'text', score DESC, label`).bind(id).all();
  return results;
}

/** SQL for a photo's shown labels as a JSON list, for the timeline and photo screen. */
export const LABELS_JSON = `(SELECT json_group_array(json_object('label', l.label, 'kind', l.kind)) FROM photo_labels l
  WHERE l.photo_id = p.id AND l.hidden = 0 AND NOT EXISTS (SELECT 1 FROM tags WHERE photo_id = p.id AND tag = l.label)) AS labels`;
export const NEEDS_LABELS = `((p.labels_version IS NULL OR p.labels_version < ${LABELS_VERSION}) AND (p.content_type LIKE 'image/%' OR p.content_type LIKE 'video/%')) AS needs_labels`;

/** Takes a label off a photo ("not in this photo"), or with keep=true makes it a real tag instead. */
export async function changeLabel(db, id, { label, keep = false } = {}) {
  label = cleanLabel(String(label || '').slice(0, 40));
  if (!label) return { error: 'No label', status: 400 };
  if (keep && !cleanTag(label)) return { error: 'A number on its own can’t be a tag', status: 400 };
  if (!(await db.prepare('SELECT 1 FROM photos WHERE id = ?').bind(id).first())) return { error: 'Not found', status: 404 };
  await db.batch([
    db.prepare(`INSERT INTO photo_labels (photo_id, label, hidden) VALUES (?, ?, 1)
      ON CONFLICT(photo_id, label) DO UPDATE SET hidden = 1`).bind(id, label),
    ...(keep ? [db.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) VALUES (?, ?)').bind(id, label)] : []),
  ]);
  return { ok: true };
}

/** The API routes; null when the path isn't one of them. */
export async function labelRoutes(request, url, env) {
  const db = env.DB;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.pathname === '/api/labels/pending' && request.method === 'GET') {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 10));
    const skip = (url.searchParams.get('skip') || '').split(',').filter((s) => /^[\w-]{1,80}$/.test(s)).slice(0, 200);
    return json(await labelsPending(db, { limit, skip, withTotal: url.searchParams.get('total') === '1', env }));
  }
  if (url.pathname === '/api/labels/claim' && request.method === 'POST') {
    const { limit, count } = await request.json().catch(() => ({}));
    return json(await claimLabels(db, { limit, count }));
  }
  if (url.pathname === '/api/labels/release' && request.method === 'POST') {
    // Sent with sendBeacon as the page closes (text/plain), so read the body as text.
    const body = await request.text().then((t) => JSON.parse(t)).catch(() => ({}));
    return json(await releaseLabels(db, body || {}));
  }
  let m = url.pathname.match(/^\/api\/photos\/([\w-]+)\/labels$/);
  if (m && request.method === 'PUT') {
    const r = await saveLabels(db, m[1], await request.json().catch(() => null));
    return json(r, r.error ? r.status : 200);
  }
  m = url.pathname.match(/^\/api\/photos\/([\w-]+)\/labels\/(hide|keep)$/);
  if (m && request.method === 'POST') {
    const { label } = await request.json().catch(() => ({}));
    const r = await changeLabel(db, m[1], { label, keep: m[2] === 'keep' });
    return json(r, r.error ? r.status : 200);
  }
  return null;
}
