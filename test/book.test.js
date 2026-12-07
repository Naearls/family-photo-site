import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { pickForBook, bookRoutes } from '../src/book.js';
import { paginate, coverPhotos, captionFor } from '../public/book.js';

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

describe('book pages', () => {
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
