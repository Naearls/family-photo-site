// "Describe it" search: the parts that run without a browser (public/describe-search.js, looks-like.js,
// word-pieces.js) and the build step that makes the words model smaller (scripts/word-model.mjs).
import { describe, it, expect } from 'vitest';
import { rankPhotos, asPhrase } from '../public/describe-search.js';
import { describedPart } from '../public/looks-like.js';
import { wordSplitter, START, END, LENGTH } from '../public/word-pieces.js';
import { halfToFloat } from '../scripts/word-model.mjs';

const unit = (i) => Float32Array.from({ length: 512 }, (_, k) => (k === i ? 1 : 0));
const photo = (parts) => { const q = new Int8Array(512); for (const [i, v] of parts) q[i] = v; return q; };

describe('ranking photos by a description', () => {
  it('puts the most alike first, and leaves out poor matches', () => {
    const photos = new Map([
      ['beach', photo([[0, 127], [1, 20]])], // very alike
      ['lake', photo([[0, 60], [1, 100]])], // somewhat
      ['kitchen', photo([[2, 127]])], // not at all
    ]);
    const r = rankPhotos(unit(0), photos);
    expect(r.map((x) => x.id)).toEqual(['beach']); // the lake is too far below the best
    expect(rankPhotos(unit(0), photos, { within: 1 }).map((x) => x.id)).toEqual(['beach', 'lake']);
    expect(rankPhotos(unit(3), photos)).toEqual([]);
  });
  it('leaves out photos that look more like some everyday thing than like the words', () => {
    const photos = new Map([
      ['wedding', photo([[0, 100], [1, 20]])],
      ['costume party', photo([[0, 60], [1, 100]])], // alike enough, but much more like a party
    ]);
    const all = { within: 1 };
    expect(rankPhotos(unit(0), photos, all)).toHaveLength(2);
    expect(rankPhotos(unit(0), photos, { ...all, against: [unit(1)] }).map((x) => x.id)).toEqual(['wedding']);
  });
  it('makes a sentence about a photo', () => {
    expect(asPhrase('kids on a beach')).toBe('a photo of kids on a beach');
    expect(asPhrase('a photo of a dog')).toBe('a photo of a dog');
  });
});

describe('the part of a search that describes the photo', () => {
  it('leaves out people, dates and ages', () => {
    expect(describedPart('Emma beach sunset 2024', { people: ['Emma Smith'], ranges: [{}] })).toBe('beach sunset');
    expect(describedPart('kids playing in the snow', {})).toBe('kids playing in the snow');
    expect(describedPart('june to august 2024', { ranges: [{}] })).toBe('');
    expect(describedPart('Jack age 3 swimming', { ages: [{ name: 'Jack', age: 3 }] })).toBe('swimming');
    expect(describedPart('Emma', { people: ['Emma'] })).toBe('');
    expect(describedPart('on this day', { monthDays: ['12-14'] })).toBe('');
    expect(describedPart('#playground', {})).toBe('playground');
  });
});

describe('splitting words into pieces', () => {
  it('joins letters in the order of the merge list, and pads to 77', () => {
    const vocab = { 'c</w>': 1, a: 2, t: 3, 'at</w>': 4, 'cat</w>': 5, 'c': 6, 't</w>': 7, 'd': 8, 'o': 9, 'g</w>': 10, 'og</w>': 11 };
    const split = wordSplitter({ vocab, merges: ['t </w>', 'a t</w>', 'c at</w>', 'o g</w>'] });
    const ids = split('Cat  DOG');
    expect(ids.length).toBe(LENGTH);
    expect(ids.slice(0, 5)).toEqual([START, 5, 8, 11, END]);
    expect(ids[5]).toBe(0);
  });
  it('reads half-size numbers', () => {
    expect(halfToFloat(0x3c00)).toBe(1);
    expect(halfToFloat(0xc000)).toBe(-2);
    expect(halfToFloat(0x3555)).toBeCloseTo(0.33325, 4);
    expect(halfToFloat(0)).toBe(0);
  });
});
