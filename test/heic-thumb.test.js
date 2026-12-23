import { describe, it, expect } from 'vitest';
import { smallPictureFirst } from '../public/heic-thumb.js';

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const box = (kind, body) => [...u32(8 + body.length), ...ascii(kind), ...body];

/** The index of a HEIC whose main picture is 49. `refs` are [kind, from, [to...]]; `wide` uses 32-bit numbers. */
function heic(refs, { wide = false } = {}) {
  const n = wide ? u32 : u16, version = [wide ? 1 : 0, 0, 0, 0];
  const pitm = box('pitm', [...version, ...n(49)]);
  const iref = box('iref', [...version, ...refs.flatMap(([kind, from, to]) => box(kind, [...n(from), ...u16(to.length), ...to.flatMap(n)]))]);
  return new Uint8Array([...box('ftyp', ascii('heic')), ...box('meta', [0, 0, 0, 0, ...pitm, ...iref]), ...box('mdat', [1, 2, 3])]).buffer;
}

describe('the small picture inside an iPhone photo', () => {
  for (const wide of [false, true]) {
    it(`becomes the main one in a copy of the file (${wide ? 32 : 16}-bit numbers)`, () => {
      const file = heic([['dimg', 49, [1, 2, 3]], ['thmb', 50, [49]], ['cdsc', 51, [49]]], { wide });
      const before = new Uint8Array(file.slice(0));
      const out = new Uint8Array(smallPictureFirst(file));
      const want = new TextDecoder('latin1').decode(heic([['dimg', 49, [1, 2, 3]], ['cdsc', 50, [49]], ['cdsc', 51, [49]]], { wide }));
      const at = want.indexOf('pitm') + 8 + (wide ? 3 : 1);
      expect(new TextDecoder('latin1').decode(out)).toBe(`${want.slice(0, at)}\x32${want.slice(at + 1)}`);
      expect(new Uint8Array(file)).toEqual(before); // the photo itself isn't touched
    });
  }

  it('is null when there is none for the main picture, or the file is not a HEIC', () => {
    expect(smallPictureFirst(heic([['dimg', 49, [1, 2]]]))).toBe(null);
    expect(smallPictureFirst(heic([['thmb', 50, [7]]]))).toBe(null);
    expect(smallPictureFirst(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).buffer)).toBe(null);
    expect(smallPictureFirst(heic([['thmb', 50, [49]]]).slice(0, 50))).toBe(null);
    expect(smallPictureFirst(new ArrayBuffer(0))).toBe(null);
  });
});
