// Tap a face box on a photo to say who it is. Used by the admin page (choosing face samples
// from photos already on the site) and the review page (naming a face the matcher missed).

/** Index of the face box under natural-size point (x, y), preferring the smallest box; -1 if none. */
export function boxAt(faces, x, y, pad = 0.15) {
  let best = -1, bestArea = Infinity;
  faces.forEach((f, i) => {
    const { x: bx, y: by, width: w, height: h } = f.box;
    const px = w * pad, py = h * pad;
    if (x >= bx - px && x <= bx + w + px && y >= by - py && y <= by + h + py && w * h < bestArea) {
      best = i; bestArea = w * h;
    }
  });
  return best;
}

/**
 * Makes `canvas` (drawn over a photo at natural size) clickable.
 * `state()` returns { faces, width, height } for the photo currently shown; `onFace(index, event)` runs on a hit.
 */
export function clickableFaces(canvas, state, onFace) {
  canvas.classList.add('pickable');
  canvas.addEventListener('click', (e) => {
    const s = state();
    if (!s?.faces?.length) return;
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * s.width;
    const y = ((e.clientY - r.top) / r.height) * s.height;
    const i = boxAt(s.faces, x, y);
    if (i >= 0) onFace(i, e);
  });
}

/**
 * A small "Who is this?" menu next to where the face was tapped. Resolves to a person or null.
 * With `current` (the name the matcher guessed), it also offers "Not <name>", which resolves to NOT_THEM.
 */
export const NOT_THEM = Object.freeze({ notThem: true });
export function askWho(event, people, { current } = {}) {
  document.querySelector('.face-menu')?.remove();
  return new Promise((resolve) => {
    const menu = document.createElement('div');
    menu.className = 'face-menu';
    menu.setAttribute('role', 'menu');
    menu.append(Object.assign(document.createElement('p'), { textContent: 'Who is this?' }));
    const done = (person) => { menu.remove(); document.removeEventListener('pointerdown', outside, true); resolve(person); };
    if (current) { // first, so it's easy to find in a long family list
      const no = Object.assign(document.createElement('button'), { type: 'button', className: 'not-them', textContent: `Not ${current}` });
      no.setAttribute('role', 'menuitem');
      no.addEventListener('click', () => done(NOT_THEM));
      menu.append(no);
    }
    for (const p of people) {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: p.name });
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', () => done(p));
      menu.append(b);
    }
    const cancel = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Cancel' });
    cancel.addEventListener('click', () => done(null));
    menu.append(cancel);
    const outside = (e) => { if (!menu.contains(e.target)) done(null); };
    // Inside an open dialog so it shows above it.
    (event.target.closest('dialog') || document.body).append(menu);
    const { innerWidth: vw, innerHeight: vh } = window;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(event.clientX, vw - r.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(event.clientY + 8, vh - r.height - 8))}px`;
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  });
}
