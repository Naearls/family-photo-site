// Timeline page: loads photos newest first, grouped by month. Photos sent in one email
// (or one upload) are shown together as a single "Grandma sent 8 photos" card.
import { $, MONTHS, MONTH, api, asDate, isPdf, localToday, noPicture, setupPage, tile, thumb, useTile, withAge } from './common.js';
import { showPhotos } from './viewer.js';
import { showHeicFallback } from './heic.js';
import { fingerprintWhenLoaded } from './fingerprint.js';
import { startGrowing } from './growing-up.js';
import { showLooksLike, hideLooksLike } from './looks-like.js';
import { pickable, selectButton } from './pick-photos.js';

const state = { photos: [], nextOffset: 0, loading: false, order: [] };
const GROUP_MIN = 3; // this many photos from one email in the same month become one card
const expanded = new Set(); // groups opened one at a time
const collapsed = new Set(); // groups closed one at a time while "Expand all" is on
let expandAll = false;
try { expandAll = localStorage.getItem('expandAll') === '1'; } catch {}
const isOpen = (key) => (expandAll ? !collapsed.has(key) : expanded.has(key));
let filters = { people: [], tags: [], years: [] };
let searchTimer = null;
let timelineLoaded = false; // the timeline waits while the page opens straight into Growing up
let near = null; // "See more photos from this location": the photo whose place we're showing
let kind = ''; // "Show": '' for everything, or 'photo', 'video' or 'pdf' (src/media-kind.js)
const KIND_NAMES = { photo: 'photos', video: 'videos', pdf: 'PDFs' };

function params() {
  const q = new URLSearchParams();
  const text = $('q').value.trim();
  if (text) q.set('q', text);
  if ($('mode').checked) q.set('mode', 'any');
  if ($('manual').checked) q.set('manual', '1');
  if ($('exact').checked) q.set('exact', '1');
  if (near) q.set('near', near);
  if (kind) q.set('type', kind);
  return q;
}

function describe(u) {
  if (!u) return '';
  const fmt = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const parts = [];
  const aged = new Set(u.ages.map((a) => a.name));
  const ppl = u.people.filter((n) => !aged.has(n));
  if (ppl.length) parts.push(ppl.join($('mode').checked ? ' or ' : ' and '));
  for (const a of u.ages) parts.push(a.missingBirthday ? `${a.name} age ${a.age} (needs a birthday on the admin page)` : `${a.name} at age ${a.age}`);
  // Similar words found too (src/similar.js): "#pool (also swimming, swim…)".
  const also = (t) => {
    const list = u.similar?.[t];
    if (!list?.length) return '';
    return ` (also ${list.slice(0, 3).join(', ')}${list.length > 3 ? '…' : ''})`;
  };
  for (const t of u.tags) parts.push(`#${t}${also(t)}`);
  for (const w of u.words) parts.push(`“${w}”${also(w)}`);
  for (const r of u.ranges) parts.push(r.from === r.to ? fmt(r.from) : `${fmt(r.from)} – ${fmt(r.to)}`);
  for (const md of u.monthDays) parts.push(`${MONTHS[+md.slice(0, 2) - 1]} ${+md.slice(3)}, any year`);
  for (const m of u.months) parts.push(`${MONTHS[m - 1]}, any year`);
  if (u.manualOnly && (u.tags.length || u.words.length)) parts.push('manual tags only');
  if (u.exact && (u.tags.length || u.words.length)) parts.push('exact match only');
  if (kind) parts.push(`${KIND_NAMES[kind]} only`);
  if (u.near) parts.push(u.near.found ? 'taken at the same place' : 'that photo has no location');
  return parts.length ? `Showing: ${parts.join(' · ')}` : '';
}

