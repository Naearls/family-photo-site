// Looks at photos and videos in this browser and saves what it sees (public/labels.js) so search finds
// them: things and animals (the picture models in pets.js), scenes such as playgrounds and kids' artwork
// (MobileCLIP, scenes.js) and words (Tesseract OCR, in /vendor/ocr).
// Nothing is sent anywhere except the labels themselves, to this site.
//
// It runs three ways:
//  - for each new photo, as part of its check (photo-check.js: the background helper and the Review page);
//  - on the admin page, where "Scan now" works through every photo not looked at yet (catchUp);
//  - quietly in the background on every page, on computers (photo-helper.js), for the same catch-up.
import { loadPetModels, findObjects, sceneChances } from './pets.js';
import { isHeic, convertPhoto } from './heic.js';
import { loadSceneModel, lookAt, packVector, meanVector } from './scenes.js';
import { currentLookFor, lookForLabels, untaughtScenes } from './look-for.js';
import { LABELS_VERSION, thingLabels, textLabels, videoTimes } from './labels.js';

const OCR = '/vendor/ocr/tesseract.esm.min.js'; // a variable, so test tools don't try to bundle it
const OCR_MAX = 2000; // photos are shrunk to this many pixels on the longer side before reading words
const VIDEO_MAX = 640;
export const SCAN_LOCK = 'photo-helper-scan'; // held while this browser scans older photos (same name in photo-helper.js)
const media = (key) => `/media/${encodeURI(key)}`;

let ocrWorker = null;
async function ocr() {
  ocrWorker ||= (async () => {
    try {
      const mod = await import(/* @vite-ignore */ OCR);
      const { createWorker } = mod.createWorker ? mod : mod.default;
      const base = `${location.origin}/vendor/ocr/`;
      return await createWorker('eng', 1, { workerPath: `${base}worker.min.js`, corePath: base, langPath: base.slice(0, -1), cacheMethod: 'write' });
    } catch (err) {
      console.warn('The text reader did not load', err);
      return null;
    }
  })();
  return ocrWorker;
}

function canvasOf(src, w, h, max) {
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** Turns a canvas grey: Tesseract reads coloured text on photos far better that way. */
function toGrey(c) {
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y;
  }
  ctx.putImageData(img, 0, 0);
}

/** Words read in an image, as [{ text, confidence }]. (Light text on dark is handled by the reader itself.) */
export async function readWords(img) {
  const worker = await ocr();
  if (!worker) throw Object.assign(new Error('The text reader didn’t load in this browser'), { fatal: true });
  const c = canvasOf(img, img.naturalWidth || img.videoWidth || img.width, img.naturalHeight || img.videoHeight || img.height, OCR_MAX);
  const words = [];
  try {
    toGrey(c);
    const { data } = await worker.recognize(c, {}, { blocks: true, text: false });
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) words.push({ text: w.text, confidence: w.confidence });
    return words;
  } finally { c.width = 0; c.height = 0; }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This browser can’t open this photo type.'));
    img.src = url;
  });
}

/** Looks at frames of a video, one every few seconds (labels.js VIDEO_STEP). */
async function videoFrames(url) {
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  const frames = [];
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error('This browser can’t play this video type.'));
      video.src = url;
    });
    for (const t of videoTimes(video.duration)) {
      video.currentTime = t;
      await new Promise((r) => { video.onseeked = r; setTimeout(r, 8000); });
      await new Promise((r) => { video.requestVideoFrameCallback?.(r); setTimeout(r, 500); }); // the new frame is drawn
      const c = canvasOf(video, video.videoWidth, video.videoHeight, VIDEO_MAX);
      frames.push({
        objects: await findObjects(c).catch(() => []),
        chances: await sceneChances(c).catch(() => null),
        look: await lookAt(c).catch((err) => { console.warn('Scene model failed on a frame', err); return null; }),
      });
      frames.at(-1).scenes = frames.at(-1).look?.scores || null;
      c.width = 0; c.height = 0;
    }
  } finally {
    video.removeAttribute('src'); video.load();
  }
  return frames;
}

