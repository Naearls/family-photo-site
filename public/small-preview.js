// A small stand-in picture for a new photo that has no small copy yet (Review tiles). Putting the photo
// itself in each tile (12 to 48 megapixels from a phone) made the browser decode and hold dozens of huge
// pictures at once, which slowed the whole page down while people were trying to add tags. Instead each
// tile gets a small copy made in this browser: one at a time, only for tiles on (or near) the screen, and
// only once the page is calm (calm.js). The download is the same one the face check uses (cached).
import { whenCalm } from './calm.js';

const WIDTH = 520; // pixels; tiles are at most about 200 CSS pixels across

let chain = Promise.resolve();
const wanted = new WeakMap(); // img -> address of the full photo
const seen = typeof IntersectionObserver === 'function'
  ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); enqueue(e.target); }
  }, { rootMargin: '400px 0px' })
  : null;

/** Shows a small copy of the photo at `url` in `img` once it scrolls near the screen. */
export function smallPreview(img, url) {
  wanted.set(img, url);
  if (seen) seen.observe(img); else enqueue(img);
}

/** `img` got its real small copy meanwhile: don't make one. */
export function cancelPreview(img) {
  wanted.delete(img);
  seen?.unobserve(img);
}

function enqueue(img) {
  chain = chain.then(() => make(img)).catch((err) => console.warn('Preview failed', err));
}

async function make(img) {
  if (!wanted.has(img) || !img.isConnected) return;
  await whenCalm();
  const url = wanted.get(img);
  if (!url || !img.isConnected) return;
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Couldn’t download the photo (${res.status})`);
  const blob = await res.blob();
  if (wanted.get(img) !== url) return;
  const small = await shrink(blob);
  if (wanted.get(img) !== url) return;
  wanted.delete(img);
  if (!small) { img.hidden = true; return; } // this browser can't open it (e.g. HEIC): the check makes a copy
  img.src = URL.createObjectURL(small);
  img.hidden = false;
}

/** A JPEG of `blob` WIDTH pixels wide, or null if this browser can't open it. */
async function shrink(blob) {
  let bmp;
  // Shrinking while decoding (where browsers can) keeps the full-size picture out of memory.
  try { bmp = await createImageBitmap(blob, { resizeWidth: WIDTH, resizeQuality: 'medium' }); } catch { /* try plain */ }
  if (!bmp) {
    try { bmp = await createImageBitmap(blob); } catch { return null; }
  }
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
