import { describe, it, expect } from 'vitest';
import { clampView, zoomAround, MAX_ZOOM } from '../public/photo-zoom.js';

const fit = { w: 400, h: 300 }, box = { w: 400, h: 800 };

describe('full-screen photo zoom', () => {
  it('keeps the photo in the middle at full size', () => {
    expect(clampView({ scale: 1, x: 50, y: -80 }, fit, box)).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('never zooms out past full size or in past the limit', () => {
    expect(clampView({ scale: 0.3, x: 0, y: 0 }, fit, box).scale).toBe(1);
    expect(zoomAround({ scale: 5, x: 0, y: 0 }, 10, 0, 0, fit, box).scale).toBe(MAX_ZOOM);
  });

  it('keeps the point under the fingers in place while zooming', () => {
    const v = zoomAround({ scale: 1, x: 0, y: 0 }, 2, 100, 0, fit, box);
    expect(v.scale).toBe(2);
    expect(v.x).toBe(-100); // the spot 100px right of the middle stays at 100px
    expect(v.y).toBe(0); // 600px tall photo still fits in an 800px screen: stays centred
  });

  it("can't drag the photo past its own edges", () => {
    const v = clampView({ scale: 2, x: 999, y: 999 }, fit, box);
    expect(v.x).toBe(200); // 800 wide on a 400 screen: 200px each way
    expect(v.y).toBe(0);
  });
});
