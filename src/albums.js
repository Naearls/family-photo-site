// Themed albums, made automatically from what the site already knows:
//   trip:2024-06-12_2024-06-18   days of photos taken far from home (by the photos' GPS)
//   birthday:3                   photos from someone's birthdays, every year (needs their birthday)
//   holiday:christmas            Christmas, Thanksgiving, Halloween… every year
//   tag:beach                    any tag on enough photos
//   memory:all, memory:3         photos of family members who have passed away (marked by the admin)
//   family:12                    an album someone in the family made by hand (src/family-albums.js)
// Each album is a WHERE clause on photos, so the timeline list, the slideshow and the
// albums page all show the same photos for it.

import { cachedRead } from './read-cache.js';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const pad = (n) => String(n).padStart(2, '0');

export const MIN_ALBUM = 3; // fewer photos than this and it isn't worth an album
const MIN_TAG_ALBUM = 5;
const TRIP_KM = 100; // this far from home counts as away
const TRIP_GAP_DAYS = 2; // days with photos this close together are one trip
const BIRTHDAY_WINDOW_DAYS = 7; // a party the weekend after counts, if it's tagged birthday

// ---- Dates of holidays ----
/** Easter Sunday (Gregorian), as "MM-DD". */
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${pad(month)}-${pad(day)}`;
}
/** The nth (1-based) given weekday (0 = Sunday) of a month, as "MM-DD". */
export function nthWeekday(y, month, weekday, n) {
  const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
  return `${pad(month)}-${pad(1 + ((weekday - first + 7) % 7) + (n - 1) * 7)}`;
}

/** Holidays: fixed days ("MM-DD" every year) or a function giving that year's days. */
export const HOLIDAYS = [
  { id: 'christmas', title: 'Christmas', days: ['12-24', '12-25'] },
  { id: 'thanksgiving', title: 'Thanksgiving', days: (y) => [nthWeekday(y, 11, 4, 4)] },
  { id: 'halloween', title: 'Halloween', days: ['10-31'] },
  { id: 'easter', title: 'Easter', days: (y) => [easter(y)] },
  { id: 'july4', title: 'Fourth of July', days: ['07-04'] },
  { id: 'newyear', title: 'New Year’s', days: ['12-31', '01-01'] },
  { id: 'mothersday', title: 'Mother’s Day', days: (y) => [nthWeekday(y, 5, 0, 2)] },
  { id: 'fathersday', title: 'Father’s Day', days: (y) => [nthWeekday(y, 6, 0, 3)] },
  { id: 'valentines', title: 'Valentine’s Day', days: ['02-14'] },
];

function holidayWhere(h, years) {
  if (Array.isArray(h.days)) {
    return { where: [`substr(p.taken_at, 6, 5) IN (${h.days.map(() => '?').join(',')})`], args: [...h.days] };
  }
  const dates = years.flatMap((y) => h.days(y).map((md) => `${y}-${md}`));
  if (!dates.length) return { where: ['0'], args: [] };
  return { where: [`substr(p.taken_at, 1, 10) IN (${dates.map(() => '?').join(',')})`], args: dates };
}

// ---- Trips ----
const toRad = (d) => (d * Math.PI) / 180;
export function km(a, b) {
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Home: the spot (to about 10 km) where the most days of photos were taken. */
export function findHome(points) {
  const cells = new Map();
  for (const p of points) {
    const key = `${Math.round(p.lat * 10) / 10},${Math.round(p.lon * 10) / 10}`;
    const c = cells.get(key) || { days: new Set(), lat: 0, lon: 0, n: 0 };
    c.days.add(p.day); c.lat += p.lat; c.lon += p.lon; c.n += 1;
    cells.set(key, c);
  }
  let best = null;
  for (const c of cells.values()) if (!best || c.days.size > best.days.size) best = c;
  return best ? { lat: best.lat / best.n, lon: best.lon / best.n } : null;
}

const dayNum = (d) => Date.parse(`${d}T00:00:00Z`) / 86400000;

/** Runs of days with photos far from home: [{ from, to, count }]. `points` are { day, lat, lon }. */
export function findTrips(points, home = findHome(points)) {
  if (!home) return [];
  const away = [...new Set(points.filter((p) => km(home, p) >= TRIP_KM).map((p) => p.day))].sort();
  const trips = [];
  for (const d of away) {
    const last = trips.at(-1);
    if (last && dayNum(d) - dayNum(last.to) <= TRIP_GAP_DAYS) last.to = d;
    else trips.push({ from: d, to: d });
  }
  return trips;
}

// ---- Which photos are in an album ----
/** Album key → { where, args, title } or null if it isn't one. `ctx` has people, years, tags. */
export function albumWhere(key, ctx) {
  const [kind, value = ''] = String(key || '').split(/:(.*)/s);
  if (kind === 'trip') {
    const m = value.match(/^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/);
    if (!m) return null;
    return { where: ['p.taken_at >= ? AND p.taken_at < ?'], args: [m[1], `${m[2]}T99`] };
  }
  if (kind === 'birthday') {
    const person = ctx.people.find((p) => p.id === Number(value) && p.birthday);
    if (!person) return null;
    const md = person.birthday.slice(5);
    // On the birthday itself, or a party within a week tagged "birthday" with them in it.
    return {
      where: [`(substr(p.taken_at, 6, 5) = ? OR (
        abs(julianday(substr(p.taken_at, 1, 10)) - julianday(substr(p.taken_at, 1, 4) || '-' || ?)) <= ${BIRTHDAY_WINDOW_DAYS}
        AND p.id IN (SELECT photo_id FROM tags WHERE tag LIKE '%birthday%')
        AND p.id IN (SELECT photo_id FROM photo_people WHERE person_id = ?)))`, 'substr(p.taken_at, 1, 10) >= ?'],
      args: [md, md, person.id, person.birthday],
    };
  }
  if (kind === 'holiday') {
    const h = HOLIDAYS.find((x) => x.id === value);
    return h ? holidayWhere(h, ctx.years) : null;
  }
  if (kind === 'memory') {
    const ids = value === 'all' ? ctx.people.filter((p) => p.deceased).map((p) => p.id)
      : ctx.people.filter((p) => p.deceased && p.id === Number(value)).map((p) => p.id);
    if (!ids.length) return null;
    return { where: [`p.id IN (SELECT photo_id FROM photo_people WHERE person_id IN (${ids.map(() => '?').join(',')}))`], args: ids };
  }
  if (kind === 'family') {
    const a = (ctx.family || []).find((x) => x.id === Number(value));
    if (!a) return null;
    return { where: ['p.id IN (SELECT photo_id FROM album_photos WHERE album_id = ?)'], args: [a.id], stamp: a.updated_at };
  }
  if (kind === 'tag') {
    if (!value) return null;
    return { where: ['p.id IN (SELECT photo_id FROM tags WHERE tag = ?)'], args: [value] };
  }
  return null;
}

/** What albumWhere needs to know: people with birthdays and the years that have photos. */
export async function albumContext(db, env = null) {
  const people = (await db.prepare('SELECT id, name, birthday, deceased, passed_on FROM people').all()).results;
  // The years read every photo, so with `env` they're kept up to three hours (src/read-cache.js).
  const readYears = async () => (await db.prepare('SELECT DISTINCT CAST(substr(taken_at, 1, 4) AS INTEGER) AS y FROM photos').all()).results;
  const years = env ? await cachedRead(env, 'album-years', 3 * 3600, readYears) : await readYears();
  // Favorites (migration 0039) first, then the newest changed.
  const family = (await db.prepare('SELECT id, title, note, special, updated_at FROM albums ORDER BY special IS NULL, updated_at DESC, id DESC').all()).results;
  return { people, years: years.map((r) => r.y), family };
}

const fmtDay = (d, withYear) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
/** "June 12–18, 2024", "June 30 – July 2, 2024", "December 30, 2024 – January 2, 2025" */
export function tripDates(from, to) {
  if (from === to) return fmtDay(from, true);
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${fmtDay(from, true)} – ${fmtDay(to, true)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${fmtDay(from)}–${Number(to.slice(8))}, ${to.slice(0, 4)}`;
  return `${fmtDay(from)} – ${fmtDay(to)}, ${to.slice(0, 4)}`;
}

