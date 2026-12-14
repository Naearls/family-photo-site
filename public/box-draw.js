// Drag a box on a photo with a finger or the mouse, for a face (or pet) the site didn't find by itself.
// Used by the People page's sample picker. The canvas is the one drawn over the photo at natural size
// (see drawBoxes in faces.js); boxes come back in the photo's natural pixels.

/** A box from two corner points, kept inside a width × height image. */
export function boxFrom(a, b, width, height) {
  const cl = (v, max) => Math.min(Math.max(v, 0), max);
  const x1 = cl(Math.min(a.x, b.x), width), x2 = cl(Math.max(a.x, b.x), width);
  const y1 = cl(Math.min(a.y, b.y), height), y2 = cl(Math.max(a.y, b.y), height);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Big enough to be a real box rather than a tap: at least 2% of the photo's longer side each way (and 12 px). */
export function bigEnough(box, width, height) {
  const min = Math.max(12, Math.max(width, height) * 0.02);
  return box.width >= min && box.height >= min;
}

/** How much two boxes are the same box (overlap ÷ both together), 0–1. */
export function sameness(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const both = w * h;
  return both / (a.width * a.height + b.width * b.height - both);
}

/**
 * Lets the user drag a box on `canvas` while drawing is on. `state()` gives { width, height } of the photo
 * shown; `redraw()` puts the photo's own boxes back; `onBox(box)` gets each finished box.
 * Returns { on(), off(), active } — the page decides when drawing is on (a "Draw a box" button).
 */
export function boxDrawing(canvas, { state, redraw, onBox }) {
  let start = null, active = false;
  const point = (e) => {
    const s = state();
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * s.width, y: ((e.clientY - r.top) / r.height) * s.height };
  };
  const show = (box) => {
    redraw();
    const s = state();
    const ctx = canvas.getContext('2d');
    const lw = Math.max(3, s.width / 250);
    ctx.save();
    ctx.lineWidth = lw;
    ctx.setLineDash([lw * 3, lw * 2]);
    ctx.strokeStyle = '#3b82f6';
    ctx.fillStyle = 'rgba(59,130,246,0.15)';
    ctx.fillRect(box.x, box.y, box.width, box.height);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
    ctx.restore();
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!active || !state()?.width) return;
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    start = point(e);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!active || !start) return;
    e.preventDefault();
    const s = state();
    show(boxFrom(start, point(e), s.width, s.height));
  });
  const finish = (e) => {
    if (!active || !start) return;
    const s = state();
    const box = boxFrom(start, point(e), s.width, s.height);
    start = null;
    if (bigEnough(box, s.width, s.height)) { show(box); onBox(box); } else redraw();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', () => { start = null; if (active) redraw(); });
  // While drawing, a tap doesn't also pick a face box underneath.
  canvas.addEventListener('click', (e) => { if (active) e.stopImmediatePropagation(); }, true);
  return {
    on() { active = true; canvas.classList.add('drawing'); },
    off() { active = false; start = null; canvas.classList.remove('drawing'); },
    get active() { return active; },
    show,
  };
}
