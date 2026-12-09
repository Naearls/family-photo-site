// Pinned people: each person using the site can pin the names they tag most, so those come first
// in the "Who is in this photo?" ticks, the "Who is this?" face menu and the tag-people buttons,
// with everyone else in name order below. The site has one shared family password and no
// personal accounts, so pins are kept on this device (like the name typed for comments).

const KEY = 'fp_pinned_people';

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
  try { localStorage.setItem(KEY, JSON.stringify([...pins])); } catch { /* private mode: pins last this visit only */ }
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
