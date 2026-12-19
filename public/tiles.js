// Small "tile" copies for the photo grids. A grid square is about 150 px across, but each one used to load
// the 800 px thumbnail, so a screen of tiles came to several MB. Every grid shows a square cut from the middle
// of the photo (CSS object-fit: cover; PDFs from the top), so a tile is just that square, 400 × 400 px, about
// a third of the thumbnail's size. It lives beside the thumbnail: thumbs/2024/x.jpg -> tiles/2024/x.jpg (src/tiles.js).
// Until it's made, the server hands out the thumbnail at the tile's address, so pages can always ask for it.
//
// Tiles are made when a thumbnail is saved (photo-check.js, pdf.js), and for older photos by the background
// helper (photo-helper.js -> tileTurn), from the 800 px thumbnail, never the full original.

import { whenCalm } from './calm.js';

export const TILE_SIDE = 400; // a square this many pixels across: sharp for a 200 px square on a sharp screen
const QUALITY = 0.8;

/** The tile's address for photo `p`, or null when it has no thumbnail yet. */
export function tileUrl(p) {
  const k = p?.thumb_key;
  return typeof k === 'string' && k.startsWith('thumbs/') ? `/media/${encodeURI(`tiles/${k.slice('thumbs/'.length)}`)}` : null;
}

/**
 * Points grid image `img` at the tile, with the 800 px thumbnail as the choice for big or very sharp squares.
 * `slot` is how wide the square is on screen (CSS sizes syntax). Returns false when there's no tile to show.
 */
export function useTile(img, p, slot = '(max-width: 480px) 34vw, 200px') {
  const tile = tileUrl(p);
  // A photo still waiting for its fingerprint (fingerprint.js) is shown whole: it's read from this picture.
  if (!tile || p.needs_fp) return false;
  img.sizes = slot;
  img.srcset = `${tile} ${TILE_SIDE}w, /media/${encodeURI(p.thumb_key)} 800w`;
  img.src = tile;
  return true;
}

/**
 * A square JPEG tile of an image, bitmap, canvas or video frame of size w × h: the middle square, or the top
 * one with `top` (PDF pages), the same part the grids show.
 */
export async function makeTile(source, w, h, { top = false } = {}) {
  const side = Math.min(w, h);
  const sx = (w - side) / 2, sy = top ? 0 : (h - side) / 2;
  const out = Math.max(1, Math.min(TILE_SIDE, side));
  const draw = (ctx) => { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(source, sx, sy, side, side, 0, 0, out, out); };
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(out, out);
    draw(c.getContext('2d'));
    return c.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
  }
  const c = document.createElement('canvas');
  c.width = out; c.height = out;
  draw(c.getContext('2d'));
  return new Promise((r) => c.toBlob(r, 'image/jpeg', QUALITY));
}

/** Makes and saves the tile of photo `id` from its thumbnail picture (a Blob). `top` for PDF pages. */
export async function saveTileFromBlob(id, blob, { top = false } = {}) {
  const bmp = await createImageBitmap(blob);
  let tile;
  try { tile = await makeTile(bmp, bmp.width, bmp.height, { top }); } finally { bmp.close?.(); }
  if (!tile) throw new Error('Making the tile failed');
  const res = await fetch(`/api/admin/photos/${encodeURIComponent(id)}/tile`, { method: 'PUT', body: tile, credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Saving the tile failed (${res.status})`);
}

// ---- Older photos, done by the background helper ----
let todo = [];
let emptyUntil = 0;
const failed = new Set(); // photos this page couldn't do: left to other browsers
const EMPTY_WAIT_MS = 30 * 60_000; // nothing left (for this page): look again in half an hour

/**
 * Makes one missing tile. Returns true when it did (or tried) one, false when there's nothing to do.
 * Each photo costs one download of its 800 px thumbnail and one small upload.
 */
export async function tileTurn() {
  if (typeof createImageBitmap === 'undefined') return false;
  if (!todo.length) {
    if (Date.now() < emptyUntil) return false;
    const res = await fetch('/api/admin/tiles?limit=40', { credentials: 'same-origin' });
    todo = res.ok ? ((await res.json()).photos || []).filter((p) => !failed.has(p.id)) : [];
    if (!todo.length) { emptyUntil = Date.now() + EMPTY_WAIT_MS; return false; }
  }
  const p = todo.shift();
  await whenCalm(); // not while someone is scrolling or typing (calm.js)
  try {
    const res = await fetch(`/media/${encodeURI(p.thumb_key)}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`Thumbnail not found (${res.status})`);
    await saveTileFromBlob(p.id, await res.blob(), { top: p.content_type === 'application/pdf' });
  } catch (err) {
    console.warn('Making a grid tile failed', p.id, err);
    failed.add(p.id);
  }
  return true;
}
