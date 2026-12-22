// Search by place: the names of where each photo was taken, looked up once from its GPS position.
//
// A photo's position becomes names two ways, both from OpenStreetMap's free public services:
//   - Nominatim's reverse lookup gives the address around the spot: town or city, neighbourhood, county,
//     state and country (and the name of a park or attraction when the spot is one);
//   - Overpass's "is_in" gives every named area the spot is inside that a family would search for:
//     a theme park (Holiday World & Splashin' Safari), zoo, park, campground, beach, lake, school, national park.
// The names are kept on the photo (place_names, for search; place_label, for the photo screen), and the
// database puts their words in the search index (migrations/0041_photo_places.sql), so searching "Michigan"
// or "Holiday World" reads only the rows for those words.
//
// Nominatim allows one request a second and asks for an identifying User-Agent, so the job runs a few lookups
// each minute (src/index.js, every-minute schedule), one spot (about 100 m square) at a time; every photo in a
// spot shares the answer, and the answer is kept (places table) for photos taken there later. Only the
// position is sent, never the photo or anything else about it.

import { loadNamedPlaces, namedPlaceAt, withNamed } from './named-places.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse';
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'FamilyPhotosSite/1.0 (self-hosted family photo timeline)';
const GAP_MS = 1100;        // between Nominatim requests (their limit is one a second)
const MAX_SPOTS = 8;        // looked up per run at most
const BATCH = 60;           // photos waiting, read per run

/** The spot a position falls in: about 110 m north-south, less east-west. */
export const cellOf = (lat, lon) => `${(+lat).toFixed(3)},${(+lon).toFixed(3)}`;

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

// Nominatim's own name for the spot counts only for these kinds of place: a park or attraction the photo was
// taken at, not the shop or house it happens to be nearest.
const NAMED_KINDS = new Set(['tourism', 'leisure', 'historic', 'natural', 'boundary', 'aeroway', 'waterway']);
// Address parts that name an enclosing park, attraction and the like.
const ADDRESS_POI = ['tourism', 'leisure', 'historic', 'natural', 'aeroway'];
const TOWN = ['city', 'town', 'village', 'hamlet', 'municipality'];
const AREA = ['suburb', 'neighbourhood', 'quarter', 'city_district'];

/** Names from a Nominatim reverse lookup (format=jsonv2): { poi, town, area, county, state, country }. */
export function fromNominatim(r) {
  const a = (r && r.address) || {};
  const pick = (keys) => clean(keys.map((k) => a[k]).find(Boolean));
  const poi = (r && NAMED_KINDS.has(r.category) && clean(r.name)) || pick(ADDRESS_POI);
  return { poi, town: pick(TOWN), area: pick(AREA), county: clean(a.county), state: clean(a.state), country: clean(a.country) };
}

// The areas Overpass is asked for: named areas of these kinds that contain the spot.
const OVERPASS_QUERY = (lat, lon) => `[out:json][timeout:20];is_in(${lat},${lon})->.a;(`
  + 'area.a[name][tourism];area.a[name][leisure];area.a[name][amenity~"^(school|university|college|kindergarten|hospital|place_of_worship|zoo|stadium)$"];'
  + 'area.a[name][boundary~"^(national_park|protected_area)$"];area.a[name][natural~"^(water|beach|bay|peak)$"];'
  + 'area.a[name][landuse~"^(recreation_ground|religious)$"];);out tags;';

// Big things (a national forest, a whole lake) come after the small ones (a theme park in it).
const AREA_ORDER = (t) => (t.tourism || t.leisure === 'water_park' || t.leisure === 'stadium' ? 0 : t.amenity ? 1 : t.leisure ? 2 : 3);

/** Names of the areas an Overpass is_in answer lists, smallest kind first. */
export function fromOverpass(r) {
  const els = Array.isArray(r?.elements) ? r.elements : [];
  return [...els].map((e) => e.tags || {}).filter((t) => t.name)
    .sort((x, y) => AREA_ORDER(x) - AREA_ORDER(y))
    .map((t) => clean(t['name:en'] || t.name));
}

