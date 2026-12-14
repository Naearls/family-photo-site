// Suggests existing tags while someone types in a tags box ("beach, bir" → "birthday").
// Works on any input where tags are separated by commas, semicolons or #.

/** The part being typed right now: everything after the last separator. */
export function currentPart(text) {
  const m = String(text).match(/[^,;#]*$/);
  return m[0].trimStart();
}

const norm = (t) => String(t).toLowerCase().replace(/[\s_-]+/g, ' ').trim();

/** Up to `limit` existing tags matching what's being typed, skipping ones already in the box. Starts-with first. */
export function tagSuggestions(text, tags, limit = 6) {
  const part = norm(currentPart(text));
  if (!part) return [];
  const done = new Set(String(text).split(/[,;#]/).slice(0, -1).map(norm));
  const usable = tags.filter((t) => !done.has(t) && t !== part);
  const starts = usable.filter((t) => t.startsWith(part) || t.split(' ').some((w) => w.startsWith(part)));
  const contains = usable.filter((t) => !starts.includes(t) && t.includes(part));
  return [...starts.sort((a, b) => (b.startsWith(part) - a.startsWith(part))), ...contains].slice(0, limit);
}

/** Replaces the part being typed with the chosen tag and leaves the box ready for the next one. */
export function applyTag(text, tag) {
  const keep = String(text).slice(0, String(text).length - String(text).match(/[^,;#]*$/)[0].length);
  const before = keep.replace(/\s*$/, '');
  return `${before}${before ? ' ' : ''}${tag}, `;
}

let tagsPromise = null;
/** Every tag on the site (most used first), loaded once per page. */
export function loadTags() {
  tagsPromise ||= fetch('/api/tags', { credentials: 'same-origin' }) // every tag, most used first
    .then((r) => (r.ok ? r.json() : { tags: [] }))
    .then((d) => (d.tags || []).map((t) => t.tag))
    .catch(() => []);
  return tagsPromise;
}

/**
 * Adds tags just saved on this page to the suggestions, so a tag typed on one photo is offered on the
 * next one without reloading the page. Changes the same list loadTags() gave out.
 */
export async function addKnownTags(tags) {
  const list = await loadTags();
  for (const t of tags.map((x) => String(x).toLowerCase().trim()).filter(Boolean)) {
    if (!list.includes(t)) list.unshift(t);
  }
}

/** Turns on suggestions for a tags input. Safe to call on inputs added later (e.g. one per uploaded photo). */
export function attachTagComplete(input) {
  if (input.dataset.tagComplete) return;
  input.dataset.tagComplete = '1';
  input.setAttribute('autocomplete', 'off');
  const list = document.createElement('ul');
  list.className = 'suggest tag-suggest';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  let items = [], active = -1;
  // On phones the list sits in the page right under the box instead of floating over it. A floating
  // (position: fixed) list drifts away from where taps land while the keyboard is open, so tapping a
  // suggestion on Review did nothing.
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch) list.classList.add('inline');

  const place = () => {
    if (touch) {
      const spot = input.closest('label') || input;
      if (spot.nextElementSibling !== list) spot.after(list);
      return;
    }
    (input.closest('dialog') || document.body).append(list);
    const r = input.getBoundingClientRect();
    Object.assign(list.style, { left: `${r.left}px`, top: `${r.bottom + 4}px`, width: `${Math.max(r.width, 180)}px` });
  };
  const close = () => { list.hidden = true; active = -1; };
  const choose = (tag) => {
    input.value = applyTag(input.value, tag);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.focus();
    close();
  };
  const render = () => {
    list.replaceChildren(...items.map((t, i) => {
      const li = Object.assign(document.createElement('li'), { textContent: `#${t}` });
      li.setAttribute('role', 'option');
      if (i === active) li.classList.add('active');
      // Stop the press taking focus from the input, but pick on click: picking on press hid the list
      // mid-click, so the click landed on whatever was behind it (on Review, the photo window, which closed).
      li.addEventListener('pointerdown', (e) => e.preventDefault());
      li.addEventListener('mousedown', (e) => e.preventDefault());
      li.addEventListener('click', (e) => { e.stopPropagation(); choose(t); });
      // Phones: pick when the finger lifts, unless it moved (scrolling). preventDefault stops the
      // phone from also sending a click (and from taking focus off the box and closing the list first).
      let start = null;
      li.addEventListener('touchstart', (e) => { const p = e.touches[0]; start = { x: p.clientX, y: p.clientY }; }, { passive: true });
      li.addEventListener('touchend', (e) => {
        const p = e.changedTouches[0];
        const tap = start && Math.abs(p.clientX - start.x) < 10 && Math.abs(p.clientY - start.y) < 10;
        start = null;
        if (!tap || !e.cancelable) return;
        e.preventDefault(); e.stopPropagation();
        choose(t);
      });
      return li;
    }));
    list.hidden = !items.length;
    if (items.length) place();
  };
  const update = async (e) => {
    if (e?.isTrusted === false) return; // our own change after picking a tag
    const tags = await loadTags();
    items = tagSuggestions(input.value, tags);
    active = -1;
    render();
  };
  input.addEventListener('input', update);
  input.addEventListener('focus', update);
  input.addEventListener('blur', () => setTimeout(close, 100));
  input.addEventListener('keydown', (e) => {
    if (list.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { active = (active + 1) % items.length; render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = (active - 1 + items.length) % items.length; render(); e.preventDefault(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) { choose(items[active]); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); e.stopPropagation(); e.preventDefault(); }
  });
  window.addEventListener('scroll', () => { if (!list.hidden) place(); }, true);
}
