import { describe, it, expect, beforeEach } from 'vitest';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { defaultShown, whoOrder } = await import('../public/who-picker.js');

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
});
