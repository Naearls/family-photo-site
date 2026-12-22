// Photo book page: lays the year's picked photos out as printable pages (cover, month by month,
// back page). Printing uses the page size chosen here, so Save as PDF gives a ready-to-print file.
import { $, MONTHS, api, asDate, full, setupPage } from './common.js';
import { roughDateLabel } from './date-input.js';

const SIZES = { '8x8': [8, 8], '8.5x11': [8.5, 11], '11x8.5': [11, 8.5] };
const SHORT_DAY = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
// Photos taken out are remembered per book: a year book keeps its old key.
const removedKey = (sel) => (sel.kind === 'year' ? `fp_book_removed_${sel.year}` : `fp_book_removed_${sel.kind}:${sel.value}|${sel.year || ''}`)
  + (sel.people ? `|who:${sel.people}` : '');
const KINDS = { place: 'Place', tag: 'Tag', album: 'Album' };
const ALBUM_GROUPS = [['family', 'Family albums'], ['trip', 'Trips'], ['birthday', 'Birthdays'], ['holiday', 'Holidays'], ['memory', 'In memory']];

const score = (p) => 3 * (p.hearts || 0) + 2 * (p.comments || 0) + (p.people || 0) + (p.caption ? 2 : 0);

/**
 * Splits the photos into pages, month by month. A month's first page has its name and up to
 * two photos; after that pages hold four. The standout photos (most loved) get a page each.
 * Returns [{ month, heading, photos }].
 */
export function paginate(photos, { heroShare = 0.08 } = {}) {
  const ranked = [...photos].sort((a, b) => score(b) - score(a));
  const heroCut = Math.floor(photos.length * heroShare);
  const heroes = new Set(ranked.slice(0, heroCut).filter((p) => score(p) >= 3).map((p) => p.id));
  const pages = [];
  let month = null;
  let open = null; // page still taking photos
  for (const p of photos) {
    const m = p.taken_at.slice(0, 7);
    if (m !== month) {
      month = m;
      open = { month: m, heading: true, photos: [] };
      pages.push(open);
    }
    if (heroes.has(p.id) && !(open.heading && !open.photos.length)) {
      open = { month: m, heading: false, photos: [p], hero: true };
      pages.push(open);
      continue;
    }
    const room = open.heading ? 2 : 4;
    if (open.photos.length >= room || open.hero) {
      open = { month: m, heading: false, photos: [] };
      pages.push(open);
    }
    open.photos.push(p);
  }
  return pages.filter((pg) => pg.photos.length);
}

/** Up to four photos for the cover: the most loved, in date order. */
export function coverPhotos(photos) {
  return [...photos].sort((a, b) => score(b) - score(a)).slice(0, 4).sort((a, b) => a.taken_at.localeCompare(b.taken_at));
}

/** Month heading: "June", or "June 2024" when the book has more than one year. */
export function monthHeading(month, manyYears) {
  const name = MONTHS[+month.slice(5) - 1];
  return manyYears ? `${name} ${month.slice(0, 4)}` : name;
}

/** "2024", "2019 – 2024" or "" for the photos' years. */
export function yearsLabel(photos) {
  if (!photos.length) return '';
  const a = photos[0].taken_at.slice(0, 4), b = photos.at(-1).taken_at.slice(0, 4);
  return a === b ? a : `${a} – ${b}`;
}

/** "June 15 · Emma, Jack · Beach day" */
export function captionFor(p) {
  const when = roughDateLabel(p.taken_at, p.date_precision) || SHORT_DAY.format(asDate(p.taken_at));
  return [when, p.names, p.caption].filter(Boolean).join(' · ');
}

const state = { data: null, removed: new Set(), siteName: '', sel: null, who: new Set(), people: [], lists: { years: [], places: [], tags: null, albums: null } };

function readRemoved(sel) {
  try { return new Set(JSON.parse(localStorage.getItem(removedKey(sel)) || '[]')); } catch { return new Set(); }
}
function saveRemoved() {
  try { localStorage.setItem(removedKey(state.sel), JSON.stringify([...state.removed])); } catch { /* private mode */ }
}

