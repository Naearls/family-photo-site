import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { pickForBook, bookRoutes, firstPlaceWord } from '../src/book.js';
import { paginate, coverPhotos, captionFor, monthHeading, yearsLabel, whoSummary } from '../public/book.js';

const photo = (id, taken_at, extra = {}) => ({ id, taken_at, hearts: 0, comments: 0, people: 0, caption: null, ...extra });

describe('picking photos for the book', () => {
  it('spreads the picks over the days before taking seconds', () => {
    const rows = [
      photo('a1', '2024-01-01T10:00:00', { hearts: 5 }), photo('a2', '2024-01-01T11:00:00', { hearts: 4 }), photo('a3', '2024-01-01T12:00:00', { hearts: 4 }),
      photo('b1', '2024-03-01T10:00:00'), photo('c1', '2024-06-01T10:00:00', { people: 1 }),
    ];
    expect(pickForBook(rows, 3).map((p) => p.id)).toEqual(['a1', 'b1', 'c1']);
    expect(pickForBook(rows, 4).map((p) => p.id)).toEqual(['a1', 'a2', 'b1', 'c1']);
    expect(pickForBook(rows, 50)).toHaveLength(5);
  });

  it('answers with the years and a year’s picks', async () => {
    const db = memoryD1();
    const add = (id, t, type = 'image/jpeg', sender = 'g@x') => db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, sender) VALUES (?, ?, ?, ?, 'exif', ?)").run(id, `o/${id}`, type, t, sender);
    add('a', '2024-02-01T10:00:00'); add('b', '2024-03-01T10:00:00', 'image/jpeg', 'd@x'); add('v', '2024-04-01T10:00:00', 'video/mp4'); add('h', '2024-05-01T10:00:00', 'image/heic'); add('z', '2023-05-01T10:00:00');
    const r = await (await bookRoutes(new URL('https://x/api/book?year=2024&count=10'), { DB: db })).json();
    expect(r.years.map((y) => y.year)).toEqual(['2024', '2023']);
    expect(r.photos.map((p) => p.id)).toEqual(['a', 'b']);
    expect(r).toMatchObject({ total: 2, senders: 2 });
  });
});

describe('books of a place, tag or album', () => {
  const setUp = () => {
    const db = memoryD1();
    const add = (id, t, places = null) => db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, sender, place_names) VALUES (?, ?, 'image/jpeg', ?, 'exif', 'g@x', ?)")
      .run(id, `o/${id}`, t, places && JSON.stringify(places));
    add('hw1', '2023-07-01T10:00:00', ['Holiday World & Splashin’ Safari', 'Santa Claus', 'Indiana', 'United States']);
    add('hw2', '2024-07-02T10:00:00', ['Holiday World & Splashin’ Safari', 'Santa Claus', 'Indiana', 'United States']);
    add('mi', '2024-08-01T10:00:00', ['Traverse City', 'Michigan', 'United States']);
    add('home', '2024-09-01T10:00:00');
    for (const [id, tag] of [['hw1', 'beach'], ['mi', 'beach'], ['home', 'birthday']]) db.raw.prepare('INSERT INTO tags (photo_id, tag) VALUES (?, ?)').run(id, tag);
    db.raw.prepare("INSERT INTO albums (id, title) VALUES (7, 'Summer fun')").run();
    for (const id of ['hw2', 'home']) db.raw.prepare('INSERT INTO album_photos (album_id, photo_id) VALUES (7, ?)').run(id);
    return db;
  };
  const book = async (db, q) => (await bookRoutes(new URL(`https://x/api/book?${q}`), { DB: db })).json();

  it('finds a place name’s first search word the way the index does', () => {
    expect(firstPlaceWord('Holiday World & Splashin’ Safari')).toBe('holiday');
    expect(firstPlaceWord('St. Louis')).toBe('st');
  });

  it('lists places with their photo counts', async () => {
    const r = await book(setUp(), 'lists=1');
    expect(r.places).toContainEqual({ name: 'United States', count: 3 });
    expect(r.places).toContainEqual({ name: 'Holiday World & Splashin’ Safari', count: 2 });
    expect(r.places.some((p) => p.name === 'Michigan')).toBe(false); // one photo isn't a book
  });

  it('makes a book of a place, over every year or one', async () => {
    const db = setUp();
    let r = await book(db, `place=${encodeURIComponent('Holiday World & Splashin’ Safari')}`);
    expect(r.photos.map((p) => p.id)).toEqual(['hw1', 'hw2']);
    expect(r).toMatchObject({ title: 'Holiday World & Splashin’ Safari', span: ['2023', '2024'] });
    r = await book(db, `place=${encodeURIComponent('Holiday World & Splashin’ Safari')}&year=2024`);
    expect(r.photos.map((p) => p.id)).toEqual(['hw2']);
  });

  it('makes a book of a tag or an album', async () => {
    const db = setUp();
    expect((await book(db, 'tag=Beach')).photos.map((p) => p.id)).toEqual(['hw1', 'mi']);
    expect((await book(db, 'album=family:7')).photos.map((p) => p.id)).toEqual(['hw2', 'home']);
    expect((await book(db, 'album=nope:1')).photos).toBeUndefined();
  });

  it('keeps only photos with any of the picked people', async () => {
    const db = setUp();
    db.raw.prepare("INSERT INTO people (id, name) VALUES (1, 'Ian'), (2, 'Zoey'), (3, 'Cousin Sam')").run();
    for (const [ph, pe] of [['hw1', 1], ['hw2', 3], ['mi', 2], ['mi', 3]]) db.raw.prepare('INSERT INTO photo_people (photo_id, person_id) VALUES (?, ?)').run(ph, pe);
    expect((await book(db, 'year=2024&people=1,2')).photos.map((p) => p.id)).toEqual(['mi']);
    expect((await book(db, 'tag=beach&people=1')).photos.map((p) => p.id)).toEqual(['hw1']);
    expect((await book(db, 'year=2024&people=x')).photos.map((p) => p.id)).toEqual(['hw2', 'mi', 'home']);
    expect(whoSummary([])).toBe('Everyone');
    expect(whoSummary(['Ian', 'Zoey', 'Sam', 'Lena'])).toBe('Ian, Zoey and 2 more');
  });
});