// ---- Suggestions as you type ----
function suggestions(text) {
  const words = text.split(/\s+/);
  const last = (words.pop() || '').toLowerCase().replace(/^[#@]/, '');
  if (last.length < 1) return [];
  const out = [];
  for (const p of filters.people) if (p.name.toLowerCase().startsWith(last) || p.name.toLowerCase().split(' ')[0].startsWith(last)) out.push({ label: p.name, kind: 'Person', value: p.name.split(' ')[0] });
  for (const t of filters.tags) if (t.tag.startsWith(last)) out.push({ label: `#${t.tag}`, kind: `${t.count} photo${t.count === 1 ? '' : 's'}`, value: t.tag });
  for (const m of MONTHS) if (last.length >= 2 && m.toLowerCase().startsWith(last)) out.push({ label: m, kind: 'Month', value: m });
  for (const y of filters.years) if (y.year.startsWith(last)) out.push({ label: y.year, kind: 'Year', value: y.year });
  if ('on this day'.startsWith(last) && last.length >= 2) out.push({ label: 'On this day', kind: 'Past years', value: 'on this day' });
  if (last === 'age' || /^ag/.test(last)) for (const p of filters.people.filter((x) => x.birthday)) out.push({ label: `${p.name.split(' ')[0]} age …`, kind: 'Age', value: `${p.name.split(' ')[0]} age` , replaceAll: false });
  return out.slice(0, 8);
}

function showSuggestions() {
  const list = $('suggest');
  const items = suggestions($('q').value);
  list.replaceChildren();
  list.hidden = !items.length || document.activeElement !== $('q');
  for (const it of items) {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.append(Object.assign(document.createElement('span'), { textContent: it.label }), Object.assign(document.createElement('small'), { textContent: it.kind }));
    li.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const words = $('q').value.split(/\s+/); words.pop();
      $('q').value = [...words, it.value].join(' ') + ' ';
      list.hidden = true;
      reload();
    });
    list.append(li);
  }
}

async function init() {
  // Who is looking, the search suggestions and the first photos are all asked for at once, not one after another.
  const pageReady = setupPage();
  const filtersReady = api('/api/filters').catch((err) => { console.warn('Search suggestions not loaded', err); return null; });
  const q = new URLSearchParams(location.search);
  if (q.get('q')) $('q').value = q.get('q');
  if (q.get('tag')) $('q').value = q.get('tag');
  $('mode').checked = q.get('mode') === 'any';
  $('manual').checked = q.get('manual') === '1';
  $('exact').checked = q.get('exact') === '1';
  near = q.get('near');
  kind = KIND_NAMES[q.get('type')] ? q.get('type') : ''; // the Show buttons come with the filters, below
  $('q').addEventListener('input', () => {
    showSuggestions();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(reload, 400);
  });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { $('suggest').hidden = true; clearTimeout(searchTimer); reload(); $('q').blur(); } });
  $('q').addEventListener('focus', showSuggestions);
  $('q').addEventListener('blur', () => { $('suggest').hidden = true; });
  $('mode').addEventListener('change', reload);
  $('manual').addEventListener('change', reload);
  $('exact').addEventListener('change', reload);
  $('filters-toggle').addEventListener('click', () => showFilters($('filters').hidden));
  $('surprise').addEventListener('click', surprise);
  $('surprise').after(selectButton()); // tick several photos to share or add to an album (pick-photos.js)
  $('clear').addEventListener('click', () => { near = null; $('q').value = ''; $('mode').checked = false; $('manual').checked = false; $('exact').checked = false; kind = ''; showKind(); reload(); });
  $('more').addEventListener('click', loadMore);
  $('expand-all').addEventListener('click', () => {
    expandAll = !expandAll;
    expanded.clear(); collapsed.clear();
    try { localStorage.setItem('expandAll', expandAll ? '1' : '0'); } catch {}
    render();
  });
  if (q.get('grow') === '1') setGrowing(true);
  else reload();
  filters = (await filtersReady) || filters;
  setUpKinds(filters.types || [], q.get('type'));
  await pageReady;
}

/**
 * The "Show: All / Photos / Videos / PDFs" buttons. Only the kinds the site has are offered (a kind in the
 * link stays offered, so an old link still shows what it's filtered to), and none when everything is photos.
 */
function setUpKinds(present, fromLink) {
  kind = KIND_NAMES[fromLink] ? fromLink : '';
  const offered = new Set([...present, kind].filter(Boolean));
  const box = $('type-filter');
  box.hidden = offered.size < 2 && !kind;
  for (const btn of box.querySelectorAll('[data-type]')) {
    btn.hidden = !!btn.dataset.type && !offered.has(btn.dataset.type);
    btn.addEventListener('click', () => {
      if (kind === btn.dataset.type) return;
      kind = btn.dataset.type;
      showKind();
      reload();
    });
  }
  showKind();
}

