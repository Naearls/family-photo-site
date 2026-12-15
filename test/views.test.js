import { describe, it, expect } from 'vitest';
import { layout, groupTitle } from '../public/app.js';
import { periodOf, periodsBetween, periodRange, autoPick, closeBy, daysOutside, offLabel, ageWindow, aroundBirthday, ageSpots, birthdayLabel } from '../public/growing-up.js';

const photo = (id, taken_at, extra = {}) => ({ id, taken_at, content_type: 'image/jpeg', caption: null, sent_by: 'Grandma', batch_id: null, ...extra });

describe('timeline grouping', () => {
  it('turns 3+ photos from one email in a month into one group, in place', () => {
    const photos = [
      photo('a', '2024-06-20T10:00:00'),
      photo('b', '2024-06-15T10:00:00', { batch_id: 'x', caption: 'Beach day' }),
      photo('c', '2024-06-15T09:00:00', { batch_id: 'x', caption: 'Beach day' }),
      photo('d', '2024-06-14T09:00:00'),
      photo('e', '2024-06-13T09:00:00', { batch_id: 'x', caption: 'Beach day' }),
      photo('f', '2024-05-02T09:00:00', { batch_id: 'y' }),
      photo('g', '2024-05-01T09:00:00', { batch_id: 'y' }),
    ];
    const [june, may] = layout(photos);
    expect(june.items.map((i) => i.photo?.id || i.group.photos.map((p) => p.id).join(''))).toEqual(['a', 'bce', 'd']);
    expect(may.items.map((i) => i.photo?.id)).toEqual(['f', 'g']); // only two: shown separately
  });

  it('describes a group', () => {
    const list = [1, 2, 3].map((n) => photo(String(n), '2024-06-01T00:00:00', { caption: 'Beach day' }));
    expect(groupTitle(list)).toBe('Grandma sent 3 photos: Beach day');
    expect(groupTitle(list.map((p) => ({ ...p, caption: null, sent_by: null })))).toBe('3 photos sent together');
  });
});

