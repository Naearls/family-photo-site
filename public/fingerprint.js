// A picture's "fingerprint": a short code that stays the same when a photo is re-saved, shrunk or
// stripped of its details (sent by text, WhatsApp, Facebook...), so the site can tell two different
// files are the same picture. It is a difference hash: the photo is shrunk to a tiny grey grid and
// each bit says whether a square is brighter than its neighbour (64 bits across, 64 bits down).
// The server compares fingerprints (src/near-dupes.js); the browser makes them, since it can open
// every photo type the site shows.

const SIDE = 256; // work on a copy about this big; plenty for a 9×9 grid

/**
 * Fingerprint from RGBA pixels (as from getImageData). Returns 32 hex characters, or 'flat' for a
 * picture with almost no detail (all black, all white...), which is never matched to anything.
 */
export function fingerprintFromPixels(data, w, h) {
  const grey = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) grey[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const across = grid(grey, w, h, 9, 8), down = grid(grey, w, h, 8, 9);
  const mean = across.reduce((a, b) => a + b, 0) / across.length;
  const spread = Math.sqrt(across.reduce((a, b) => a + (b - mean) ** 2, 0) / across.length);
  if (spread < 3) return 'flat';
  const bits = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(across[y * 9 + x] < across[y * 9 + x + 1] ? 1 : 0);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(down[y * 8 + x] < down[(y + 1) * 8 + x] ? 1 : 0);
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) hex += (bits[i] * 8 + bits[i + 1] * 4 + bits[i + 2] * 2 + bits[i + 3]).toString(16);
  return hex;
}

/** Average brightness of each cell when the picture is cut into gw × gh equal boxes. */
function grid(grey, w, h, gw, gh) {
  const out = new Float64Array(gw * gh), area = new Float64Array(gw * gh);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / h));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(gw - 1, Math.floor((x * gw) / w));
      out[gy * gw + gx] += grey[y * w + x]; area[gy * gw + gx]++;
    }
  }
  return [...out].map((v, i) => v / (area[i] || 1));
}

/** Fingerprint of a loaded <img> (or anything canvas can draw). */
export function fingerprint(img) {
  let src = img, w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (!w || !h) return null;
  // Halve step by step so every pixel counts (one big jump skips most of them).
  while (Math.max(w, h) > SIDE * 2) {
    w = Math.max(1, Math.round(w / 2)); h = Math.max(1, Math.round(h / 2));
    src = draw(src, w, h);
  }
  const s = Math.min(1, SIDE / Math.max(w, h));
  w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
  const c = draw(src, w, h);
  return fingerprintFromPixels(c.getContext('2d').getImageData(0, 0, w, h).data, w, h);
}

function draw(src, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

// Photos on screen that the site has no fingerprint for yet, done one at a time in the background.
const queue = [];
const queued = new Set();
let busy = false;

/** Fingerprints a photo shown in `img` once it has loaded, if the site still needs it. */
export function fingerprintWhenLoaded(img, p, onMerged) {
  if (!p?.needs_fp || queued.has(p.id)) return;
  const go = () => { if (!queued.has(p.id)) { queued.add(p.id); queue.push({ img, p, onMerged }); pump(); } };
  if (img.complete && img.naturalWidth) go(); else img.addEventListener('load', go, { once: true });
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const { img, p, onMerged } = queue.shift();
    await new Promise((r) => (window.requestIdleCallback || setTimeout)(r, { timeout: 2000 }));
    try {
      const fp = fingerprint(img);
      if (!fp) continue;
      const r = await sendFingerprint(p.id, fp);
      p.needs_fp = false;
      if (r?.merged && onMerged) onMerged(r.merged);
    } catch (err) {
      console.warn('Fingerprint failed', err);
    }
  }
  busy = false;
}

export async function sendFingerprint(id, fp) {
  const res = await fetch(`/api/photos/${encodeURIComponent(id)}/fingerprint`, {
    method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fp }),
  });
  return res.ok ? res.json() : null;
}