function showKind() {
  countFilters();
  for (const btn of $('type-filter').querySelectorAll('[data-type]')) btn.setAttribute('aria-pressed', String(btn.dataset.type === kind));
}

/** The Filters button: opens the search settings, and shows how many are switched on. */
function showFilters(open) {
  $('filters').hidden = !open;
  $('filters-toggle').setAttribute('aria-expanded', String(open));
}
function countFilters() {
  const n = [$('manual').checked, $('exact').checked, !!kind].filter(Boolean).length;
  $('filters-n').textContent = n;
  $('filters-n').hidden = !n;
  $('filters-toggle').classList.toggle('on', n > 0);
}

/** Switches between the timeline and the Growing up view (public/growing-up.js). */
function setGrowing(on) {
  document.body.classList.toggle('growing', on);
  $('grow-view').hidden = !on;
  if (on) startGrowing();
  else if (!timelineLoaded) reload();
  else { const q = params(); history.replaceState(null, '', q.toString() ? `?${q}` : location.pathname); }
}

/** Opens a photo picked at random (from the current search, if any). Swiping on shows another one. */
async function surprise() {
  const pick = async () => {
    const q = params(); q.set('random', '1'); q.set('today', localToday());
    return (await api(`/api/photos?${q}`)).photos[0];
  };
  const btn = $('surprise');
  btn.disabled = true;
  try {
    const first = await pick();
    if (!first) { $('understood').textContent = 'No photos to pick from yet.'; return; }
    const list = [first];
    showPhotos(list, 0, { more: async () => {
      // Avoid showing the same photo twice in a row when there are only a few.
      for (let i = 0; i < 3; i++) {
        const p = await pick();
        if (p && p.id !== list.at(-1).id) { list.push(p); break; }
      }
      return true;
    } });
  } catch (err) {
    $('understood').textContent = err.message;
  } finally { btn.disabled = false; }
}

function reload() {
  timelineLoaded = true;
  const q = params();
  history.replaceState(null, '', q.toString() ? `?${q}` : location.pathname);
  $('clear').hidden = !$('q').value.trim() && !near && !kind;
  countFilters();
  state.photos = []; state.nextOffset = 0;
  // A search still on its way is for the old words or filters: it's dropped (its token is out of date) rather
  // than holding this one up, which used to leave the old results showing under the new search.
  state.loading = false;
  hideLooksLike();
  $('timeline').replaceChildren();
  loadMore();
}

/** Loads the next page. Returns whether there are more after it (used by the viewer). */
async function loadMore() {
  if (state.loading || state.nextOffset === null) return state.nextOffset !== null;
  state.loading = true;
  const q = params(); q.set('offset', state.nextOffset); q.set('today', localToday());
  const token = (state.token = (state.token || 0) + 1);
  const data = await api(`/api/photos?${q}`).finally(() => { if (token === state.token) state.loading = false; });
  if (token !== state.token) return false; // a newer search started
  $('understood').textContent = describe(data.understood);
  $('mode-wrap').hidden = (data.understood?.people.length || 0) < 2;
  // "Photos that look like …" (looks-like.js): once per search, with its first page.
  if (!state.photos.length) {
    const text = $('q').value.trim();
    const guess = text && !near && !$('manual').checked && !$('exact').checked;
    if (guess) { q.delete('offset'); showLooksLike(text, data.understood, { query: q, found: data.photos.length > 0 }); } else hideLooksLike();
  }
  state.photos.push(...data.photos);
  state.nextOffset = data.nextOffset;
  render();
  $('more').hidden = data.nextOffset === null;
  const searching = !!$('q').value.trim() || !!near || !!kind;
  $('empty').hidden = state.photos.length > 0 || searching;
  $('nomatch').hidden = state.photos.length > 0 || !searching;
  return data.nextOffset !== null;
}

/**
 * Splits photos into months, and within a month gathers photos that arrived together.
 * Returns [{ month, items: [{ photo } | { group: { key, photos } }] }].
 */
export function layout(photos, min = GROUP_MIN) {
  const months = [];
  for (const p of photos) {
    const month = p.taken_at.slice(0, 7);
    if (months.at(-1)?.month !== month) months.push({ month, photos: [] });
    months.at(-1).photos.push(p);
  }
  return months.map(({ month, photos: list }) => {
    const counts = {};
    for (const p of list) if (p.batch_id) counts[p.batch_id] = (counts[p.batch_id] || 0) + 1;
    const groups = {};
    const items = [];
    for (const p of list) {
      if (p.batch_id && counts[p.batch_id] >= min) {
        if (!groups[p.batch_id]) items.push({ group: (groups[p.batch_id] = { key: `${month}|${p.batch_id}`, photos: [] }) });
        groups[p.batch_id].photos.push(p);
      } else items.push({ photo: p });
    }
    return { month, items };
  });
}