function setPageSize() {
  const [w, h] = SIZES[$('size').value] || SIZES['8x8'];
  document.documentElement.style.setProperty('--pw', `${w}in`);
  document.documentElement.style.setProperty('--ph', `${h}in`);
  let style = $('page-size');
  if (!style) { style = Object.assign(document.createElement('style'), { id: 'page-size' }); document.head.append(style); }
  style.textContent = `@page { size: ${w}in ${h}in; margin: 0; }`;
  document.body.dataset.shape = w === h ? 'square' : w > h ? 'wide' : 'tall';
}

function figure(p, { big = false } = {}) {
  const fig = Object.assign(document.createElement('figure'), { className: big ? 'bk-fig bk-big' : 'bk-fig' });
  const img = Object.assign(document.createElement('img'), { src: full(p), alt: p.caption || '', decoding: 'async' });
  img.addEventListener('load', progress); img.addEventListener('error', progress);
  const x = Object.assign(document.createElement('button'), { type: 'button', className: 'bk-remove no-print', textContent: '×', title: 'Take this photo out of the book' });
  x.addEventListener('click', () => { state.removed.add(p.id); saveRemoved(); render(); });
  fig.append(img, x, Object.assign(document.createElement('figcaption'), { textContent: captionFor(p) }));
  return fig;
}

function page(cls) { return Object.assign(document.createElement('section'), { className: `bk-page ${cls}` }); }

function render() {
  const d = state.data;
  const photos = d.photos.filter((p) => !state.removed.has(p.id));
  $('restore').hidden = !state.removed.size;
  const book = $('book');
  if (!photos.length) {
    book.replaceChildren();
    $('book-status').textContent = d.total ? 'Every photo was taken out. Put some back to make the book.'
      : state.who.size ? 'No photos with those people for that choice. Try other people or another choice.' : 'No photos for that choice yet. Try another one.';
    return;
  }
  const pages = [];
  const span = yearsLabel(photos);
  const manyYears = span.includes('–');

  const cover = page('bk-cover');
  const grid = Object.assign(document.createElement('div'), { className: `bk-collage n${Math.min(4, coverPhotos(photos).length)}` });
  for (const p of coverPhotos(photos)) {
    const img = Object.assign(document.createElement('img'), { src: full(p), alt: '', decoding: 'async' });
    img.addEventListener('load', progress); img.addEventListener('error', progress);
    grid.append(img);
  }
  cover.append(grid, Object.assign(document.createElement('h1'), { textContent: $('title').value || defaultTitle() }));
  pages.push(cover);

  for (const pg of paginate(photos)) {
    const el = page(`bk-n${pg.photos.length}${pg.hero ? ' bk-hero' : ''}${pg.heading ? ' bk-first' : ''}`);
    if (pg.heading) el.append(Object.assign(document.createElement('h2'), { textContent: monthHeading(pg.month, manyYears) }));
    const cells = Object.assign(document.createElement('div'), { className: 'bk-cells' });
    cells.append(...pg.photos.map((p) => figure(p, { big: pg.hero || pg.photos.length === 1 })));
    el.append(cells);
    pages.push(el);
  }

  const back = page('bk-back');
  back.append(Object.assign(document.createElement('p'), { textContent: state.sel.kind === 'year' ? state.sel.year : [bookName(), span].filter(Boolean).join(' · ') }),
    Object.assign(document.createElement('p'), { className: 'small-text', textContent: `${photos.length} photos, chosen from ${d.total} sent in by ${d.senders} family member${d.senders === 1 ? '' : 's'}.` }),
    Object.assign(document.createElement('p'), { className: 'small-text', textContent: state.siteName }));
  pages.push(back);

  pages.forEach((el, i) => { if (i > 0 && i < pages.length - 1) el.append(Object.assign(document.createElement('span'), { className: 'bk-num', textContent: String(i) })); });
  book.replaceChildren(...pages);
  state.waiting = book.querySelectorAll('img').length;
  progress(null);
}

