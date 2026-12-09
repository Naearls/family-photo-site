// Photo book: picks the year's best photos for the Photo book page (public/book.js), which lays
// them out as printable pages. The browser's Print > Save as PDF makes the file a print shop needs.

import { cachedRead } from './read-cache.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export const BOOK_MAX = 300;

const score = (p) => 3 * (p.hearts || 0) + 2 * (p.comments || 0) + (p.people || 0) + (p.caption ? 2 : 0);

/**
 * The best `count` photos of a year, spread over its days: first the best photo of every day,
 * then second-best ones, and so on, each round best first. Returned in date order.
 */
export function pickForBook(rows, count) {
  const days = new Map();
  for (const p of rows) {
    const d = p.taken_at.slice(0, 10);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(p);
  }
  const lists = [...days.values()].map((l) => l.sort((a, b) => score(b) - score(a) || a.taken_at.localeCompare(b.taken_at)));
  const out = [];
  for (let round = 0; out.length < count; round++) {
    const layer = lists.filter((l) => l[round]).map((l) => l[round]);
    if (!layer.length) break;
    layer.sort((a, b) => score(b) - score(a) || a.taken_at.localeCompare(b.taken_at));
    out.push(...layer.slice(0, count - out.length));
  }
  return out.sort((a, b) => a.taken_at.localeCompare(b.taken_at) || a.id.localeCompare(b.id));
}

/** GET /api/book: the years that have photos; with ?year=2025&count=80, that year's picks. */
export async function bookRoutes(url, env) {
  // Reads every photo, so kept an hour (src/read-cache.js).
  const years = await cachedRead(env, 'book-years', 3600, async () => (await env.DB.prepare(`SELECT substr(taken_at, 1, 4) AS year, COUNT(*) AS count FROM photos
    WHERE content_type LIKE 'image/%' GROUP BY year ORDER BY year DESC`).all()).results);
  const year = url.searchParams.get('year');
  if (!/^\d{4}$/.test(year || '')) return json({ years });
  const count = Math.min(BOOK_MAX, Math.max(4, Number(url.searchParams.get('count')) || 80));
  const { results } = await env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.date_precision, p.caption,
      (SELECT COUNT(*) FROM hearts WHERE photo_id = p.id) AS hearts,
      (SELECT COUNT(*) FROM comments WHERE photo_id = p.id) AS comments,
      (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) AS people,
      (SELECT group_concat(pe.name, ', ') FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS names
    FROM photos p WHERE p.taken_at >= ? AND p.taken_at < ?
      AND p.content_type LIKE 'image/%' AND p.content_type NOT LIKE 'image/hei%'`).bind(`${year}-01-01`, `${year}-12-31T99`).all();
  const senders = (await env.DB.prepare(`SELECT COUNT(DISTINCT sender) AS n FROM photos WHERE taken_at >= ? AND taken_at < ?`).bind(`${year}-01-01`, `${year}-12-31T99`).first()).n;
  return json({ years, year, total: results.length, senders, photos: pickForBook(results, count) });
}
