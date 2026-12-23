// iPhone photos often come as HEIC, which only Safari can show. These helpers turn one into a JPEG
// in this browser (Safari natively, others with the bundled libheif converter) and give it to the
// site, which then shows the JPEG to everyone and keeps the HEIC file as the original.
import { whenCalm, isFirst } from './calm.js';

// Big enough for a full-screen view on any screen, and under the largest canvas iPhones allow.
const MAX_SIDE = 4096;
const QUALITY = 0.9;
const HEIC_TYPE = /^image\/hei[cf]/i;
const HEIC_NAME = /\.(heic|heif)$/i;
const CONVERTER = '/vendor/heic-to.js'; // copied from the heic-to package at build time

/** True for a photo record (content_type) or a File (type or name) that is HEIC. */
export function isHeic(x) {
  if (!x) return false;
  if ('content_type' in x) return HEIC_TYPE.test(x.content_type || '');
  return HEIC_TYPE.test(x.type || '') || HEIC_NAME.test(x.name || '');
}

let lib = null;

async function decode(blob) {
  // Safari (and any browser that learns HEIC later) can read it directly, which is much faster.
  try {
    return await createImageBitmap(blob);
  } catch { /* fall through to the converter */ }
  return heicBitmap(blob);
}

/** A HEIC Blob opened with the bundled converter (which works in a worker, so the page stays free). */
export async function heicBitmap(blob) {
  lib ||= import(/* @vite-ignore */ CONVERTER);
  const { heicTo } = await lib;
  return heicTo({ blob, type: 'bitmap' });
}

/** A JPEG Blob of a HEIC Blob (of photo `p`, if known), upright and at most MAX_SIDE pixels on its longer side. */
export async function heicToJpeg(blob, p = null) {
  const bmp = await decode(blob); // in a worker: doesn't hold the page up
  try {
    // Drawing it does, for a moment: wait until the person isn't busy (calm.js). Not while the open photo is in
    // line behind this one, or the two would wait for each other.
    await whenCalm(p, () => line.some((x) => isFirst(x.p)));
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const jpeg = await new Promise((r) => c.toBlob(r, 'image/jpeg', QUALITY));
    c.width = 0; c.height = 0; // free memory on phones
    if (!jpeg) throw new Error('This browser couldn’t make a JPEG of this photo.');
    return jpeg;
  } finally {
    bmp.close?.();
  }
}

// One conversion at a time, so a page full of iPhone photos doesn't freeze a phone. The photo someone has open
// (calm.js goFirst) is taken next, ahead of the ones waiting.
const line = [];
let opening = false;
const running = new Map();

async function nextInLine() {
  if (opening || !line.length) return;
  opening = true;
  const [job] = line.splice(Math.max(0, line.findIndex((x) => isFirst(x.p))), 1);
  try { job.resolve(await job.open()); } catch (err) { job.reject(err); }
  opening = false;
  nextInLine();
}

/**
 * Makes the JPEG copy of photo `p` (from `source`, or by downloading the HEIC) and saves it on the site.
 * Updates p.r2_key and p.content_type. Safe to call more than once for the same photo.
 */
export function convertPhoto(p, source = null) {
  if (!isHeic(p)) return Promise.resolve(p);
  if (!running.has(p.id)) {
    const copy = new Promise((resolve, reject) => {
      line.push({ p, resolve, reject, open: async () => {
        const blob = source || await fetch(`/media/${encodeURI(p.r2_key)}`, { credentials: 'same-origin' }).then((r) => {
          if (!r.ok) throw new Error('Couldn’t download the photo');
          return r.blob();
        });
        return heicToJpeg(blob, p);
      } });
    });
    // The next one is opened while this one's copy is on its way to the site.
    const job = copy.then(async (jpeg) => {
      const res = await fetch(`/api/photos/${encodeURIComponent(p.id)}/jpeg`, { method: 'PUT', body: jpeg, credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Saving failed (${res.status})`);
      return { r2_key: data.r2_key, content_type: 'image/jpeg' };
    });
    running.set(p.id, job);
    job.catch(() => running.delete(p.id)); // let a later try start fresh
    nextInLine();
  }
  return running.get(p.id).then((done) => Object.assign(p, done));
}

/**
 * For an <img> showing photo `p`: if it's a HEIC this browser can't show, convert it and
 * show the JPEG instead. `src(p)` gives the address to use afterwards.
 */
export function showHeicFallback(img, p, src) {
  if (!isHeic(p)) return;
  img.addEventListener('error', () => {
    if (!isHeic(p)) { img.src = src(p); return; } // converted meanwhile by another tile
    convertPhoto(p).then(() => { if (img.isConnected) img.src = src(p); }).catch((err) => console.warn('HEIC convert failed', err));
  }, { once: true });
}
