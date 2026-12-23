// A small stand-in picture for a new photo that has no small copy yet (Review tiles). Putting the photo
// itself in each tile (12 to 48 megapixels from a phone) made the browser decode and hold dozens of huge
// pictures at once, which slowed the whole page down while people were trying to add tags. Instead each
// tile gets a small copy made in this browser: a few at a time, and only for tiles on (or near) the screen.
// The download is the same one the face check uses (cached).
//
// iPhone (HEIC) photos, which most browsers can't open, show the small picture stored inside the file
// (heic-thumb.js). Without one, the full JPEG copy is made now rather than when the photo's face check comes up.
// A video shows a frame from near its start.
// The slow parts (download, opening the picture) don't hold the page up, so they don't wait for a calm moment;
// only making a full iPhone copy does (heic.js).
import { convertPhoto, heicBitmap, isHeic } from './heic.js';
import { videoThumb } from './faces.js';
import { smallPictureFirst } from './heic-thumb.js';

const WIDTH = 520; // pixels; tiles are at most about 200 CSS pixels across
const VIDEO_WAIT_MS = 8000; // a video that takes longer than this to open gets its picture when it's checked
const media = (key) => `/media/${encodeURI(key)}`;

// How many are made at once: phones have less memory to spare.
const LANES = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches ? 3 : 1;
const queue = [];
let busy = 0;
let idle = []; // waiting for the queue to be empty (previewsDone)

const wanted = new Map(); // img -> photo, until it has its picture
const seen = typeof IntersectionObserver === 'function'
  ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); enqueue(e.target); }
    settle();
  }, { rootMargin: '400px 0px' })
  : null;

/** Shows a small copy of photo `p` in `img` once it scrolls near the screen. */
export function smallPreview(img, p) {
  wanted.set(img, p);
  if (seen) seen.observe(img); else enqueue(img);
}

/** `img` got its real small copy meanwhile: don't make one. */
export function cancelPreview(img) {
  wanted.delete(img);
  seen?.unobserve(img);
}

/**
 * Resolves once the tiles on screen have their pictures, or after `max` milliseconds. The face check, which
 * keeps the computer busy, starts after that. Resolves at once when no tile needs one.
 */
export function previewsDone(max = 15_000) {
  for (const img of wanted.keys()) if (!img.isConnected) cancelPreview(img); // left over from an earlier list
  if (!wanted.size) return Promise.resolve();
  return new Promise((r) => {
    idle.push(r);
    setTimeout(r, max);
    // The browser reports which tiles are on screen just after drawing them: give it a moment, then look.
    setTimeout(settle, 300);
  });
}

function settle() {
  if (busy || queue.length) return;
  for (const r of idle.splice(0)) r();
}

function enqueue(img) {
  queue.push(img);
  next();
}

function next() {
  while (busy < LANES && queue.length) {
    busy++;
    make(queue.shift()).catch((err) => console.warn('Preview failed', err)).finally(() => { busy--; next(); settle(); });
  }
}

async function make(img) {
  const p = wanted.get(img);
  if (!p) return;
  if (!img.isConnected) { wanted.delete(img); return; } // the list was reloaded
  const still = () => wanted.get(img) === p && img.isConnected;
  if (p.content_type.startsWith('video/')) {
    const frame = await Promise.race([
      videoThumb(media(p.r2_key)).catch(() => null), // a type this browser can't play: just the play button
      new Promise((r) => setTimeout(r, VIDEO_WAIT_MS, null))]);
    if (still()) show(img, frame);
    return;
  }
  const blob = await download(p);
  if (!still()) return;
  const small = await standIn(p, blob);
  if (!small && isHeic(p) && still()) {
    // Takes seconds, and one at a time: don't hold up the other tiles for it.
    convertPhoto(p, blob).then(() => download(p)).then(shrink)
      .then((jpeg) => { if (still()) show(img, jpeg); })
      .catch((err) => console.warn('Preview failed', err));
    return;
  }
  if (still()) show(img, small);
}

/** A small JPEG of photo `p` (its file is `blob`, if downloaded already), or null if this browser can't open it. */
export async function standIn(p, blob = null) {
  blob ||= await download(p);
  return await shrink(blob) || (isHeic(p) ? insideHeic(blob) : null);
}

function show(img, small) {
  wanted.delete(img);
  if (!small) { img.hidden = true; return; } // this browser can't open it
  img.src = URL.createObjectURL(small);
  img.hidden = false;
}

async function download(p) {
  const res = await fetch(media(p.r2_key), { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Couldn’t download the photo (${res.status})`);
  return res.blob();
}

/** The small picture an iPhone stored in HEIC file `blob`, as a JPEG, or null if there's none. */
async function insideHeic(blob) {
  const file = smallPictureFirst(await blob.arrayBuffer());
  if (!file) return null;
  let bmp;
  try { bmp = await heicBitmap(new Blob([file], { type: 'image/heic' })); } catch { return null; }
  return toJpeg(bmp);
}

/** A JPEG of `blob` WIDTH pixels wide, or null if this browser can't open it. */
async function shrink(blob) {
  let bmp;
  // Shrinking while decoding (where browsers can) keeps the full-size picture out of memory.
  try { bmp = await createImageBitmap(blob, { resizeWidth: WIDTH, resizeQuality: 'medium' }); } catch { /* try plain */ }
  if (!bmp) {
    try { bmp = await createImageBitmap(blob); } catch { return null; }
  }
  return toJpeg(bmp);
}

/** `bmp` as a JPEG at most WIDTH pixels wide. Lets go of `bmp`. */
async function toJpeg(bmp) {
  try {
    const scale = Math.min(1, WIDTH / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
    c.width = 0; c.height = 0;
    return out;
  } finally { bmp.close?.(); }
}
