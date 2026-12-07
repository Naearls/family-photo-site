import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { periodInfo, pickClips, recapRoutes } from '../src/recap.js';
import { buildTimeline, segmentAt, clipStart, pickVideoMime } from '../public/recap.js';

const photo = (id, taken_at, extra = {}) => ({ id, taken_at, content_type: 'image/jpeg', hearts: 0, comments: 0, people: 0, caption: null, ...extra });

describe('recap periods', () => {
  it('understands quarters and years', () => {
    expect(periodInfo('2026-Q3')).toMatchObject({ kind: 'quarter', from: '2026-07-01', to: '2026-09-31T99', title: 'July – September 2026' });
    expect(periodInfo('2025')).toMatchObject({ kind: 'year', from: '2025-01-01', title: '2025, the whole year' });
    expect(periodInfo('2025-Q5')).toBeNull();
  });
});

describe('picking the moments', () => {
  it('takes the best of each day (two on busy days), in order', () => {
    const rows = [
      photo('a1', '2024-06-01T10:00:00'), photo('a2', '2024-06-01T11:00:00', { hearts: 2 }),
      photo('b1', '2024-06-03T09:00:00', { content_type: 'video/mp4' }), photo('b2', '2024-06-03T10:00:00'),
      ...Array.from({ length: 8 }, (_, i) => photo(`c${i}`, `2024-06-05T1${i}:00:00`, { people: i })),
    ];
    expect(pickClips(rows, 10).map((p) => p.id)).toEqual(['a2', 'b1', 'c6', 'c7']);
  });
  it('keeps only the best when there are too many', () => {
    const rows = Array.from({ length: 30 }, (_, i) => photo(`d${i}`, `2024-01-${String(i + 1).padStart(2, '0')}T10:00:00`, { hearts: i % 3 }));
    const picks = pickClips(rows, 10);
    expect(picks).toHaveLength(10);
    expect(picks.every((p) => p.hearts === 2)).toBe(true);
    expect(picks.map((p) => p.taken_at)).toEqual([...picks.map((p) => p.taken_at)].sort());
  });
});

describe('recap api', () => {
  it('lists quarters and years with enough photos, and one movie', async () => {
    const db = memoryD1();
    const add = (id, t, type = 'image/jpeg') => db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES (?, ?, ?, ?, 'exif')").run(id, `originals/${id}`, type, t);
    for (let i = 1; i <= 6; i++) add(`s${i}`, `2024-07-0${i}T10:00:00`);
    for (let i = 1; i <= 5; i++) add(`w${i}`, `2024-01-0${i}T10:00:00`);
    add('h', '2024-07-09T10:00:00', 'image/heic');
    add('x', '2023-02-01T10:00:00');
    const { periods } = await (await recapRoutes(new URL('https://x/api/recap'), { DB: db })).json();
    expect(periods.map((p) => p.period)).toEqual(['2024-Q3', '2024-Q1', '2024']);
    const movie = await (await recapRoutes(new URL('https://x/api/recap?period=2024-Q3'), { DB: db })).json();
    expect(movie.clips.map((c) => c.id)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6']); // the iPhone photo without a JPEG is left out
    expect(movie.title).toBe('July – September 2024');
  });
});

describe('recap player', () => {
  it('lays out the movie', () => {
    const tl = buildTimeline([{ content_type: 'image/jpeg' }, { content_type: 'video/mp4' }], 'June');
    expect(tl.segments.map((s) => [s.kind, Math.round(s.start * 10) / 10])).toEqual([['title', 0], ['photo', 3], ['video', 4.9], ['end', 7.1]]);
    expect(tl.total).toBeCloseTo(10.1);
    expect(segmentAt(tl.segments, 4)).toEqual({ i: 1, local: 1 });
    expect(segmentAt(tl.segments, 99).i).toBe(3);
  });
  it('starts videos in the middle and saves in a format the browser has', () => {
    expect(clipStart(10)).toBeCloseTo(3.9);
    expect(clipStart(1)).toBe(0);
    expect(pickVideoMime((t) => t === 'video/webm;codecs=vp9')).toBe('video/webm;codecs=vp9');
  });
});
