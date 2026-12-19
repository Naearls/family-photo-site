// Heavy photo work (finding faces and pets, the picture models, reading words, iPhone copies) runs on the
// page itself, and each step can hold the page up for a moment. So before every step it waits for a calm
// moment: nobody has clicked, tapped, scrolled or typed for a little while, and nobody is in the middle of
// typing in a box (adding tags, a caption, a name). The photos take a bit longer to get ready; the page
// keeps answering straight away. Pages in the background (not on screen) don't wait.

const QUIET_MS = 1500;   // after a click, tap, scroll or key press
const TYPING_MS = 6000;  // while a text box is in use (the next word is usually coming)

let lastInput = 0;
let lastKey = 0;

if (typeof window !== 'undefined') {
  const mark = () => { lastInput = performance.now(); };
  const key = () => { lastInput = lastKey = performance.now(); };
  const opts = { capture: true, passive: true };
  for (const t of ['pointerdown', 'wheel', 'touchstart', 'scroll']) window.addEventListener(t, mark, opts);
  for (const t of ['keydown', 'input', 'compositionupdate']) window.addEventListener(t, key, opts);
  window.addEventListener('focusin', key, opts); // just clicked into a box: about to type
}

const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'image']);

/** True while a box someone types into has the focus. */
function typingBox() {
  const a = typeof document === 'undefined' ? null : document.activeElement;
  if (!a) return false;
  if (a.isContentEditable || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return true;
  return a.tagName === 'INPUT' && !NOT_TEXT.has((a.type || 'text').toLowerCase());
}

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** How long to hold off before the next heavy step (0 = go now). */
export function calmIn(now = performance.now()) {
  if (hidden()) return 0;
  return Math.max(0, lastInput + QUIET_MS - now, typingBox() ? lastKey + TYPING_MS - now : 0);
}

/**
 * Resolves once the page is calm, after giving the browser a chance to draw and handle anything waiting.
 * Call it before each heavy step of background work.
 */
export async function whenCalm() {
  if (typeof window === 'undefined') return;
  for (let wait; (wait = calmIn()) > 0;) await new Promise((r) => setTimeout(r, Math.min(wait + 50, 1000)));
  if (hidden()) return;
  // Let a frame be drawn and any click or key press waiting be handled before the step starts.
  await new Promise((r) => (window.requestIdleCallback
    ? requestIdleCallback(r, { timeout: 500 })
    : setTimeout(r, 0)));
}
