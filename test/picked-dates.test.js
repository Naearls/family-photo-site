import { describe, it, expect } from 'vitest';
import { pickedDatesText, friendlyDate } from '../public/date-input.js';

const ph = (taken_at, taken_at_source = 'exif', date_precision = null) => ({ taken_at, taken_at_source, date_precision });

describe('dates shown for picked photos', () => {
  it('says the shared date', () => {
    expect(pickedDatesText([ph('2024-06-15T09:00:00')])).toBe('Taken June 15, 2024');
    expect(pickedDatesText([ph('2024-06-15T09:00:00'), ph('2024-06-15T18:30:00')])).toBe('All taken June 15, 2024');
  });
  it('gives the range when dates differ', () => {
    expect(pickedDatesText([ph('2024-07-01T09:00:00'), ph('2024-06-03T10:00:00')]))
      .toBe('Dates from each photo: June 3, 2024 to July 1, 2024');
  });
  it('counts photos with no date', () => {
    expect(pickedDatesText([ph('2024-06-15T09:00:00'), ph('2026-11-28T12:00:00', 'email')])).toBe('1 taken June 15, 2024 · 1 has no date yet');
    expect(pickedDatesText([ph('2026-11-28T12:00:00', 'received')])).toMatch(/no date yet/);
    expect(pickedDatesText([])).toBe('');
  });
  it('shows rough dates as typed', () => {
    expect(friendlyDate(ph('2024-06-15T12:00:00', 'manual', 'month'))).toBe('June 2024');
    expect(friendlyDate(ph('2024-07-01T12:00:00', 'manual', 'year'))).toBe('2024');
  });
});
