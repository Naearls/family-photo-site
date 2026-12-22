// "Who is in it?" lists: a search box with a few rows of names under it, the same everywhere people are tagged
// (Review's bigger view, Review's picked-photos panel, and "Tag people & edit" on the photo screen).
import { pinnedIds, pinButton } from './pins.js';
import { filterPeople, isNewName } from './face-pick.js';

/** Rows of names shown under the search box. The list is a grid: 2 names a row on phones, 3 when there's room. */
export const WHO_ROWS = 5;

const RECENT_KEY = 'fp_recent_people';
/** Person ids tagged lately on this device, newest first. */
export function localRecent() {
  try { const l = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(l) ? l.map(Number).filter(Number.isFinite) : []; } catch { return []; }
}
/** Remembers who was just tagged, so they come near the top of the list next time on this device. */
export function rememberRecent(ids) {
  const list = [...new Set([...ids.map(Number), ...localRecent()])].slice(0, 30);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* private mode */ }
}

/**
 * People added on this device lately (id -> when), kept NEW_DAYS days, so they come first in the list on the
 * next photos (and after a reload) instead of having to be typed again.
 */
const NEW_KEY = 'fp_new_people';
const NEW_DAYS = 3;
export function newlyAdded() {
  const since = Date.now() - NEW_DAYS * 864e5;
  try {
    const l = JSON.parse(localStorage.getItem(NEW_KEY) || '[]');
    return new Map((Array.isArray(l) ? l : []).filter((x) => Number.isFinite(Number(x?.id)) && x.at > since).map((x) => [Number(x.id), x.at]));
  } catch { return new Map(); }
}
export function rememberAdded(id) {
  const list = [...newlyAdded()].filter(([k]) => k !== Number(id)).map(([k, at]) => ({ id: k, at }));
  list.unshift({ id: Number(id), at: Date.now() });
  try { localStorage.setItem(NEW_KEY, JSON.stringify(list.slice(0, 10))); } catch { /* private mode */ }
}

// ---- People who are often together, or usually at the photo's place -----------------------
// The people most often in photos with whoever is ticked, and in photos taken around the same spot, move up,
// right after the ticked names.
/** How many can move up, and the share of some ticked person's photos they must be in. */
export const TOGETHER_MAX = 6;
export const TOGETHER_SHARE = 0.2;
/** The share of a place's photos someone must be in (lower: cousins seen only there are in few of them). */
export const PLACE_SHARE = 0.05;
let together = {}; // { personId: { n, with: { otherId: photos } } } (src/recent-people.js)
let togetherLoading = null;