/** { label, names } for a spot from the two answers. label: "Holiday World, Santa Claus, Indiana". */
export function describe(nominatim, areas = []) {
  const n = fromNominatim(nominatim);
  const poi = areas[0] || n.poi;
  const abroad = n.country && n.country !== 'United States';
  const label = [poi, n.town || n.area || n.county, abroad ? n.country : n.state || n.country]
    .filter(Boolean).filter((x, i, l) => l.indexOf(x) === i).join(', ');
  const names = [...areas, n.poi, n.area, n.town, n.county, n.state, n.country].filter(Boolean);
  return { label: label || null, names: [...new Set(names)] };
}

/** Looks up one position. Throws when a service is busy or unreachable, so the spot is tried again later. */
export async function lookUp(lat, lon, { fetchFn = fetch } = {}) {
  const url = `${NOMINATIM}?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${lat}&lon=${lon}`;
  const res = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  // Busy, down or turning us away: try again later. Any other refusal (a position it can't read) names nothing.
  if (res.status === 429 || res.status === 403 || res.status >= 500) throw new Error(`Nominatim ${res.status}`);
  const nominatim = res.ok ? await res.json().catch(() => ({})) : {};
  // The areas are a bonus: without them the town, county and state still make it searchable.
  let areas = [];
  try {
    const o = await fetchFn(OVERPASS, {
      method: 'POST',
      headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: `data=${encodeURIComponent(OVERPASS_QUERY(lat, lon))}`,
    });
    if (o.ok) areas = fromOverpass(await o.json());
  } catch { /* keep the address only */ }
  return describe(nominatim, areas);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** True when some photo is waiting for its place (one index probe). */
export async function anyPlacesWaiting(db) {
  return !!(await db.prepare('SELECT 1 FROM photos WHERE lat IS NOT NULL AND place_at IS NULL LIMIT 1').first());
}

/**
 * Names the places of photos still waiting, newest photos first: a saved spot costs one read, a new one a
 * lookup. Stops at budgetMs, after MAX_SPOTS lookups, or when a service is busy. Returns { named, looked, error }.
 */
export async function nameWaitingPlaces(db, { budgetMs = 20000, fetchFn = fetch, wait = sleep, now = () => Date.now() } = {}) {
  const start = now();
  const { results } = await db.prepare(`SELECT id, lat, lon FROM photos WHERE lat IS NOT NULL AND place_at IS NULL
    ORDER BY created_at DESC, id LIMIT ?`).bind(BATCH).all();
  const spots = new Map();
  for (const r of results) {
    const cell = cellOf(r.lat, r.lon);
    if (!spots.has(cell)) spots.set(cell, { lat: r.lat, lon: r.lon, ids: [], rows: [] });
    spots.get(cell).ids.push(r.id);
    spots.get(cell).rows.push(r);
  }
  let named = 0, looked = 0, error = null;
  const family = spots.size ? await loadNamedPlaces(db) : []; // "Mamaw's house" (src/named-places.js)
  for (const [cell, spot] of spots) {
    if (now() - start > budgetMs) break;
    let place = await db.prepare('SELECT label, names FROM places WHERE cell = ?').bind(cell).first();
    if (place) place = { label: place.label, names: JSON.parse(place.names || '[]') };
    else {
      if (looked >= MAX_SPOTS) continue;
      if (looked) await wait(GAP_MS);
      looked++;
      try { place = await lookUp(spot.lat, spot.lon, { fetchFn }); } catch (err) { error = String(err.message || err); break; }
      await db.prepare('INSERT OR REPLACE INTO places (cell, label, names) VALUES (?, ?, ?)').bind(cell, place.label, JSON.stringify(place.names)).run();
    }
    const at = new Date(now()).toISOString().slice(0, 19) + 'Z';
    // Photos in one spot can still fall in different family-named places (the house and the farm next door).
    const byNamed = new Map();
    for (const p of spot.rows) {
      const n = namedPlaceAt(p.lat, p.lon, family);
      const k = n ? n.id : 0;
      if (!byNamed.has(k)) byNamed.set(k, { n, ids: [] });
      byNamed.get(k).ids.push(p.id);
    }
    for (const { n, ids } of byNamed.values()) {
      const final = withNamed(place, n);
      await db.prepare(`UPDATE photos SET place_label = ?, place_names = ?, place_named_id = ?, place_at = ? WHERE id IN (${ids.map(() => '?').join(',')})`)
        .bind(final.label, JSON.stringify(final.names), final.namedId, at, ...ids).run();
    }
    named += spot.ids.length;
  }
  return { named, looked, error };
}
