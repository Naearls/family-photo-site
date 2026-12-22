// Places the family names themselves: photos taken around Mamaw's house should say
// "Mamaw's house", not "Barren County, Kentucky".
//
// A named place is a spot (taken from a photo that was there) and a distance around it. Any photo whose GPS
// position is inside gets the family's name as its place_label, and the name goes first in its place_names, so
// searching "Mamaw" finds them (migration 0041 indexes place_names). The OpenStreetMap names (town, county,
// state) stay in place_names, so "Glasgow" or "Kentucky" still find them too.
//
// Names are applied in two places: by the every-minute place job for new photos (src/places.js), and right away
// for photos already named from OpenStreetMap when a named place is added, changed or removed (relabelAround).
// Anyone signed in can name, rename or remove a place (the site is family-only).
import { cellOf } from './places.js';
import { nearSql } from './nearby.js';

/** How far around the spot a named place reaches, as offered on the photo screen. */
export const RADIUS_CHOICES = [75, 150, 400, 1000];
export const DEFAULT_RADIUS = 150;
const MIN_RADIUS = 25, MAX_RADIUS = 5000;
const M_PER_DEG = 111320;

const json = (data, status = 200) => Response.json(data, { status });
export const cleanPlaceName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
const cleanRadius = (r) => {
  const n = Math.round(Number(r));
  return Number.isFinite(n) ? Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, n)) : DEFAULT_RADIUS;
};

/** Metres between two points (flat-earth, fine at these sizes). */
export function metersBetween(a, b) {
  const k = Math.cos(((+a.lat + +b.lat) / 2) * Math.PI / 180);
  const dy = (+a.lat - +b.lat) * M_PER_DEG, dx = (+a.lon - +b.lon) * M_PER_DEG * k;
  return Math.sqrt(dx * dx + dy * dy);
}

/** The named place a position is in: the nearest one whose circle holds it (so a house inside a farm wins). */
export function namedPlaceAt(lat, lon, named) {
  if (lat == null || lon == null) return null;
  let best = null, bestScore = Infinity;
  for (const n of named) {
    const m = metersBetween({ lat, lon }, n);
    if (m > n.radius_m) continue;
    const score = m / n.radius_m; // how far out, as a share of its reach
    if (score < bestScore) { best = n; bestScore = score; }
  }
  return best;
}

/** A photo's place with the family's name on top: { label, names, namedId }. */
export function withNamed(place, named) {
  const osm = place || { label: null, names: [] };
  if (!named) return { label: osm.label ?? null, names: osm.names || [], namedId: null };
  const names = [named.name, ...(osm.names || []).filter((n) => n !== named.name)];
  return { label: named.name, names, namedId: named.id };
}

/** Every named place, smallest table there is (a family has a handful). */
export async function loadNamedPlaces(db) {
  const { results } = await db.prepare('SELECT id, name, lat, lon, radius_m FROM named_places').all();
  return results;
}

/**
 * Puts the names right on every already-named photo within `meters` of a spot (after a named place is added,
 * moved, resized or removed). Uses the saved OpenStreetMap answer for each photo's spot; a photo whose spot
 * hasn't been looked up is left for the place job. Returns how many photos are now in a named place there.
 */
export async function relabelAround(db, lat, lon, meters) {
  const { sql, args } = nearSql(lat, lon, meters);
  const { results: photos } = await db.prepare(`SELECT p.id, p.lat, p.lon FROM photos p WHERE ${sql} AND p.place_at IS NOT NULL`).bind(...args).all();
  if (!photos.length) return 0;
  const named = await loadNamedPlaces(db);
  const cells = [...new Set(photos.map((p) => cellOf(p.lat, p.lon)))];
  const saved = new Map();
  for (let i = 0; i < cells.length; i += 50) {
    const part = cells.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT cell, label, names FROM places WHERE cell IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    for (const r of results) saved.set(r.cell, { label: r.label, names: JSON.parse(r.names || '[]') });
  }
  // Photos that end up with the same names are updated together.
  const groups = new Map();
  for (const p of photos) {
    const cell = cellOf(p.lat, p.lon);
    const n = namedPlaceAt(p.lat, p.lon, named);
    const key = `${cell}|${n ? n.id : ''}`;
    if (!groups.has(key)) groups.set(key, { cell, n, ids: [] });
    groups.get(key).ids.push(p.id);
  }
  const statements = [];
  let inNamed = 0;
  for (const g of groups.values()) {
    const osm = saved.get(g.cell);
    const ids = g.ids;
    if (g.n) inNamed += ids.length;
    for (let i = 0; i < ids.length; i += 80) {
      const part = ids.slice(i, i + 80);
      const marks = part.map(() => '?').join(',');
      if (!osm) { // spot not saved (shouldn't happen): let the place job look it up again
        statements.push(db.prepare(`UPDATE photos SET place_at = NULL WHERE id IN (${marks})`).bind(...part));
        continue;
      }
      const place = withNamed(osm, g.n);
      statements.push(db.prepare(`UPDATE photos SET place_label = ?, place_names = ?, place_named_id = ? WHERE id IN (${marks})`)
        .bind(place.label, JSON.stringify(place.names), place.namedId, ...part));
    }
  }
  for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
  return inNamed;
}

