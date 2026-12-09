import { describe, it, expect } from 'vitest';
import { filterPeople, isNewName } from '../public/face-pick.js';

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
