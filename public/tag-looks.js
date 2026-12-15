// Tag ideas on Review from the family's own tagging (src/tag-looks.js): a photo that looks much like the
// photos already tagged #beach gets "beach" suggested. Works on any device: only the averages are
// fetched (kept an hour), and each photo's numbers come from its scan (scenes.js).
import { unpackUnit } from './look-for.js';

/** How alike a photo must be to a tag's average (0–1) for the tag to be suggested, and the most suggested. */
export const TAG_LOOK_MIN = 0.7;
export const MAX_TAG_LOOKS = 3;

/** Tags whose photos this one looks like: [tag], closest first. `looks` is [[tag, unit vector]]. */
export function tagsThatFit(photo, looks = [], min = TAG_LOOK_MIN) {
  if (!photo) return [];
  let n = 0;
  for (let k = 0; k < 512; k++) n += photo[k] * photo[k];
  n = Math.sqrt(n) || 1;
  return looks.map(([tag, v]) => { let d = 0; for (let k = 0; k < 512; k++) d += photo[k] * v[k]; return [tag, d / n]; })
    .filter(([, s]) => s >= min).sort((a, b) => b[1] - a[1]).slice(0, MAX_TAG_LOOKS).map(([t]) => t);
}

let cached = null, at = 0;
export async function currentTagLooks() {
  if (cached && Date.now() - at < 3600 * 1000) return cached;
  try {
    const res = await fetch('/api/tag-looks', { credentials: 'same-origin' });
    if (res.ok) { cached = (await res.json()).tags.map(([tag, vec]) => [tag, unpackUnit(vec)]); at = Date.now(); }
  } catch { /* keep the last ones */ }
  return cached || [];
}
