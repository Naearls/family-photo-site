// "Spotted" labels: what a browser saw in a photo (a dog, a cake, the beach, words on a sign), saved so
// search finds the photo without anyone tagging it. They show greyed out on the photo; one tap makes one a
// real tag or takes it off. This file is the plain logic (also used by the server and tests); the scanning
// itself is in label-scan.js.
import { IMAGENET_NAMES } from './label-names.js';
import { SCENES, objectTags } from './autotag.js';

/** Raise this when the models or rules below change, so every photo is looked at again. */
export const LABELS_VERSION = 4; // 2: stricter food, animal and video rules; 3: playgrounds and artwork (scenes.js); 4: saves each photo's numbers for "describe it" search

/** How sure the picture model must be of one thing (0–1) before it becomes a label. */
export const CLASS_MIN = 0.6;
/** Same, for a family of things added up (all dog breeds together = "dog"). */
export const GROUP_MIN = 0.65;
/** Same, for the scene list used by suggested tags (beach = seashore + sandbar, and so on). */
export const SCENE_MIN = 0.4;
/** How sure the phrase model (scenes.js: playground, artwork) must be. */
export const PHRASE_MIN = 0.6;
/** How sure the object detector must be. */
export const OBJECT_MIN = 0.7;
/**
 * Food and animals get a much higher bar: the models call bright patterns (bibs, puzzles, blankets) a
 * pizza, cake or sandwich, and a small child in grass a dog. Real ones are usually seen far more surely.
 */
export const STRICT_MIN = 0.85;
export const STRICT = new Set(['pizza', 'cake', 'sandwich', 'hot dog', 'donut', 'ice cream', 'burrito', 'cheeseburger',
  'bagel', 'pretzel', 'bread', 'trifle', 'potpie', 'meat loaf', 'carbonara', 'guacamole', 'dog', 'cat', 'bird', 'horse',
  'sheep', 'cow', 'bear', 'teddy bear']);
/** In a video, a thing must be seen in at least this many of the frames looked at (when 2 or more were). */
export const VIDEO_MIN_FRAMES = 2;
/** Words read in a photo: how sure the reader must be (0–100). */
export const WORD_MIN = 80;
/** Seconds between the video frames that are looked at, and the most frames per video. */
export const VIDEO_STEP = 5;
export const VIDEO_MAX_FRAMES = 24;

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
/** Families of ImageNet classes (numbered from 0) that also give one general label. */
const GROUPS = {
  dog: range(151, 268), cat: range(281, 285), 'big cat': range(286, 293), bear: range(294, 297),
  bird: [...range(7, 24), ...range(80, 100), ...range(127, 146)], fish: [...range(0, 6), ...range(389, 397)],
  frog: range(30, 32), turtle: range(33, 37), lizard: range(38, 48), snake: range(52, 68), spider: range(72, 77),
  crab: [...range(118, 121), 125], insect: range(300, 320), butterfly: range(321, 326), rabbit: range(330, 332),
  monkey: range(365, 384), whale: [147, 148], wolf: range(269, 272), fox: range(277, 280),
  'sea shell': [112, 117], car: [436, 468, 511, 609, 627, 656, 661, 751, 817], truck: [555, 569, 675, 717, 864, 867],
  boat: [472, 484, 510, 554, 576, 625, 628, 693, 780, 814, 871, 914], train: [466, 547, 565, 705, 820, 829],
  bike: [444, 671, 870, 880], guitar: [402, 546], piano: [579, 881], drum: [541, 822], flower: [985, 986],
  mushroom: [947, ...range(991, 997)], squash: range(939, 942), fruit: [948, 949, 950, 951, 952, 953, 954, 955, 956, 957],
  hat: [515, 808, 452], shoes: [502, 514, 630, 770, 774], bread: [930, 931, 932],
};
const COCO_NAMES = {
  1: 'bike', 2: 'car', 3: 'motorcycle', 4: 'airplane', 5: 'bus', 6: 'train', 7: 'truck', 8: 'boat', 9: 'traffic light',
  10: 'fire hydrant', 12: 'stop sign', 14: 'bench', 15: 'bird', 16: 'cat', 17: 'dog', 18: 'horse', 19: 'sheep', 20: 'cow',
  21: 'elephant', 22: 'bear', 23: 'zebra', 24: 'giraffe', 26: 'backpack', 27: 'umbrella', 30: 'handbag', 32: 'suitcase',
  33: 'frisbee', 34: 'skis', 35: 'snowboard', 36: 'ball', 37: 'kite', 38: 'baseball bat', 39: 'baseball glove',
  40: 'skateboard', 41: 'surfboard', 42: 'tennis racket', 43: 'bottle', 45: 'wine glass', 46: 'cup', 50: 'bowl',
  51: 'banana', 52: 'apple', 53: 'sandwich', 54: 'orange', 55: 'broccoli', 56: 'carrot', 57: 'hot dog', 58: 'pizza',
  59: 'donut', 60: 'cake', 61: 'chair', 62: 'couch', 63: 'plant', 64: 'bed', 66: 'table', 71: 'tv', 72: 'laptop',
  76: 'phone', 77: 'microwave', 78: 'oven', 80: 'sink', 81: 'refrigerator', 83: 'book', 84: 'clock', 85: 'vase',
  87: 'teddy bear', 89: 'toothbrush',
};

