// Recap movies: every three months (and every year) the site picks the best moments, about a
// second or two each, and the Recaps page plays them as a short movie in the browser. The movie can
// be saved as a video file from there. Nothing is rendered on the server; this only picks the clips.

import { cachedRead } from './read-cache.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const MAX_CLIPS = { quarter: 45, year: 80 };
const MIN_PHOTOS = { quarter: 5, year: 10 };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-Q3" → { kind, from, to, title }; "2025" → the whole year. Null if it isn't a period. */
export function periodInfo(period) {
  let m = String(period || '').match(/^(\d{4})-Q([1-4])$/);
  if (m) {
    const y = +m[1], q = +m[2], first = (q - 1) * 3 + 1;
    const pad = (n) => String(n).padStart(2, '0');
    return { kind: 'quarter', period, year: y, from: `${y}-${pad(first)}-01`, to: `${y}-${pad(first + 2)}-31T99`,
      title: `${MONTHS[first - 1]} – ${MONTHS[first + 1]} ${y}` };
  }
  m = String(period || '').match(/^(\d{4})$/);
  if (m) return { kind: 'year', period, year: +m[1], from: `${m[1]}-01-01`, to: `${m[1]}-12-31T99`, title: `${m[1]}, the whole year` };
  return null;
}

const score = (p) => 3 * (p.hearts || 0) + 2 * (p.comments || 0) + (p.people || 0) + (p.content_type.startsWith('video/') ? 2 : 0) + (p.caption ? 1 : 0);

/**
 * The moments for a movie, in the order they happened: the best photo or video of each day
 * (two on busy days), then the best `max` of those.
 */
export function pickClips(rows, max) {
  const days = new Map();
  for (const p of rows) {
    const d = p.taken_at.slice(0, 10);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(p);
  }
  let picks = [];
  for (const list of days.values()) {
    list.sort((a, b) => score(b) - score(a) || a.taken_at.localeCompare(b.taken_at));
    picks.push(...list.slice(0, list.length >= 8 ? 2 : 1));
  }
  if (picks.length > max) picks = picks.sort((a, b) => score(b) - score(a) || a.taken_at.localeCompare(b.taken_at)).slice(0, max);
  return picks.sort((a, b) => a.taken_at.localeCompare(b.taken_at) || a.id.localeCompare(b.id));
}

/** GET /api/recap: the periods with enough photos, newest first. ?period=… gives one movie's clips. */
export async function recapRoutes(url, env) {
  const period = url.searchParams.get('period');
  if (!period) {
    // Reads every photo, so kept an hour (src/read-cache.js).
    const results = await cachedRead(env, 'recap-quarters', 3600, async () => (await env.DB.prepare(`SELECT substr(taken_at, 1, 4) AS y, (CAST(substr(taken_at, 6, 2) AS INTEGER) + 2) / 3 AS q, COUNT(*) AS n
      FROM photos GROUP BY y, q ORDER BY y DESC, q DESC`).all()).results);
    const years = new Map();
    const quarters = [];
    for (const r of results) {
      years.set(r.y, (years.get(r.y) || 0) + r.n);
      if (r.n >= MIN_PHOTOS.quarter) quarters.push({ period: `${r.y}-Q${r.q}`, count: r.n });
    }
    const periods = quarters.map((q) => ({ ...q, ...pick(periodInfo(q.period)) }));
    // Each year's movie goes right after that year's quarters.
    for (const [y, n] of years) {
      if (n < MIN_PHOTOS.year) continue;
      const lastIdx = periods.map((p) => p.period.startsWith(y)).lastIndexOf(true);
      const entry = { period: y, count: n, ...pick(periodInfo(y)) };
      if (lastIdx < 0) periods.push(entry); else periods.splice(lastIdx + 1, 0, entry);
    }
    // The current quarter and year are still going.
    const now = new Date().toISOString().slice(0, 7);
    const nowQ = `${now.slice(0, 4)}-Q${Math.floor((+now.slice(5, 7) + 2) / 3)}`;
    for (const p of periods) {
      if (p.period === nowQ) { p.title += ' (so far)'; p.current = true; }
      if (p.period === now.slice(0, 4)) { p.title = `${p.period} so far`; p.current = true; }
    }
    return json({ periods });
  }

  const info = periodInfo(period);
  if (!info) return json({ error: 'Not found' }, 404);
  const { results } = await env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption,
      (SELECT COUNT(*) FROM hearts WHERE photo_id = p.id) AS hearts,
      (SELECT COUNT(*) FROM comments WHERE photo_id = p.id) AS comments,
      (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) AS people,
      (SELECT group_concat(pe.name, ', ') FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS names
    FROM photos p
    WHERE p.taken_at >= ? AND p.taken_at < ? AND p.content_type NOT LIKE 'image/hei%'
      AND (p.content_type LIKE 'image/%' OR p.content_type IN ('video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'))`).bind(info.from, info.to).all();
  const clips = pickClips(results, MAX_CLIPS[info.kind]).map(({ hearts, comments, people, ...c }) => c);
  return json({ ...pick(info), period, total: results.length, clips });
}

const pick = (info) => ({ kind: info.kind, title: info.title, year: info.year });
