// Pet (dog and cat) recognition for the admin and review pages, and the picture models behind suggested tags. Runs in this browser, like face matching:
// a small object detector finds dogs and cats in a photo, then a general picture model turns each one into
// a list of numbers ("descriptor") that is compared with the samples chosen for each family pet.
// It goes by looks (colour, coat, shape), so two dogs that look alike will often be mixed up.
//
// Both models are copied into /vendor/pets at build time (scripts/vendor.mjs) and run on the TensorFlow
// copy that comes with face-api, so nothing is fetched from an outside site.

const FACE_API = '/vendor/face-api.esm.js'; // a variable, so test tools don't try to bundle it
const DETECTOR = '/vendor/pets/detector/model.json'; // COCO-SSD (SSDLite MobileNet v2)
const EMBEDDER = '/vendor/pets/embedder/model.json'; // MobileNet v2 1.0 224 (ImageNet)
const EMBED_NODE = 'module_apply_default/MobilenetV2/Logits/AvgPool';
const EMBED_SIZE = 224;
const DETECT_MAX = 640; // photos are shrunk to this before looking for animals (the detector works at 300px)

/** COCO class numbers (as the detector counts them, from 0) for the animals people keep as pets. */
const ANIMALS = { 16: 'cat', 17: 'dog' };
const SCENE_OUTPUT = 'module_apply_default/MobilenetV2/Logits/output';

/** How alike a dog has to look to one of a pet's samples (0–1, higher = stricter), and how much more
 * alike than to any other pet, before it is suggested. */
export const PET_MATCH = 0.65;
export const PET_MARGIN = 0.05;
export const PET_DIMS = 1280;

let tf = null;
let detector = null;
let embedder = null;
let loading = null;

/** Loads the pet models. Resolves to true if pet matching is available in this browser. */
export function loadPetModels() {
  loading ||= (async () => {
    try {
      ({ tf } = await import(/* @vite-ignore */ FACE_API));
      await tf.ready();
      [detector, embedder] = await Promise.all([tf.loadGraphModel(DETECTOR), tf.loadGraphModel(EMBEDDER)]);
      return true;
    } catch (err) {
      console.error('Pet recognition did not load', err);
      detector = embedder = null;
      return false;
    }
  })();
  return loading;
}

export const petModelsLoaded = () => !!(detector && embedder);

const sizeOf = (img) => ({ w: img.naturalWidth || img.videoWidth || img.width, h: img.naturalHeight || img.videoHeight || img.height });

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/**
 * Things the detector found in an image: { cls (COCO class number from 0), score, box } with boxes in the
 * image's natural pixel size. Overlapping finds of the same thing are merged.
 */
export async function findObjects(img, { minScore = 0.3, max = 20 } = {}) {
  if (!petModelsLoaded()) return [];
  const { w, h } = sizeOf(img);
  const scale = Math.min(1, DETECT_MAX / Math.max(w, h));
  const small = canvasOf(Math.round(w * scale), Math.round(h * scale));
  small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);

  const input = tf.tidy(() => tf.expandDims(tf.browser.fromPixels(small)));
  let out;
  try { out = await detector.executeAsync(input); } finally { input.dispose(); }
  // out[0]: scores [1, boxes, 90 classes]; out[1]: boxes [1, boxes, 1, 4] as [top, left, bottom, right] from 0 to 1.
  const [scoresT, boxesT] = out;
  const scores = await scoresT.data();
  const boxes = await boxesT.data();
  const n = scoresT.shape[1], classes = scoresT.shape[2];
  tf.dispose(out);

  const keep = [];
  for (let i = 0; i < n; i++) {
    let best = 0, cls = -1;
    for (let j = 0; j < classes; j++) if (scores[i * classes + j] > best) { best = scores[i * classes + j]; cls = j; }
    if (best >= minScore) keep.push({ i, score: best, cls });
  }
  if (!keep.length) return [];
  const boxT = tf.tensor2d(keep.flatMap(({ i }) => [boxes[i * 4], boxes[i * 4 + 1], boxes[i * 4 + 2], boxes[i * 4 + 3]]), [keep.length, 4]);
  const scoreT = tf.tensor1d(keep.map((k) => k.score));
  const idxT = await tf.image.nonMaxSuppressionAsync(boxT, scoreT, max, 0.5, minScore);
  const picked = Array.from(await idxT.data());
  tf.dispose([boxT, scoreT, idxT]);

  return picked.map((p) => keep[p]).map((k) => {
    const [top, left, bottom, right] = [0, 1, 2, 3].map((o) => Math.min(1, Math.max(0, boxes[k.i * 4 + o])));
    return { cls: k.cls, score: k.score, box: { x: left * w, y: top * h, width: (right - left) * w, height: (bottom - top) * h } };
  });
}

