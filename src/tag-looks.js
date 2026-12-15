// Tag ideas learned from the family's own tagging: for each tag on at least MIN_PHOTOS photos, the
// average of those photos' numbers from the picture model (src/vectors.js). A new photo that looks much
// like a tag's average gets that tag suggested on Review (public/tag-looks.js). Worked out at most every
// three hours, from the tags and the saved numbers only.
import { Buffer } from 'node:buffer';
import { cachedRead } from './read-cache.js';

export const MIN_PHOTOS = 5;
const MAX_TAGS = 300;
const DIMS = 512;

const unpack = (b64) => { const b = Buffer.from(b64, 'base64'); return new Int8Array(b.buffer, b.byteOffset, b.length); };
const pack = (v) => {
  let max = 0;
  for (let k = 0; k < DIMS; k++) max = Math.max(max, Math.abs(v[k]));
  const out = Buffer.alloc(DIMS);
  for (let k = 0; k < DIMS; k++) out[k] = Math.round((v[k] / (max || 1)) * 127) & 255;
  return out.toString('base64');
};

/** [[tag, average numbers (base64 signed bytes), photo count]], most-used tags first. */
export async function computeTagLooks(db) {
  const { results } = await db.prepare(`SELECT t.tag, v.vec FROM tags t JOIN photo_vectors v ON v.photo_id = t.photo_id`).all();
  const sums = new Map();
  for (const { tag, vec } of results) {
    const q = unpack(vec);
    let n = 0;
    for (let k = 0; k < DIMS; k++) n += q[k] * q[k];
    n = Math.sqrt(n) || 1;
    let s = sums.get(tag);
    if (!s) sums.set(tag, (s = { v: new Float32Array(DIMS), count: 0 }));
    for (let k = 0; k < DIMS; k++) s.v[k] += q[k] / n;
    s.count++;
  }
  return [...sums].filter(([, s]) => s.count >= MIN_PHOTOS).sort((a, b) => b[1].count - a[1].count)
    .slice(0, MAX_TAGS).map(([tag, s]) => [tag, pack(s.v), s.count]);
}

export const tagLooks = (env) => cachedRead(env, 'tag-looks', 3 * 3600, () => computeTagLooks(env.DB));

export async function tagLookRoutes(request, url, env) {
  if (url.pathname !== '/api/tag-looks' || request.method !== 'GET') return null;
  return new Response(JSON.stringify({ tags: await tagLooks(env) }), { headers: { 'Content-Type': 'application/json' } });
}