// The cover is the album's best photo: a picture (or a video with a thumbnail) first, then the most hearts,
// then the most people, then the earliest.
const coverRank = (r) => [r.no_thumb, -r.hearts, -r.people, r.taken_at];
const better = (a, b) => {
  const x = coverRank(a), y = coverRank(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
};
// D1 takes at most 100 values per query, so albums are looked at in groups that stay under that.
const MAX_ARGS = 90;

/**
 * Count, newest date and cover photo for each album; drops albums with too few photos. Every album is
 * worked out in one pass over the photos (a yes/no column per album), rather than three passes per album:
 * the site's database has a daily limit on rows read.
 */
async function summarize(db, albums, ctx) {
  const items = [];
  for (const a of albums) {
    const w = albumWhere(a.key, ctx);
    if (w) items.push({ a, where: w.where.join(' AND '), args: w.args, count: 0, latest: null, cover: null });
  }
  const groups = [];
  for (const it of items) {
    const g = groups[groups.length - 1];
    if (g && g.args + it.args.length <= MAX_ARGS) { g.items.push(it); g.args += it.args.length; } else groups.push({ items: [it], args: it.args.length });
  }
  for (const g of groups) {
    const flags = g.items.map((it, i) => `(CASE WHEN ${it.where} THEN 1 ELSE 0 END) AS f${i}`).join(',\n      ');
    const { results } = await db.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at,
        (p.content_type NOT LIKE 'image/%' AND p.thumb_key IS NULL) AS no_thumb,
        (SELECT COUNT(*) FROM hearts WHERE photo_id = p.id) AS hearts,
        (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) AS people,
        ${flags}
      FROM photos p`).bind(...g.items.flatMap((it) => it.args)).all();
    for (const row of results) {
      g.items.forEach((it, i) => {
        if (!row[`f${i}`]) return;
        it.count++;
        if (!it.latest || row.taken_at > it.latest) it.latest = row.taken_at;
        if (!it.cover || better(row, it.cover)) it.cover = row;
      });
    }
  }
  const out = [];
  for (const it of items) {
    if (it.count < (it.a.min ?? MIN_ALBUM)) continue;
    const c = it.cover;
    out.push({ ...it.a, count: it.count, latest: it.latest,
      cover: c ? { id: c.id, r2_key: c.r2_key, thumb_key: c.thumb_key, content_type: c.content_type } : null });
  }
  return out;
}

/** "1941 – 2025" when both are known. */
export function lifeYears(p) {
  const born = p.birthday?.slice(0, 4), died = p.passed_on?.slice(0, 4);
  return born && died ? `${born} – ${died}` : died ? `Until ${died}` : '';
}

// The album list counts the photos of every album (most of them by reading through all the photos), so it
// is kept for ALBUMS_SECONDS; making or changing a hand-made album clears it (src/family-albums.js).
export const ALBUMS_CACHE_KEY = 'albums';
const ALBUMS_SECONDS = 3 * 3600;

/** GET /api/albums: every album worth showing, grouped by kind. */
export async function listAlbums(env) {
  return json({ albums: await cachedRead(env, ALBUMS_CACHE_KEY, ALBUMS_SECONDS, () => buildAlbums(env)) });
}

async function buildAlbums(env) {
  const db = env.DB;
  const ctx = await albumContext(db, env);
  const points = (await db.prepare(`SELECT substr(taken_at, 1, 10) AS day, lat, lon FROM photos WHERE lat IS NOT NULL AND lon IS NOT NULL`).all()).results;
  const trips = findTrips(points);
  // Name a trip after its most used tag, if it has one ("Disney trip").
  const tripAlbums = [];
  for (const t of trips) {
    const top = await db.prepare(`SELECT tag, COUNT(*) AS n FROM tags WHERE photo_id IN (SELECT id FROM photos WHERE taken_at >= ? AND taken_at < ?)
      GROUP BY tag ORDER BY n DESC, tag LIMIT 1`).bind(t.from, `${t.to}T99`).first();
    const name = top && top.n >= 2 ? top.tag.replace(/^\w/, (c) => c.toUpperCase()) : null;
    tripAlbums.push({ key: `trip:${t.from}_${t.to}`, kind: 'trip', title: name ? `${name} trip` : `Trip in ${fmtDay(t.from, true).replace(/ \d+,/, '')}`, subtitle: tripDates(t.from, t.to) });
  }
  const birthdayAlbums = ctx.people.filter((p) => p.birthday).map((p) => ({ key: `birthday:${p.id}`, kind: 'birthday', title: `${p.name}’s birthdays`, subtitle: '' }));
  const holidayAlbums = HOLIDAYS.map((h) => ({ key: `holiday:${h.id}`, kind: 'holiday', title: h.title, subtitle: 'Every year' }));
  const gone = ctx.people.filter((p) => p.deceased);
  const memoryAlbums = gone.length ? [
    ...(gone.length > 1 ? [{ key: 'memory:all', kind: 'memory', title: 'In loving memory', subtitle: gone.map((p) => p.name).join(', '), min: 1 }] : []),
    ...gone.map((p) => ({ key: `memory:${p.id}`, kind: 'memory', title: gone.length > 1 ? `Remembering ${p.name}` : `In loving memory of ${p.name}`, subtitle: lifeYears(p), min: 1 })),
  ] : [];
  const tags = (await db.prepare('SELECT tag, COUNT(*) AS n FROM tags GROUP BY tag HAVING n >= ? ORDER BY n DESC, tag LIMIT 40').bind(MIN_TAG_ALBUM).all()).results;
  const tagAlbums = tags.map((t) => ({ key: `tag:${t.tag}`, kind: 'tag', title: `#${t.tag}`, subtitle: '', min: MIN_TAG_ALBUM }));

  // Albums made by hand show even while empty, so whoever made one can start filling it.
  const familyAlbums = ctx.family.map((a) => ({ key: `family:${a.id}`, kind: 'family', id: a.id, title: a.title, note: a.note || '', subtitle: a.note || '', min: 0,
    ...(a.special ? { special: a.special } : {}) }));

  const all = await summarize(db, [...familyAlbums, ...memoryAlbums, ...tripAlbums, ...birthdayAlbums, ...holidayAlbums, ...tagAlbums], ctx);
  for (const a of all) {
    if (a.kind !== 'trip') a.subtitle = [a.subtitle, `${a.count} photo${a.count === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    else a.subtitle = `${a.subtitle} · ${a.count} photo${a.count === 1 ? '' : 's'}`;
    delete a.min;
  }
  // Newest trips first; the other kinds keep their order.
  all.sort((a, b) => (a.kind === 'trip' && b.kind === 'trip' ? b.key.localeCompare(a.key) : 0));
  return all;
}

/** For the timeline list and the slideshow: adds an album's clause to `where`/`args` and returns it ({ where, args, stamp? }). False if unknown. */
export async function addAlbumFilter(db, key, where, args, env = null) {
  const w = albumWhere(key, await albumContext(db, env));
  if (!w) return false;
  where.push(...w.where);
  args.push(...w.args);
  return w;
}