const clean = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}' ()&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

/** Keeps the highest score for each label. */
function merge(into, label, score, kind = 'thing') {
  label = clean(label);
  if (!label) return;
  const had = into.get(label);
  if (!had || had.score < score) into.set(label, { label, kind, score: Math.round(score * 1000) / 1000 });
}

/**
 * Labels for what the models saw. `frames` is one entry per picture looked at (one for a photo, several
 * for a video): { chances (1001 numbers from pets.js sceneChances, or null), objects (from findObjects),
 * scenes (label chances from scenes.js sceneLabelChances, or null) }.
 */
export function thingLabels(frames = []) {
  const out = new Map();
  const seenIn = new Map(); // label -> number of frames it was seen in
  for (const { chances, objects = [], scenes = null } of frames) {
    const here = new Map();
    if (chances) {
      for (let i = 0; i < IMAGENET_NAMES.length; i++) {
        const p = chances[i + 1] || 0; // the model's class 0 is "background"
        if (p >= CLASS_MIN && IMAGENET_NAMES[i]) merge(here, IMAGENET_NAMES[i], p);
      }
      for (const [label, ids] of Object.entries(GROUPS)) {
        const p = ids.reduce((s, i) => s + (IMAGENET_NAMES[i] !== null ? chances[i + 1] || 0 : 0), 0);
        if (p >= GROUP_MIN) merge(here, label, p);
      }
      for (const [label, ids] of Object.entries(SCENES)) { // the scene list from suggested tags (beach, snow, camping…); its numbers count from 1
        const p = ids.reduce((s, i) => s + (chances[i] || 0), 0);
        if (p >= SCENE_MIN) merge(here, label, p);
      }
    }
    for (const [label, p] of Object.entries(scenes || {})) if (p >= PHRASE_MIN) merge(here, label, p);
    for (const o of objects) {
      if (o.score < OBJECT_MIN) continue;
      if (COCO_NAMES[o.cls]) merge(here, COCO_NAMES[o.cls], o.score);
      for (const t of objectTags([o])) merge(here, t, o.score);
    }
    for (const l of here.values()) {
      if (STRICT.has(l.label) && l.score < STRICT_MIN) continue;
      merge(out, l.label, l.score);
      seenIn.set(l.label, (seenIn.get(l.label) || 0) + 1);
    }
  }
  const needFrames = frames.length >= 2 ? VIDEO_MIN_FRAMES : 1;
  return [...out.values()].filter((l) => seenIn.get(l.label) >= needFrames).sort((a, b) => b.score - a.score);
}

/**
 * Words read in a photo, keeping only ones that look like real words: sure enough, at least 3 letters
 * with a vowel, or a 2–4 digit number (jerseys, birthdays). `words` is [{ text, confidence }].
 */
export function textLabels(words = [], max = 30) {
  const out = new Map();
  for (const w of words) {
    const t = String(w.text || '').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/['’]s$/, '');
    if (!t || (w.confidence ?? 0) < WORD_MIN) continue;
    const word = /^\p{L}{3,20}$/u.test(t) && /[aeiouy]/.test(t) && !/(.)\1\1/.test(t);
    const number = /^\d{2,4}$/.test(t) && w.confidence >= 90;
    if (!word && !number) continue;
    merge(out, t, w.confidence / 100, 'text');
    if (out.size >= max) break;
  }
  return [...out.values()];
}

/** One word in its singular form, for matching "dogs" to "dog". */
export function singular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Which frames of a video to look at (in seconds): one every VIDEO_STEP, spread out on long videos. */
export function videoTimes(duration) {
  if (!(duration > 0)) return [0];
  const all = Math.floor(duration / VIDEO_STEP) + 1;
  const n = Math.min(VIDEO_MAX_FRAMES, all);
  const step = all > VIDEO_MAX_FRAMES ? (duration - 1) / (n - 1) : VIDEO_STEP;
  return Array.from({ length: n }, (_, i) => Math.round(Math.min(duration - 0.1, 0.5 + i * step) * 100) / 100);
}
