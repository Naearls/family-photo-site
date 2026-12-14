import { describe, it, expect } from 'vitest';
import { boxFrom, bigEnough, sameness } from '../public/box-draw.js';

describe('drawing a box by hand', () => {
  it('makes a box from two corners dragged either way, kept inside the photo', () => {
    expect(boxFrom({ x: 50, y: 80 }, { x: 10, y: 20 }, 100, 100)).toEqual({ x: 10, y: 20, width: 40, height: 60 });
    expect(boxFrom({ x: -5, y: 90 }, { x: 30, y: 140 }, 100, 100)).toEqual({ x: 0, y: 90, width: 30, height: 10 });
  });

  it('treats a tiny drag as a tap, not a box', () => {
    expect(bigEnough({ width: 5, height: 50 }, 400, 300)).toBe(false);
    expect(bigEnough({ width: 60, height: 60 }, 4000, 3000)).toBe(false); // under 2% of a big photo
    expect(bigEnough({ width: 100, height: 90 }, 4000, 3000)).toBe(true);
  });

  it('knows when a drawn box is much the same as one already there', () => {
    const a = { x: 0, y: 0, width: 100, height: 100 };
    expect(sameness(a, a)).toBe(1);
    expect(sameness(a, { x: 10, y: 10, width: 100, height: 100 })).toBeGreaterThan(0.6);
    expect(sameness(a, { x: 20, y: 20, width: 30, height: 30 })).toBeLessThan(0.6); // a face inside a whole dog
    expect(sameness(a, { x: 200, y: 0, width: 10, height: 10 })).toBe(0);
  });
});
