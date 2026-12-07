import { describe, it, expect } from 'vitest';
import { parseQuery, buildWhere, ageAt } from '../src/search.js';

const people = [{ id: 1, name: 'Emma', birthday: '2022-03-15' }, { id: 2, name: 'Jack Smith', birthday: null }];
const tags = ['beach', 'beach day', 'birthday'];
const opts = { people, tags, today: '2026-11-18' };

describe('parseQuery', () => {
  it('reads people, tags, words and a year in any order', () => {
    expect(parseQuery('Emma beach day 2024 sandcastle', opts)).toMatchObject({
      personIds: [1], tags: ['beach day'], words: ['sandcastle'], ranges: [{ from: '2024-01-01', to: '2024-12-31' }],
    });
  });
  it('matches first names and full names', () => {
    expect(parseQuery('jack smith and emma', opts).personIds).toEqual([2, 1]);
    expect(parseQuery("Jack's photos", opts).personIds).toEqual([2]);
  });
  it('understands days, months and ranges', () => {
    expect(parseQuery('july 4 2023', opts).ranges).toEqual([{ from: '2023-07-04', to: '2023-07-04' }]);
    expect(parseQuery('7/4/2023', opts).ranges).toEqual([{ from: '2023-07-04', to: '2023-07-04' }]);
    expect(parseQuery('june 2024', opts).ranges).toEqual([{ from: '2024-06-01', to: '2024-06-30' }]);
    expect(parseQuery('june to august 2024', opts).ranges).toEqual([{ from: '2024-06-01', to: '2024-08-31' }]);
    expect(parseQuery('dec 2023 - feb 2024', opts).ranges).toEqual([{ from: '2023-12-01', to: '2024-02-29' }]);
    expect(parseQuery('june', opts).months).toEqual([6]);
    expect(parseQuery('christmas dec 25', opts)).toMatchObject({ monthDays: ['12-25'], words: ['christmas'] });
  });
  it('understands on this day and ages', () => {
    expect(parseQuery('on this day', opts).monthDays).toEqual(['11-18']);
    expect(parseQuery('Emma age 2', opts).ages).toEqual([{ personId: 1, age: 2, missingBirthday: false }]);
    expect(parseQuery('emma 3 years old', opts).ages[0].age).toBe(3);
    expect(parseQuery('Jack age 1', opts).ages[0].missingBirthday).toBe(true);
  });
});

describe('buildWhere', () => {
  it('requires all people by default and any with mode=any', () => {
    const q = parseQuery('Emma Jack', opts);
    expect(buildWhere(q).where).toHaveLength(2);
    expect(buildWhere(q, { mode: 'any' }).where).toHaveLength(1);
  });
  it('turns an age into a date range from the birthday', () => {
    const { args } = buildWhere(parseQuery('Emma age 2', opts), { birthdays: { 1: '2022-03-15' } });
    expect(args).toEqual([1, '2024-03-15', '2025-03-15']);
  });
});

describe('ageAt', () => {
  it('formats ages', () => {
    expect(ageAt('2022-03-15', '2025-05-20T10:00:00')).toBe('3 yrs 2 mo');
    expect(ageAt('2022-03-15', '2022-08-01')).toBe('4 mo');
    expect(ageAt('2022-03-15', '2022-03-20')).toBe('5 days');
    expect(ageAt('2022-03-15', '2021-01-01')).toBeNull();
  });
});
