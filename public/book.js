// Photo book page: lays the year's picked photos out as printable pages (cover, month by month,
// back page). Printing uses the page size chosen here, so Save as PDF gives a ready-to-print file.
import { $, MONTHS, api, asDate, full, setupPage } from './common.js';
import { roughDateLabel } from './date-input.js';

const SIZES = { '8x8': [8, 8], '8.5x11': [8.5, 11], '11x8.5': [11, 8.5] };
const SHORT_DAY = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
const removedKey = (year) => `fp_book_removed_${year}`;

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

/** "June 15 · Emma, Jack · Beach day" */
export function captionFor(p) {
  const when = roughDateLabel(p.taken_at, p.date_precision) || SHORT_DAY.format(asDate(p.taken_at));
  return [when, p.names, p.caption].filter(Boolean).join(' · ');
}

const state = { data: null, removed: new Set(), siteName: '' };

function readRemoved(year) {
  try { return new Set(JSON.parse(localStorage.getItem(removedKey(year)) || '[]')); } catch { return new Set(); }
}
function saveRemoved(year) {
  try { localStorage.setItem(removedKey(year), JSON.stringify([...state.removed])); } catch { /* private mode */ }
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
  x.addEventListener('click', () => { state.removed.add(p.id); saveRemoved(state.data.year); render(); });
  fig.append(img, x, Object.assign(document.createElement('figcaption'), { textContent: captionFor(p) }));
  return fig;
}

function page(cls) { return Object.assign(document.createElement('section'), { className: `bk-page ${cls}` }); }

function render() {
  const d = state.data;
  const photos = d.photos.filter((p) => !state.removed.has(p.id));
  $('restore').hidden = !state.removed.size;
  const book = $('book');
  const pages = [];

  const cover = page('bk-cover');
  const grid = Object.assign(document.createElement('div'), { className: `bk-collage n${Math.min(4, coverPhotos(photos).length)}` });
  for (const p of coverPhotos(photos)) {
    const img = Object.assign(document.createElement('img'), { src: full(p), alt: '', decoding: 'async' });
    img.addEventListener('load', progress); img.addEventListener('error', progress);
    grid.append(img);
  }
  cover.append(grid, Object.assign(document.createElement('h1'), { textContent: $('title').value || `${state.siteName} · ${d.year}` }));
  pages.push(cover);

  for (const pg of paginate(photos)) {
    const el = page(`bk-n${pg.photos.length}${pg.hero ? ' bk-hero' : ''}${pg.heading ? ' bk-first' : ''}`);
    if (pg.heading) el.append(Object.assign(document.createElement('h2'), { textContent: MONTHS[+pg.month.slice(5) - 1] }));
    const cells = Object.assign(document.createElement('div'), { className: 'bk-cells' });
    cells.append(...pg.photos.map((p) => figure(p, { big: pg.hero || pg.photos.length === 1 })));
    el.append(cells);
    pages.push(el);
  }

  const back = page('bk-back');
  back.append(Object.assign(document.createElement('p'), { textContent: `${d.year}` }),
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

async function load() {
  const year = $('year').value;
  state.removed = readRemoved(year);
  $('book-status').textContent = 'Choosing photos…';
  const data = await api(`/api/book?year=${year}&count=${$('count').value}`);
  state.data = data;
  if (!$('title').dataset.touched) $('title').value = `${state.siteName} · ${year}`;
  history.replaceState(null, '', `/book?${new URLSearchParams({ year, size: $('size').value, count: $('count').value })}`);
  render();
}

async function init() {
  const me = await setupPage();
  state.siteName = me.siteName;
  const q = new URLSearchParams(location.search);
  const { years } = await api('/api/book');
  if (!years.length) { $('book-status').textContent = 'No photos yet.'; return; }
  for (const y of years) $('year').append(new Option(`${y.year} (${y.count} photos)`, y.year));
  // Last year is the usual book; this year while it's still going is there too.
  const lastYear = String(new Date().getFullYear() - 1);
  $('year').value = q.get('year') && years.some((y) => y.year === q.get('year')) ? q.get('year') : years.some((y) => y.year === lastYear) ? lastYear : years[0].year;
  if (q.get('size') && SIZES[q.get('size')]) $('size').value = q.get('size');
  if (q.get('count')) $('count').value = q.get('count');
  setPageSize();
  $('year').addEventListener('change', () => { delete $('title').dataset.touched; load(); });
  $('count').addEventListener('change', load);
  $('size').addEventListener('change', () => { setPageSize(); history.replaceState(null, '', `/book?${new URLSearchParams({ year: $('year').value, size: $('size').value, count: $('count').value })}`); });
  $('title').addEventListener('input', () => { $('title').dataset.touched = '1'; const h = document.querySelector('.bk-cover h1'); if (h) h.textContent = $('title').value; });
  $('print').addEventListener('click', () => window.print());
  $('restore').addEventListener('click', () => { state.removed.clear(); saveRemoved($('year').value); render(); });
  await load();
}

if (typeof document !== 'undefined' && $('book')) init();
