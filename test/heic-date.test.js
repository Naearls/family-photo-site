import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readPhotoMeta } from '../src/ingest.js';
import { findVideoDate } from '../src/redate.js';

// The EXIF block (TIFF data) from the JPEG fixture, to wrap in a tiny HEIC file.
function tiffFromJpeg(jpeg) {
  for (let i = 2; i < jpeg.length;) {
    const len = (jpeg[i + 2] << 8) | jpeg[i + 3];
    if (jpeg[i + 1] === 0xe1 && String.fromCharCode(...jpeg.slice(i + 4, i + 8)) === 'Exif') return jpeg.slice(i + 10, i + 2 + len);
    i += 2 + len;
  }
  throw new Error('no exif');
}

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const box = (kind, body) => [...u32(8 + body.length), ...ascii(kind), ...body];

/** A minimal HEIC holding only an Exif item. `brands` sets how long the first ("ftyp") box is. */
function tinyHeic(tiff, brands) {
  const ftyp = box('ftyp', [...ascii('heic'), 0, 0, 0, 0, ...brands.flatMap(ascii)]);
  const infe = box('infe', [2, 0, 0, 0, ...u16(1), ...u16(0), ...ascii('Exif'), 0]);
  const iinf = box('iinf', [0, 0, 0, 0, ...u16(1), ...infe]);
  const hdlr = box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0, ...ascii('pict'), ...new Array(12).fill(0), 0]);
  const exifData = [...u32(0), ...tiff];
  const ilocFor = (offset) => box('iloc', [0, 0, 0, 0, 0x44, 0x00, ...u16(1), ...u16(1), ...u16(0), ...u16(1), ...u32(offset), ...u32(exifData.length)]);
  const metaFor = (offset) => box('meta', [0, 0, 0, 0, ...hdlr, ...ilocFor(offset), ...iinf]);
  const offset = ftyp.length + metaFor(0).length + 8; // the Exif data sits right after the mdat header
  return new Uint8Array([...ftyp, ...metaFor(offset), ...box('mdat', exifData)]);
}

describe('photo dates from iPhone (HEIC) files', () => {
  const tiff = tiffFromJpeg(new Uint8Array(readFileSync(new URL('./fixtures/with-exif.jpg', import.meta.url))));

  it('reads an older iPhone layout', async () => {
    const meta = await readPhotoMeta(tinyHeic(tiff, ['mif1', 'heic']));
    expect(meta.takenAt).toBe('2025-07-04T18:32:10');
    expect(meta.lat).toBeCloseTo(40.446111);
  });

  it('reads newer iPhones that list more formats at the start of the file', async () => {
    const brands = ['mif1', 'MiHE', 'MiPr', 'miaf', 'MiHB', 'heic', 'MiHA', 'heix', 'tmap'];
    const file = tinyHeic(tiff, brands);
    expect(file[3]).toBeGreaterThan(50); // the first box is longer than the old limit
    const meta = await readPhotoMeta(file);
    expect(meta.takenAt).toBe('2025-07-04T18:32:10');
  });
});

describe('video dates from a piece of the file', () => {
  it('finds the recording date inside a chunk that starts mid-file', () => {
    const secs = Date.UTC(2024, 5, 15, 12, 0, 0) / 1000 + 2082844800;
    const mvhd = box('mvhd', [0, 0, 0, 0, ...u32(secs), ...u32(secs), ...new Array(80).fill(0)]);
    const chunk = new Uint8Array([1, 2, 3, ...box('trak', []), ...mvhd, 9, 9]);
    expect(findVideoDate(chunk)?.toISOString()).toBe('2024-06-15T12:00:00.000Z');
    expect(findVideoDate(new Uint8Array(100))).toBe(null);
  });
});
