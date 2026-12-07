// Small previews for the Upload page. Showing each chosen photo at full size (12 to 48 megapixels on
// an iPhone) made Safari hold hundreds of megabytes of pictures at once, which slowed the page down
// and could make it reload mid-upload. Instead each preview is drawn once into a small square, one
// at a time, and only when its row is on screen; the big picture is let go straight away.

const SIDE = 220; // pixels; the box is at most 110 CSS pixels, so this is sharp on phone screens

let chain = Promise.resolve();
const jobs = new WeakMap(); // box -> { getBlob, video }
const seen = typeof IntersectionObserver === 'function'
  ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); enqueue(e.target); }
  }, { rootMargin: '600px 0px' })
  : null;

/**
 * Shows an icon in `box` now, and a small preview once the row scrolls into view.
 * `getBlob` returns (or resolves to) the file; it is only called when the preview is made.
 */
export function showThumb(box, getBlob, video = false) {
  seen?.unobserve(box);
  box.replaceChildren();
  box.textContent = video ? '🎬' : '🖼️';
  jobs.set(box, { getBlob, video });
  if (seen) seen.observe(box); else enqueue(box);
}

function enqueue(box) {
  const job = jobs.get(box);
  if (!job) return;
  jobs.delete(box);
  chain = chain.then(() => make(box, job)).catch((err) => console.warn('Preview failed', err));
}

async function make(box, { getBlob, video }) {
  if (!box.isConnected) return;
  const blob = await getBlob();
  if (!blob || !box.isConnected || jobs.has(box)) return;
  const canvas = video ? await videoFrame(blob) : await photoThumb(blob);
  if (!canvas || !box.isConnected || jobs.has(box)) return;
  box.replaceChildren(canvas);
}

/** A SIDE×SIDE canvas showing the middle of `src` (w×h), like object-fit: cover. */
function square(src, w, h) {
  const c = document.createElement('canvas');
  c.width = SIDE; c.height = SIDE;
  const s = Math.max(SIDE / w, SIDE / h);
  const dw = w * s, dh = h * s;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, (SIDE - dw) / 2, (SIDE - dh) / 2, dw, dh);
  return c;
}

async function photoThumb(blob) {
  let bmp;
  // Browsers that can shrink while decoding use far less memory; the rest decode at full size.
  try { bmp = await createImageBitmap(blob, { resizeWidth: SIDE * 2, resizeQuality: 'medium' }); } catch { /* try plain */ }
  if (!bmp) {
    try { bmp = await createImageBitmap(blob); } catch { return null; } // e.g. HEIC outside Safari: keep the icon
  }
  try { return square(bmp, bmp.width, bmp.height); } finally { bmp.close?.(); }
}

/** A frame from about half a second into a video, or null if this browser won't give one quickly. */
function videoFrame(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    let timer;
    const finish = (out) => {
      clearTimeout(timer);
      v.onloadedmetadata = v.onseeked = v.onerror = null;
      v.removeAttribute('src'); v.load();
      URL.revokeObjectURL(url);
      resolve(out);
    };
    timer = setTimeout(() => finish(null), 8000);
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.onloadedmetadata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = () => {
      try { finish(v.videoWidth ? square(v, v.videoWidth, v.videoHeight) : null); } catch { finish(null); }
    };
    v.onerror = () => finish(null);
    v.src = url;
  });
}
