import { describe, it, expect } from 'vitest';
import { useExisting, sceneTags, objectTags, holidays, dateTags, suggestTags } from '../public/autotag.js';

const chances = (pairs) => { const a = new Float32Array(1001); for (const [i, v] of Object.entries(pairs)) a[i] = v; return a; };
const photo = (taken_at, extra = {}) => ({ taken_at, taken_at_source: 'exif', date_precision: null, ...extra });

describe('suggested tags', () => {
  it('uses the family’s own spelling for a tag they already have', () => {
    expect(useExisting('beach', ['birthday', 'The Beach'])).toBe('The Beach');
    expect(useExisting('4th of july', ['fourth of july'])).toBe('fourth of july');
    expect(useExisting('balloons', ['balloon'])).toBe('balloon');
    expect(useExisting('fall', ['autumn'])).toBe('autumn');
    expect(useExisting('snow', ['beach'])).toBe('snow');
  });

  it('reads the picture: adds up the chances for a tag, and ignores weak ones', () => {
    expect(sceneTags(chances({ 979: 0.2, 978: 0.15 }))).toEqual(['beach']);
    expect(sceneTags(chances({ 979: 0.1, 608: 0.05 }))).toEqual([]);
    expect(sceneTags(null)).toEqual([]);
    expect(objectTags([{ cls: 60, score: 0.9 }, { cls: 17, score: 0.9 }, { cls: 41, score: 0.4 }])).toEqual(['cake']);
  });

  it('knows the holidays, including the moving ones', () => {
    expect(holidays(2024, 11, 28)).toEqual(['thanksgiving']);
    expect(holidays(2025, 11, 27)).toEqual(['thanksgiving']);
    expect(holidays(2024, 3, 31)).toEqual(['easter']);
    expect(holidays(2025, 4, 20)).toEqual(['easter']);
    expect(holidays(2024, 5, 12)).toEqual(["mother's day"]);
    expect(holidays(2024, 6, 16)).toEqual(["father's day"]);
    expect(holidays(2024, 12, 25)).toEqual(['christmas']);
    expect(holidays(2024, 7, 5)).toEqual([]);
  });

  it('only uses dates the photo itself knows', () => {
    expect(dateTags(photo('2024-12-25T09:00:00'))).toEqual(['christmas', 'winter']);
    expect(dateTags(photo('2024-12-25T09:00:00', { taken_at_source: 'email' }))).toEqual([]);
    expect(dateTags(photo('2024-07-15T12:00:00', { date_precision: 'month' }))).toEqual(['summer']);
    expect(dateTags(photo('2024-07-01T12:00:00', { date_precision: 'year' }))).toEqual([]);
    expect(dateTags(photo('2024-03-09T10:00:00'), [{ name: 'Emma', birthday: '2021-03-09' }])).toEqual(['birthday', 'spring']);
  });

  it('puts it together, skipping tags the photo has and repeats', () => {
    const s = suggestTags({
      chances: chances({ 979: 0.6 }), objects: [{ cls: 60, score: 0.8 }], photo: photo('2024-07-04T15:00:00'),
      existing: ['july 4th', 'beach day'], current: ['Summer'],
    });
    expect(s).toEqual(['july 4th', 'cake', 'beach day']);
  });
});
