import { describe, it, expect, beforeEach } from 'vitest';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { defaultShown, whoOrder, oftenWith, samePlace } = await import('../public/who-picker.js');

const names = ['Zoey', 'Ian', 'Judy', 'Jess', 'Jenny', 'Furlough', 'Maisey', 'Mimi'];
const people = names.map((name, i) => ({ id: i + 1, name }));
const show = (opts) => defaultShown(whoOrder(people, opts.recent), { isOn: (id) => id === 1, cols: 3, ...opts }).map((p) => p.name);

describe('"Who is in this photo?" names with nothing typed', () => {
  beforeEach(() => {
    store.clear();
    store.set('fp_pinned_people', JSON.stringify([2, 3]));
    store.set('fp_new_people', JSON.stringify([{ id: 4, at: Date.now() - 1000 }, { id: 5, at: Date.now() }]));
  });
  it('puts pinned names before people just added and people tagged lately', () => {
    expect(show({ max: 7, recent: [6, 7] })).toEqual(['Zoey', 'Ian', 'Judy', 'Jenny', 'Jess', 'Furlough', 'Maisey']);
  });
  it('keeps the last row for people just added when pins fill the rows', () => {
    store.set('fp_pinned_people', JSON.stringify([2, 3, 6, 7, 8]));
    expect(show({ max: 4, recent: [] })).toEqual(['Zoey', 'Furlough', 'Jenny', 'Jess']);
  });
  it('moves people often with the ticked ones up, ahead of the pins', () => {
    expect(show({ max: 7, recent: [6, 7], often: [8, 3] })).toEqual(['Zoey', 'Mimi', 'Judy', 'Ian', 'Jenny', 'Jess', 'Furlough']);
  });
  it('works out who is often with everyone ticked', () => {
    const counts = { 1: { n: 10, with: { 2: 8, 3: 5, 4: 1 } }, 2: { n: 20, with: { 1: 8, 3: 2, 5: 14 } } };
    expect(oftenWith([1], counts)).toEqual([2, 3]); // 4 is in too few of their photos
    expect(oftenWith([1, 2], counts)).toEqual([5, 3]); // shares averaged over both: 35% and 30%
    expect(oftenWith([], counts)).toEqual([]);
    expect(oftenWith(['new:Al', 99], counts)).toEqual([]);
  });
  it('counts the place too, with or without anyone ticked', () => {
    const place = { n: 100, with: { 2: 60, 6: 10, 7: 3 } };
    expect(oftenWith([], {}, place)).toEqual([2, 6]); // 7 is in too few of the photos there
    expect(oftenWith([1], { 1: { n: 10, with: { 6: 6, 3: 5 } } }, place)).toEqual([6, 2, 3]);
  });
  it('treats picked photos as one place only when all are close together', () => {
    const a = { id: 'a', lat: 40, lon: -83 }, b = { id: 'b', lat: 40.005, lon: -83 }, far = { id: 'c', lat: 41, lon: -83 };
    expect(samePlace([a, b])).toBe(a);
    expect(samePlace([a, far])).toBeNull();
    expect(samePlace([a, { id: 'd', lat: null, lon: null }])).toBeNull();
    expect(samePlace([])).toBeNull();
  });
  it('counts people already on the picked photos', () => {
    const counts = { 1: { n: 10, with: { 2: 8, 3: 5 } }, 2: { n: 20, with: { 1: 8, 4: 12 } } };
    expect(oftenWith([], counts, null, [[1, 2], [1]])).toEqual([2, 4, 3]); // 1 is on both already; 2 may be on the other
    expect(oftenWith([2], counts, null, [[1], []])).toEqual([4, 3, 1]);
    expect(oftenWith([], counts, null, [[], []])).toEqual([]);
  });
});
