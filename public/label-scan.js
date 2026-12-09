// Looks at photos and videos in this browser and saves what it sees (public/labels.js) so search finds
// them: things and animals (the picture models in pets.js) and words (Tesseract OCR, in /vendor/ocr).
// Nothing is sent anywhere except the labels themselves, to this site.
//
// It runs three ways:
//  - on the Review page, for each photo shown there (scanPhoto, reusing what Review already found);
//  - on the admin page, where "Scan now" works through every photo not looked at yet (catchUp);
//  - quietly in the background on the timeline, on computers only (not phones), for the same catch-up.
import { loadPetModels, petModelsLoaded, findObjects, sceneChances } from './pets.js';
import { isHeic, convertPhoto } from './heic.js';
import { LABELS_VERSION, thingLabels, textLabels, videoTimes } from './labels.js';

const OCR = '/vendor/ocr/tesseract.esm.min.js'; // a variable, so test tools don't try to bundle it
const OCR_MAX = 2000; // photos are shrunk to this many pixels on the longer side before reading words
const VIDEO_MAX = 640;
const PREFETCH = 2; // photos downloaded ahead during the catch-up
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
      frames.push({ objects: await findObjects(c).catch(() => []), chances: await sceneChances(c).catch(() => null) });
      c.width = 0; c.height = 0;
    }
  } finally {
    video.removeAttribute('src'); video.load();
  }
  return frames;
}

async function send(id, labels) {
  const res = await fetch(`/api/photos/${encodeURIComponent(id)}/labels`, {
    method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ labels, version: LABELS_VERSION }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Saving labels failed (${res.status})`);
  return data.labels;
}

/**
 * Scans one photo or video and saves its labels. Pass `img` (already loaded) and the Review page's
 * `objects`/`chances` to skip work already done. Returns the labels shown on the photo now.
 */
export async function scanPhoto(p, { img = null, objects = null, chances = null } = {}) {
  if (!(await loadPetModels())) throw Object.assign(new Error('The picture models didn’t load in this browser'), { fatal: true });
  let labels;
  if (p.content_type.startsWith('video/')) {
    labels = thingLabels(await videoFrames(media(p.r2_key)));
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
      // A photo the text reader fails on is still saved; if the reader can't load at all, nothing is
      // saved, so another browser can do the photo properly.
      const words = await readWords(img).catch((err) => { if (err.fatal) throw err; console.warn('Reading words failed', err); return []; });
      labels = [...thingLabels([{ objects, chances }]), ...textLabels(words)];
    } finally { if (own) img.src = ''; }
  }
  const shown = await send(p.id, labels);
  p.needs_labels = false;
  p.labels = shown;
  return shown;
}

/** Fetches the photos not looked at yet: { photos, left } (total is only counted for the admin page). */
export async function pending(skip = [], limit = 10) {
  const res = await fetch(`/api/labels/pending?limit=${limit}&skip=${encodeURIComponent(skip.join(','))}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Couldn’t get the list of photos to scan');
  return res.json();
}

/**
 * Works through every photo not looked at yet. `onProgress({ left, total, done, failed })` after each
 * one; `shouldStop()` is checked between photos. Photos this browser can't open are skipped (another
 * browser, such as an iPhone for HEIC, may manage them later).
 */
export async function catchUp({ onProgress = () => {}, shouldStop = () => false, pause = () => Promise.resolve() } = {}) {
  const skip = [];
  let done = 0, failed = 0;
  for (;;) {
    if (shouldStop()) return { done, failed, stopped: true };
    const { photos, left, total } = await pending(skip, 20);
    onProgress({ left, total, done, failed });
    if (!photos.length) return { done, failed, stopped: false };
    // Download the next few photos while one is being looked at: the download is usually the slow part.
    const downloads = new Map();
    const prefetch = (p) => {
      if (!p || downloads.has(p.id) || !p.content_type.startsWith('image/') || isHeic(p)) return;
      downloads.set(p.id, fetch(media(p.r2_key), { credentials: 'same-origin' }).then((r) => (r.ok ? r.blob() : null)).catch(() => null));
    };
    for (let i = 0; i < photos.length; i++) {
      const p = photos[i];
      for (let k = 0; k <= PREFETCH; k++) prefetch(photos[i + k]);
      if (shouldStop()) return { done, failed, stopped: true };
      await pause();
      let img = null, url = null;
      const blob = await downloads.get(p.id);
      downloads.delete(p.id);
      if (blob) {
        url = URL.createObjectURL(blob);
        img = await loadImage(url).catch(() => null);
      }
      try { await scanPhoto(p, { img }); done++; } catch (err) {
        if (err.fatal) throw err;
        console.warn('Scanning a photo failed', p.id, err); failed++; skip.push(p.id);
      }
      finally {
        if (img) img.src = '';
        if (url) URL.revokeObjectURL(url);
      }
      onProgress({ left: Math.max(0, left - done - failed), total, done, failed });
    }
  }
}

/**
 * The quiet background catch-up for the timeline: only on computers (a mouse, at least 4 GB), only once
 * the page has been idle a little, and paused while the tab is hidden. Each photo is looked at once by
 * whichever computer gets to it first.
 */
export function backgroundCatchUp() {
  if (typeof window === 'undefined' || !window.matchMedia?.('(pointer: fine)').matches) return;
  if ((navigator.deviceMemory || 8) < 4) return;
  const visible = () => new Promise((r) => {
    const go = () => (window.requestIdleCallback || setTimeout)(r, { timeout: 3000 });
    if (document.visibilityState === 'visible') return go();
    document.addEventListener('visibilitychange', function once() {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', once); go();
    });
  });
  setTimeout(async () => {
    try {
      const { left } = await pending([], 1);
      if (!left || !petModelsLoaded() && !(await loadPetModels())) return;
      await catchUp({ pause: visible });
    } catch (err) { console.warn('Background scan stopped', err); }
  }, 15000);
}
