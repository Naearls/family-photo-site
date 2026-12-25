import { describe, it, expect } from 'vitest';
import { rms, nextLevel, gainFor, TARGET, MAX_GAIN, SILENCE } from '../public/video-sound.js';

describe('turning quiet videos up', () => {
  it('measures loudness', () => {
    expect(rms([])).toBe(0);
    expect(rms([0.5, -0.5, 0.5, -0.5])).toBeCloseTo(0.5);
  });

  it('brings quiet sound up to the target, within a limit, and never turns anything down', () => {
    expect(gainFor(null)).toBe(1);
    expect(gainFor(TARGET / 4)).toBeCloseTo(4);
    expect(gainFor(SILENCE)).toBe(MAX_GAIN);
    expect(gainFor(TARGET)).toBe(1);
    expect(gainFor(0.5)).toBe(1);
  });

  it('ignores silence, and one bang does not turn the talking after it down', () => {
    expect(nextLevel(null, 0)).toBe(null);
    expect(nextLevel(0.02, 0)).toBe(0.02);
    expect(nextLevel(null, 0.01)).toBe(0.01);
    let level = nextLevel(0.02, 0.1);
    expect(gainFor(level)).toBeGreaterThan(5);
    for (let i = 0; i < 100; i++) level = nextLevel(level, 0.3); // ten seconds of loud sound
    expect(gainFor(level)).toBe(1);
  });
});
