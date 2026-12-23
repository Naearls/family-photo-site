import { describe, it, expect, afterEach } from 'vitest';
import { goFirst, doneFirst, isFirst, holdOff } from '../public/calm.js';

const open = { id: 'open' }, other = { id: 'other' };
afterEach(() => { doneFirst(open); doneFirst(other); });

describe('the photo someone has open in Review', () => {
  it('goes ahead while the others wait for it', () => {
    goFirst(open);
    expect(isFirst(open)).toBe(true);
    expect(holdOff(open, 10_000)).toBe(0);
    expect(holdOff(other, 10_000)).toBeGreaterThan(0);
    expect(holdOff(null, 10_000)).toBeGreaterThan(0);
  });

  it('lets the others go on once it is done', () => {
    goFirst(open);
    doneFirst(open);
    expect(holdOff(other, 10_000)).toBe(0);
  });

  it('gives its place to the next photo opened, and finishing late takes nothing from that one', () => {
    goFirst(open);
    goFirst(other);
    doneFirst(open);
    expect(isFirst(other)).toBe(true);
    expect(holdOff(open, 10_000)).toBeGreaterThan(0);
  });
});
