// Tap a face box on a photo to say who it is. Used by the admin page (choosing face samples
// from photos already on the site) and the review page (naming a face the matcher missed).
import { pinnedFirst, pinnedIds, pinButton } from './pins.js';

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

/** People whose name contains what was typed (any case), names starting with it first. */
export function filterPeople(people, text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q) return people;
  const hits = people.filter((p) => p.name.toLowerCase().includes(q));
  const starts = (p) => p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q);
  return [...hits.filter(starts), ...hits.filter((p) => !starts(p))];
}

/** True when `text` is a name nobody on the list already has (any case), so it can be added. */
export function isNewName(people, text) {
  const q = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return !!q && !people.some((p) => p.name.toLowerCase() === q);
}

/** How many people tagged lately come right after the pinned names in the "Who is this?" menu. */
export const MENU_RECENT = 3;

/**
 * The menu's order with nothing typed: pinned names (A-Z), then up to `n` people tagged lately who aren't pinned
 * (newest first, from `recentIds`), then everyone else A-Z. Returns the list and how many are pinned / recent.
 */
export function menuOrder(people, pins, recentIds = [], n = MENU_RECENT) {
  const pinned = pinnedFirst(people, pins).filter((p) => pins.has(Number(p.id)));
  const byId = new Map(people.map((p) => [Number(p.id), p]));
  const recent = [];
  for (const id of recentIds) {
    const p = byId.get(Number(id));
    if (p && !pins.has(Number(p.id)) && !recent.includes(p)) recent.push(p);
    if (recent.length >= n) break;
  }
  const rest = people.filter((p) => !pins.has(Number(p.id)) && !recent.includes(p)).sort((a, b) => a.name.localeCompare(b.name));
  return { list: [...pinned, ...recent, ...rest], pinned: pinned.length, recent: recent.length };
}

/**
 * A small "Who is this?" menu next to where the face was tapped, with a search box over the names.
 * Resolves to a person, null (cancelled), or:
 *  - NOT_THEM, with `current` (the name the matcher guessed): the "Not <name>" choice;
 *  - { add: name, faces }, with `addNew`: the typed name isn't on the list and should be added. `faces` is the
 *    "Use face recognition" tick, shown only with `addNew.chooseFaces` (otherwise false).
 * `title` replaces "Who is this?" at the top (the Review "Who is in this photo?" search uses it).
 * `recent` is person ids tagged lately, newest first: the first few who aren't pinned come right after the pins.
 */
