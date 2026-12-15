// The phrase model's scoring (public/scenes.js), checked against the phrase list (public/scene-words.js).
import { describe, it, expect } from 'vitest';
import { sceneScores } from '../public/scenes.js';
import { SCENE_PHRASES, SCENE_SCALES, SCENE_VECTORS } from '../public/scene-words.js';

const vector = (i) => {
  const bytes = Buffer.from(SCENE_VECTORS, 'base64');
  return Array.from({ length: 512 }, (_, k) => new Int8Array(bytes.buffer, bytes.byteOffset)[i * 512 + k] * SCENE_SCALES[i]);
};

describe('scene phrases', () => {
  it('has 512 numbers and a scale for every phrase, and only the labels search knows', () => {
    expect(Buffer.from(SCENE_VECTORS, 'base64').length).toBe(SCENE_PHRASES.length * 512);
    expect(SCENE_SCALES.length).toBe(SCENE_PHRASES.length);
    expect([...new Set(SCENE_PHRASES.map(([l]) => l).filter(Boolean))]).toEqual(['playground', 'artwork']);
  });

  it('gives a label nearly all the chance when the photo matches one of its phrases', () => {
    const pg = SCENE_PHRASES.findIndex(([, p]) => p === 'a photo of a playground');
    const art = SCENE_PHRASES.findIndex(([, p]) => p === "a photo of a child's drawing");
    const park = SCENE_PHRASES.findIndex(([, p]) => p === 'a photo of a park bench');
    expect(sceneScores(vector(pg)).playground).toBeGreaterThan(0.9);
    expect(sceneScores(vector(art)).artwork).toBeGreaterThan(0.9);
    const s = sceneScores(vector(park));
    expect(s.playground).toBeLessThan(0.6);
    expect(s.artwork).toBeLessThan(0.1);
  });

  it('does not care how long the photo\'s numbers are', () => {
    const pg = SCENE_PHRASES.findIndex(([, p]) => p === 'a photo of a playground');
    const v = vector(pg);
    expect(sceneScores(v.map((x) => x * 7)).playground).toBeCloseTo(sceneScores(v).playground, 6);
  });
});

describe('packing a photo\'s numbers', () => {
  it('keeps the direction in 512 signed bytes', async () => {
    const { packVector, meanVector } = await import('../public/scenes.js');
    const v = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i));
    const b = Buffer.from(packVector(v), 'base64');
    expect(b.length).toBe(512);
    const q = new Int8Array(b.buffer, b.byteOffset, 512);
    let dot = 0, nq = 0, nv = 0;
    for (let i = 0; i < 512; i++) { dot += q[i] * v[i]; nq += q[i] * q[i]; nv += v[i] * v[i]; }
    expect(dot / Math.sqrt(nq * nv)).toBeGreaterThan(0.999);
    expect(Math.max(...q.map(Math.abs))).toBe(127);
    expect(meanVector([null, null])).toBe(null);
    expect(meanVector([v, null]).length).toBe(512);
  });
});