/** "Grandma sent 8 photos: Beach day" */
export function groupTitle(photos) {
  const by = photos[0].sent_by;
  const counts = {};
  for (const p of photos) if (p.caption) counts[p.caption] = (counts[p.caption] || 0) + 1;
  const caption = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const kinds = ['photos', photos.some((p) => p.content_type.startsWith('video/')) && 'videos', photos.some(isPdf) && 'PDFs'].filter(Boolean);
  const what = `${photos.length} ${kinds.length > 2 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds.join(' and ')}`;
  return `${by ? `${by} sent ${what}` : `${what[0].toUpperCase()}${what.slice(1)} sent together`}${caption ? `: ${caption}` : ''}`;
}

function render() {
  const tl = $('timeline');
  const scrollY = window.scrollY;
  const order = [];
  const open = (p) => showPhotos(order, order.indexOf(p), { more: async () => { const more = await loadMore(); order.splice(0, order.length, ...state.order); return more; } });
  const photoTile = (p) => {
    order.push(p);
    return pickable(tile(p, { label: p.people.length ? p.people.map((x) => withAge(x, p.taken_at)).join(', ') : '', onClick: () => open(p) }), p);
  };
  const months = layout(state.photos);
  const hasGroups = months.some((m) => m.items.some((it) => it.group));
  const toggle = $('expand-all');
  toggle.hidden = !hasGroups;
  toggle.setAttribute('aria-pressed', expandAll);
  toggle.textContent = expandAll ? 'Collapse all' : 'Expand all';
  const sections = months.map(({ month, items }) => {
    const sec = document.createElement('section');
    sec.className = 'month'; sec.dataset.month = month;
    const h = document.createElement('h2');
    h.textContent = MONTH.format(asDate(month + '-01'));
    const grid = document.createElement('div'); grid.className = 'grid';
    for (const it of items) {
      if (it.photo) { grid.append(photoTile(it.photo)); continue; }
      const g = it.group;
      const title = groupTitle(g.photos);
      if (isOpen(g.key)) {
        const box = document.createElement('div'); box.className = 'group-open';
        const head = document.createElement('div'); head.className = 'group-head';
        const less = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Show less' });
        less.addEventListener('click', () => { if (expandAll) collapsed.add(g.key); else expanded.delete(g.key); render(); });
        head.append(Object.assign(document.createElement('strong'), { textContent: title }), less);
        const inner = document.createElement('div'); inner.className = 'grid';
        for (const p of g.photos) inner.append(photoTile(p));
        box.append(head, inner);
        grid.append(box);
      } else {
        for (const p of g.photos) order.push(p);
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'tile group';
        btn.setAttribute('aria-label', `${title}. Tap to see them all.`);
        const mosaic = document.createElement('span'); mosaic.className = 'mosaic';
        // Videos and PDFs still waiting for their picture are left out of the little mosaic.
        for (const p of g.photos.filter((x) => !noPicture(x)).slice(0, 4)) {
          const img = document.createElement('img');
          img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
          if (!useTile(img, p, '(max-width: 480px) 17vw, 100px')) img.src = thumb(p);
          showHeicFallback(img, p, thumb);
          fingerprintWhenLoaded(img, p);
          mosaic.append(img);
        }
        btn.append(mosaic,
          Object.assign(document.createElement('span'), { className: 'count', textContent: `${g.photos.length}` }),
          Object.assign(document.createElement('span'), { className: 'names', textContent: title }));
        btn.addEventListener('click', () => { if (expandAll) collapsed.delete(g.key); else expanded.add(g.key); render(); });
        grid.append(pickable(btn, null, { group: g.photos })); // ticking the card picks all of them
      }
    }
    sec.append(h, grid);
    return sec;
  });
  tl.replaceChildren(...sections);
  state.order = order;
  window.scrollTo(0, scrollY);
}

if (typeof document !== 'undefined' && document.getElementById('timeline')) init();
