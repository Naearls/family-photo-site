// The timeline's "Photos that look like …" row (describe-search.js): the picture model's own guesses, for a
// search with words in it that aren't a person or a date. When tags and captions already found photos, the
// guesses stay folded up behind a button so the sure results come first. Never with "Manual tags only" or
// "Exact match only" (app.js), and never photos that don't fit the people and dates typed.
// Computers search this way at once; phones ask first, since it downloads about 35 MB the first time.
import { $, api, tile, withAge } from './common.js';
import { showPhotos } from './viewer.js';
import { pickable } from './pick-photos.js';
import { describeSearch } from './describe-search.js';

const LOADED = 'describeLoaded'; // set once the words half has downloaded on this device
const loadedBefore = () => { try { return localStorage.getItem(LOADED) === '1'; } catch { return false; } };
const isPhone = () => typeof window !== 'undefined' && !window.matchMedia?.('(pointer: fine)').matches;
const MONTH_WORDS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*$/;

/**
 * The part of a search that describes what's in the photo: the typed words without people's names,
 * dates ("2024", "june to august", "on this day") and ages. Empty when there's nothing to describe.
 */
export function describedPart(text, understood = {}) {
  const names = new Set((understood.people || []).flatMap((n) => [n.toLowerCase(), ...n.toLowerCase().split(/\s+/)]));
  for (const a of understood.ages || []) if (a.name) for (const w of a.name.toLowerCase().split(/\s+/)) names.add(w);
  const hasDates = (understood.ranges || []).length || (understood.months || []).length || (understood.monthDays || []).length;
  const out = String(text || '').replace(/on this day/gi, ' ').split(/\s+/).filter((w) => {
    const bare = w.toLowerCase().replace(/^[#@~]/, '').replace(/['’]s$/, '').replace(/[^\p{L}\p{N}'-]/gu, '');
    if (!bare) return false;
    if (names.has(bare)) return false;
    if ((understood.ages || []).length && (bare === 'age' || /^\d{1,2}$/.test(bare))) return false;
    if (hasDates && (/^\d{1,4}(st|nd|rd|th)?$/.test(bare) || /^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(w) || /^\d{4}-\d{2}-\d{2}$/.test(w) || MONTH_WORDS.test(bare) || ['to', 'through', 'until', 'from'].includes(bare))) return false;
    return true;
  });
  const words = out.join(' ').replace(/^#/, '').trim();
  // A single word that is only a joining word says nothing about the photo.
  return /^(and|with|in|at|of|the|on|photos?|pictures?)?$/i.test(words) ? '' : words;
}

let current = 0; // the latest search; an older one finishing late is ignored

/**
 * Shows (or hides) the row for this search. `query` is the search as the timeline asked for it (its people,
 * dates and Show filter apply here too); `found` is whether the timeline has results of its own.
 */
export async function showLooksLike(text, understood, { query = new URLSearchParams(), found: haveResults = false } = {}) {
  const token = ++current;
  const box = $('looks');
  const what = describedPart(text, understood);
  if (!what) { box.hidden = true; return; }
  box.hidden = false;
  $('looks-title').textContent = `Photos that look like “${what}”`;
  const grid = $('looks-grid');
  const note = $('looks-note');
  grid.replaceChildren();
  grid.hidden = false;
  if (isPhone() && !loadedBefore()) {
    const go = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: 'Find them' });
    note.replaceChildren('The site can look through the photos themselves for this. The first time it downloads about 35 MB to this phone (Wi-Fi is best). ', go);
    go.addEventListener('click', () => { try { localStorage.setItem(LOADED, '1'); } catch {} showLooksLike(text, understood, { query, found: haveResults }); });
    return;
  }
  box.hidden = haveResults && loadedBefore(); // quietly, so the results below don't jump about
  note.textContent = loadedBefore() ? 'Looking…' : 'Getting ready to look through the photos themselves (about 35 MB, the first time only)…';
  let found;
  try {
    found = await describeSearch(what);
    try { localStorage.setItem(LOADED, '1'); } catch {}
  } catch (err) {
    if (token !== current) return;
    console.warn('Describe-it search failed', err);
    note.textContent = 'This browser couldn’t look through the photos for that.';
    return;
  }
  if (token !== current) return;
  const nothing = () => {
    // With results below there's nothing worth saying.
    if (haveResults) { box.hidden = true; return; }
    note.textContent = 'Nothing in the photos looks much like that yet (photos are looked at in the background, so newer ones may not be ready).';
  };
  if (!found.length) { nothing(); return; }
  const q = new URLSearchParams(query);
  q.set('looks', '1');
  q.set('ids', found.map((f) => f.id).join(','));
  const data = await api(`/api/photos?${q}`).catch(() => null);
  if (token !== current || !data) return;
  const byId = new Map(data.photos.map((p) => [p.id, p]));
  const list = found.map((f) => byId.get(f.id)).filter(Boolean);
  if (!list.length) { nothing(); return; }
  const about = 'These are guesses from the pictures themselves, best matches first.';
  box.hidden = false;
  if (haveResults) {
    $('looks-title').textContent = '';
    grid.hidden = true;
    const open = Object.assign(document.createElement('button'), {
      type: 'button', className: 'chip-toggle', textContent: `Show ${list.length} more that might look like “${what}”` });
    open.addEventListener('click', () => {
      $('looks-title').textContent = `Photos that might look like “${what}”`;
      note.textContent = about;
      grid.hidden = false;
    });
    note.replaceChildren(open);
  } else {
    note.textContent = about;
    $('nomatch').hidden = true; // "No photos match" is only about the tags and words
  }
  grid.replaceChildren(...list.map((p, i) => pickable(tile(p, {
    label: p.people.length ? p.people.map((x) => withAge(x, p.taken_at)).join(', ') : '',
    onClick: () => showPhotos(list, i),
  }), p)));
}

/** Hides the row (search cleared). */
export function hideLooksLike() {
  current++;
  const box = $('looks');
  if (box) box.hidden = true;
}
