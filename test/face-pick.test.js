import { describe, it, expect } from 'vitest';
import { filterPeople, isNewName, menuOrder } from '../public/face-pick.js';

const people = [{ name: 'Anna Smith' }, { name: 'Emma' }, { name: 'Grandma Jo' }, { name: 'Joanna' }];

describe('"Who is this?" search', () => {
  it('finds names containing what was typed, names starting with it first', () => {
    expect(filterPeople(people, '').map((p) => p.name)).toHaveLength(4);
    expect(filterPeople(people, 'jo').map((p) => p.name)).toEqual(['Grandma Jo', 'Joanna']);
    expect(filterPeople(people, 'ANNA').map((p) => p.name)).toEqual(['Anna Smith', 'Joanna']);
    expect(filterPeople(people, 'zz')).toEqual([]);
  });

  it('offers to add only a name nobody has yet', () => {
    expect(isNewName(people, ' emma ')).toBe(false);
    expect(isNewName(people, 'Grandma  jo')).toBe(false);
    expect(isNewName(people, 'Em')).toBe(true);
    expect(isNewName(people, '   ')).toBe(false);
  });
});

describe('"Who is this?" order with nothing typed', () => {
  const fam = [{ id: 1, name: 'Zed' }, { id: 2, name: 'Amy' }, { id: 3, name: 'Bo' }, { id: 4, name: 'Cy' },
    { id: 5, name: 'Di' }, { id: 6, name: 'Rex', pet: true }];
  it('puts pins, then the last 3 tagged who are not pinned, then everyone else', () => {
    const o = menuOrder(fam, new Set([4, 1]), [1, 6, 99, '5', 6, 3, 2]);
    expect(o.list.map((p) => p.name)).toEqual(['Cy', 'Zed', 'Rex', 'Di', 'Bo', 'Amy']);
    expect([o.pinned, o.recent]).toEqual([2, 3]);
  });
  it('works with no pins or no one tagged lately', () => {
    expect(menuOrder(fam, new Set(), []).list.map((p) => p.id)).toEqual([2, 3, 4, 5, 6, 1]);
    expect(menuOrder(fam, new Set(), [5]).list.map((p) => p.id)).toEqual([5, 2, 3, 4, 6, 1]);
  });
});
