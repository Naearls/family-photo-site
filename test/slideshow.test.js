import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { slideshowPhotos } from '../src/slideshow.js';
import { readSettings, settingsQuery, apiQuery, mergeNew } from '../public/slideshow.js';

function seed(db) {
  const add = (id, taken, type, created) => db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at)
    VALUES (?, ?, ?, ?, 'exif', ?)`).run(id, `originals/${id}.jpg`, type, taken, created);
  add('old', '2020-06-01T10:00:00', 'image/jpeg', '2024-01-01T00:00:00Z');
  add('new', '2019-03-01T10:00:00', 'image/jpeg', '2024-05-01T00:00:00Z');
  add('vid', '2024-06-01T10:00:00', 'video/mp4', '2024-06-01T00:00:00Z');
  add('heic', '2024-06-02T10:00:00', 'image/heic', '2024-06-02T00:00:00Z');
  db.raw.prepare("INSERT INTO people (id, name, birthday) VALUES (1, 'Emma', '2018-06-01')").run();
  db.raw.prepare("INSERT INTO photo_people (photo_id, person_id) VALUES ('old', 1)").run();
}

describe('slideshow list', () => {
  it('shows newest-added pictures first and leaves out videos and unconverted iPhone photos', async () => {
    const db = memoryD1(); seed(db);
    const res = await slideshowPhotos(new URL('https://x/api/slideshow?show=new'), { DB: db });
    const { photos } = await res.json();
    expect(photos.map((p) => p.id)).toEqual(['new', 'old']);
    expect(photos[1].people).toEqual([{ id: 1, name: 'Emma', birthday: '2018-06-01' }]);
  });

  it('understands a search', async () => {
    const db = memoryD1(); seed(db);
    const { photos } = await (await slideshowPhotos(new URL('https://x/api/slideshow?show=shuffle&q=Emma'), { DB: db })).json();
    expect(photos.map((p) => p.id)).toEqual(['old']);
    const otd = await (await slideshowPhotos(new URL('https://x/api/slideshow?q=on+this+day&today=2026-03-01'), { DB: db })).json();
    expect(otd.photos.map((p) => p.id)).toEqual(['new']);
  });
});

describe('slideshow settings', () => {
  it('reads the address, falling back to the last settings used', () => {
    expect(readSettings('?show=shuffle&secs=15&captions=0&start=1')).toEqual({ show: 'shuffle', q: '', album: '', secs: 15, captions: false, start: true });
    expect(readSettings('', { show: 'search', q: 'beach', secs: 30, captions: true })).toEqual({ show: 'search', q: 'beach', album: '', secs: 30, captions: true, start: false });
    expect(readSettings('?show=nonsense&secs=1').show).toBe('new');
    expect(readSettings('?secs=1').secs).toBe(3);
  });

  it('makes a link that starts straight away', () => {
    expect(settingsQuery({ show: 'search', q: 'Emma beach', secs: 8, captions: false })).toBe('show=search&q=Emma+beach&secs=8&captions=0&start=1');
    expect(settingsQuery({ show: 'new', q: 'ignored', secs: 8, captions: true })).toBe('show=new&secs=8&start=1');
  });

  it('asks the server for the right photos', () => {
    expect(apiQuery({ show: 'otd', q: '' }, '2026-11-21')).toBe('show=shuffle&limit=500&today=2026-11-21&q=on+this+day');
    expect(apiQuery({ show: 'new', q: 'x' }, '2026-11-21')).toBe('show=new&limit=500&today=2026-11-21');
  });

  it('puts newly arrived photos next and drops deleted ones', () => {
    const p = (id) => ({ id });
    const r = mergeNew([p('a'), p('b'), p('c')], 1, [p('z'), p('a'), p('b')]);
    expect(r.list.map((x) => x.id)).toEqual(['a', 'b', 'z']);
    expect(r.index).toBe(1);
  });
});

describe('slideshow of an album', () => {
  it('keeps the album in the link and asks for it', () => {
    const s = readSettings('?show=album&album=holiday%3Achristmas&secs=5&start=1');
    expect(s).toMatchObject({ show: 'album', album: 'holiday:christmas', secs: 5, start: true });
    expect(settingsQuery(s)).toBe('show=album&album=holiday%3Achristmas&secs=5&start=1');
    expect(apiQuery(s, '2026-11-21')).toBe('show=album&limit=500&today=2026-11-21&album=holiday%3Achristmas');
    expect(readSettings('?show=album').show).toBe('new'); // no album named
  });
});
