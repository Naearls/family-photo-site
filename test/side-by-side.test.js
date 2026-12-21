// Growing up > Side by side: children next to each other at the same month or year of age.
import { describe, it, expect } from 'vitest';
import { addMonths, nearestMonth, aroundMonth, sideRows, sideAgeName, sideAtName, sidePeriod } from '../public/growing-up.js';

const ph = (id, taken_at, people_count = 1) => ({ id, taken_at, people_count, content_type: 'image/jpeg', thumb_key: `thumbs/${id}.jpg` });

describe('side by side ages', () => {
  it('adds months, keeping month ends sensible', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2023-11-15', 4)).toBe('2024-03-15');
    expect(addMonths('2024-05-10', 0)).toBe('2024-05-10');
  });

  it('puts a day in the nearest month of age', () => {
    expect(nearestMonth('2024-01-10', '2024-05-10')).toBe(4);
    expect(nearestMonth('2024-01-10', '2024-05-20')).toBe(4);
    expect(nearestMonth('2024-01-10', '2024-05-28')).toBe(5);
    expect(nearestMonth('2024-01-10', '2024-04-28T09:00:00')).toBe(4);
    expect(nearestMonth('2024-01-10', '2024-01-01')).toBe(null);
  });

  it('picks photos near a month-birthday, closest and on their own first', () => {
    const list = aroundMonth(4, '2024-01-10', [ph('a', '2024-05-12T10:00:00', 3), ph('b', '2024-05-14T10:00:00'), ph('c', '2024-06-10T10:00:00'), ph('d', '2024-05-09T10:00:00')]);
    expect(list.map((p) => [p.id, p.off])).toEqual([['d', -1], ['b', 4], ['a', 2]]);
  });

  it('lines two children up by month of age, only ages someone has a photo for', () => {
    const ian = { id: 1, birthday: '2020-03-01', photos: [ph('i4', '2020-07-02T10:00:00'), ph('i6', '2020-09-01T10:00:00')] };
    const zoey = { id: 2, birthday: '2023-06-15', photos: [ph('z4', '2023-10-14T10:00:00')] };
    const rows = sideRows([ian, zoey], 'month');
    expect(rows.map((r) => [r.period, r.lists[1].map((p) => p.id), r.lists[2].map((p) => p.id)])).toEqual([
      ['agem-4', ['i4'], ['z4']],
      ['agem-6', ['i6'], []],
    ]);
  });

  it('lines children up by year of age around each birthday', () => {
    const a = { id: 1, birthday: '2018-02-01', photos: [ph('a3', '2021-02-10T10:00:00'), ph('amid', '2021-08-01T10:00:00')] };
    const b = { id: 2, birthday: '2020-07-01', photos: [ph('b3', '2023-06-20T10:00:00')] };
    const rows = sideRows([a, b], 'year');
    expect(rows.map((r) => [r.period, r.lists[1].map((p) => p.id), r.lists[2].map((p) => p.id)])).toEqual([['age-3', ['a3'], ['b3']]]);
  });

  it('names ages', () => {
    expect(sidePeriod('month', 4)).toBe('agem-4');
    expect(sidePeriod('year', 4)).toBe('age-4');
    expect(sideAgeName('agem-0')).toBe('Newborn');
    expect(sideAgeName('agem-1')).toBe('1 month');
    expect(sideAgeName('agem-18')).toBe('18 months');
    expect(sideAgeName('age-3')).toBe('Age 3');
    expect(sideAtName('agem-0')).toBe('birth');
    expect(sideAtName('agem-4')).toBe('4 months');
    expect(sideAtName('age-2')).toBe('age 2');
  });
});
