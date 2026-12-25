// Search by place (src/places.js, migrations/0041_photo_places.sql): names looked up from a photo's GPS
// position, kept on the photo, put in the search index, and found by the search box.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { describe as describePlace, fromOverpass, nameWaitingPlaces, anyPlacesWaiting, cellOf } from '../src/places.js';
import { parseQuery, buildWhere } from '../src/search.js';

// What the two services answer for a spot inside Holiday World (shapes as documented by Nominatim and Overpass).
const HOLIDAY_NOMINATIM = {
  category: 'tourism', type: 'attraction', name: 'The Voyage',
  address: { tourism: 'The Voyage', road: 'Holiday World Drive', town: 'Santa Claus', county: 'Spencer County', state: 'Indiana', 'ISO3166-2-lvl4': 'US-IN', postcode: '47579', country: 'United States', country_code: 'us' },
};
const HOLIDAY_OVERPASS = { elements: [
  { type: 'area', id: 1, tags: { name: 'Spencer County', boundary: 'administrative' } },
  { type: 'area', id: 2, tags: { name: "Holiday World & Splashin' Safari", tourism: 'theme_park' } },
] };
const HOME_NOMINATIM = {
  category: 'building', type: 'house', name: '',
  address: { house_number: '12', road: 'Elm Street', city: 'Grand Rapids', county: 'Kent County', state: 'Michigan', country: 'United States' },
};
const PARIS_NOMINATIM = { category: 'shop', type: 'bakery', name: 'Boulangerie', address: { suburb: 'Paris 7e Arrondissement', city: 'Paris', state: 'Ile-de-France', country: 'France' } };

