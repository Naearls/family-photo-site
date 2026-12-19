// PDFs on the timeline (report cards, school artwork scans, certificates). The original PDF is kept
// as sent and opens in the browser's own PDF viewer. Its timeline picture is the first page, drawn in
// a browser with pdf.js (copied into /vendor/pdfjs at build time) and saved as the thumbnail, the same
// way video thumbnails are made. Whichever page meets a PDF without a picture first makes it.

import { saveTileFromBlob } from './tiles.js';

const BASE = '/vendor/pdfjs';
const SIDE = 1000;       // pixels on the long side: sharp on the timeline, readable-ish in the viewer
const QUALITY = 0.85;

export const isPdf = (p) => String(p?.content_type || p?.type || '').toLowerCase() === 'application/pdf'
  || (!p?.content_type && /\.pdf$/i.test(p?.name || ''));

let lib = null;
function load() {
  lib ||= import(`${BASE}/pdf.min.mjs`).then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.mjs`;
    return m;
  }).catch((err) => { lib = null; throw err; });
  return lib;
}

/**
 * Draws page 1 of a PDF (a URL or a Blob) and returns { blob: JPEG, pages }.
 * Throws if the file can't be read (damaged, or locked with a password).
 */
export async function pdfFirstPage(src) {
  const pdfjs = await load();
  const source = src instanceof Blob ? { data: new Uint8Array(await src.arrayBuffer()) } : { url: src, withCredentials: true };
  const task = pdfjs.getDocument({
    ...source,
    cMapUrl: `${BASE}/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${BASE}/standard_fonts/`,
    wasmUrl: `${BASE}/wasm/`,
    isEvalSupported: false, enableXfa: false,
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(4, SIDE / Math.max(base.width, base.height)) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', QUALITY));
    canvas.width = 0; canvas.height = 0; // free memory on phones
    if (!blob) throw new Error('Couldn’t draw this PDF.');
    return { blob, pages: doc.numPages };
  } finally {
    task.destroy();
  }
}

// ---- Making missing pictures from the timeline, one PDF at a time ----
const waiting = new Map(); // photo id -> Promise<thumb_key | null>
let chain = Promise.resolve();

/**
 * Makes and saves the first-page picture of PDF `p` if it has none yet. Resolves to the new
 * thumb_key (also set on `p`), or null if it couldn't be made. Safe to call many times.
 */
export function ensurePdfThumb(p) {
  if (!isPdf(p) || p.thumb_key) return Promise.resolve(p.thumb_key || null);
  if (!waiting.has(p.id)) {
    const job = chain.then(async () => {
      const { blob } = await pdfFirstPage(`/media/${encodeURI(p.r2_key)}`);
      const res = await fetch(`/api/admin/photos/${encodeURIComponent(p.id)}/thumb`, { method: 'PUT', body: blob, credentials: 'same-origin' });
      if (!res.ok) throw new Error(`Saving the PDF picture failed (${res.status})`);
      p.thumb_key = (await res.json()).thumb_key;
      await saveTileFromBlob(p.id, blob, { top: true }).catch((err) => console.warn('Making the grid tile failed', err));
      return p.thumb_key;
    }).catch((err) => { console.warn('PDF picture failed', err); return null; });
    chain = job;
    waiting.set(p.id, job);
  }
  return waiting.get(p.id);
}
