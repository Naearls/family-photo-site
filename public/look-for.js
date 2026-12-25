// The family's own "Things to look for" (Admin, src/look-for.js), spotted in each photo by the picture
// model (scenes.js). Each one is checked on its own: its phrase against the "anything else" phrases in
// scene-words.js, leaving out any of those that share a word with it ("swimming pool" isn't up against
// "a photo of a swimming pool"). Spotted when its chance is at least LOOK_MIN. One with example photos
// (`examples`, their average) is matched by looking like them instead, which is far more reliable.
import { SCENE_PHRASES, SCENE_SCALES, SCENE_VECTORS } from './scene-words.js';

export const LOOK_MIN = 0.6;
/** With example photos (ones tagged with the word, or ticked in Admin): how alike a photo must be to their average. */
export const EXAMPLE_MIN = 0.7;
const DIMS = 512, LOGIT_SCALE = 100;
const SKIP = new Set(['a', 'an', 'the', 'of', 'photo', 'picture', 'in', 'at', 'on', 'with', 'and', 'to', 'for']);
const wordsOf = (p) => new Set(String(p).toLowerCase().replace(/['’]s\b/g, '').split(/[^\p{L}\p{N}]+/u)
  .filter((w) => w && !SKIP.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));

const b64 = (s) => (typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary'));
/** 512 signed bytes in base64 (scenes.js packVector) as numbers of length 1. */
export function unpackUnit(s) {
  const bin = b64(s), v = new Float32Array(DIMS);
  let n = 0;
  for (let k = 0; k < DIMS; k++) { v[k] = (bin.charCodeAt(k) << 24) >> 24; n += v[k] * v[k]; }
  n = Math.sqrt(n) || 1;
  for (let k = 0; k < DIMS; k++) v[k] /= n;
  return v;
}

let others = null; // the "anything else" phrases: [{ words, v }]
function otherPhrases() {
  if (others) return others;
  const bin = b64(SCENE_VECTORS);
  others = [];
  SCENE_PHRASES.forEach(([label, phrase], i) => {
    if (label) return;
    const v = new Float32Array(DIMS);
    let n = 0;
    for (let k = 0; k < DIMS; k++) { const b = bin.charCodeAt(i * DIMS + k); v[k] = (b > 127 ? b - 256 : b) * SCENE_SCALES[i]; n += v[k] * v[k]; }
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < DIMS; k++) v[k] /= n;
    others.push({ words: wordsOf(phrase), v });
  });
  return others;
}

/** The "anything else" phrases a phrase is up against: the ones that share no word with it. */
export function phrasesAgainst(text) {
  const mine = wordsOf(text);
  return otherPhrases().filter((o) => ![...o.words].some((w) => mine.has(w))).map((o) => o.v);
}

/** Prepares the list from GET /api/look-for for scoring: [{ id, label, v, against, ex }]. */
export function prepareLookFor(items = []) {
  return items.map((it) => ({
    id: it.id, label: it.label, v: unpackUnit(it.vec), against: phrasesAgainst(`${it.label} ${it.phrase}`),
    ex: it.examples ? unpackUnit(it.examples) : null,
  }));
}

const dot = (a, b) => { let s = 0; for (let k = 0; k < DIMS; k++) s += a[k] * b[k]; return s; };

/** The chance that a photo (its 512 numbers, any length) shows one prepared thing to look for. */
export function lookChance(photo, item) {
  let n = 0;
  for (let k = 0; k < DIMS; k++) n += photo[k] * photo[k];
  n = Math.sqrt(n) || 1;
  const mine = (LOGIT_SCALE * dot(photo, item.v)) / n;
  const rest = item.against.map((o) => (LOGIT_SCALE * dot(photo, o)) / n);
  const max = Math.max(mine, ...rest);
  const sum = Math.exp(mine - max) + rest.reduce((s, l) => s + Math.exp(l - max), 0);
  return Math.exp(mine - max) / sum;
}

/** How alike a photo (any length) is to a unit vector, -1 to 1. */
export function likeness(photo, unit) {
  let n = 0;
  for (let k = 0; k < DIMS; k++) n += photo[k] * photo[k];
  return dot(photo, unit) / (Math.sqrt(n) || 1);
}

/** Whether a photo shows a prepared thing: { score, spotted }. Uses the example photos when there are some. */
export function lookScore(photo, item) {
  const score = item.ex ? likeness(photo, item.ex) : lookChance(photo, item);
  return { score: Math.round(score * 1000) / 1000, spotted: score >= (item.ex ? EXAMPLE_MIN : LOOK_MIN) };
}

/** The things spotted in a photo: [{ label, kind: 'look', score }]. */
export function lookForLabels(photo, prepared = []) {
  if (!photo) return [];
  return prepared.map((it) => ({ label: it.label, kind: 'look', ...lookScore(photo, it) }))
    .filter((l) => l.spotted).map(({ label, kind, score }) => ({ label, kind, score }));
}

/**
 * The built-in scene chances (scenes.js: playground, artwork) without the ones the family has taught with
 * example photos under Things to look for: for those, the examples decide.
 */
export function untaughtScenes(scores, prepared = []) {
  if (!scores) return scores;
  const taught = new Set(prepared.filter((it) => it.ex).map((it) => it.label));
  return Object.fromEntries(Object.entries(scores).filter(([label]) => !taught.has(label)));
}

/** The average of several photos' numbers (each counted equally), or null. */
export function averageOf(list) {
  const sum = new Float32Array(DIMS);
  let count = 0;
  for (const p of list) {
    if (!p) continue;
    let n = 0;
    for (let k = 0; k < DIMS; k++) n += p[k] * p[k];
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < DIMS; k++) sum[k] += p[k] / n;
    count++;
  }
  return count ? sum : null;
}

let cached = null, cachedAt = 0;
/** The family's list, fetched at most every ten minutes, prepared for scoring. */
export async function currentLookFor() {
  if (cached && Date.now() - cachedAt < 10 * 60 * 1000) return cached;
  try {
    const res = await fetch('/api/look-for', { credentials: 'same-origin' });
    if (res.ok) { cached = prepareLookFor((await res.json()).items || []); cachedAt = Date.now(); }
  } catch { /* keep the last list */ }
  return cached || [];
}
