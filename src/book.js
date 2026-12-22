// Photo book: picks the year's best photos for the Photo book page (public/book.js), which lays
// them out as printable pages. The browser's Print > Save as PDF makes the file a print shop needs.

import { cachedRead } from './read-cache.js';
import { addAlbumFilter } from './albums.js';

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

// ---- Which photos a book is made from ----
// A book is made from one of: a year, a place (a name the photo's GPS was given, src/places.js), a tag, or an
// album (any album key from src/albums.js: a hand-made album, a trip, a holiday…). A place, tag or album book
// can also be kept to one year.

/**
 * The first search word of a place name, as the search index writes it (migrations/0041_photo_places.sql):
 * A-Z lower-cased, these marks turned into spaces, the first word, at most 40 letters.
 */
export function firstPlaceWord(name) {
  const cleaned = String(name || '').replace(/[A-Z]/g, (c) => c.toLowerCase())
    .replace(/[.,!?;:"'()[\]{}#\-/\\&*+=<>|~@’‘“”…–—\n\r\t]/g, ' ');
  return [...(cleaned.split(' ').find(Boolean) || '')].slice(0, 40).join('');
}

/** { where, args, title } for the book's photos, or null when the choice is unknown. */
export async function bookSelection(url, env) {
  const q = url.searchParams;
  const where = [];
  const args = [];
  let title = '';
  if (q.get('place')) {
    const name = q.get('place').slice(0, 120);
    // Looked up through the search index, so only that place's rows are read.
    where.push("p.id IN (SELECT photo_id FROM search_words WHERE word = ? AND src = 'p' AND origin = ?)");
    args.push(firstPlaceWord(name), name);
    title = name;
  } else if (q.get('tag')) {
    const tag = q.get('tag').toLowerCase().trim().slice(0, 80);
    where.push('p.id IN (SELECT photo_id FROM tags WHERE tag = ?)');
    args.push(tag);
    title = tag.replace(/^\w/, (c) => c.toUpperCase());
  } else if (q.get('album')) {
    if (!(await addAlbumFilter(env.DB, q.get('album'), where, args, env))) return null;
  } else if (!/^\d{4}$/.test(q.get('year') || '')) {
    return null;
  }
  // Who's in it: only photos with at least one of these people (or pets).
  const people = [...new Set(String(q.get('people') || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 60);
  if (people.length) {
    where.push(`p.id IN (SELECT photo_id FROM photo_people WHERE person_id IN (${people.map(() => '?').join(',')}))`);
    args.push(...people);
  }
  const year = q.get('year');
  if (/^\d{4}$/.test(year || '')) {
    where.push('p.taken_at >= ? AND p.taken_at < ?');
    args.push(`${year}-01-01`, `${year}-12-31T99`);
  }
  return { where, args, title };
}

/** Place names with how many photos each has, most first. Read from one row per different set of names. */
export async function placeList(env) {
  return cachedRead(env, 'book-places', 3 * 3600, async () => {
    const { results } = await env.DB.prepare(`SELECT place_names, COUNT(*) AS n FROM photos
      WHERE place_names IS NOT NULL AND content_type LIKE 'image/%' GROUP BY place_names`).all();
    const counts = new Map();
    for (const r of results) {
      let names = [];
      try { names = JSON.parse(r.place_names); } catch { /* not a list */ }
      if (!Array.isArray(names)) continue;
      for (const n of new Set(names.filter((x) => typeof x === 'string' && x))) counts.set(n, (counts.get(n) || 0) + r.n);
    }
    return [...counts].map(([name, count]) => ({ name, count })).filter((p) => p.count >= 2)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  });
}

/**
 * GET /api/book: the years that have photos (with ?lists=1 also the places). With a choice
 * (?year=2025, ?place=Michigan, ?tag=beach or ?album=holiday:christmas, the last three optionally with
 * &year=), optionally &people=3,7 (only photos with any of them), and &count=80, that book's picks.
 */
export async function bookRoutes(url, env) {
  // Reads every photo, so kept an hour (src/read-cache.js).
  const years = await cachedRead(env, 'book-years', 3600, async () => (await env.DB.prepare(`SELECT substr(taken_at, 1, 4) AS year, COUNT(*) AS count FROM photos
    WHERE content_type LIKE 'image/%' GROUP BY year ORDER BY year DESC`).all()).results);
  const sel = await bookSelection(url, env);
  if (!sel) return json({ years, ...(url.searchParams.get('lists') ? { places: await placeList(env) } : {}) });
  const count = Math.min(BOOK_MAX, Math.max(4, Number(url.searchParams.get('count')) || 80));
  const cond = sel.where.map((w) => `(${w})`).join(' AND ');
  const { results } = await env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.date_precision, p.caption,
      (SELECT COUNT(*) FROM hearts WHERE photo_id = p.id) AS hearts,
      (SELECT COUNT(*) FROM comments WHERE photo_id = p.id) AS comments,
      (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) AS people,
      (SELECT group_concat(pe.name, ', ') FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS names
    FROM photos p WHERE ${cond}
      AND p.content_type LIKE 'image/%' AND p.content_type NOT LIKE 'image/hei%'`).bind(...sel.args).all();
  const senders = (await env.DB.prepare(`SELECT COUNT(DISTINCT p.sender) AS n FROM photos p WHERE ${cond}`).bind(...sel.args).first()).n;
  const picked = pickForBook(results, count);
  const span = picked.length ? [picked[0].taken_at.slice(0, 4), picked.at(-1).taken_at.slice(0, 4)] : [];
  return json({ years, year: url.searchParams.get('year') || null, title: sel.title, span, total: results.length, senders, photos: picked });
}
