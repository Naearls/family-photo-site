// Photos nobody knows the date of, and setting dates (one photo, many, or just a month or year).
import { stalePhotoStatement } from './face-samples.js';
import { parseDateInput, NEEDS_DATE_SOURCES } from '../public/date-input.js';
import { mediaKindParam, mediaKindSql } from './media-kind.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export const NEEDS_DATE_SQL = `taken_at_source IN (${NEEDS_DATE_SOURCES.map((s) => `'${s}'`).join(', ')})`;
const LIMIT = 500;
const cleanIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)))];

/**
 * Statements that set the date of these photos. A day without a time keeps each photo's own time of day
 * when it had a real one. `onlyUndated` limits it to photos that still need a date.
 */
export function dateStatements(db, ids, parsed, { onlyUndated = false } = {}) {
  const extra = onlyUndated ? ` AND ${NEEDS_DATE_SQL}` : '';
  // Face samples are kept by the year a photo was taken, so a new date has them sorted again.
  return [...ids.map((id) => {
    if (parsed.precision === 'day' && !parsed.hasTime) {
      return db.prepare(`UPDATE photos SET taken_at = ? || CASE WHEN ${NEEDS_DATE_SQL} OR date_precision IN ('month', 'year') THEN 'T12:00:00' ELSE substr(taken_at, 11) END,
          taken_at_source = 'manual', date_precision = NULL WHERE id = ?${extra}`).bind(parsed.takenAt.slice(0, 10), id);
    }
    return db.prepare(`UPDATE photos SET taken_at = ?, taken_at_source = 'manual', date_precision = ? WHERE id = ?${extra}`)
      .bind(parsed.takenAt, parsed.precision === 'day' ? null : parsed.precision, id);
  }), ...ids.map((id) => stalePhotoStatement(db, id))];
}

async function setDates(db, body, opts) {
  const ids = cleanIds(body.photoIds);
  if (!ids.length) return json({ error: 'No photos chosen' }, 400);
  if (ids.length > LIMIT) return json({ error: `Please choose ${LIMIT} photos or fewer at a time` }, 400);
  const parsed = parseDateInput(body.date);
  if (!parsed) return json({ error: 'Type a date like 6/15/2024, June 2024, or 2024' }, 400);
  const stmts = dateStatements(db, ids, parsed, opts);
  for (let i = 0; i < stmts.length; i += 200) await db.batch(stmts.slice(i, i + 200));
  return json({ ok: true, count: ids.length, label: parsed.label });
}

/** Admin routes under /api/admin. Returns null when the path isn't one of these. */
export async function datesAdminRoutes(request, path, env) {
  if (path === '/undated' && request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    // Review's "Show: Photos / Videos / PDFs" (src/media-kind.js).
    const kind = mediaKindParam(params.get('type'));
    const where = kind ? `${NEEDS_DATE_SQL} AND ${mediaKindSql('photos')} = ?` : NEEDS_DATE_SQL;
    const args = kind ? [kind] : [];
    if (params.get('count') === '1') {
      return json({ total: (await env.DB.prepare(`SELECT COUNT(*) AS n FROM photos WHERE ${where}`).bind(...args).first()).n });
    }
    const [rows, total] = await env.DB.batch([
      env.DB.prepare(`SELECT id, r2_key, thumb_key, content_type, taken_at, taken_at_source, date_precision, caption, sender, lat, lon, place_label,
          (SELECT json_group_array(tag) FROM tags WHERE photo_id = photos.id) AS tags,
          (SELECT json_group_array(person_id) FROM photo_people WHERE photo_id = photos.id) AS person_ids
        FROM photos WHERE ${where} ORDER BY created_at DESC LIMIT ${LIMIT}`).bind(...args),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM photos WHERE ${where}`).bind(...args),
    ]);
    return json({
      total: total.results[0].n,
      photos: rows.results.map((r) => ({ ...r, tags: JSON.parse(r.tags || '[]'), person_ids: JSON.parse(r.person_ids || '[]') })),
    });
  }
  if (path === '/dates' && request.method === 'POST') return setDates(env.DB, await request.json(), {});
  return null;
}

/** Upload page: the uploader can date photos that came in without one (only those). */
export async function uploadDates(request, env) {
  return setDates(env.DB, await request.json(), { onlyUndated: true });
}