function progress(e) {
  if (e) state.waiting--;
  const left = Math.max(0, state.waiting);
  const pagesCount = $('book').querySelectorAll('.bk-page').length;
  $('book-status').textContent = left ? `Loading photos… ${left} to go` : `${pagesCount} pages, ready to print.`;
}

/** What the book is of, from the page's choices: { kind, value, year }. */
function readChoice() {
  const kind = $('kind').value;
  return { kind, value: kind === 'year' ? '' : $('pick').value, year: $('year').value, people: [...state.who].sort((a, b) => a - b).join(',') };
}

/** The place, tag or album's name, as shown in the pick list (without its count). */
function bookName() {
  const o = $('pick').selectedOptions[0];
  return state.sel.kind === 'year' ? '' : (o?.dataset.name || state.data?.title || '');
}

function defaultTitle() {
  const sel = state.sel;
  if (sel.kind === 'year') return `${state.siteName} · ${sel.year}`;
  const photos = state.data ? state.data.photos.filter((p) => !state.removed.has(p.id)) : [];
  return [bookName(), sel.year || yearsLabel(photos)].filter(Boolean).join(' · ');
}

function bookQuery(sel) {
  const q = new URLSearchParams();
  if (sel.kind !== 'year') q.set(sel.kind, sel.value);
  if (sel.year) q.set('year', sel.year);
  if (sel.people) q.set('people', sel.people);
  return q;
}

function saveUrl() {
  const q = bookQuery(readChoice());
  q.set('size', $('size').value); q.set('count', $('count').value);
  history.replaceState(null, '', `/book?${q}`);
}

async function load() {
  const sel = readChoice();
  state.sel = sel;
  if (sel.kind !== 'year' && !sel.value) {
    $('book').replaceChildren();
    $('book-status').textContent = `No ${sel.kind}s to make a book from yet.`;
    return;
  }
  state.removed = readRemoved(sel);
  $('book-status').textContent = 'Choosing photos…';
  const q = bookQuery(sel);
  q.set('count', $('count').value);
  const data = await api(`/api/book?${q}`);
  if (JSON.stringify(readChoice()) !== JSON.stringify(sel)) return; // changed again while this one loaded
  state.data = data;
  if (!$('title').dataset.touched) $('title').value = defaultTitle();
  saveUrl();
  render();
}

const opt = (label, value, name) => { const o = new Option(label, value); if (name) o.dataset.name = name; return o; };
const n = (c) => `${c} photo${c === 1 ? '' : 's'}`;

/** Fills the Year list: just the years for a year book, "Any year" first for the others. */
function fillYears(keep) {
  const kind = $('kind').value;
  const list = $('year');
  list.replaceChildren(...(kind === 'year' ? [] : [opt('Any year', '')]), ...state.lists.years.map((y) => opt(kind === 'year' ? `${y.year} (${n(y.count)})` : y.year, y.year)));
  if (keep !== undefined && [...list.options].some((o) => o.value === keep)) list.value = keep;
  else if (kind === 'year') {
    // Last year is the usual book; this year while it's still going is there too.
    const lastYear = String(new Date().getFullYear() - 1);
    list.value = state.lists.years.some((y) => y.year === lastYear) ? lastYear : state.lists.years[0]?.year || '';
  } else list.value = '';
}

