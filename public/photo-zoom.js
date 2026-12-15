// Full-screen photo with pinch and double-tap zoom, for Review's bigger view (small on a phone).
// The page's own pinch-zoom would zoom the whole page and its buttons, so this zooms only the photo.

export const MAX_ZOOM = 6;
export const TAP_ZOOM = 2.5;

/**
 * Keeps a zoomed photo covering the screen: it can't be dragged past its own edges, and at full
 * size it sits in the middle. `view` is { scale, x, y } (x, y: how far the middle of the photo is
 * moved from the middle of the screen); `fit` is the photo's on-screen size at scale 1, `box` the screen's.
 */
export function clampView(view, fit, box) {
  const scale = Math.min(MAX_ZOOM, Math.max(1, view.scale));
  const room = (photo, screen) => Math.max(0, (photo * scale - screen) / 2);
  const rx = room(fit.w, box.w), ry = room(fit.h, box.h);
  const fix = (v, r) => Math.min(r, Math.max(-r, v)) || 0; // || 0: no -0
  return { scale, x: fix(view.x, rx), y: fix(view.y, ry) };
}

/** Zooms by `factor` around the point (px, py), measured from the middle of the screen, so that point stays put. */
export function zoomAround(view, factor, px, py, fit, box) {
  const scale = Math.min(MAX_ZOOM, Math.max(1, view.scale * factor));
  const k = scale / view.scale;
  return clampView({ scale, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, fit, box);
}

/**
 * Wires the full-screen dialog `dlg` (see review.html: #zoom with .zoom-img, .zoom-close, .zoom-prev,
 * .zoom-next). `source` is the bigger view's <img>: the full-screen copy follows it when it changes
 * (the next photo, or an iPhone photo's JPEG copy), and closes if it's hidden (a video).
 * `onPrev`/`onNext` move the bigger view; `canPrev`/`canNext` say whether they can.
 */
export function photoZoom(dlg, source, { onPrev, onNext, canPrev = () => true, canNext = () => true }) {
  const img = dlg.querySelector('.zoom-img'), stage = dlg.querySelector('.zoom-stage');
  const prev = dlg.querySelector('.zoom-prev'), next = dlg.querySelector('.zoom-next');
  let view = { scale: 1, x: 0, y: 0 };
  const pointers = new Map();
  let lastTap = null, swipe = null, pinched = false;

  const fit = () => ({ w: img.offsetWidth || 1, h: img.offsetHeight || 1 });
  const box = () => ({ w: stage.clientWidth || 1, h: stage.clientHeight || 1 });
  const paint = () => {
    img.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    dlg.classList.toggle('zoomed', view.scale > 1.01);
  };
  const set = (v) => { view = clampView(v, fit(), box()); paint(); };
  const reset = () => { view = { scale: 1, x: 0, y: 0 }; paint(); };
  const fromMiddle = (cx, cy) => {
    const r = stage.getBoundingClientRect();
    return [cx - r.left - r.width / 2, cy - r.top - r.height / 2];
  };
  const zoomAt = (factor, cx, cy) => { view = zoomAround(view, factor, ...fromMiddle(cx, cy), fit(), box()); paint(); };
  const navState = () => { prev.disabled = !canPrev(); next.disabled = !canNext(); };
  const copy = () => {
    if (source.hidden || !source.getAttribute('src')) { if (dlg.open) dlg.close(); return; }
    const want = source.dataset.full || source.src;
    if (img.src !== new URL(want, location.href).href) { img.src = want; reset(); }
    navState();
  };

  const open = () => { if (source.hidden || !source.getAttribute('src')) return; img.src = source.dataset.full || source.src; reset(); navState(); dlg.showModal(); };
  // The bigger view changed photo underneath: follow it.
  new MutationObserver(() => { if (dlg.open) copy(); }).observe(source, { attributes: true, attributeFilter: ['src', 'hidden', 'data-full'] });
  const go = (step) => { (step < 0 ? onPrev : onNext)(); if (dlg.open) copy(); };

  dlg.querySelector('.zoom-close').addEventListener('click', () => dlg.close());
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  dlg.addEventListener('close', () => { pointers.clear(); reset(); img.removeAttribute('src'); });
  window.addEventListener('resize', () => { if (dlg.open) set(view); });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    stage.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) { swipe = { x: e.clientX, y: e.clientY, t: Date.now() }; pinched = false; }
    else { swipe = null; pinched = true; }
  });
  stage.addEventListener('pointermove', (e) => {
    const was = pointers.get(e.pointerId);
    if (!was) return;
    const pts = [...pointers.values()];
    if (pointers.size >= 2) {
      const [a, b] = pts;
      const before = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [c, d] = [...pointers.values()];
      const after = { d: Math.hypot(c.x - d.x, c.y - d.y), mx: (c.x + d.x) / 2, my: (c.y + d.y) / 2 };
      if (before.d > 0) zoomAt(after.d / before.d, after.mx, after.my);
      set({ ...view, x: view.x + after.mx - before.mx, y: view.y + after.my - before.my });
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (view.scale > 1.01) set({ ...view, x: view.x + e.clientX - was.x, y: view.y + e.clientY - was.y });
  });
  const lift = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size || pinched || !swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    const moved = Math.hypot(dx, dy), quick = Date.now() - swipe.t < 600;
    swipe = null;
    if (moved < 10) { // a tap: two quick taps zoom in (or back out)
      const now = Date.now();
      if (lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        lastTap = null;
        if (view.scale > 1.01) reset(); else zoomAt(TAP_ZOOM, e.clientX, e.clientY);
      } else lastTap = { t: now, x: e.clientX, y: e.clientY };
      return;
    }
    if (view.scale > 1.01 || !quick) return;
    // Not zoomed: swipe sideways for the next photo, down to close.
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0 && canNext()) go(1);
      if (dx > 0 && canPrev()) go(-1);
    } else if (dy > 90 && dy > Math.abs(dx) * 1.5) dlg.close();
  };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); swipe = null; });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' && canPrev()) go(-1);
    else if (e.key === 'ArrowRight' && canNext()) go(1);
    else if (e.key === '+' || e.key === '=') zoomAt(1.5, ...center());
    else if (e.key === '-') zoomAt(1 / 1.5, ...center());
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  const center = () => { const r = stage.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };

  return { open };
}

/**
 * Double-click (or double-tap on a phone) on `el` calls `open`, as a quicker way than the Full screen
 * button. `allowed()` says whether it may (no video, no photo yet, etc.). Taps are timed by hand because
 * phones don't reliably send dblclick; `touch-action: manipulation` stops the browser's own double-tap zoom.
 */
export function openOnDoubleTap(el, open, allowed = () => true) {
  el.style.touchAction = 'manipulation';
  let lastTap = null, down = null, touched = 0;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    touched = Date.now();
    down = e.isPrimary ? { x: e.clientX, y: e.clientY } : null; // a second finger: a pinch, not a tap
  });
  el.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse' || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 10) { lastTap = null; return; } // a swipe
    const now = Date.now();
    if (lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      lastTap = null;
      if (allowed()) { e.preventDefault(); open(); }
    } else lastTap = { t: now, x: e.clientX, y: e.clientY };
  });
  el.addEventListener('pointercancel', () => { down = null; lastTap = null; });
  el.addEventListener('dblclick', (e) => {
    if (Date.now() - touched < 800) return; // a phone's double tap, already handled above
    if (!allowed()) return;
    e.preventDefault();
    window.getSelection?.()?.removeAllRanges();
    open();
  });
}
