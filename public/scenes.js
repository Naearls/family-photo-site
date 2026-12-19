// A second picture model for "spotted" labels: Apple's MobileCLIP-S0, which compares a photo with
// phrases ("a photo of a playground", "a photo of a child's drawing") rather than picking from a fixed
// list of 1,000 objects. It finds the things the older model has no word for, such as playgrounds and
// kids' artwork. The phrases are in scripts/scene-words.py, already turned into numbers (scene-words.js).
//
// Like the other models it runs in this browser only: the model file (about 23 MB) and the ONNX Runtime
// library that runs it are copied onto this site at build time (scripts/vendor.mjs, /vendor/scenes and
// /vendor/ort), so photos never leave the site and no outside site is contacted. Browsers keep both
// files cached after the first time.
import { SCENE_PHRASES, SCENE_SCALES, SCENE_VECTORS } from './scene-words.js';

const ORT = '/vendor/ort/ort.wasm.min.mjs'; // a variable, so test tools don't try to bundle it
const MODEL = '/vendor/scenes/mobileclip_s0.onnx';
const SIZE = 256; // the model looks at a 256 x 256 square from the middle of the photo
const DIMS = 512;
/** CLIP's usual sharpness for turning likenesses into chances. */
const LOGIT_SCALE = 100;

let ort = null;
let session = null;
let loading = null;

/** The phrase numbers, unpacked once: one Float32Array of 512 per phrase. */
let vectors = null;
function phraseVectors() {
  if (vectors) return vectors;
  const bin = typeof atob === 'function' ? atob(SCENE_VECTORS) : Buffer.from(SCENE_VECTORS, 'base64').toString('binary');
  vectors = SCENE_PHRASES.map((_, i) => {
    const v = new Float32Array(DIMS);
    for (let k = 0; k < DIMS; k++) {
      const b = bin.charCodeAt(i * DIMS + k);
      v[k] = (b > 127 ? b - 256 : b) * SCENE_SCALES[i];
    }
    return v;
  });
  return vectors;
}

/**
 * How likely each label is, from the photo's 512 numbers (`embedding`, from the model): the chances of
 * all of a label's phrases added up, against every phrase (including the "anything else" ones).
 * Returns { playground: 0.93, artwork: 0.01 }.
 */
export function sceneScores(embedding) {
  const vs = phraseVectors();
  let norm = 0;
  for (let k = 0; k < DIMS; k++) norm += embedding[k] * embedding[k];
  norm = Math.sqrt(norm) || 1;
  const logits = vs.map((v) => {
    let dot = 0;
    for (let k = 0; k < DIMS; k++) dot += v[k] * embedding[k];
    return (LOGIT_SCALE * dot) / norm;
  });
  const max = Math.max(...logits);
  const exp = logits.map((l) => Math.exp(l - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  const out = {};
  SCENE_PHRASES.forEach(([label], i) => { if (label) out[label] = (out[label] || 0) + exp[i] / sum; });
  return out;
}

let ortLoading = null;
/** ONNX Runtime (from /vendor/ort), shared with describe-search.js. */
export function onnxRuntime() {
  ortLoading ||= (async () => {
    const mod = await import(/* @vite-ignore */ ORT);
    mod.env.wasm.wasmPaths = `${location.origin}/vendor/ort/`;
    mod.env.wasm.numThreads = 1; // several threads need special page headers this site doesn't send
    // The model runs in a worker of its own, so a photo being looked at (about half a second each) doesn't
    // hold up the page while someone is adding tags. Turned off again below if a browser can't do that.
    mod.env.wasm.proxy = typeof Worker === 'function';
    return mod;
  })();
  return ortLoading;
}

/** Loads the model. Resolves to true if it can be used in this browser. */
export function loadSceneModel() {
  loading ||= (async () => {
    try {
      ort = await onnxRuntime();
      try {
        session = await ort.InferenceSession.create(MODEL, { executionProviders: ['wasm'] });
      } catch (err) {
        if (!ort.env.wasm.proxy) throw err;
        console.warn('The scene model could not run in a worker; running it on the page instead', err);
        ort.env.wasm.proxy = false;
        session = await ort.InferenceSession.create(MODEL, { executionProviders: ['wasm'] });
      }
      return true;
    } catch (err) {
      console.error('The scene model did not load', err);
      session = null;
      return false;
    }
  })();
  return loading;
}

/** The model's input: the middle square of the picture at 256 x 256, as numbers from 0 to 1, red then green then blue. */
function pixels(img) {
  const w = img.naturalWidth || img.videoWidth || img.width, h = img.naturalHeight || img.videoHeight || img.height;
  const scale = SIZE / Math.min(w, h);
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (SIZE - w * scale) / 2, (SIZE - h * scale) / 2, w * scale, h * scale);
  const d = ctx.getImageData(0, 0, SIZE, SIZE).data;
  c.width = c.height = 0;
  const n = SIZE * SIZE, f = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    f[i] = d[i * 4] / 255;
    f[i + n] = d[i * 4 + 1] / 255;
    f[i + 2 * n] = d[i * 4 + 2] / 255;
  }
  return f;
}

/**
 * A picture's 512 numbers as 512 signed bytes (largest one = ±127), in base64: how they're saved for
 * "describe it" search (src/vectors.js). Only the direction matters, so the scale isn't kept.
 */
export function packVector(v) {
  let max = 0;
  for (let k = 0; k < DIMS; k++) max = Math.max(max, Math.abs(v[k]));
  const bytes = new Uint8Array(DIMS);
  for (let k = 0; k < DIMS; k++) bytes[k] = Math.round((v[k] / (max || 1)) * 127) & 255;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
}

/** The average direction of several pictures' numbers (a video's frames), or null. */
export function meanVector(list) {
  const got = list.filter(Boolean);
  if (!got.length) return null;
  const out = new Float32Array(DIMS);
  for (const v of got) {
    let n = 0;
    for (let k = 0; k < DIMS; k++) n += v[k] * v[k];
    n = Math.sqrt(n) || 1;
    for (let k = 0; k < DIMS; k++) out[k] += v[k] / n;
  }
  return out;
}

let queue = Promise.resolve(); // one picture at a time: the model can't run two at once
/**
 * Looks at an image, video frame or canvas: { scores: { playground: 0.93, … }, vector: its 512 numbers },
 * or null if the model isn't loaded.
 */
export function lookAt(img) {
  const run = queue.then(async () => {
    if (!session) return null;
    const input = new ort.Tensor('float32', pixels(img), [1, 3, SIZE, SIZE]);
    const out = await session.run({ pixel_values: input });
    try {
      const vector = Float32Array.from(out.image_embeds.data);
      return { scores: sceneScores(vector), vector };
    } finally { input.dispose?.(); out.image_embeds.dispose?.(); }
  });
  queue = run.catch(() => {});
  return run;
}
