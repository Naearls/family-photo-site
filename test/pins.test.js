import { describe, it, expect, beforeEach } from 'vitest';
import { pinnedFirst, pinnedIds, togglePin, pinOrder } from '../public/pins.js';
import { filterPeople } from '../public/face-pick.js';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const people = [{ id: 1, name: 'Zoe' }, { id: 2, name: 'Anna' }, { id: 3, name: 'Mia' }, { id: 4, name: 'Ben' }];

describe('Pinned people', () => {
  beforeEach(() => store.clear());

  it('keeps plain name order when nobody is pinned', () => {
    expect(pinnedFirst(people).map((p) => p.name)).toEqual(['Anna', 'Ben', 'Mia', 'Zoe']);
  });

  it('puts pinned people first, each group in name order, and remembers pins', () => {
    expect(togglePin(1)).toBe(true);
    expect(togglePin('3')).toBe(true);
    expect([...pinnedIds()].sort()).toEqual([1, 3]);
    expect(pinnedFirst(people).map((p) => p.name)).toEqual(['Mia', 'Zoe', 'Anna', 'Ben']);
    expect(togglePin(1)).toBe(false);
    expect(pinnedFirst(people).map((p) => p.name)).toEqual(['Mia', 'Anna', 'Ben', 'Zoe']);
    expect(people.map((p) => p.name)).toEqual(['Zoe', 'Anna', 'Mia', 'Ben']); // not changed in place
  });

  it('compares the same way for placing one name (ids from the page are strings)', () => {
    togglePin(1);
    const sorted = [...people].sort((a, b) => pinOrder({ id: String(a.id), name: a.name }, b));
    expect(sorted.map((p) => p.name)).toEqual(pinnedFirst(people).map((p) => p.name));
  });

  it('survives junk in storage', () => {
    store.set('fp_pinned_people', 'not json');
    expect(pinnedIds().size).toBe(0);
    expect(pinnedFirst(people)).toHaveLength(4);
  });

  it('search in the face menu still puts pinned names first among equal matches', () => {
    togglePin(1);
    const list = [{ id: 1, name: 'Zoe Ann' }, { id: 2, name: 'Anna' }];
    expect(filterPeople(pinnedFirst(list), 'ann').map((p) => p.name)).toEqual(['Zoe Ann', 'Anna']);
  });
});