export const NOT_THEM = Object.freeze({ notThem: true });
export function askWho(event, people, { current, addNew, title = 'Who is this?', recent = [] } = {}) {
  document.querySelector('.face-menu')?.remove();
  return new Promise((resolve) => {
    const el = (tag, props) => Object.assign(document.createElement(tag), props);
    const menu = el('div', { className: 'face-menu' });
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', title);
    menu.append(el('p', { textContent: title }));
    const done = (person) => {
      menu.remove();
      document.removeEventListener('pointerdown', outside, true);
      window.visualViewport?.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('scroll', fit);
      resolve(person);
    };
    if (current) { // first, so it's easy to find in a long family list
      const no = el('button', { type: 'button', className: 'not-them', textContent: `Not ${current}` });
      no.addEventListener('click', () => done(NOT_THEM));
      menu.append(no);
    }
    const search = el('input', { type: 'search', className: 'fm-search', autocomplete: 'off', enterKeyHint: 'go',
      placeholder: addNew ? 'Search, or type a new name' : 'Search names' });
    search.setAttribute('aria-label', 'Search names');
    const list = el('div', { className: 'fm-list' });
    list.setAttribute('role', 'menu');
    const add = el('div', { className: 'fm-add' });
    add.hidden = true;
    const addBtn = el('button', { type: 'button', className: 'fm-add-btn' });
    const facesBox = el('input', { type: 'checkbox' });
    const facesLabel = el('label', { className: 'check small-text' });
    facesLabel.append(facesBox, ' Use face recognition for them');
    add.append(addBtn);
    if (addNew?.chooseFaces) add.append(facesLabel);
    else if (addNew) add.append(el('span', { className: 'muted small-text', textContent: 'The admin can turn on face recognition for them on the People page.' }));
    const typed = () => search.value.replace(/\s+/g, ' ').trim();
    const addIt = () => done({ add: typed(), faces: !!addNew?.chooseFaces && facesBox.checked });
    addBtn.addEventListener('click', addIt);

    let shown = people;
    const render = () => {
      // Names pinned on this device first (★), then the last few people tagged (often the same faces all
      // through a batch), then everyone else; typing still puts names starting with it first.
      const pins = pinnedIds();
      const typing = !!search.value.trim();
      const order = menuOrder(people, pins, recent);
      shown = typing ? filterPeople(pinnedFirst(people, pins), search.value) : order.list;
      list.replaceChildren(...shown.map((p, i) => {
        const row = el('div', { className: 'fm-row' });
        if (!typing && i > 0 && (i === order.pinned || i === order.pinned + order.recent)) row.classList.add('fm-after-pins');
        if (!typing && i >= order.pinned && i < order.pinned + order.recent) {
          row.classList.add('fm-recent');
          row.title = 'Tagged recently';
        }
        const b = el('button', { type: 'button', textContent: p.name });
        if (row.classList.contains('fm-recent')) b.prepend(el('span', { className: 'fm-recent-mark muted', textContent: '↺ ' }));
        if (p.pet) b.append(el('span', { className: 'fm-pet muted small-text', textContent: ' (pet)' }));
        b.setAttribute('role', 'menuitem');
        b.addEventListener('click', () => done(p));
        row.append(b, pinButton(p, () => { const top = list.scrollTop; render(); list.scrollTop = top; }));
        return row;
      }));
      if (!shown.length) list.append(el('span', { className: 'muted small-text', textContent: `No one called “${typed()}”.` }));
      add.hidden = !addNew || !isNewName(people, search.value);
      addBtn.textContent = `＋ Add “${typed()}”`;
    };
    search.addEventListener('input', render);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const exact = people.find((p) => p.name.toLowerCase() === typed().toLowerCase());
      if (exact) done(exact);
      else if (shown.length === 1 && typed()) done(shown[0]);
      else if (!add.hidden) addIt();
    });
    render();
    const cancel = el('button', { type: 'button', className: 'link', textContent: 'Cancel' });
    cancel.addEventListener('click', () => done(null));
    menu.append(search, list, add, cancel);
    const outside = (e) => { if (!menu.contains(e.target)) done(null); };
    // Phone or tablet layout only with no mouse or trackpad at all: a touchscreen laptop can say its main
    // pointer is a finger, but it still has a trackpad and a keyboard that doesn't cover the screen.
    const touch = !window.matchMedia?.('(any-pointer: fine)').matches;
    function fit() {
      const vv = window.visualViewport;
      const top = (vv?.offsetTop || 0) + 8;
      const height = vv?.height || window.innerHeight;
      menu.style.left = `${Math.max(8, Math.round(((vv?.width || window.innerWidth) - menu.offsetWidth) / 2 + (vv?.offsetLeft || 0)))}px`;
      menu.style.top = `${Math.round(top)}px`;
      const rest = menu.offsetHeight - list.offsetHeight; // title, box, add and Cancel
      list.style.maxHeight = `${Math.max(96, Math.min(320, Math.floor(height - rest - 16)))}px`;
    }
    // Inside an open dialog so it shows above it.
    (event.target.closest('dialog') || document.body).append(menu);
    const { innerWidth: vw, innerHeight: vh } = window;
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(event.clientX, vw - r.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(event.clientY + 8, vh - r.height - 8))}px`;
    // Straight into the search box, so a click on the face and typing the name is enough (Enter picks).
    // On phones and tablets that opens the keyboard, so the menu moves to the top of the screen and
    // its name list shrinks to fit above the keyboard.
    if (touch) {
      menu.classList.add('fm-touch');
      fit();
      window.visualViewport?.addEventListener('resize', fit);
      window.visualViewport?.addEventListener('scroll', fit);
      search.addEventListener('input', fit); // "+ Add" can appear under the box
    }
    search.focus({ preventScroll: true });
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  });
}
