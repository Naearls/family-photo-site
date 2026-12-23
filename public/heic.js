// iPhone photos often come as HEIC, which only Safari can show. These helpers turn one into a JPEG
// in this browser (Safari natively, others with the bundled libheif converter) and give it to the
// site, which then shows the JPEG to everyone and keeps the HEIC file as the original.
import { whenCalm } from './calm.js';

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

/** A JPEG Blob of a HEIC Blob, upright and at most MAX_SIDE pixels on its longer side. */
export async function heicToJpeg(blob) {
  await whenCalm(); // making the copy holds the page up for a moment: wait until the person isn't busy (calm.js)
  const bmp = await decode(blob);
  try {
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

// One conversion at a time, so a page full of iPhone photos doesn't freeze a phone.
let chain = Promise.resolve();
const running = new Map();

/**
 * Makes the JPEG copy of photo `p` (from `source`, or by downloading the HEIC) and saves it on the site.
 * Updates p.r2_key and p.content_type. Safe to call more than once for the same photo.
 */
export function convertPhoto(p, source = null) {
  if (!isHeic(p)) return Promise.resolve(p);
  if (!running.has(p.id)) {
    // Opened one at a time, but the next one is opened while this one's copy is on its way to the site.
    const copy = chain.then(async () => {
      const blob = source || await fetch(`/media/${encodeURI(p.r2_key)}`, { credentials: 'same-origin' }).then((r) => {
        if (!r.ok) throw new Error('Couldn’t download the photo');
        return r.blob();
      });
      return heicToJpeg(blob);
    });
    chain = copy.catch(() => {});
    const job = copy.then(async (jpeg) => {
      const res = await fetch(`/api/photos/${encodeURIComponent(p.id)}/jpeg`, { method: 'PUT', body: jpeg, credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Saving failed (${res.status})`);
      return { r2_key: data.r2_key, content_type: 'image/jpeg' };
    });
    running.set(p.id, job);
    job.catch(() => running.delete(p.id)); // let a later try start fresh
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