/** Named places with how many photos are in each, for the list on the page. */
export async function listNamedPlaces(db) {
  const { results } = await db.prepare(`SELECT n.id, n.name, n.lat, n.lon, n.radius_m, n.created_by, n.created_at,
    (SELECT COUNT(*) FROM photos p WHERE p.place_named_id = n.id) AS count
    FROM named_places n ORDER BY n.name COLLATE NOCASE`).all();
  return results;
}

/** Names a place around a photo (or a given spot). Returns { ok, place, count } or { error, status }. */
export async function addNamedPlace(db, body, who = null) {
  const name = cleanPlaceName(body.name);
  if (!name) return { error: 'What do you call this place?', status: 400 };
  let { lat, lon } = body;
  if (body.photoId) {
    const p = await db.prepare('SELECT lat, lon FROM photos WHERE id = ?').bind(String(body.photoId)).first();
    if (!p) return { error: 'That photo isn’t here any more', status: 404 };
    ({ lat, lon } = p);
  }
  if (lat == null || lon == null || lat === '' || lon === '') return { error: 'That photo has no location', status: 400 };
  lat = Number(lat); lon = Number(lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return { error: 'That photo has no location', status: 400 };
  }
  const radius = cleanRadius(body.radius ?? DEFAULT_RADIUS);
  const row = await db.prepare('INSERT INTO named_places (name, lat, lon, radius_m, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(name, lat, lon, radius, who ? String(who).slice(0, 60) : null).first();
  const count = await relabelAround(db, lat, lon, radius);
  return { ok: true, place: { id: row.id, name, lat, lon, radius_m: radius }, count };
}

/** Renames, resizes or moves a named place. Returns { ok, place, count } or { error, status }. */
export async function editNamedPlace(db, id, body) {
  const old = await db.prepare('SELECT id, name, lat, lon, radius_m FROM named_places WHERE id = ?').bind(id).first();
  if (!old) return { error: 'That place isn’t named any more', status: 404 };
  const name = body.name === undefined ? old.name : cleanPlaceName(body.name);
  if (!name) return { error: 'What do you call this place?', status: 400 };
  const radius = body.radius === undefined ? old.radius_m : cleanRadius(body.radius);
  let lat = old.lat, lon = old.lon;
  if (body.lat !== undefined || body.lon !== undefined) {
    lat = Number(body.lat); lon = Number(body.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { error: 'That spot isn’t on the map', status: 400 };
  }
  await db.prepare('UPDATE named_places SET name = ?, radius_m = ?, lat = ?, lon = ? WHERE id = ?').bind(name, radius, lat, lon, id).run();
  const moved = lat !== old.lat || lon !== old.lon;
  if (moved) await relabelAround(db, old.lat, old.lon, old.radius_m);
  const count = await relabelAround(db, lat, lon, moved ? radius : Math.max(radius, old.radius_m));
  return { ok: true, place: { ...old, name, lat, lon, radius_m: radius }, count };
}

/** Removes a named place: its photos go back to the town and county names. */
export async function removeNamedPlace(db, id) {
  const old = await db.prepare('SELECT lat, lon, radius_m FROM named_places WHERE id = ?').bind(id).first();
  if (!old) return { ok: true };
  await db.prepare('DELETE FROM named_places WHERE id = ?').bind(id).run();
  await relabelAround(db, old.lat, old.lon, old.radius_m);
  return { ok: true };
}

/** What a photo's place now says, for the page that made the change. */
const labelOf = async (db, photoId) => (photoId
  ? (await db.prepare('SELECT place_label FROM photos WHERE id = ?').bind(String(photoId)).first())?.place_label ?? null
  : undefined);

/** /api/named-places routes. Anyone signed in. With a photoId (body) or ?photo=, the answer has photoLabel. */
export async function namedPlaceRoutes(request, url, env, who = null) {
  const path = url.pathname, method = request.method;
  if (path === '/api/named-places') {
    if (method === 'GET') return json({ places: await listNamedPlaces(env.DB), radii: RADIUS_CHOICES });
    if (method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const r = await addNamedPlace(env.DB, body, who);
      return r.error ? json({ error: r.error }, r.status) : json({ ...r, photoLabel: await labelOf(env.DB, body.photoId) });
    }
  }
  const m = path.match(/^\/api\/named-places\/(\d+)$/);
  if (m && method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    const r = await editNamedPlace(env.DB, Number(m[1]), body);
    return r.error ? json({ error: r.error }, r.status) : json({ ...r, photoLabel: await labelOf(env.DB, body.photoId) });
  }
  if (m && method === 'DELETE') {
    const r = await removeNamedPlace(env.DB, Number(m[1]));
    return json({ ...r, photoLabel: await labelOf(env.DB, url.searchParams.get('photo')) });
  }
  return null;
}
