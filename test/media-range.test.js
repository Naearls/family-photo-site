import { describe, it, expect } from 'vitest';
import { media } from '../src/index.js';

// A stand-in for the R2 bucket that understands { range: { offset, length } | { suffix } }.
const bytes = new Uint8Array(1000).map((_, i) => i % 256);
const env = {
  PHOTOS: {
    async get(key, opts) {
      if (key !== 'originals/2024/v.mp4') return null;
      const r = opts?.range;
      if (r && 'offset' in r && r.offset >= bytes.length) throw new Error('InvalidRange');
      const start = r ? ('suffix' in r ? bytes.length - r.suffix : r.offset) : 0;
      const end = r?.length ? start + r.length : bytes.length;
      return { size: bytes.length, body: bytes.slice(start, end), httpEtag: '"e"', writeHttpMetadata: (h) => h.set('Content-Type', 'video/mp4') };
    },
    async head() { return { size: bytes.length }; },
  },
};
const get = (range) => media('originals/2024/v.mp4', env, new Request('https://x/media/originals/2024/v.mp4', { headers: range ? { Range: range } : {} }));

describe('media ranges (needed to jump around in videos)', () => {
  it('serves the whole file without a range', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect((await res.arrayBuffer()).byteLength).toBe(1000);
  });
  it('serves part of a file', async () => {
    const res = await get('bytes=100-199');
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 100-199/1000');
    expect(new Uint8Array(await res.arrayBuffer())[0]).toBe(100);
    expect((await get('bytes=900-')).headers.get('Content-Range')).toBe('bytes 900-999/1000');
    expect((await get('bytes=-50')).headers.get('Content-Range')).toBe('bytes 950-999/1000');
  });
  it('says when a range is past the end', async () => {
    const res = await get('bytes=5000-');
    expect(res.status).toBe(416);
    expect(res.headers.get('Content-Range')).toBe('bytes */1000');
  });
});