let db;
const addPhoto = (id, lat, lon, created = '2026-12-01T00:00:00Z') => db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, created_at)
  VALUES (?, ?, 'image/jpeg', '2024-06-01T10:00:00', 'exif', ?, ?, ?)`).run(id, `originals/${id}.jpg`, lat, lon, created);
const placeWords = (id) => db.raw.prepare("SELECT word FROM search_words WHERE photo_id = ? AND src = 'p' ORDER BY word").all(id).map((r) => r.word);
const search = async (q, opts = {}) => {
  const { where, args } = buildWhere(parseQuery(q), opts);
  return (await db.prepare(`SELECT p.id FROM photos p WHERE ${where.join(' AND ') || '1'} ORDER BY p.id`).bind(...args).all()).results.map((r) => r.id);
};

// A stand-in for fetch: answers by host, and counts the calls.
function fakeFetch(byLat) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const lat = url.includes('nominatim') ? +new URL(url).searchParams.get('lat') : +decodeURIComponent(init.body).match(/is_in\(([-\d.]+),/)[1];
    const spot = byLat[lat];
    if (!spot) return new Response('busy', { status: 429 });
    return Response.json(url.includes('nominatim') ? spot.nominatim : spot.overpass || { elements: [] });
  };
  return { fn, calls };
}

beforeEach(() => { db = memoryD1(); });

describe('naming a spot', () => {
  it('names the theme park, town, county, state and country', () => {
    const p = describePlace(HOLIDAY_NOMINATIM, fromOverpass(HOLIDAY_OVERPASS));
    expect(p.label).toBe("Holiday World & Splashin' Safari, Santa Claus, Indiana");
    expect(p.names).toEqual(["Holiday World & Splashin' Safari", 'Spencer County', 'The Voyage', 'Santa Claus', 'Indiana', 'United States']);
  });

  it("doesn't name a house or the shop next door, only the town and state", () => {
    expect(describePlace(HOME_NOMINATIM)).toEqual({ label: 'Grand Rapids, Michigan', names: ['Grand Rapids', 'Kent County', 'Michigan', 'United States'] });
    expect(describePlace(PARIS_NOMINATIM).label).toBe('Paris, France');
    expect(describePlace(PARIS_NOMINATIM).names).not.toContain('Boulangerie');
  });

  it('names nothing for the open sea', () => {
    expect(describePlace({ error: 'Unable to geocode' })).toEqual({ label: null, names: [] });
  });
});

describe('the every-minute job', () => {
  const spots = { 38.1201: { nominatim: HOLIDAY_NOMINATIM, overpass: HOLIDAY_OVERPASS }, 42.9634: { nominatim: HOME_NOMINATIM } };
  const fast = { wait: async () => {} };

  it('names waiting photos, one lookup per spot, and they become searchable', async () => {
    addPhoto('ride1', 38.1201, -86.9135);
    addPhoto('ride2', 38.1203, -86.9133); // same 100 m spot: no second lookup
    addPhoto('home', 42.9634, -85.6681);
    addPhoto('nogps', null, null);
    const { fn, calls } = fakeFetch(spots);
    expect(await anyPlacesWaiting(db)).toBe(true);
    const r = await nameWaitingPlaces(db, { fetchFn: fn, ...fast });
    expect(r).toMatchObject({ named: 3, looked: 2, error: null });
    expect(calls.filter((c) => c.url.includes('nominatim'))).toHaveLength(2);
    expect(calls[0].init.headers['User-Agent']).toMatch(/FamilyPhotosSite/);
    expect(await anyPlacesWaiting(db)).toBe(false);

    const row = db.raw.prepare('SELECT place_label, place_names FROM photos WHERE id = ?').get('ride2');
    expect(row.place_label).toBe("Holiday World & Splashin' Safari, Santa Claus, Indiana");
    expect(placeWords('ride1')).toEqual(expect.arrayContaining(['holiday', 'world', 'splashin', 'safari', 'santa', 'claus', 'indiana']));

    expect(await search('Holiday World')).toEqual(['ride1', 'ride2']);
    expect(await search('holiday world', { exact: true })).toEqual(['ride1', 'ride2']);
    expect(await search('Michigan')).toEqual(['home']);
    expect(await search('michigan', { manualOnly: true })).toEqual([]); // looked up from GPS, not written by anyone
    expect(await search('Grand Rapids')).toEqual(['home']);
    expect(await search('Indiana Michigan')).toEqual([]);
  });

  it('uses a saved spot for a photo taken there later, with no lookup', async () => {
    addPhoto('a', 38.1201, -86.9135);
    await nameWaitingPlaces(db, { fetchFn: fakeFetch(spots).fn, ...fast });
    addPhoto('b', 38.12012, -86.91348, '2026-12-02T00:00:00Z');
    const { fn, calls } = fakeFetch({});
    expect(await nameWaitingPlaces(db, { fetchFn: fn, ...fast })).toMatchObject({ named: 1, looked: 0 });
    expect(calls).toHaveLength(0);
    expect(await search('Santa Claus')).toEqual(['a', 'b']);
  });

  it('stops when the service is busy and tries the photo again next time', async () => {
    addPhoto('x', 10.5, 10.5);
    const r = await nameWaitingPlaces(db, { fetchFn: fakeFetch({}).fn, ...fast });
    expect(r.error).toMatch(/429/);
    expect(await anyPlacesWaiting(db)).toBe(true);
  });

  it('keeps the address when the area lookup fails', async () => {
    addPhoto('home', 42.9634, -85.6681);
    const fn = async (url) => (url.includes('nominatim') ? Response.json(HOME_NOMINATIM) : new Response('timeout', { status: 504 }));
    await nameWaitingPlaces(db, { fetchFn: fn, ...fast });
    expect(db.raw.prepare('SELECT place_label FROM photos').get().place_label).toBe('Grand Rapids, Michigan');
  });

  it('looks a photo up again when its position changes, and drops the old words', async () => {
    addPhoto('p', 38.1201, -86.9135);
    await nameWaitingPlaces(db, { fetchFn: fakeFetch(spots).fn, ...fast });
    db.raw.prepare('UPDATE photos SET lat = 42.9634, lon = -85.6681 WHERE id = ?').run('p');
    expect(placeWords('p')).toEqual([]);
    expect(await anyPlacesWaiting(db)).toBe(true);
    await nameWaitingPlaces(db, { fetchFn: fakeFetch(spots).fn, ...fast });
    expect(await search('Michigan')).toEqual(['p']);
    expect(await search('Indiana')).toEqual([]);
  });

  it('keeps searches with many similar words under D1\'s 100 bound values', async () => {
    addPhoto('p', 38.1201, -86.9135);
    await nameWaitingPlaces(db, { fetchFn: fakeFetch(spots).fn, ...fast });
    const { args } = buildWhere(parseQuery('holiday vacation beach pets swimming'), {});
    expect(args.length).toBeLessThan(100);
    expect(await search("Holiday World o'brien?")).toEqual([]);
    expect(await search('holiday world')).toEqual(['p']);
  });

  it('cells are about 100 m', () => {
    expect(cellOf(38.12014, -86.91349)).toBe('38.120,-86.913');
  });
});
