// Side by side "one picture with all of them": ages packed into columns so the sheet is close to a letter page.
import { describe, it, expect } from 'vitest';
import { sheetLayout } from '../public/growing-up.js';

describe('printable side by side sheet', () => {
  it('packs 6 ages of 2 kids into 3 columns, 2 rows (landscape letter)', () => {
    const L = sheetLayout(6, 2);
    expect([L.cols, L.rows]).toEqual([3, 2]);
    expect(L.width / L.height).toBeGreaterThan(1.2);
  });
  it('stays near a page shape for one kid or many ages', () => {
    for (const [ages, kids] of [[1, 1], [4, 1], [12, 2], [18, 3], [48, 2]]) {
      const L = sheetLayout(ages, kids);
      expect(L.cols * L.rows).toBeGreaterThanOrEqual(ages);
      expect(Math.max(L.width / L.height, L.height / L.width)).toBeLessThan(ages > 2 ? 2 : 3);
    }
  });
});

describe('collage sheet', () => {
  it('packs prints a little closer than the neat sheet', () => {
    expect(sheetLayout(6, 2, 'collage').blockW).toBeLessThan(sheetLayout(6, 2, 'grid').blockW);
  });
});