describe('growing-up periods', () => {
  it('works out age years from the birthday', () => {
    expect(periodOf('2022-03-13T10:00:00', 'age', '2021-03-14')).toBe('age-0');
    expect(periodOf('2022-03-14T10:00:00', 'age', '2021-03-14')).toBe('age-1');
    expect(periodOf('2021-01-01T10:00:00', 'age', '2021-03-14')).toBe(null);
    expect(periodOf('2022-03-14T10:00:00', 'month')).toBe('2022-03');
    expect(periodOf('2022-03-14T10:00:00', 'year')).toBe('2022');
  });

  it('fills gaps so missing periods show', () => {
    expect(periodsBetween('2023-11', '2024-02', 'month')).toEqual(['2023-11', '2023-12', '2024-01', '2024-02']);
    expect(periodsBetween('age-0', 'age-2', 'age')).toEqual(['age-0', 'age-1', 'age-2']);
    expect(periodsBetween('2021', '2023', 'year')).toEqual(['2021', '2022', '2023']);
  });

  it('gives the date range of a period', () => {
    expect(periodRange('age-2', '2020-02-29')).toEqual({ from: '2022-02-28', to: '2023-02-27' });
    expect(periodRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(periodRange('2024')).toEqual({ from: '2024-01-01', to: '2024-12-31' });
  });

  it('prefers a photo of the child on their own', () => {
    const list = [
      { id: 'group', taken_at: '2024-01-01T00:00:00', people_count: 3, content_type: 'image/jpeg' },
      { id: 'solo', taken_at: '2024-05-01T00:00:00', people_count: 1, content_type: 'image/jpeg' },
    ];
    expect(autoPick(list).id).toBe('solo');
  });

  it('borrows the closest photo for a spot with none of its own', () => {
    const p = (id, taken_at, people_count = 1) => ({ id, taken_at, people_count, content_type: 'image/jpeg' });
    const photos = [
      p('far', '2023-09-01T10:00:00'),       // 6 months before age 3: too far
      p('week', '2024-03-07T10:00:00', 2),    // a week before the 3rd birthday
      p('day', '2024-03-13T10:00:00', 4),     // the day before
      p('after', '2025-04-20T10:00:00'),      // a month after age 3 ends
    ];
    expect(closeBy('age-3', 'age', '2021-03-14', photos).map((x) => x.id)).toEqual(['day', 'week', 'after']);
    expect(closeBy('age-3', 'age', '2021-03-14', photos, new Set(['day']))[0]).toMatchObject({ id: 'week', off: -7 });
    expect(closeBy('2024-06', 'month', null, [p('a', '2024-05-20T00:00:00'), p('b', '2024-07-20T00:00:00')]).map((x) => x.id)).toEqual(['a']);
    expect(daysOutside('2024-06-10T08:00:00', { from: '2024-06-01', to: '2024-06-30' })).toBe(0);
  });

  it('picks each year of age from a few months around that birthday', () => {
    const p = (id, taken_at, people_count = 1) => ({ id, taken_at, people_count, content_type: 'image/jpeg' });
    expect(ageWindow(3, '2021-03-14')).toEqual({ day: '2024-03-14', from: '2023-12-13', to: '2024-06-14' });
    expect(ageWindow(0, '2021-03-14')).toMatchObject({ from: '2021-03-14', to: '2021-06-14' });
    // Photos a few days after the 3rd birthday, nothing near the 2nd.
    const photos = [
      p('born', '2021-03-20T10:00:00'),
      p('mid2', '2022-09-10T10:00:00'),        // halfway between 1 and 2: near no birthday
      p('party', '2024-03-16T10:00:00', 5),    // 2 days after, a crowd
      p('solo', '2024-03-18T10:00:00'),        // 4 days after, on their own
      p('late', '2024-08-01T10:00:00'),        // over 4 months after: too far
    ];
    const spots = ageSpots(photos, '2021-03-14');
    expect(spots.map((x) => [x.period, x.list.map((y) => y.id)])).toEqual([
      ['age-0', ['born']], ['age-1', []], ['age-2', []], ['age-3', ['solo', 'party']],
    ]);
    expect(aroundBirthday(3, '2021-03-14', photos)[0]).toMatchObject({ id: 'solo', off: 4 });
    // A crowd photo on the day still beats a solo one weeks later.
    expect(aroundBirthday(3, '2021-03-14', [p('day', '2024-03-14T10:00:00', 4), p('weeks', '2024-04-20T10:00:00')])[0].id).toBe('day');
    expect(birthdayLabel(0)).toBe('On the birthday');
    expect(birthdayLabel(-21)).toBe('3 weeks before the birthday');
  });

  it('says how far off a borrowed photo is', () => {
    expect(offLabel(-1)).toBe('1 day before');
    expect(offLabel(20)).toBe('3 weeks after');
    expect(offLabel(-75)).toBe('2 months before');
  });
});

import { splitTags, tileNames, rangeIds, petAreaAround } from '../public/review.js';

describe('review page helpers', () => {
  it('splits typed tags', () => {
    expect(splitTags('beach, Birthday #cake; ')).toEqual(['beach', 'Birthday', 'cake']);
    expect(splitTags('')).toEqual([]);
  });
  it('names people on a tile once, including face matches', () => {
    const names = new Map([[1, 'Emma'], [2, 'Jack']]);
    expect(tileNames([1], [1, 2, 9], names)).toBe('Emma, Jack');
  });
  it('picks a range either direction', () => {
    const list = ['a', 'b', 'c', 'd'].map((id) => ({ p: { id } }));
    expect(rangeIds(list, 3, 1)).toEqual(['b', 'c', 'd']);
    expect(rangeIds(list, 0, 0)).toEqual(['a']);
  });
});

import { boxAt } from '../public/face-pick.js';

describe('tapping a face', () => {
  const faces = [
    { box: { x: 0, y: 0, width: 100, height: 100 } },
    { box: { x: 40, y: 40, width: 20, height: 20 } }, // small face in front of a big one
    { box: { x: 300, y: 300, width: 50, height: 50 } },
  ];
  it('finds the box under the tap, smallest first, with a little slack', () => {
    expect(boxAt(faces, 50, 50)).toBe(1);
    expect(boxAt(faces, 10, 10)).toBe(0);
    expect(boxAt(faces, 296, 320)).toBe(2);
    expect(boxAt(faces, 200, 200)).toBe(-1);
  });
});

import { currentPart, tagSuggestions, applyTag } from '../public/tag-complete.js';

describe('tag suggestions', () => {
  const tags = ['beach', 'birthday', 'lake trip', 'grandmas house', 'summer 2024', 'first birthday'];
  it('looks at the part being typed', () => {
    expect(currentPart('beach, bir')).toBe('bir');
    expect(currentPart('#lake')).toBe('lake');
    expect(currentPart('')).toBe('');
  });
  it('suggests matching tags, starts-with first, skipping ones already typed', () => {
    expect(tagSuggestions('bir', tags)).toEqual(['birthday', 'first birthday']);
    expect(tagSuggestions('birthday, b', tags)).toEqual(['beach', 'first birthday']);
    expect(tagSuggestions('trip', tags)).toEqual(['lake trip']);
    expect(tagSuggestions('ous', tags)).toEqual(['grandmas house']);
    expect(tagSuggestions('beach, ', tags)).toEqual([]);
  });
  it('fills in the chosen tag', () => {
    expect(applyTag('beach, bir', 'birthday')).toBe('beach, birthday, ');
    expect(applyTag('bir', 'birthday')).toBe('birthday, ');
    expect(applyTag('#lak', 'lake trip')).toBe('# lake trip, ');
  });
});

describe('pet area around a face box', () => {
  it('is about three times the face, a little below it, and stays inside the photo', () => {
    expect(petAreaAround({ x: 400, y: 200, width: 100, height: 100 }, 1000, 800)).toEqual({ x: 300, y: 150, width: 300, height: 300 });
    expect(petAreaAround({ x: 0, y: 700, width: 100, height: 100 }, 1000, 800)).toEqual({ x: 0, y: 500, width: 300, height: 300 });
    expect(petAreaAround({ x: 0, y: 0, width: 500, height: 500 }, 1000, 600)).toEqual({ x: 0, y: 0, width: 600, height: 600 });
  });
});
