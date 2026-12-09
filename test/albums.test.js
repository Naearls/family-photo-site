import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { easter, nthWeekday, findTrips, findHome, tripDates, listAlbums, albumWhere, lifeYears } from '../src/albums.js';
import { slideshowPhotos } from '../src/slideshow.js';

describe('holiday dates', () => {
  it('works out Easter and Thanksgiving', () => {
    expect(easter(2024)).toBe('03-31');
    expect(easter(2025)).toBe('04-20');
    expect(nthWeekday(2024, 11, 4, 4)).toBe('11-28'); // Thanksgiving
    expect(nthWeekday(2025, 5, 0, 2)).toBe('05-11'); // Mother's Day
  });
});

describe('trips', () => {
  const home = { lat: 40.0, lon: -75.0 };
  const at = (day, lat = home.lat, lon = home.lon) => ({ day, lat, lon });
  it('finds runs of days far from home', () => {
    const points = [
      at('2024-01-01'), at('2024-01-02'), at('2024-02-01'), at('2024-03-01'),
      at('2024-06-12', 28.4, -81.5), at('2024-06-13', 28.4, -81.5), at('2024-06-15', 28.4, -81.5), // Florida, a day without photos in between
      at('2024-08-01', 41.0, -75.0), // ~110 km away: a day trip
      at('2024-08-20', 40.3, -75.1), // close to home
    ];
    expect(findHome(points).lat).toBeCloseTo(40.0, 0);
    expect(findTrips(points)).toEqual([{ from: '2024-06-12', to: '2024-06-15' }, { from: '2024-08-01', to: '2024-08-01' }]);
  });
  it('writes trip dates simply', () => {
    expect(tripDates('2024-06-12', '2024-06-18')).toBe('June 12–18, 2024');
    expect(tripDates('2024-06-30', '2024-07-02')).toBe('June 30 – July 2, 2024');
    expect(tripDates('2024-12-30', '2025-01-02')).toBe('December 30, 2024 – January 2, 2025');
    expect(tripDates('2024-08-01', '2024-08-01')).toBe('August 1, 2024');
  });
});

function seed() {
  const db = memoryD1();
  let n = 0;
  const add = (taken, { lat = null, lon = null, tags = [], people = [] } = {}) => {
    const id = `p${++n}`;
    db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon) VALUES (?, ?, 'image/jpeg', ?, 'exif', ?, ?)`)
      .run(id, `originals/${id}.jpg`, taken, lat, lon);
    for (const t of tags) db.raw.prepare('INSERT INTO tags (photo_id, tag) VALUES (?, ?)').run(id, t);
    for (const p of people) db.raw.prepare('INSERT INTO photo_people (photo_id, person_id) VALUES (?, ?)').run(id, p);
    return id;
  };
  db.raw.prepare("INSERT INTO people (id, name, birthday) VALUES (1, 'Emma', '2019-06-20'), (2, 'Grandpa Joe', '1941-03-02')").run();
  db.raw.prepare("UPDATE people SET deceased = 1, passed_on = '2025-02-10' WHERE id = 2").run();
  for (const d of ['01', '02', '03', '04', '05']) add(`2024-03-${d}T10:00:00`, { lat: 40, lon: -75 });
  add('2024-07-10T10:00:00', { lat: 28.4, lon: -81.5, tags: ['disney'] });
  add('2024-07-11T10:00:00', { lat: 28.4, lon: -81.5, tags: ['disney'] });
  add('2024-07-11T15:00:00', { lat: 28.4, lon: -81.5 });
  add('2023-12-25T09:00:00'); add('2024-12-24T19:00:00'); add('2024-12-25T08:00:00', { people: [2] });
  add('2023-06-20T10:00:00', { people: [1] }); add('2024-06-20T10:00:00', { people: [1] });
  add('2025-06-22T14:00:00', { people: [1], tags: ['birthday party'] }); // the party, two days later
  add('2025-06-25T14:00:00', { people: [1] }); // not tagged: not in the album
  add('2024-11-28T16:00:00'); // Thanksgiving 2024
  return db;
}

describe('albums', () => {
  it('lists trips, birthdays, holidays and memorial albums with enough photos', async () => {
    const db = seed();
    const { albums } = await (await listAlbums({ DB: db })).json();
    const byKey = Object.fromEntries(albums.map((a) => [a.key, a]));
    expect(byKey['trip:2024-07-10_2024-07-11']).toMatchObject({ title: 'Disney trip', count: 3, subtitle: 'July 10–11, 2024 · 3 photos' });
    expect(byKey['birthday:1']).toMatchObject({ title: 'Emma’s birthdays', count: 3 });
    expect(byKey['holiday:christmas']).toMatchObject({ title: 'Christmas', count: 3, latest: '2024-12-25T08:00:00' });
    expect(byKey['holiday:christmas'].cover.id).toBe('p11'); // the one with someone in it
    expect(byKey['memory:2']).toMatchObject({ title: 'In loving memory of Grandpa Joe', count: 1, subtitle: '1941 – 2025 · 1 photo' });
    expect(byKey['holiday:thanksgiving']).toBeUndefined(); // only one photo
    expect(byKey['birthday:2']).toBeUndefined(); // no photos on his birthday
    expect(albums.find((a) => a.kind === 'trip' && a.key.includes('2024-03'))).toBeUndefined(); // that was home
  });

  it('plays an album in date order and rejects unknown ones', async () => {
    const db = seed();
    const ok = await (await slideshowPhotos(new URL('https://x/api/slideshow?show=album&album=holiday:christmas'), { DB: db })).json();
    expect(ok.photos.map((p) => p.taken_at)).toEqual(['2023-12-25T09:00:00', '2024-12-24T19:00:00', '2024-12-25T08:00:00']);
    expect((await slideshowPhotos(new URL('https://x/api/slideshow?show=album&album=nope:1'), { DB: db })).status).toBe(404);
  });

  it('only makes memorial albums for people marked as passed away', () => {
    const ctx = { people: [{ id: 1, deceased: 0 }, { id: 2, deceased: 1 }], years: [] };
    expect(albumWhere('memory:1', ctx)).toBeNull();
    expect(albumWhere('memory:all', ctx).args).toEqual([2]);
    expect(lifeYears({ passed_on: '2025-01-01' })).toBe('Until 2025');
  });
});
