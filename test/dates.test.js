import { describe, it, expect } from 'vitest';
import { parseDateInput, roughDateLabel } from '../public/date-input.js';
import { dateStatements } from '../src/dates.js';
import { readVideoDate } from '../src/ingest.js';
import { confirmationText } from '../src/reply.js';
import { dateBoxValue } from '../public/date-input.js';

describe('typed dates', () => {
  it('understands a day, a month or a year', () => {
    expect(parseDateInput('6/15/2024')).toMatchObject({ takenAt: '2024-06-15T12:00:00', precision: 'day', label: 'June 15, 2024' });
    expect(parseDateInput('2024-06-15')).toMatchObject({ precision: 'day', hasTime: false });
    expect(parseDateInput('2024-06-15T08:30')).toMatchObject({ takenAt: '2024-06-15T08:30:00', hasTime: true });
    expect(parseDateInput('June 15th, 2024')).toMatchObject({ takenAt: '2024-06-15T12:00:00' });
    expect(parseDateInput('15 June 2024')).toMatchObject({ takenAt: '2024-06-15T12:00:00' });
    expect(parseDateInput('June 2024')).toMatchObject({ takenAt: '2024-06-15T12:00:00', precision: 'month', label: 'June 2024' });
    expect(parseDateInput('jun 2024')).toMatchObject({ precision: 'month' });
    expect(parseDateInput('6/2024')).toMatchObject({ precision: 'month' });
    expect(parseDateInput('2024-06')).toMatchObject({ precision: 'month' });
    expect(parseDateInput('1998')).toMatchObject({ takenAt: '1998-07-01T12:00:00', precision: 'year', label: '1998' });
    expect(parseDateInput('6/15/98')).toMatchObject({ takenAt: '2098-06-15T12:00:00' }); // two-digit years are 20xx
  });

  it('rejects things that are not dates', () => {
    for (const bad of ['', 'yesterday', '2/30/2024', '13/2024', '12', 'June', '99999']) expect(parseDateInput(bad)).toBe(null);
  });

  it('shows rough dates as a month or year', () => {
    expect(roughDateLabel('2024-06-15T12:00:00', 'month')).toBe('June 2024');
    expect(roughDateLabel('2024-07-01T12:00:00', 'year')).toBe('2024');
    expect(roughDateLabel('2024-07-01T12:00:00', null)).toBe(null);
  });

  it('fills the review date box only when the date is known', () => {
    expect(dateBoxValue({ taken_at: '2024-06-15T09:00:00', taken_at_source: 'exif' })).toBe('2024-06-15');
    expect(dateBoxValue({ taken_at: '2024-06-15T12:00:00', taken_at_source: 'manual', date_precision: 'month' })).toBe('June 2024');
    expect(dateBoxValue({ taken_at: '2024-06-15T09:00:00', taken_at_source: 'email' })).toBe('');
  });
});

describe('setting dates', () => {
  const db = { prepare: (sql) => ({ bind: (...a) => ({ sql, a }) }) };
  it('keeps the time of day when only the day changes', () => {
    const [s] = dateStatements(db, ['p1'], parseDateInput('6/15/2024'));
    expect(s.sql).toContain('substr(taken_at, 11)');
    expect(s.a).toEqual(['2024-06-15', 'p1']);
  });
  it('stores how exact a month or year is, and can limit to undated photos', () => {
    const [s] = dateStatements(db, ['p1'], parseDateInput('June 2024'), { onlyUndated: true });
    expect(s.a).toEqual(['2024-06-15T12:00:00', 'month', 'p1']);
    expect(s.sql).toContain("taken_at_source IN ('email', 'file', 'received')");
  });
});

describe('video dates', () => {
  const box = (type, body) => {
    const out = new Uint8Array(8 + body.length);
    new DataView(out.buffer).setUint32(0, out.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(body, 8);
    return out;
  };
  it('reads the recording date from an MP4/MOV file', () => {
    const mvhdBody = new Uint8Array(100);
    const secs = Date.UTC(2024, 5, 15, 18, 30) / 1000 + 2082844800;
    new DataView(mvhdBody.buffer).setUint32(4, secs);
    const file = new Uint8Array([...box('ftyp', new Uint8Array(8)), ...box('moov', box('mvhd', mvhdBody))]);
    expect(readVideoDate(file).toISOString()).toBe('2024-06-15T18:30:00.000Z');
  });
  it('gives up on files without one', () => {
    expect(readVideoDate(new Uint8Array(50))).toBe(null);
    expect(readVideoDate(box('moov', box('mvhd', new Uint8Array(100))))).toBe(null); // zero date
  });
});

describe('confirmation email', () => {
  it('mentions photos that had no date', () => {
    const text = confirmationText({ saved: [{ taken_at_source: 'exif' }, { taken_at_source: 'email' }], duplicates: [], tags: [], people: [], videos: 0 }, 'https://x');
    expect(text).toContain('1 photo didn’t include the date it was taken');
  });
});
