// "Describe it" search: type what a photo looks like ("kids on a beach at sunset") and the photos that
// look most like it are found, without anyone having tagged them.
//
// Each photo's 512 numbers come from the picture model when it's scanned (scenes.js, saved by
// src/vectors.js). Here the words typed are turned into 512 numbers by the same model's words half,
// and the photos whose numbers point the same way come first. All of it runs in this browser: the
// words half (about 35 MB, made smaller by scripts/word-model.mjs) is loaded from this site the first
// time someone searches this way, and kept by the browser after that. Nothing typed leaves the site.
import { onnxRuntime } from './scenes.js';
import { lookChance, phrasesAgainst } from './look-for.js';
import { wordSplitter, LENGTH } from './word-pieces.js';

const DIR = '/vendor/words';
const DIMS = 512;
/**
 * Photos must be at least this alike to be shown at all (the model's likeness, about 0.1 for unrelated)...
 * Measured on the demo's 226 photos: with 0.18 alone, a search for something in none of them ("ski", "wedding")
 * showed about 7 wrong photos per 1,000; 0.2 together with MIN_CHANCE shows fewer than 1.
 */
export const MIN_LIKENESS = 0.2;
/** ...and look more like the words typed than like all the everyday things in scene-words.js put together. */
export const MIN_CHANCE = 0.5;
/** And no further than this below the best match, so a search with one great match doesn't show 100 poor ones. */
export const WITHIN = 0.08;
export const MAX_RESULTS = 100;

/** The photos that match `text` best, from `photos` (Map id → Int8Array): [{ id, score }], best first. `against`: the everyday phrases it's up against. */
export function rankPhotos(textVector, photos, { against = [], minChance = MIN_CHANCE, min = MIN_LIKENESS, within = WITHIN, max = MAX_RESULTS } = {}) {
  let tn = 0;
  for (let k = 0; k < DIMS; k++) tn += textVector[k] * textVector[k];
  tn = Math.sqrt(tn) || 1;
  const phrase = { v: Array.from(textVector, (x) => x / tn), against };
  const scored = [];
  for (const [id, q] of photos) {
    let dot = 0, qn = 0;
    for (let k = 0; k < DIMS; k++) { dot += q[k] * textVector[k]; qn += q[k] * q[k]; }
    const score = dot / ((Math.sqrt(qn) || 1) * tn);
    if (score >= min && lookChance(q, phrase) >= minChance) scored.push({ id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return scored.filter((s) => s.score >= best - within).slice(0, max);
}

/** The words as the model expects them: a sentence about a photo. */
export const asPhrase = (text) => {
  const t = String(text || '').trim();
  return /^(a |an |the )?(photo|picture|video)\b/i.test(t) ? t : `a photo of ${t}`;
};

// ---- The words half of the model ----
let words = null;
function loadWords() {
  words ||= (async () => {
    const info = await (await fetch(`${DIR}/info.json`)).json();
    const [ort, pieces, ...parts] = await Promise.all([
      onnxRuntime(),
      fetch(`${DIR}/pieces.json`).then((r) => r.json()),
      ...info.parts.map((p) => fetch(`${DIR}/${p}`).then((r) => { if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.arrayBuffer(); })),
    ]);
    const bytes = new Uint8Array(info.size);
    let at = 0;
    for (const p of parts) { bytes.set(new Uint8Array(p), at); at += p.byteLength; }
    let session;
    try {
      session = await ort.InferenceSession.create(bytes.slice(), { executionProviders: ['wasm'] });
    } catch (err) {
      if (!ort.env.wasm.proxy) throw err;
      ort.env.wasm.proxy = false; // this browser can't run it in a worker (scenes.js): on the page, then
      session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    }
    return { ort, session, split: wordSplitter(pieces), info, rowFiles: new Map() };
  })();
  words.catch(() => { words = null; }); // try again next time
  return words;
}

/** The numbers for one word piece, from the file of pieces it's in (fetched once). */
async function pieceRows(w, ids) {
  const per = w.info.rowsPerFile;
  const need = [...new Set(ids.map((id) => Math.floor(id / per)))];
  await Promise.all(need.filter((f) => !w.rowFiles.has(f)).map(async (f) => {
    const buf = await (await fetch(`${DIR}/rows-${f}.bin`)).arrayBuffer();
    w.rowFiles.set(f, { scales: new Float32Array(buf, 0, per), q: new Int8Array(buf, per * 4) });
  }));
  const out = new Float32Array(ids.length * DIMS);
  ids.forEach((id, i) => {
    const { scales, q } = w.rowFiles.get(Math.floor(id / per));
    const r = id % per, s = scales[r];
    for (let k = 0; k < DIMS; k++) out[i * DIMS + k] = q[r * DIMS + k] * s;
  });
  return out;
}

/** The 512 numbers for a description. */
export async function describeVector(text) {
  const w = await loadWords();
  const ids = w.split(asPhrase(text));
  const embeds = await pieceRows(w, ids);
  const out = await w.session.run({
    input_ids: new w.ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, LENGTH]),
    token_embeds: new w.ort.Tensor('float32', embeds, [1, LENGTH, DIMS]),
  });
  return Float32Array.from(out.text_embeds.data);
}

// ---- Every photo's numbers, kept in this browser and topped up with what changed ----
const DB_NAME = 'describe-search', STORE = 'vectors';
const idb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const tx = (db, mode, fn) => new Promise((resolve, reject) => {
  const t = db.transaction(STORE, mode);
  const out = fn(t.objectStore(STORE));
  t.oncomplete = () => resolve(out?.result ?? out);
  t.onerror = () => reject(t.error);
});
const unpack = (b64) => { const bin = atob(b64); const q = new Int8Array(bin.length); for (let i = 0; i < bin.length; i++) q[i] = (bin.charCodeAt(i) << 24) >> 24; return q; };

let photoVectors = null; // { map, cursor }
let syncing = null;
/** Every scanned photo's numbers (Map id → Int8Array), fetching only what changed since last time. */
export function syncPhotoVectors() {
  syncing ||= (async () => {
    let db = null;
    try { db = await idb(); } catch { /* private browsing: kept in memory only */ }
    if (!photoVectors) {
      photoVectors = { map: new Map(), cursor: '' };
      if (db) {
        const saved = await tx(db, 'readonly', (s) => s.get('all')).catch(() => null);
        if (saved?.map) photoVectors = saved;
      }
    }
    let changed = false;
    for (let i = 0; i < 100; i++) {
      const res = await fetch(`/api/vectors?after=${encodeURIComponent(photoVectors.cursor)}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Couldn’t get the photos’ numbers');
      const page = await res.json();
      for (const [id, v] of page.rows) photoVectors.map.set(id, unpack(v));
      changed ||= page.rows.length > 0;
      photoVectors.cursor = page.cursor;
      if (!page.more) break;
    }
    if (changed && db) await tx(db, 'readwrite', (s) => s.put(photoVectors, 'all')).catch(() => {});
    return photoVectors.map;
  })().finally(() => { syncing = null; });
  return syncing;
}

/** Forgets a photo that's gone (deleted since its numbers were fetched). */
export function forgetPhotos(ids) {
  for (const id of ids) photoVectors?.map.delete(id);
}

/** Everything at once: the best-matching photo ids for a description, best first. */
export async function describeSearch(text) {
  const [vector, photos] = await Promise.all([describeVector(text), syncPhotoVectors()]);
  return rankPhotos(vector, photos, { against: phrasesAgainst(text) });
}

/** Whether the words half has already been downloaded on this device (so searching costs nothing more). */
export const describeReady = () => !!words;