/**
 * Dogs and cats in an image as { box: {x, y, width, height}, descriptor: number[1280], animal, score },
 * with boxes in the image's natural pixel size. Pass `objects` from findObjects to skip looking again.
 */
export async function detectPets(img, { minScore = 0.4, objects = null } = {}) {
  if (!petModelsLoaded()) return [];
  const all = objects || await findObjects(img, { minScore });
  const found = [];
  for (const o of all) {
    if (!ANIMALS[o.cls] || o.score < minScore || o.box.width < 8 || o.box.height < 8) continue;
    found.push({ box: o.box, descriptor: await describe(img, o.box), animal: ANIMALS[o.cls], score: o.score });
  }
  return found;
}

/**
 * What the whole picture looks like, as chances (adding up to 1) for each of the 1001 ImageNet classes
 * (0 is "background"). Used for suggesting tags such as beach or snow.
 */
export async function sceneChances(img) {
  if (!petModelsLoaded()) return null;
  const { w, h } = sizeOf(img);
  const side = Math.min(w, h); // the middle square, like the model was trained on
  const c = canvasOf(EMBED_SIZE, EMBED_SIZE);
  c.getContext('2d').drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, EMBED_SIZE, EMBED_SIZE);
  const t = tf.tidy(() => {
    const x = tf.expandDims(tf.div(tf.cast(tf.browser.fromPixels(c), 'float32'), 255));
    return tf.softmax(tf.reshape(embedder.execute(x, SCENE_OUTPUT), [-1]));
  });
  const out = await t.data();
  t.dispose();
  return out;
}

/** The descriptor for the animal inside `box`: a square crop around it, also flipped, averaged and scaled to length 1. */
export async function describe(img, box) {
  const { w, h } = sizeOf(img);
  const side = Math.min(Math.max(box.width, box.height) * 1.1, w, h);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const sx = Math.min(Math.max(0, cx - side / 2), w - side), sy = Math.min(Math.max(0, cy - side / 2), h - side);
  const crop = canvasOf(EMBED_SIZE, EMBED_SIZE);
  crop.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, EMBED_SIZE, EMBED_SIZE);
  const vecT = tf.tidy(() => {
    const x = tf.div(tf.cast(tf.browser.fromPixels(crop), 'float32'), 255);
    const batch = tf.stack([x, tf.reverse(x, 1)]);
    const feats = tf.reshape(embedder.execute(batch, EMBED_NODE), [2, PET_DIMS]);
    const mean = tf.mean(feats, 0);
    return tf.div(mean, tf.add(tf.norm(mean), 1e-8));
  });
  const vec = await vecT.data();
  vecT.dispose();
  return Array.from(vec, (v) => Math.round(v * 1e4) / 1e4);
}

/** How alike two descriptors are, from 0 (nothing alike) to 1 (the same picture). */
export function similarity(a, b) {
  if (a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na * nb) || 1);
}

/**
 * The family pet a found animal most looks like, or null when none is alike enough, or when two pets
 * are about equally alike (then it's left for a person to say).
 */
export function bestPet(pets, descriptor, { taken = [] } = {}) {
  const ranked = [];
  for (const p of pets) {
    if (taken.includes(p.id)) continue;
    let best = 0;
    for (const d of p.descriptors || []) if (d.length === descriptor.length) best = Math.max(best, similarity(descriptor, d));
    if (best > 0) ranked.push({ person: p, sim: best });
  }
  ranked.sort((a, b) => b.sim - a.sim);
  const [top, next] = ranked;
  if (!top || top.sim < PET_MATCH) return null;
  if (next && top.sim - next.sim < PET_MARGIN) return null;
  return top;
}

/**
 * bestPet for every animal in one photo, with each pet on at most one animal (the most alike wins; the
 * others are left for a person to name). `taken` and `skip` work as in matchFaces (public/faces.js).
 */
export function matchPets(pets, descriptors, { taken = [], skip = [] } = {}) {
  const pairs = [];
  descriptors.forEach((d, i) => {
    const m = !skip[i] && d?.length ? bestPet(pets, d, { taken }) : null;
    if (m) pairs.push({ i, ...m });
  });
  const out = descriptors.map(() => null);
  const used = new Set();
  for (const { i, person, sim } of pairs.sort((a, b) => b.sim - a.sim)) {
    if (used.has(person.id)) continue;
    out[i] = { person, sim };
    used.add(person.id);
  }
  return out;
}
