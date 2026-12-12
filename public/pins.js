// Pinned people: each person using the site can pin the names they tag most, so those come first
// in the "Who is in this photo?" ticks, the "Who is this?" face menu and the tag-people buttons,
// with everyone else in name order below. The site has one shared family password and no
// personal accounts, so family pins are kept on this device (like the name typed for comments).
// The admin login is one person, so the admin's pins are also saved on the site
// and come back on every computer the admin logs in on (via /api/me; see usePins below).

const KEY = 'fp_pinned_people';
let syncToSite = false; // true once /api/me says this is the admin

/**
 * Called with the /api/me answer (common.js whoAmI). For the admin, the site's saved pins replace
 * this device's; if the site has none saved yet, this device's pins are sent up to start it.
 */
export function usePins(me) {
  if (me?.role !== 'admin') return;
  syncToSite = true;
  if (Array.isArray(me.pins)) writePins(new Set(me.pins.map(Number).filter(Number.isFinite)));
  else if (pinnedIds().size) saveToSite(pinnedIds());
}

function writePins(pins) {
  try { localStorage.setItem(KEY, JSON.stringify([...pins])); } catch { /* private mode: pins last this visit only */ }
}

function saveToSite(pins) {
  fetch('/api/admin/pins', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [...pins] }) }).catch(() => { /* kept on this device; sent again with the next pin */ });
}

/** Ids pinned on this device (numbers, as people ids are). */
export function pinnedIds() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return new Set(Array.isArray(list) ? list.map(Number).filter(Number.isFinite) : []);
  } catch { return new Set(); }
}

export function isPinned(id) { return pinnedIds().has(Number(id)); }

/** Pins or unpins someone; returns true if they're pinned now. */
export function togglePin(id) {
  const pins = pinnedIds();
  const n = Number(id);
  pins.has(n) ? pins.delete(n) : pins.add(n);
  writePins(pins);
  if (syncToSite) saveToSite(pins);
  return pins.has(n);
}

/** Pinned people first, then everyone else, each group in name order. Doesn't change `people`. */
export function pinnedFirst(people, pins = pinnedIds()) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const on = (p) => pins.has(Number(p.id));
  return [...people.filter(on).sort(byName), ...people.filter((p) => !on(p)).sort(byName)];
}

/** Where `person` goes in a list already in pinnedFirst order: compares like pinnedFirst. Negative = before `other`. */
export function pinOrder(person, other, pins = pinnedIds()) {
  const a = pins.has(Number(person.id)), b = pins.has(Number(other.id));
  if (a !== b) return a ? -1 : 1;
  return person.name.localeCompare(other.name);
}

/** A small ☆/★ button that pins or unpins `person`, then calls `onChange(pinned)`. */
export function pinButton(person, onChange = () => {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pin-btn';
  const draw = (on) => {
    b.textContent = on ? '★' : '☆';
    b.title = on ? `Unpin ${person.name}` : `Pin ${person.name} to the top`;
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(on));
  };
  draw(isPinned(person.id));
  b.addEventListener('click', (e) => {
    // Inside a label (Review ticks): don't tick the box too.
    e.preventDefault(); e.stopPropagation();
    const on = togglePin(person.id);
    draw(on);
    onChange(on);
  });
  return b;
}