/** The family's things to look for in a video: each must be spotted in 2 or more of the frames looked at. */
function videoLookFor(frames, prepared) {
  const best = new Map(), seen = new Map();
  for (const f of frames) for (const l of lookForLabels(f.look?.vector, prepared)) {
    seen.set(l.label, (seen.get(l.label) || 0) + 1);
    if (!best.has(l.label) || best.get(l.label).score < l.score) best.set(l.label, l);
  }
  const need = frames.length >= 2 ? 2 : 1;
  return [...best.values()].filter((l) => seen.get(l.label) >= need);
}

async function send(id, labels, vector) {
  const res = await fetch(`/api/photos/${encodeURIComponent(id)}/labels`, {
    method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ labels, version: LABELS_VERSION, vector: vector ? packVector(vector) : undefined }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Saving labels failed (${res.status})`);
  return data.labels;
}

/**
 * Scans one photo or video and saves its labels. Pass `img` (already loaded) and the Review page's
 * `objects`/`chances` to skip work already done. Returns the labels shown on the photo now.
 */
export async function scanPhoto(p, { img = null, objects = null, chances = null, look = null } = {}) {
  if (!(await loadPetModels())) throw Object.assign(new Error('The picture models didn’t load in this browser'), { fatal: true });
  // Without it, nothing is saved, so another browser (or the next build) can do the photo properly.
  if (!(await loadSceneModel())) throw Object.assign(new Error('The scene model (playgrounds, artwork) didn’t load in this browser'), { fatal: true });
  let labels, vector = null;
  if (p.content_type.startsWith('video/')) {
    const frames = await videoFrames(media(p.r2_key));
    const prepared = await currentLookFor();
    for (const f of frames) f.scenes = untaughtScenes(f.scenes, prepared);
    labels = [...thingLabels(frames), ...videoLookFor(frames, prepared)];
    vector = meanVector(frames.map((f) => f.look?.vector));
  } else {
    let own = false;
    if (!img) {
      if (isHeic(p)) await convertPhoto(p).catch(() => {}); // Safari can still open the HEIC if this fails
      img = await loadImage(media(p.r2_key));
      own = true;
    }
    try {
      objects ||= await findObjects(img).catch(() => []);
      chances ||= await sceneChances(img).catch(() => null);
      look ||= await lookAt(img).catch((err) => { console.warn('Scene model failed', err); return null; });
      vector = look?.vector || null;
      // A photo the text reader fails on is still saved; if the reader can't load at all, nothing is
      // saved, so another browser can do the photo properly.
      const words = await readWords(img).catch((err) => { if (err.fatal) throw err; console.warn('Reading words failed', err); return []; });
      const prepared = await currentLookFor();
      labels = [...thingLabels([{ objects, chances, scenes: untaughtScenes(look?.scores, prepared) }]), ...lookForLabels(vector, prepared), ...textLabels(words)];
    } finally { if (own) img.src = ''; }
  }
  const shown = await send(p.id, labels, vector);
  p.needs_labels = false;
  p.labels = shown;
  return shown;
}

/** Fetches how many photos are not looked at yet: { photos, left, total } (total is only counted for the admin page). */
export async function pending(skip = [], limit = 10) {
  const res = await fetch(`/api/labels/pending?limit=${limit}&skip=${encodeURIComponent(skip.join(','))}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Couldn’t get the list of photos to scan');
  return res.json();
}

async function post(path, body) {
  const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Not signed in'), { stop: true, fatal: true });
  if (!res.ok) throw new Error('Couldn’t reach the site');
  return res.json();
}

/**
 * Takes the next photo(s) not looked at yet for this browser alone (src/labels.js claimLabels), so two
 * computers never scan the same one: { photos, left }. `count`: 'exact' (every photo left), 'none' (left is
 * null) or 'capped' (up to 100). Counting reads the site's database, so callers count down by themselves.
 */
export const claim = (limit = 1, { count = 'capped' } = {}) => post('/api/labels/claim', { limit, count });

export const COUNT_CAP = 100; // src/labels.js LABELS_LEFT_CAP

/**
 * Keeps "how many left" for a catch-up without counting every photo each time: exactly now and then
 * (every `exactMs`), counted down in between, and counted (up to the cap) once it's small.
 */
export function leftCounter(exactMs) {
  let left = null, at = 0;
  return {
    get left() { return left ?? 0; },
    /** What to ask claim() for next. */
    ask: () => (left === null || Date.now() - at > exactMs ? 'exact' : left <= COUNT_CAP + 5 ? 'capped' : 'none'),
    /** The answer to a claim made with ask(). */
    got(asked, n) {
      if (asked === 'exact') at = Date.now();
      if (n !== null && n !== undefined) left = n;
    },
    /** A photo was done (or given up on). */
    done() { if (left) left--; },
  };
}

/** Hands photos back: `failed` ones this browser couldn't open (tried again elsewhere a few times at most), `ids` not started. */
export const release = ({ ids = [], failed = [] } = {}) => post('/api/labels/release', { ids, failed }).catch(() => {});

/** Hands photos back as the page closes. */
export function releaseOnClose(ids) {
  if (ids.length && navigator.sendBeacon) navigator.sendBeacon('/api/labels/release', new Blob([JSON.stringify({ ids })], { type: 'text/plain' }));
}

/** Starts downloading a photo ahead of its scan (the download is usually the slow part). Resolves to an <img> or null. */
export function download(p) {
  if (!p.content_type.startsWith('image/') || isHeic(p)) return Promise.resolve(null);
  return fetch(media(p.r2_key), { credentials: 'same-origin' }).then((r) => (r.ok ? r.blob() : null)).catch(() => null)
    .then(async (blob) => {
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      const img = await loadImage(url).catch(() => null);
      if (img) img.dataset.blobUrl = url; else URL.revokeObjectURL(url);
      return img;
    });
}

/**
 * Scans one claimed photo, with its download already started (`img`, a promise from download()). Photos
 * this browser can't open are handed back as failed. Returns true when the labels were saved. Errors with
 * `fatal` (the models or the text reader didn't load) mean this browser should stop scanning.
 */
export async function scanClaimed(p, img) {
  const loaded = await img;
  try { await scanPhoto(p, { img: loaded }); return true; } catch (err) {
    if (err.fatal) { await release({ ids: [p.id] }); throw err; }
    console.warn('Scanning a photo failed', p.id, err);
    await release({ failed: [p.id] });
    return false;
  } finally {
    if (loaded) { loaded.src = ''; URL.revokeObjectURL(loaded.dataset.blobUrl); }
  }
}

/**
 * Works through every photo not looked at yet (the admin page's "Scan now"). `onProgress({ left, done,
 * failed })` after each one; `shouldStop()` is checked between photos. Photos are claimed a few at a time,
 * so computers scanning in the background (photo-helper.js) never do the same ones.
 */
export async function catchUp(opts = {}) {
  // The background catch-up in this browser's other tabs (photo-helper.js) steps aside meanwhile.
  return navigator.locks ? navigator.locks.request(SCAN_LOCK, () => catchUpNow(opts)) : catchUpNow(opts);
}

async function catchUpNow({ onProgress = () => {}, shouldStop = () => false } = {}) {
  let done = 0, failed = 0;
  let held = [];
  const counter = leftCounter(10 * 60_000);
  const onClose = () => releaseOnClose(held.map((x) => x.p.id));
  window.addEventListener('pagehide', onClose);
  try {
    for (;;) {
      if (shouldStop()) return { done, failed, stopped: true };
      const asked = counter.ask();
      const { photos, left } = await claim(3, { count: asked });
      counter.got(asked, left);
      onProgress({ left: counter.left, done, failed });
      if (!photos.length) return { done, failed, stopped: false };
      held = photos.map((p) => ({ p, img: download(p) }));
      while (held.length) {
        if (shouldStop()) { await release({ ids: held.map((x) => x.p.id) }); held = []; return { done, failed, stopped: true }; }
        const { p, img } = held[0];
        if (await scanClaimed(p, img)) done++; else failed++;
        held.shift();
        counter.done();
        onProgress({ left: counter.left, done, failed });
      }
    }
  } finally {
    window.removeEventListener('pagehide', onClose);
    if (held.length) release({ ids: held.map((x) => x.p.id) });
  }
}