/** Fills the Place / Tag / Album list (fetching tags and albums the first time they're needed). */
async function fillPick(keep) {
  const kind = $('kind').value;
  $('pick-field').hidden = kind === 'year';
  if (kind === 'year') return;
  $('pick-label').textContent = KINDS[kind];
  const list = $('pick');
  if (kind === 'place') {
    list.replaceChildren(...state.lists.places.map((p) => opt(`${p.name} (${n(p.count)})`, p.name, p.name)));
  } else if (kind === 'tag') {
    state.lists.tags ??= (await api('/api/tags')).tags.filter((t) => t.count >= 2);
    list.replaceChildren(...state.lists.tags.map((t) => opt(`#${t.tag} (${n(t.count)})`, t.tag, t.tag.replace(/^\w/, (c) => c.toUpperCase()))));
  } else {
    state.lists.albums ??= (await api('/api/albums')).albums.filter((a) => a.kind !== 'tag' && a.count > 0);
    list.replaceChildren(...ALBUM_GROUPS.map(([k, label]) => {
      const g = Object.assign(document.createElement('optgroup'), { label });
      g.append(...state.lists.albums.filter((a) => a.kind === k).map((a) => opt(`${a.title} (${n(a.count)})`, a.key, a.title)));
      return g;
    }).filter((g) => g.children.length));
  }
  if (keep && [...list.options].some((o) => o.value === keep)) list.value = keep;
}

/** "Everyone", "Ian, Zoey" or "Ian, Zoey and 3 more". */
export function whoSummary(names) {
  if (!names.length) return 'Everyone';
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** The Who's in it chips: everyone who is in some photo. */
function fillWho() {
  const chips = state.people.map((p) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: p.name });
    b.setAttribute('aria-pressed', String(state.who.has(p.id)));
    b.addEventListener('click', () => {
      if (state.who.has(p.id)) state.who.delete(p.id); else state.who.add(p.id);
      b.setAttribute('aria-pressed', String(state.who.has(p.id)));
      whoChanged();
    });
    return b;
  });
  $('who').replaceChildren(...chips);
  showWho();
}
function showWho() {
  $('who-summary').textContent = whoSummary(state.people.filter((p) => state.who.has(p.id)).map((p) => p.name));
  $('who-clear').hidden = !state.who.size;
}
let whoTimer = 0;
function whoChanged() {
  showWho();
  // Wait a moment so picking several people loads the book once.
  clearTimeout(whoTimer);
  whoTimer = setTimeout(load, 600);
}

async function init() {
  const me = await setupPage();
  state.siteName = me.siteName;
  const q = new URLSearchParams(location.search);
  const [{ years, places }, filters] = await Promise.all([api('/api/book?lists=1'), api('/api/filters').catch(() => ({ people: [] }))]);
  state.people = (filters.people || []).filter((p) => p.count > 0); // A to Z, as /api/filters gives them
  for (const id of String(q.get('people') || '').split(',').map(Number)) if (state.people.some((p) => p.id === id)) state.who.add(id);
  fillWho();
  $('who-box').hidden = !state.people.length;
  if (state.who.size) $('who-box').open = true;
  if (!years.length) { $('book-status').textContent = 'No photos yet.'; return; }
  state.lists.years = years;
  state.lists.places = places || [];
  const kind = ['place', 'tag', 'album'].find((k) => q.get(k)) || 'year';
  $('kind').value = kind;
  fillYears(q.get('year') ?? undefined);
  await fillPick(q.get(kind));
  if (q.get('size') && SIZES[q.get('size')]) $('size').value = q.get('size');
  if (q.get('count')) $('count').value = q.get('count');
  setPageSize();
  const fresh = () => { delete $('title').dataset.touched; load(); };
  $('kind').addEventListener('change', async () => { fillYears(); await fillPick(); fresh(); });
  $('pick').addEventListener('change', fresh);
  $('year').addEventListener('change', fresh);
  $('count').addEventListener('change', load);
  $('size').addEventListener('change', () => { setPageSize(); saveUrl(); });
  $('title').addEventListener('input', () => { $('title').dataset.touched = '1'; const h = document.querySelector('.bk-cover h1'); if (h) h.textContent = $('title').value; });
  $('who-clear').addEventListener('click', () => { state.who.clear(); fillWho(); whoChanged(); });
  $('print').addEventListener('click', () => window.print());
  $('restore').addEventListener('click', () => { state.removed.clear(); saveRemoved(); render(); });
  await load();
}

if (typeof document !== 'undefined' && $('book')) init();