describe('book pages', () => {
  it('names months with their year when the book spans years', () => {
    expect(monthHeading('2024-06', false)).toBe('June');
    expect(monthHeading('2024-06', true)).toBe('June 2024');
    expect(yearsLabel([photo('a', '2019-01-01T00:00:00'), photo('b', '2024-01-01T00:00:00')])).toBe('2019 – 2024');
    expect(yearsLabel([photo('a', '2024-01-01T00:00:00')])).toBe('2024');
  });

  it('starts each month on a new page with its name and keeps photos in order', () => {
    const list = [
      ...['01', '02', '03', '04', '05', '06', '07'].map((d) => photo(`j${d}`, `2024-06-${d}T10:00:00`)),
      photo('k1', '2024-07-01T10:00:00'),
    ];
    const pages = paginate(list);
    expect(pages.map((p) => [p.month, p.heading, p.photos.map((x) => x.id).join(' ')])).toEqual([
      ['2024-06', true, 'j01 j02'], ['2024-06', false, 'j03 j04 j05 j06'], ['2024-06', false, 'j07'], ['2024-07', true, 'k1'],
    ]);
  });

  it('gives the most loved photos a page of their own', () => {
    const list = Array.from({ length: 20 }, (_, i) => photo(`p${i}`, `2024-06-${String(i + 1).padStart(2, '0')}T10:00:00`, { hearts: i === 10 ? 4 : 0 }));
    const pages = paginate(list);
    expect(pages.find((p) => p.hero).photos.map((x) => x.id)).toEqual(['p10']);
    expect(pages.flatMap((p) => p.photos.map((x) => x.id))).toEqual(list.map((x) => x.id));
    expect(coverPhotos(list)[0].taken_at <= coverPhotos(list).at(-1).taken_at).toBe(true);
  });

  it('writes a short caption', () => {
    expect(captionFor(photo('a', '2024-06-15T10:00:00', { names: 'Emma, Jack', caption: 'Beach day' }))).toMatch(/June 15 · Emma, Jack · Beach day/);
    expect(captionFor(photo('a', '2024-06-01T12:00:00', { date_precision: 'month' }))).toBe('June 2024');
  });
});