/** Loads who is often together, once per page. Resolves when it's ready to use (or couldn't be read). */
export function loadTogether() {
  togetherLoading ||= fetch('/api/people-together', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((d) => { together = d.together || {}; })
    .catch(() => { togetherLoading = null; /* the names keep their usual order; asked again next time */ });
  return togetherLoading;
}

const places = new Map(); // photo id -> who is usually there ({ n, with }), or null while loading / with no location
/**
 * Who is usually where photo `p` was taken (src/recent-people.js peopleNear), or null when it isn't known. The
 * first time it's asked for, it's fetched and `ready` runs when it arrives.
 */
export function peopleAt(p, ready = () => {}) {
  if (!p || p.lat == null || p.lon == null) return null;
  if (!places.has(p.id)) {
    places.set(p.id, null);
    fetch(`/api/photos/${encodeURIComponent(p.id)}/people-near`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
      .then((d) => { if (d.near?.n) { places.set(p.id, d.near); ready(); } })
      .catch(() => { places.delete(p.id); /* the names keep their usual order; asked again next time */ });
  }
  return places.get(p.id);
}

/** For several photos: the first one if they were all taken within about 1 km of it, else null. */
export function samePlace(photos) {
  const [first, ...rest] = photos;
  if (!first || photos.some((p) => p.lat == null || p.lon == null)) return null;
  const k = Math.cos(first.lat * Math.PI / 180);
  return rest.every((p) => Math.hypot(p.lat - first.lat, (p.lon - first.lon) * k) * 111320 <= 1000) ? first : null;
}

/**
 * Ids of the people to bring up: those most often in photos with the ones in `ids` and at the place (`place`, from
 * peopleAt), by their shares of those photos added up, highest first.
 * `tagged` is for several photos at once: who is already on each one. They count like ticked people, and someone on
 * all of the photos isn't brought up.
 */
export function oftenWith(ids, counts = together, place = null, tagged = []) {
  const known = new Set([...ids, ...tagged.flat()].map(Number).filter(Number.isFinite));
  const on = new Set([...known].filter((id) => ids.some((x) => Number(x) === id) || tagged.every((l) => l.some((x) => Number(x) === id))));
  const score = new Map(), enough = new Set(); // shares added up, and who is over the least share for one of them
  const sources = [...known].map((id) => [counts[id], TOGETHER_SHARE]);
  sources.push([place, PLACE_SHARE]);
  for (const [c, least] of sources) {
    if (!c?.n) continue;
    for (const [other, n] of Object.entries(c.with)) {
      const o = Number(other), share = n / c.n;
      if (on.has(o)) continue;
      score.set(o, (score.get(o) || 0) + share);
      if (share >= least) enough.add(o);
    }
  }
  return [...score].filter(([o]) => enough.has(o)).sort((a, b) => b[1] - a[1]).slice(0, TOGETHER_MAX).map(([id]) => id);
}

/**
 * Runs `redraw` shortly after the last tick, so names don't move under a finger ticking several in a row.
 * Returns the function to call on each tick.
 */
export const REORDER_MS = 700;
export function reorderSoon(redraw) {
  let timer = 0;
  return () => { clearTimeout(timer); timer = setTimeout(redraw, REORDER_MS); };
}

/** Pinned first, then people tagged lately (this device's, then the site's `recent`), then by name. */
export function whoOrder(list, recent = []) {
  const pins = pinnedIds();
  const rank = new Map();
  [...localRecent(), ...recent].forEach((id) => { if (!rank.has(Number(id))) rank.set(Number(id), rank.size); });
  const key = (p) => [pins.has(Number(p.id)) ? 0 : 1, rank.get(Number(p.id)) ?? Infinity];
  return [...list].sort((a, b) => {
    const [pa, ra] = key(a), [pb, rb] = key(b);
    return pa - pb || (pa === 0 ? 0 : ra - rb) || a.name.localeCompare(b.name);
  });
}

/**
 * Who to show with nothing typed, from `all` (already in whoOrder): whoever is ticked, then the people most often
 * in photos with them or at `place` (`often`, ids from oftenWith), then pinned names, then
 * people just added on this device (newest first), then people tagged lately, then everyone else, filling `max`
 * spots. When pins alone would fill every row, the last row is kept for people just added or tagged lately.
 */
export function defaultShown(all, { isOn, max, cols, recent = [], place = null, tagged = [], often = oftenWith(all.filter((p) => isOn(p.id)).map((p) => p.id), together, place, tagged) }) {
  const ticked = all.filter((p) => isOn(p.id));
  const near = often.map((id) => all.find((p) => Number(p.id) === Number(id) && !isOn(p.id))).filter(Boolean);
  const others = all.filter((p) => !isOn(p.id) && !near.includes(p));
  const room = Math.max(0, max - ticked.length - near.length);
  const pins = pinnedIds();
  const pinned = others.filter((p) => pins.has(Number(p.id)));
  const added = newlyAdded();
  const fresh = others.filter((p) => !pins.has(Number(p.id)) && added.has(Number(p.id)))
    .sort((a, b) => added.get(Number(b.id)) - added.get(Number(a.id)));
  const lately = new Set([...localRecent(), ...recent].map(Number));
  const taggedLately = others.filter((p) => !pins.has(Number(p.id)) && !added.has(Number(p.id)) && lately.has(Number(p.id)));
  const after = [...fresh, ...taggedLately];
  const keep = pinned.length >= room && after.length ? Math.min(cols, room, after.length) : 0;
  const head = [...pinned.slice(0, room - keep), ...after];
  const tail = others.filter((p) => !head.includes(p));
  return [...ticked, ...near, ...head, ...tail].slice(0, Math.max(max, ticked.length));
}

/** Names a row in `list` (a .who-list grid): 2 or 3, or 4 on wide screens. */
export function gridCols(list) {
  const cols = getComputedStyle(list).gridTemplateColumns.split(' ').filter((c) => c.endsWith('px')).length;
  return Math.min(4, Math.max(2, cols));
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Fills `root` (a .who box) with the search box, the names and "+ Add". Options:
 *  people()       everyone who can be ticked ({ id, name })
 *  isOn(id)       whether they're ticked
 *  toggle(p, on)  tick or untick them
 *  onAdd(name)    adds someone new; resolves to the person to tick (or null). Leave out to hide "+ Add".
 *  recent()       person ids tagged lately on the site, newest first
 *  photo()        the photo being tagged (or null), to bring up who is usually at its place
 *  tagged()       with several photos picked, the ids of who is already on each one
 *  missing()      runs when a typed name matches nobody (to re-read the list)
 * Returns { render, clear }: call render() when the people, the ticks or the pins change.
 */
export function whoPicker(root, { people, isOn, toggle, onAdd, recent = () => [], photo = () => null, tagged = () => [], missing = () => {}, placeholder = 'Search names, or type a new name' }) {
  root.classList.add('who', 'who-pick');
  const q = Object.assign(document.createElement('input'), { type: 'search', className: 'who-q', placeholder, autocomplete: 'off', enterKeyHint: 'done' });
  q.setAttribute('aria-label', 'Search names');
  const list = Object.assign(document.createElement('div'), { className: 'who-list' });
  const addWrap = Object.assign(document.createElement('div'), { className: 'who-add', hidden: true });
  const addBtn = Object.assign(document.createElement('button'), { type: 'button' });
  addWrap.append(addBtn);
  const more = Object.assign(document.createElement('p'), { className: 'muted small-text who-more', hidden: true });
  const status = Object.assign(document.createElement('p'), { className: 'muted small-text who-more', hidden: true });
  root.append(q, list, addWrap, more, status);

  const say = (text) => { status.textContent = text; status.hidden = !text; };

  // Redraws in the new order, keeping the keyboard's place on the box just ticked.
  const soon = reorderSoon(() => {
    if (clean(q.value)) return;
    const at = list.contains(document.activeElement) ? document.activeElement.value : null;
    render();
    if (at != null) [...list.querySelectorAll('input')].find((x) => x.value === at)?.focus({ preventScroll: true });
  });

  function render() {
    const everyone = people() || [];
    const typed = clean(q.value);
    const all = whoOrder(everyone, recent());
    const max = WHO_ROWS * gridCols(list);
    const place = peopleAt(photo(), () => { if (!clean(q.value)) render(); });
    const shown = typed ? filterPeople(all, typed).slice(0, max) : defaultShown(all, { isOn, max, cols: gridCols(list), recent: recent(), place, tagged: tagged() });
    list.replaceChildren(...shown.map((person) => {
      const label = Object.assign(document.createElement('label'), { className: 'check' });
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: person.id, checked: !!isOn(person.id) });
      cb.addEventListener('change', () => {
        toggle(person, cb.checked);
        // Picked from a search: clear it, ready for the next name. Otherwise rows stay put under the finger.
        if (clean(q.value)) clear(); else if (cb.checked) soon();
      });
      // The checkbox stays first inside the label, so tapping the name ticks it (a label works its first control);
      // CSS shows the ☆ in front of it (order: -1).
      label.append(cb, Object.assign(document.createElement('span'), { className: 'who-name', textContent: person.name, title: person.name }), pinButton(person, render));
      return label;
    }));
    if (!everyone.length) list.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: onAdd ? 'Type a name above to add someone.' : 'No one is on the family list yet.' }));
    else if (typed && !shown.length) {
      missing();
      list.append(Object.assign(document.createElement('p'), { className: 'muted small-text', textContent: `No one called “${typed}”.` }));
    }
    addWrap.hidden = !onAdd || !isNewName(everyone, typed);
    addBtn.textContent = `＋ Add “${typed}”`;
    const left = everyone.length - shown.length;
    more.hidden = !!typed || left <= 0;
    more.textContent = `Type to find ${left === 1 ? 'the 1 other person' : `the other ${left} people`}.`;
  }

  function clear() {
    q.value = '';
    render();
    if (window.matchMedia?.('(any-pointer: fine)').matches) q.focus();
  }

  function pick(person) {
    if (isOn(person.id)) { say(`${person.name} is already ticked.`); clear(); return; }
    toggle(person, true);
    say(`Ticked ${person.name}.`);
    clear();
  }

  async function addTyped() {
    const name = clean(q.value);
    if (!onAdd || !isNewName(people() || [], name)) return;
    addBtn.disabled = true;
    try {
      const person = await onAdd(name);
      if (person) pick(person); else clear();
    } catch (err) { say(err.message); }
    finally { addBtn.disabled = false; }
  }

  q.addEventListener('input', () => { say(''); render(); });
  q.addEventListener('keydown', (e) => {
    const typed = clean(q.value);
    if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); clear(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!typed) return;
    const everyone = people() || [];
    const exact = everyone.find((p) => p.name.toLowerCase() === typed.toLowerCase());
    const hits = filterPeople(whoOrder(everyone, recent()), typed);
    if (exact) pick(exact);
    else if (hits.length) pick(hits[0]);
    else addTyped();
  });
  addBtn.addEventListener('click', addTyped);
  render();
  loadTogether().then(() => { if (!clean(q.value)) render(); });
  return { render, clear, input: q };
}
