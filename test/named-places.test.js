// Places the family names ("Mamaw's house", src/named-places.js, migration 0056): photos around the spot
// show the family's name and are found by it, on top of the OpenStreetMap names.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { nameWaitingPlaces, cellOf } from '../src/places.js';
import { addNamedPlace, editNamedPlace, removeNamedPlace, listNamedPlaces, namedPlaceAt, namedPlaceRoutes } from '../src/named-places.js';
import { parseQuery, buildWhere } from '../src/search.js';
import { placeGroups } from '../src/review-order.js';

const BARREN = { nominatim: { category: 'building', type: 'house', address: { county: 'Barren County', state: 'Kentucky', country: 'United States' } } };
const HOUSE = { lat: 36.9601, lon: -85.9102 };

let db;
const addPhoto = (id, lat, lon) => db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, created_at)
  VALUES (?, ?, 'image/jpeg', '2024-06-01T10:00:00', 'exif', ?, ?, '2026-12-01T00:00:00Z')`).run(id, `originals/${id}.jpg`, lat, lon);
const photo = (id) => db.raw.prepare('SELECT place_label, place_names, place_named_id FROM photos WHERE id = ?').get(id);
const search = async (q, opts = {}) => {
  const { where, args } = buildWhere(parseQuery(q), opts);
  return (await db.prepare(`SELECT p.id FROM photos p WHERE ${where.join(' AND ') || '1'} ORDER BY p.id`).bind(...args).all()).results.map((r) => r.id);
};
const fetchFn = async (url) => (url.includes('nominatim') ? Response.json(BARREN.nominatim) : Response.json({ elements: [] }));
const run = () => nameWaitingPlaces(db, { fetchFn, wait: async () => {} });

beforeEach(() => {
  db = memoryD1();
  addPhoto('porch', HOUSE.lat, HOUSE.lon);
  addPhoto('yard', HOUSE.lat + 0.0005, HOUSE.lon); // ~55 m north
  addPhoto('town', HOUSE.lat + 0.02, HOUSE.lon);   // ~2 km away
});

describe('naming a place', () => {
  it('relabels photos already looked up, and only those inside the circle', async () => {
    await run();
    expect(photo('porch').place_label).toBe('Barren County, Kentucky');
    const r = await addNamedPlace(db, { name: "  Mamaw's   house ", photoId: 'porch', radius: 150 }, 'Grandpa');
    expect(r.ok).toBe(true);
    expect(r.count).toBe(2);
    expect(photo('porch').place_label).toBe("Mamaw's house");
    expect(photo('yard').place_label).toBe("Mamaw's house");
    expect(JSON.parse(photo('yard').place_names)).toEqual(["Mamaw's house", 'Barren County', 'Kentucky', 'United States']);
    expect(photo('town').place_label).toBe('Barren County, Kentucky');
    expect(photo('town').place_named_id).toBe(null);
    expect(await search('mamaw')).toEqual(['porch', 'yard']);
    expect(await search("Mamaw's house")).toEqual(['porch', 'yard']);
    expect(await search('Barren')).toEqual(['porch', 'town', 'yard']); // the county still finds them
    // "Manual tags only": the name the family gave counts, the looked-up county doesn't.
    expect(await search("Mamaw's house", { manualOnly: true })).toEqual(['porch', 'yard']);
    expect(await search('Barren', { manualOnly: true })).toEqual([]);
    expect((await listNamedPlaces(db))[0]).toMatchObject({ name: "Mamaw's house", count: 2, created_by: 'Grandpa' });
  });

  it('names new photos as the place job looks them up', async () => {
    await addNamedPlace(db, { name: "Mamaw's house", lat: HOUSE.lat, lon: HOUSE.lon, radius: 100 });
    await run();
    expect(photo('porch').place_label).toBe("Mamaw's house");
    expect(photo('yard').place_label).toBe("Mamaw's house");
    expect(photo('town').place_label).toBe('Barren County, Kentucky');
  });

  it('renames, grows and removes', async () => {
    await run();
    const { place } = await addNamedPlace(db, { name: "Mamaw's", photoId: 'porch', radius: 25 });
    expect(photo('yard').place_label).toBe('Barren County, Kentucky');
    const r = await editNamedPlace(db, place.id, { name: "Mamaw's house", radius: 100 });
    expect(r.count).toBe(2);
    expect(photo('yard').place_label).toBe("Mamaw's house");
    expect(await search('mamaw')).toEqual(['porch', 'yard']);
    await removeNamedPlace(db, place.id);
    expect(photo('porch')).toMatchObject({ place_label: 'Barren County, Kentucky', place_named_id: null });
    expect(await search('mamaw')).toEqual([]);
  });

  it('moves a place drawn on the map', async () => {
    await run();
    const { place } = await addNamedPlace(db, { name: 'The farm', lat: HOUSE.lat + 0.02, lon: HOUSE.lon, radius: 100 });
    expect(photo('town').place_label).toBe('The farm');
    const r = await editNamedPlace(db, place.id, { lat: HOUSE.lat, lon: HOUSE.lon, radius: 100 });
    expect(r.count).toBe(2);
    expect(photo('town').place_label).toBe('Barren County, Kentucky');
    expect(photo('porch').place_label).toBe('The farm');
  });

  it('picks the closer place when two overlap', () => {
    const farm = { id: 1, name: 'The farm', lat: HOUSE.lat, lon: HOUSE.lon - 0.003, radius_m: 1000 };
    const house = { id: 2, name: "Mamaw's house", lat: HOUSE.lat, lon: HOUSE.lon, radius_m: 100 };
    expect(namedPlaceAt(HOUSE.lat, HOUSE.lon, [farm, house]).id).toBe(2);
    expect(namedPlaceAt(HOUSE.lat, HOUSE.lon - 0.002, [farm, house]).id).toBe(1);
    expect(namedPlaceAt(0, 0, [farm, house])).toBe(null);
  });

  it('refuses a photo with no location or no name', async () => {
    addPhoto('nowhere', null, null);
    expect((await addNamedPlace(db, { name: 'X', photoId: 'nowhere' })).status).toBe(400);
    expect((await addNamedPlace(db, { name: '  ', photoId: 'porch' })).status).toBe(400);
  });

  it('a moved photo leaves its named place until looked up again', async () => {
    await run();
    await addNamedPlace(db, { name: "Mamaw's house", photoId: 'porch' });
    db.raw.prepare('UPDATE photos SET lat = ? WHERE id = ?').run(HOUSE.lat + 0.02, 'yard');
    expect(photo('yard')).toMatchObject({ place_label: null, place_named_id: null });
  });

  it('Review groups by place use the family name', () => {
    const rows = [
      { id: 'a', at: '1', lat: HOUSE.lat, lon: HOUSE.lon, place_label: "Mamaw's house", place_named_id: 1 },
      { id: 'b', at: '2', lat: HOUSE.lat + 0.001, lon: HOUSE.lon, place_label: 'Glasgow, Barren County, Kentucky' },
      { id: 'c', at: '3', lat: HOUSE.lat + 0.001, lon: HOUSE.lon, place_label: 'Glasgow, Barren County, Kentucky' },
    ];
    expect(placeGroups(rows)[0].group_place).toBe("Mamaw's house");
  });

  it('routes: list, add, edit, delete', async () => {
    await run();
    const call = (method, path, body) => namedPlaceRoutes(new Request(`https://x${path}`, { method, body: body && JSON.stringify(body) }), new URL(`https://x${path}`), { DB: db });
    const added = await (await call('POST', '/api/named-places', { name: "Mamaw's house", photoId: 'porch' })).json();
    expect(added.count).toBe(2);
    const list = await (await call('GET', '/api/named-places')).json();
    expect(list.places.map((p) => p.name)).toEqual(["Mamaw's house"]);
    expect((await (await call('PUT', `/api/named-places/${added.place.id}`, { name: 'Mamaw and Papaw’s' })).json()).ok).toBe(true);
    expect(photo('porch').place_label).toBe('Mamaw and Papaw’s');
    expect(added.photoLabel).toBe("Mamaw's house");
    const gone = await (await call('DELETE', `/api/named-places/${added.place.id}?photo=porch`)).json();
    expect(gone.photoLabel).toBe('Barren County, Kentucky');
    expect((await listNamedPlaces(db)).length).toBe(0);
    expect(cellOf(1, 2)).toBe('1.000,2.000');
  });
});
