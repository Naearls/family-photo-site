// Review page: new photos as a grid of small tiles. Faces are matched in the background,
// one photo at a time. Pick many photos to approve them or add people and tags together.
import { faceapi, loadModels, matchFaces, photoYear, drawBoxes } from './faces.js';
import { reguessStoredFaces } from './face-reguess.js';
import { localToday, whoAmI, useTile } from './common.js';
import { parseDateInput, dateBoxValue, NEEDS_DATE_SOURCES, pickedDatesText } from './date-input.js';
import { clickableFaces, askWho, NOT_THEM, filterPeople, isNewName } from './face-pick.js';
import { pinButton } from './pins.js';
import { rememberRecent, localRecent, rememberAdded, whoOrder, defaultShown, gridCols, whoPicker, WHO_ROWS, loadTogether, reorderSoon, peopleAt, samePlace } from './who-picker.js';
import { attachTagComplete } from './tag-complete.js';
import { attachTagChips } from './tag-chips.js';
import { closeOnBackdrop } from './dialog-close.js';
import { isHeic, convertPhoto } from './heic.js';
import { goFirst, doneFirst } from './calm.js';
import { loadPetModels, matchPets, describe as describePet } from './pets.js';
import { loadImage } from './faces.js';
import { checkPhoto, convertFirst, loadCheck } from './photo-check.js';
import { HELPER_LOCK, helperChannel, becomeHelper } from './photo-helper.js';
import { smallPreview, cancelPreview, previewsDone, standIn } from './small-preview.js';
import { loadTags, addKnownTags } from './tag-complete.js';
import { rememberTags, recentNotIn } from './recent-tags.js';
import { isPdf } from './pdf.js';
import { addToList, openList } from './share-list.js';
import { openAlbumPicker } from './album-picker.js';
import { openNamePlace } from './name-place.js';
import { openQuotePicker } from './quote-picker.js';
import { setFavorite, paintFavorite } from './favorite.js';
import { showHeicFallback } from './heic.js';
import { formatDuration, rememberLength, showLengthWhenVisible } from './video-length.js';
import { videoBar } from './video-seek.js';
import { louder } from './video-sound.js';
import { photoZoom, openOnDoubleTap } from './photo-zoom.js';
import { downloadPhotos, openPickShare } from './pick-photos.js';
import { openShare } from './share.js';

const $ = (id) => document.getElementById(id);
const media = (key) => `/media/${encodeURI(key)}`;
const isVideo = (p) => p.content_type.startsWith('video/');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401) { location.href = '/login'; throw new Error('Please log in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
const send = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

/** "beach, Birthday #cake" → ["beach", "Birthday", "cake"] */
export function splitTags(text) {
  return String(text || '').split(/[,;#]/).map((t) => t.trim()).filter(Boolean);
}

/** Names to show on a tile: people already on the photo plus face matches waiting for approval. */
export function tileNames(personIds, matches, namesById) {
  return [...new Set([...personIds, ...matches])].map((id) => namesById.get(id)).filter(Boolean).join(', ');
}

/** Ids between two positions (inclusive), for shift-click range selection. */
export function rangeIds(list, from, to) {
  const [a, b] = from < to ? [from, to] : [to, from];
  return list.slice(a, b + 1).map((it) => it.p.id);
}

// ---- State ------------------------------------------------------------------
let people = [];
let recent = []; // person ids tagged lately on the site, newest first (src/recent-people.js)
const names = new Map();
let mode = 'review';          // 'review' = needs review, 'batch' = one upload, 'undated' = needs a date, 'all' = every photo,
                              // 'reviewed' = approved lately, newest first,
                              // 'merges' = copies of one picture that were merged (admin only)
const batch = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('batch'); // set when the Upload page sent someone here
// With &name=… (a named link on the Upload page, like "2024 family photos (Dropbox)"): shown as a heading.
const batchName = typeof location === 'undefined' ? '' : (new URLSearchParams(location.search).get('name') || '').trim().slice(0, 150);
const batchNote = typeof location === 'undefined' ? '' : (new URLSearchParams(location.search).get('note') || '').trim().slice(0, 200); // typed on the Upload page
// With &pending=1 (a link on the Upload page): only that upload's photos still waiting for review.
const batchPending = typeof location !== 'undefined' && new URLSearchParams(location.search).get('pending') === '1';
let isAdmin = false;          // only the admin teaches face recognition (tapping a face box saves a face sample)
/** Modes where faces are matched in the background and saving also approves. */
const reviewing = () => mode === 'review' || mode === 'batch';
let items = [];               // { p, personIds, tags, matches, faces, size, state, el }
let kind = '';              // "Show": '' for everything, or 'photo', 'video' or 'pdf' (src/media-kind.js)
/** The Show choice for a request: `?type=video` (or `&type=…` after other parameters), or nothing. */
const kindQ = (sep = '?') => (kind ? `${sep}type=${kind}` : '');
/** Needs review and Recently approved: the Show choice and the search box, as `?type=…&q=…` (or nothing). */
const listQ = ({ order = false } = {}) => {
  const u = new URLSearchParams();
  if (kind) u.set('type', kind);
  const text = $('q').value.trim();
  if (text) { u.set('q', text); u.set('today', localToday()); }
  if (order && sortBy !== 'added') u.set('sort', sortBy);
  if (order && grouped && mode === 'review') u.set('group', grouped);
  return u.toString() ? `?${u}` : '';
};
// Needs review's "Sort by" and "Group by" upload or place (src/review-order.js), remembered on this device.
const SORT_KEY = 'fp_review_sort';
const GROUP_KEY = 'fp_review_group';
const SORTS = ['added', 'added-new', 'taken', 'taken-new'];
const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
let sortBy = SORTS.includes(stored(SORT_KEY)) ? stored(SORT_KEY) : 'added';
const GROUPS = ['upload', 'place'];
/** '' (not grouped), 'upload' or 'place'. '1' is what "Group by upload" was saved as before it had a choice. */
let grouped = stored(GROUP_KEY) === '1' ? 'upload' : GROUPS.includes(stored(GROUP_KEY)) ? stored(GROUP_KEY) : '';
/** Modes the sort applies to: Needs review, and Just uploaded (which is one upload, so never grouped). */
const sorting = () => mode === 'review' || mode === 'batch';
const SEARCH_MODES = ['review', 'reviewed', 'all'];
let total = 0;                // photos waiting for review in all
let undatedTotal = 0;         // photos nobody knows the date of
let nextOffset = null;        // paging for "All photos"
let gen = 0;                  // bumped on reload so old background work stops
const selected = new Set();
// Photos saved in the bigger view that then left the list (approved, or given a date under "Needs a date"),
// newest last, with the place each was at. "‹ Back" puts the last one back there to fix it.
let handled = [];
let anchor = null;            // last tile picked, for shift-click
const chosenPeople = new Set();
let converting = null;         // { done, of } while iPhone photos are turned into JPEGs, before the face check
let modelsOk = null;           // null while face recognition is still loading
let modelsReady = null;
let firstListShown = () => {};
let photoOpened = () => {};
const firstOpened = new Promise((r) => { photoOpened = r; }); // someone opened a photo: its faces are looked for at once
const firstList = new Promise((r) => { firstListShown = r; }); // the first list of photos is on the page
let queueRun = Promise.resolve(); // the current background face-matching pass
let petsReady = Promise.resolve(false); // picture models: find pets and suggest tags
let peopleReady = Promise.resolve(); // the family list has arrived (start)
let tagsReady = Promise.resolve();   // every tag has arrived (start)
let allTags = [];               // every tag on the site, so suggestions use the family's own spelling
const humans = () => people.filter((x) => !x.pet);
const pets = () => people.filter((x) => x.pet);

const normalize = (p) => ({
  p,
  personIds: p.person_ids ?? (p.people || []).map((x) => x.id),
  tags: p.tags || [],
  matches: [], faces: null, pets: [], suggested: [], size: null, state: 'waiting', promise: null, el: null,
  // Already checked in the background: names and tag ideas are ready; faces load when the photo is opened.
  ...(p.checked ? { matches: p.match_ids || [], suggested: p.checked.tags || [], state: 'checked' } : {}),
});

/** Face boxes then pet boxes, as drawn and tapped in the bigger view. */
const allBoxes = (it) => [...(it.faces || []), ...(it.pets || [])];
/** Which boxes someone already said who it is (they get a ✓), in allBoxes order. */
const markedBoxes = (it) => [...(it.faces || []).map((f, n) => !!it.taught?.[n]), ...(it.pets || []).map((f, n) => !!it.petTaught?.[n])];
/**
 * The picture in the bigger view: the 800px thumbnail when there is one (fast, and the same picture the grid
 * already loaded), else the original. Full screen loads the original (data-full on #d-img).
 */
const bigSrc = (p) => media(p.thumb_key || p.r2_key);
/** Shows a photo in the bigger view, keeping it (and its face boxes) hidden until it has loaded. */
function showBig(img, url, full) {
  if (full) img.dataset.full = full; else delete img.dataset.full;
  if (img.src.endsWith(url)) return;
  img.parentElement.classList.add('loading');
  img.src = url;
}
/**
 * Shows a new photo that has no small copy yet as soon as it's opened: first the picture from its square, shown big,
 * then the photo itself. An iPhone (HEIC) photo is turned into a JPEG for that, ahead of any others waiting.
 * `still` says whether the photo is still the open one. Resolves when done; never fails.
 */
async function showNewPhoto(it, still) {
  const p = it.p, img = $('d-img'), frame = img.parentElement;
  img.removeAttribute('src'); delete img.dataset.full;
  frame.classList.add('loading');
  let real = false;
  const small = async () => {
    const tile = it.el?.querySelector('img');
    const blob = tile?.naturalWidth && !tile.hidden ? null : await standIn(p);
    const url = blob ? URL.createObjectURL(blob) : tile?.naturalWidth ? tile.src : null;
    if (!url || real || !still()) return;
    img.classList.add('stand-in');
    img.src = url;
  };
  const big = async () => {
    if (isHeic(p)) { await smallShown; await convertPhoto(p); } // both use the converter: the quick one goes first
    const url = bigSrc(p);
    await loadImage(url); // ready before it takes the small one's place
    if (!still()) return;
    real = true;
    img.classList.remove('stand-in');
    img.dataset.full = media(p.r2_key);
    img.src = url;
  };
  const failed = (err) => console.warn('Showing the photo failed', err);
  const smallShown = small().catch(failed);
  await big().catch(failed);
}

const redrawBoxes = (it) => drawBoxes($('d-boxes'), it.size.w, it.size.h, allBoxes(it), it.labels, markedBoxes(it));

// ---- Loading ----------------------------------------------------------------
async function load({ append = false } = {}) {
  const g = append ? gen : ++gen;
  if (!append) { items = []; selected.clear(); anchor = null; $('grid').replaceChildren(); tileWatch?.disconnect(); onScreen.clear(); }
  $('status').textContent = 'Loading…';
  $('more').hidden = true;
  let fresh;
  try {
    if (mode === 'batch') {
      fresh = (await api(`/api/admin/pending?batch=${encodeURIComponent(batch)}${batchPending ? '&pending=1' : ''}${kindQ('&')}${sortBy !== 'added' ? `&sort=${sortBy}` : ''}`)).photos;
    } else if (mode === 'review') {
      const data = await api(`/api/admin/pending${listQ({ order: true })}`);
      total = data.total;
      fresh = data.photos;
    } else if (mode === 'reviewed') {
      fresh = (await api(`/api/admin/reviewed${listQ()}`)).photos;
    } else if (mode === 'undated') {
      const data = await api(`/api/admin/undated${kindQ()}`);
      undatedTotal = data.total;
      fresh = data.photos;
    } else {
      const q = encodeURIComponent($('q').value.trim());
      const data = await api(`/api/photos?q=${q}&offset=${append ? nextOffset : 0}&today=${localToday()}${kindQ('&')}`);
      nextOffset = data.nextOffset;
      fresh = data.photos;
    }
  } catch (err) { $('status').textContent = err.message; return; }
  if (g !== gen) return;
  const added = fresh.map(normalize);
  items.push(...added);
  for (const it of added) $('grid').append(renderTile(it));
  paintGroups();
  $('more').hidden = mode !== 'all' || nextOffset == null;
  $('empty').hidden = items.length > 0;
  const kindName = { photo: 'photos', video: 'videos', pdf: 'PDFs' }[kind];
  $('empty').textContent = $('q').value.trim() && SEARCH_MODES.includes(mode) ? 'No photos match that search.'
    : kindName && mode !== 'all' ? `No ${kindName} here. Tap All to see everything.`
    : mode === 'batch' ? 'All done! Your photos are on the timeline.'
    : mode === 'review' ? 'All caught up. No new photos to review.'
    : mode === 'undated' ? 'Every photo has a date.'
    : mode === 'reviewed' ? 'No photos have been approved yet.' : 'No photos match that search.';
  updateCount();
  refreshSelection();
  updateStatus();
  if (reviewing()) queueRun = processQueue(g);
  firstListShown();
}

function updateCount() {
  $('count').textContent = total ? `(${total})` : '';
  $('undated-count').textContent = undatedTotal ? `(${undatedTotal})` : '';
}


/** Shows how a typed date was understood, under the box. */
function dateHint(input, hint) {
  const text = input.value.trim();
  const parsed = parseDateInput(text);
  hint.textContent = !text ? '' : parsed ? `→ ${parsed.label}` : 'Try 6/15/2024, June 2024, or 2024';
  hint.classList.toggle('error', !!text && !parsed);
  return parsed;
}

function updateStatus() {
  if (mode === 'all') {
    $('status').textContent = `${plural(items.length, 'photo')} shown${nextOffset != null ? ' (more below)' : ''}`;
    return;
  }
  if (mode === 'reviewed') {
    $('status').textContent = items.length ? `The last ${plural(items.length, 'photo')} approved, newest first. Tap one to fix it; it stays approved.` : '';
    return;
  }
  if (mode === 'undated') {
    $('status').textContent = items.length ? `These came in without a “date taken”, so they’re sorted by the date they were sent or uploaded. Pick some and set a date below, or tap one to fix it.` : '';
    return;
  }
  if (!items.length) { $('status').textContent = ''; return; }
  if (converting?.of) { $('status').textContent = `Converting iPhone photos: ${converting.done} of ${converting.of} done. Face matching starts after that.`; return; }
  if (modelsOk === null) { $('status').textContent = 'Loading face recognition…'; return; }
  const done = items.filter((it) => it.state === 'done' || it.state === 'checked' || it.state === 'failed').length;
  const first = { added: 'oldest', 'added-new': 'newest', taken: 'oldest', 'taken-new': 'newest' }[sortBy];
  const more = mode === 'review' && total > items.length ? ` Showing the ${first} ${items.length} of ${total}; the rest appear as you approve these.` : '';
  if (modelsOk === false) $('status').textContent = `Face matching couldn’t load in this browser, so tick names by hand.${more}`;
  else if (done < items.length && pets().length) $('status').textContent = `Matching faces and pets: ${done} of ${items.length} checked…${more}`;
  else if (done < items.length) $('status').textContent = `Matching faces: ${done} of ${items.length} checked…${more}`;
  else $('status').textContent = `Face matching finished for ${plural(items.length, 'photo')}.${more}`;
}

// ---- Group by upload or place -------------------------------------------------
// A heading above each batch (one email, upload, link import or run of phone shares): who sent it, when it
// came in, how many are here, and a button to pick them all (to tag or approve the whole batch at once).
// By place, the heading is where they were taken instead (src/review-order.js decides the groups).
function paintGroups() {
  for (const h of $('grid').querySelectorAll('.r-group-head')) h.remove();
  if (!(grouped && mode === 'review')) return;
  let start = 0;
  for (let i = 1; i <= items.length; i++) {
    if (i < items.length && items[i].p.group_id === items[start].p.group_id) continue;
    const members = items.slice(start, i);
    members[0].el?.before(groupHead(members));
    start = i;
  }
}

function groupHead(members) {
  const p = members[0].p;
  const head = document.createElement('div');
  head.className = 'r-group-head';
  const label = grouped === 'place' ? placeLabel(p, members.length) : uploadLabel(p, members.length);
  const pick = document.createElement('button');
  pick.type = 'button'; pick.className = 'link g-pick';
  const ids = members.map((it) => it.p.id);
  const allOn = () => ids.every((id) => selected.has(id));
  pick.textContent = allOn() ? 'Unpick these' : 'Pick these';
  pick.addEventListener('click', () => {
    const on = !allOn();
    for (const id of ids) on ? selected.add(id) : selected.delete(id);
    refreshSelection();
  });
  head.append(label, pick);
  return head;
}

/** "Gran · Sat, Dec 13, 4:05 PM · 12 photos" */
function uploadLabel(p, count) {
  const who = p.sender_name || p.sender || 'Upload';
  const when = p.created_at ? new Date(/Z$/.test(p.created_at) ? p.created_at : `${p.created_at}Z`) : null;
  const whenText = when && !Number.isNaN(when.getTime())
    ? when.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: when.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';
  const label = document.createElement('span');
  label.className = 'g-label';
  label.append(Object.assign(document.createElement('strong'), { textContent: who }),
    document.createTextNode(`${whenText ? ` · ${whenText}` : ''} · ${plural(count, 'photo')}`));
  return label;
}

/** "📍 Holiday World, Santa Claus, Indiana · 12 photos · map", or "No location". */
function placeLabel(p, count) {
  const label = document.createElement('span');
  label.className = 'g-label';
  const hasSpot = p.lat != null && p.lon != null;
  // Each group is one spot (photos taken close together); the name is the town or attraction most of them were
  // looked up as, so two groups across one city can share a name. The map link shows which spot it is.
  const name = hasSpot ? `📍 ${p.group_place || 'Place name not looked up yet'}` : 'No location';
  label.append(Object.assign(document.createElement('strong'), { textContent: name }),
    document.createTextNode(` · ${plural(count, 'photo')}`));
  if (hasSpot) {
    const map = Object.assign(document.createElement('a'), {
      href: `https://www.google.com/maps?q=${encodeURIComponent(`${p.lat},${p.lon}`)}`, target: '_blank', rel: 'noopener', textContent: 'map',
    });
    label.append(document.createTextNode(' · '), map);
  }
  return label;
}

/** Keeps each group's "Pick these" / "Unpick these" in step with what is picked. */
function paintGroupPicks() {
  for (const head of $('grid').querySelectorAll('.r-group-head')) {
    const tiles = [];
    for (let el = head.nextElementSibling; el && !el.classList.contains('r-group-head'); el = el.nextElementSibling) tiles.push(el);
    const on = tiles.length && tiles.every((el) => el.classList.contains('selected'));
    head.querySelector('.g-pick').textContent = on ? 'Unpick these' : 'Pick these';
  }
}

function showSortControls() {
  $('r-sort').hidden = !sorting();
  $('group-wrap').hidden = mode !== 'review';
}

function setUpSort() {
  $('sort').value = sortBy;
  $('group').value = grouped;
  showSortControls();
  $('sort').addEventListener('change', () => {
    sortBy = SORTS.includes($('sort').value) ? $('sort').value : 'added';
    try { localStorage.setItem(SORT_KEY, sortBy); } catch { /* private mode */ }
    handled = []; // "‹ Back" only goes back within one list
    load();
  });
  $('group').addEventListener('change', () => {
    grouped = GROUPS.includes($('group').value) ? $('group').value : '';
    try { localStorage.setItem(GROUP_KEY, grouped); } catch { /* private mode */ }
    handled = [];
    load();
  });
}

// ---- Tiles --------------------------------------------------------------------
function renderTile(it) {
  const el = document.createElement('div');
  el.className = 'rtile';
  const open = document.createElement('button');
  open.type = 'button'; open.className = 'rt-open';
  open.setAttribute('aria-label', it.p.caption || 'Open photo');
  const img = document.createElement('img');
  img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
  if (it.p.thumb_key) { if (!useTile(img, it.p, '(max-width: 480px) 34vw, 150px')) img.src = media(it.p.thumb_key); }
  // No small copy yet (a new photo not checked so far): a small copy of the photo is made in this browser while
  // it waits its turn, rather than an empty square for minutes. Not the photo itself: dozens of full-size phone
  // photos in the grid made the page too slow to add tags (small-preview.js). Only tiles near the screen get one,
  // and the face check reuses the same download (media is cached).
  else if (isVideo(it.p) || (!isPdf(it.p) && it.p.content_type.startsWith('image/'))) {
    smallPreview(img, it.p); // the img stays empty (not hidden) until then, so it can be seen on screen
  } else img.hidden = true;
  open.append(img);
  if (isVideo(it.p)) {
    // Easy to spot: a big play button in the middle and a "▶ 0:42" badge in the corner.
    el.classList.add('is-video');
    open.setAttribute('aria-label', `Video${it.p.caption ? `: ${it.p.caption}` : ''}`);
    const badge = Object.assign(document.createElement('span'), { className: 'vid-badge', textContent: '▶ Video' });
    open.append(Object.assign(document.createElement('span'), { className: 'play', textContent: '▶', ariaHidden: 'true' }), badge);
    showLengthWhenVisible(badge, media(it.p.r2_key));
  }
  if (isPdf(it.p)) { el.classList.add('is-pdf'); open.append(Object.assign(document.createElement('span'), { className: 'pdf-badge', textContent: 'PDF' })); }
  open.append(Object.assign(document.createElement('span'), { className: 'names' }),
    Object.assign(document.createElement('span'), { className: 'fav-badge', textContent: '★', title: 'Favorite' }));
  open.addEventListener('click', () => openDetail(items.indexOf(it)));
  const check = document.createElement('button');
  check.type = 'button'; check.className = 'rt-check'; check.textContent = '✓';
  check.setAttribute('role', 'checkbox');
  check.setAttribute('aria-label', 'Pick this photo');
  check.addEventListener('click', (e) => toggleSelect(it, e.shiftKey));
  el.append(open, check);
  it.el = el;
  tileWatch?.observe(el);
  updateTile(it);
  return el;
}

function updateTile(it) {
  if (!it.el) return;
  const on = selected.has(it.p.id);
  it.el.classList.toggle('selected', on);
  it.el.classList.toggle('working', it.state === 'working');
  it.el.classList.toggle('is-fav', !!it.p.favorite);
  it.el.classList.toggle('failed', it.state === 'failed' && !it.p.thumb_key);
  it.el.querySelector('.rt-check').setAttribute('aria-checked', String(on));
  it.el.querySelector('.names').textContent = mode === 'undated'
    ? `${it.p.taken_at_source === 'email' ? 'Sent' : 'Added'} ${it.p.taken_at.slice(0, 10)}`
    : tileNames(it.personIds, reviewing() ? it.matches : [], names);
}

function setThumb(it, url) {
  const img = it.el?.querySelector('img');
  if (img) { cancelPreview(img); img.src = url; img.hidden = false; }
}

// ---- Background face matching ----------------------------------------------
// Photos are checked one at a time, oldest first. The same work also runs on every other page of the site
// (photo-helper.js); the "photo-helper" lock keeps one tab of this browser doing it at a time, and
// photos another tab or computer has already checked arrive ready (loaded from the site, not redone).
async function processQueue(g) {
  await previewsDone(); // the photos show first; the face check keeps the computer busy
  const work = async () => {
    await convertAllFirst(g);
    await modelsReady;
    await peopleReady;
    await tagsReady;
    for (let it; (it = nextToCheck());) {
      if (g !== gen) return;
      await ensureProcessed(it);
      updateStatus();
      if (selected.has(it.p.id)) renderBulkSuggest();
    }
  };
  if (navigator.locks) await navigator.locks.request(HELPER_LOCK, work);
  else await work();
  updateStatus();
}

/**
 * Turns every new iPhone (HEIC) photo in the list into a JPEG before the slower face check starts, those on
 * screen first. Two at a time: the next one is opened while the last one's copy is sent.
 */
async function convertAllFirst(g) {
  const tried = new Set();
  const todo = () => items.filter((it) => isHeic(it.p) && it.state === 'waiting' && !it.promise && !tried.has(it));
  converting = { done: 0, of: todo().length };
  if (converting.of) updateStatus();
  const lane = async () => {
    for (let list; g === gen && (list = todo()).length;) {
      const it = list.find((x) => onScreen.has(x.el)) || list[0];
      tried.add(it);
      // One that fails is tried again by its face check.
      await convertFirst(it.p, (blob) => setThumb(it, URL.createObjectURL(blob)))
        .catch((err) => console.warn('HEIC convert failed', err));
      if (g !== gen) return;
      converting.done++;
      updateStatus();
    }
  };
  await Promise.all([lane(), lane()]);
  if (g !== gen) return;
  converting = null;
  updateStatus();
}

// Tiles on screen right now, so the photos someone is looking at are checked first (then the rest, in list order).
const onScreen = new Set();
const tileWatch = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) onScreen.add(e.target); else onScreen.delete(e.target);
  }
}, { rootMargin: '200px 0px' });

/** The next photo to check: the first one waiting that's on screen, else the first one waiting. */
function nextToCheck() {
  let first = null;
  for (const it of items) {
    if (it.state !== 'waiting' || it.promise) continue;
    if (onScreen.has(it.el)) return it;
    first ||= it;
  }
  return first;
}

/** Makes a thumbnail if there isn't one and finds faces. Safe to call more than once. */
function ensureProcessed(it) {
  it.promise ||= it.state === 'checked' ? restoreItem(it) : processItem(it);
  return it.promise;
}

/** Puts what checkPhoto or loadCheck found onto a tile. */
function applyFound(it, r) {
  for (const k of ['size', 'faces', 'pets', 'suggested', 'objects', 'chances', 'facesSaved', 'taught', 'petsSaved', 'petTaught']) {
    if (r[k] !== undefined) it[k] = r[k];
  }
}

async function processItem(it) {
  await modelsReady;
  await peopleReady;
  await tagsReady;
  await petsReady;
  it.state = 'working'; updateTile(it);
  try {
    const r = await checkPhoto(it.p, {
      people, allTags, personIds: it.personIds, tags: it.tags,
      onThumb: (blob) => setThumb(it, URL.createObjectURL(blob)),
    });
    applyFound(it, r);
    it.matches = r.matches;
    if (r.merged) mergedCopies(r.merged);
    it.state = 'done';
  } catch (err) {
    it.state = 'failed';
    it.error = err.message;
  }
  updateTile(it);
}

/** A photo already checked (in the background, or by another browser): load what was found. */
async function restoreItem(it) {
  await modelsReady;
  await peopleReady;
  await tagsReady;
  await petsReady;
  try {
    applyFound(it, await loadCheck(it.p));
    it.state = 'done';
    updateTile(it);
  } catch {
    it.state = 'waiting';
    await processItem(it); // couldn't load it: just do it again here
  }
}

/** Another tab or the background helper finished a photo shown here. */
function checkedElsewhere(msg) {
  const it = items.find((x) => x.p.id === msg.id);
  if (msg.merged) mergedCopies(msg.merged);
  if (!it || it.state !== 'waiting' || !reviewing()) return;
  Object.assign(it.p, msg.p);
  if (msg.p.thumb_key) setThumb(it, media(msg.p.thumb_key));
  it.matches = msg.matches || [];
  it.suggested = msg.suggested || [];
  it.state = 'checked';
  updateTile(it);
  updateStatus();
  if (selected.has(it.p.id)) renderBulkSuggest();
}

/** Says animal `index` is pet `person`: becomes their pet sample, and the animal counts as marked. */
async function markPet(it, index, person) {
  if (it.petsSaved) {
    await send(`/api/admin/photos/${it.p.id}/pets/${index}/assign`, { personId: person.id });
  } else {
    await send(`/api/admin/people/${person.id}/descriptors`, { descriptor: it.pets[index].descriptor, photoId: it.p.id });
  }
  person.descriptors.push(it.pets[index].descriptor);
  (it.petTaught ||= {})[index] = person.name;
}

/** Says face `index` is `person`: becomes their face sample, and the face counts as marked. */
async function markFace(it, index, person) {
  if (it.facesSaved) {
    // For someone without face recognition the site marks the face but keeps no face data for it.
    await send(`/api/admin/photos/${it.p.id}/faces/${index}/assign`, { personId: person.id });
  } else if (!person.no_faces && !person.pet) {
    await send(`/api/admin/people/${person.id}/descriptors`, { descriptor: it.faces[index].descriptor, photoId: it.p.id });
  }
  // A pet picked for a face box (the face finder boxed a dog) is only a label: face data never teaches pets.
  if (!person.no_faces && !person.pet) person.descriptors.push(it.faces[index].descriptor);
  (it.taught ||= {})[index] = person.name;
}

// ---- Picking photos ------------------------------------------------------------
function fitBulkToKeyboard() {
  const bulk = $('bulk');
  const vv = window.visualViewport;
  const covered = vv && innerWidth < 900 ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0;
  bulk.style.bottom = covered ? `${covered}px` : '';
  bulk.style.maxHeight = covered ? `${Math.round(vv.height * 0.8)}px` : '';
  const f = document.activeElement;
  if (!covered || !f || f.tagName !== 'INPUT' || !bulk.contains(f)) return;
  // Put the box near the top of the bar, leaving room under it for tag suggestions.
  const r = f.getBoundingClientRect();
  const b = bulk.getBoundingClientRect();
  bulk.scrollTop += r.top - b.top - 36;
}
fitBulkToKeyboard.watch = () => {
  let t = 0;
  const later = () => { clearTimeout(t); t = setTimeout(fitBulkToKeyboard, 60); };
  window.visualViewport?.addEventListener('resize', later);
  window.visualViewport?.addEventListener('scroll', later);
  $('bulk').addEventListener('focusin', () => { later(); setTimeout(fitBulkToKeyboard, 350); });
  $('bulk').addEventListener('focusout', () => setTimeout(fitBulkToKeyboard, 150));
};

function toggleSelect(it, range) {
  const i = items.indexOf(it);
  const on = !selected.has(it.p.id);
  const ids = range && anchor != null && items[anchor] ? rangeIds(items, anchor, i) : [it.p.id];
  for (const id of ids) on ? selected.add(id) : selected.delete(id);
  anchor = i;
  refreshSelection();
}

function refreshSelection() {
  for (const id of [...selected]) if (!items.some((it) => it.p.id === id)) selected.delete(id);
  items.forEach(updateTile);
  const n = selected.size;
  const opening = $('bulk').hidden && n > 0;
  $('bulk').hidden = n === 0;
  const key = n ? JSON.stringify([bulkPlace()?.id, bulkTagged()]) : '';
  // The names fill 2 or 3 to a row, known only once the panel shows; who comes first depends on the photos' place and people.
  if (opening || (n && key !== bulkKey)) renderBulkPeople();
  bulkKey = key;
  document.body.classList.toggle('has-bulk', n > 0);
  $('sel-count').textContent = `${plural(n, 'photo')} picked`;
  $('bulk-approve').hidden = !reviewing();
  $('bulk-approve').textContent = `Approve ${plural(n, 'photo')}`;
  $('bulk-add').textContent = `Add to ${plural(n, 'photo')}`;
  $('bulk-hint').textContent = reviewing()
    ? 'Tick people and/or type tags. Approve adds them too, or use Add to keep the photos waiting for review.'
    : 'Tick people and/or type tags, then choose Add or Take off.';
  $('select-all').textContent = n && n === items.length ? 'Clear selection' : 'Select all';
  paintGroupPicks();
  paintBulkFavorite();
  renderBulkSuggest();
  renderPickedDates();
}

/** What date the picked photos already have (read from each photo), shown above the date box. */
function renderPickedDates() {
  const picked = items.filter((it) => selected.has(it.p.id)).map((it) => it.p);
  $('bulk-date-now').textContent = pickedDatesText(picked);
  $('bulk-date').placeholder = picked.length && picked.every((p) => !NEEDS_DATE_SOURCES.includes(p.taken_at_source))
    ? 'Change the date: 6/15/2024, June 2024 or 2024' : 'Date: 6/15/2024, June 2024 or 2024';
}

/** Picked photos that each suggested tag was suggested for, most common first. */
function pickedSuggestions() {
  const byTag = new Map();
  for (const it of items) {
    if (!selected.has(it.p.id)) continue;
    for (const t of it.suggested) byTag.set(t, [...(byTag.get(t) || []), it]);
  }
  return [...byTag].sort((a, b) => b[1].length - a[1].length);
}

function renderBulkSuggest() {
  renderBulkRecent();
  const list = mode === 'undated' ? [] : pickedSuggestions();
  $('bulk-suggest').hidden = !list.length;
  const box = $('bulk-suggest-chips');
  box.replaceChildren();
  for (const [tag, its] of list) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle suggest-chip',
      textContent: its.length > 1 ? `${tag} (${its.length})` : tag });
    b.addEventListener('click', () => addSuggested(tag, its, b));
    box.append(b);
  }
}

/** The last tags used on this device, for any of them some picked photo doesn't have yet. */
function renderBulkRecent() {
  const picked = items.filter((it) => selected.has(it.p.id));
  const list = mode === 'undated' || !picked.length ? []
    : recentNotIn([]).filter((t) => picked.some((it) => !it.tags.includes(t.toLowerCase())));
  $('bulk-recent').hidden = !list.length;
  const box = $('bulk-recent-chips');
  box.replaceChildren();
  for (const tag of list) {
    const its = picked.filter((it) => !it.tags.includes(tag.toLowerCase()));
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle suggest-chip recent-chip',
      textContent: tag, title: `Add #${tag} to ${plural(its.length, 'picked photo')}` });
    b.addEventListener('click', () => addSuggested(tag, its, b));
    box.append(b);
  }
}

/** Adds a suggested tag to the photos it was suggested for (they stay waiting for review). */
async function addSuggested(tag, its, button) {
  button.disabled = true;
  try {
    await send('/api/admin/bulk', { photoIds: its.map((it) => it.p.id), addTags: [tag] });
    for (const it of its) {
      it.tags = [...new Set([...it.tags, tag.toLowerCase()])];
      it.suggested = it.suggested.filter((t) => t !== tag);
    }
    rememberTags([tag]);
    $('bulk-msg').textContent = `Added #${tag} to ${plural(its.length, 'photo')}.`;
    renderBulkSuggest();
  } catch (err) {
    $('bulk-msg').textContent = err.message;
    button.disabled = false;
  }
}

/** "Add or take off people" in the picked-photos panel: the same search box and rows of names as the bigger view. */
let bulkWho = null;
/** One of the picked photos when they were all taken around the same spot, for who is usually there. */
const pickedItems = () => items.filter((it) => selected.has(it.p.id));
const bulkPlace = () => samePlace(pickedItems().map((it) => it.p));
/** Who is already on each picked photo, tagged or recognized. */
const bulkTagged = () => pickedItems().map((it) => [...new Set([...it.personIds, ...(reviewing() ? it.matches : [])])]);
let bulkKey = ''; // what the order of names depends on, to redraw them only when it changes

function renderBulkPeople() {
  bulkWho ||= whoPicker($('bulk-people'), {
    people: () => people,
    isOn: (id) => chosenPeople.has(id),
    toggle: (person, on) => { on ? chosenPeople.add(person.id) : chosenPeople.delete(person.id); },
    onAdd: (name) => addPerson(name, false),
    recent: () => recent,
    photo: bulkPlace,
    tagged: bulkTagged,
    missing: () => refreshPeople(),
  });
  bulkWho.render();
}

/** Copies of one picture were merged: drop the merged-away ones from the list and update the one kept. */
function mergedCopies({ kept, dropped, tags, person_ids }) {
  const k = items.find((x) => x.p.id === kept);
  if (k) { k.tags = tags; k.personIds = person_ids; updateTile(k); }
  removeItems(dropped);
}

function removeItems(ids) {
  const gone = new Set(ids);
  // A photo put back with "‹ Back" was already taken off the counts when it first left.
  const counted = gone.size - items.filter((it) => gone.has(it.p.id) && it.reopened).length;
  for (const it of items) if (gone.has(it.p.id)) it.el?.remove();
  items = items.filter((it) => !gone.has(it.p.id));
  paintGroups();
  for (const id of gone) selected.delete(id);
  if (mode === 'review') total = Math.max(0, total - counted);
  if (mode === 'undated') undatedTotal = Math.max(0, undatedTotal - counted);
  updateCount();
  refreshSelection();
  updateStatus();
  $('empty').hidden = items.length > 0;
  // The page shows the oldest few hundred; fetch the next ones once these are done.
  if (mode === 'review' && !items.length && total > 0) load();
}

async function bulkDate() {
  const picked = items.filter((it) => selected.has(it.p.id));
  const parsed = dateHint($('bulk-date'), $('bulk-date-hint'));
  if (!picked.length || !parsed) { if (!parsed) $('bulk-date').focus(); return; }
  $('bulk-setdate').disabled = true;
  try {
    await send('/api/admin/dates', { photoIds: picked.map((it) => it.p.id), date: $('bulk-date').value });
    $('bulk-msg').textContent = `Set ${plural(picked.length, 'photo')} to ${parsed.label}.`;
    for (const it of picked) Object.assign(it.p, { taken_at: parsed.takenAt, taken_at_source: 'manual', date_precision: parsed.precision === 'day' ? null : parsed.precision });
    if (mode === 'undated') removeItems(picked.map((it) => it.p.id));
    $('bulk-date').value = ''; $('bulk-date-hint').textContent = '';
    renderPickedDates();
  } catch (err) {
    $('bulk-msg').textContent = err.message;
  } finally { $('bulk-setdate').disabled = false; }
}

async function bulk(action) {
  const picked = items.filter((it) => selected.has(it.p.id));
  if (!picked.length) return;
  const personIds = [...chosenPeople];
  const tags = splitTags($('bulk-tags').value);
  const msg = $('bulk-msg');
  const n = plural(picked.length, 'photo');

  if ((action === 'add' || action === 'remove') && !personIds.length && !tags.length) {
    msg.textContent = 'First tap the people and/or type the tags you want, then try again.';
    return;
  }
  if (action === 'delete' && !confirm(`Move ${n} to the Trash? They disappear for everyone. You can put them back from the Trash for 30 days.`)) return;
  if (action === 'approve') {
    // Photos checked in the background ("checked") count as done, the same as in the line at the top.
    const unchecked = picked.filter((it) => it.state !== 'done' && it.state !== 'checked' && !isVideo(it.p) && modelsOk).length;
    if (unchecked && !confirm(`Faces haven’t been checked yet in ${plural(unchecked, 'photo')}. Approve anyway? Only the people you tapped will be added to those.`)) return;
  }

  const buttons = document.querySelectorAll('#bulk button');
  buttons.forEach((b) => { b.disabled = true; });
  msg.textContent = 'Saving…';
  try {
    const photoIds = picked.map((it) => it.p.id);
    if (action === 'delete') {
      await send('/api/admin/bulk-delete', { photoIds });
      msg.textContent = `Moved ${n} to the Trash.`;
      removeItems(photoIds);
    } else {
      const remove = action === 'remove';
      await send('/api/admin/bulk', {
        photoIds,
        [remove ? 'removePersonIds' : 'addPersonIds']: personIds,
        [remove ? 'removeTags' : 'addTags']: tags,
        approve: action === 'approve',
        matches: action === 'approve' ? Object.fromEntries(picked.map((it) => [it.p.id, it.matches])) : undefined,
      });
      if (!remove) { addKnownTags(tags); rememberTags(tags); }
      const what = [...personIds.map((id) => names.get(id)), ...tags.map((t) => `#${t}`)].join(', ');
      if (action === 'approve') {
        msg.textContent = `Approved ${n}${what ? ` and added ${what}` : ''}.`;
        removeItems(photoIds);
      } else {
        for (const it of picked) {
          if (remove) {
            it.personIds = it.personIds.filter((id) => !personIds.includes(id));
            it.matches = it.matches.filter((id) => !personIds.includes(id));
            it.tags = it.tags.filter((t) => !tags.map((x) => x.toLowerCase()).includes(t));
          } else {
            it.personIds = [...new Set([...it.personIds, ...personIds])];
            it.tags = [...new Set([...it.tags, ...tags.map((t) => t.toLowerCase())])];
          }
          updateTile(it);
        }
        msg.textContent = remove ? `Took ${what} off ${n}.` : `Added ${what} to ${n}.`;
      }
    }
    if (action !== 'remove' && personIds.length) rememberRecent(personIds);
    chosenPeople.clear();
    renderBulkPeople();
    $('bulk-tags').value = '';
    renderBulkRecent();
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

// ---- One photo, bigger ---------------------------------------------------------
let cur = -1;
let boxes = {};

/** The big "▶ Play video · 0:42" button over a video in the bigger view, until it starts. */
// The length comes from the player's own loadedmetadata (wired up in the setup below).
function showVideoCover() {
  $('d-vid-cover').hidden = false; $('d-vid-len').textContent = '';
}

/** Where the photo was taken, when its file had a location: the place's name once it has been looked up
 * (src/places.js), and a link that opens the spot in a map. */
function showPlace(p) {
  const box = $('d-place');
  box.replaceChildren();
  box.hidden = p.lat == null || p.lon == null;
  if (box.hidden) return;
  const name = document.createElement('span');
  name.className = 'd-place-name';
  name.textContent = `📍 ${p.place_label || 'Has a location (place name not looked up yet)'}`;
  const map = Object.assign(document.createElement('a'), {
    href: `https://www.google.com/maps/search/?api=1&query=${Number(p.lat)},${Number(p.lon)}`,
    target: '_blank', rel: 'noopener', textContent: 'Open in map',
  });
  // The family's own name for the spot ("Mamaw's house"; public/name-place.js).
  const rename = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Name this place' });
  rename.title = 'Give this spot your own name, like Mamaw’s house. Every photo taken around here will show it.';
  rename.addEventListener('click', () => openNamePlace(p, { onSaved: () => { if (items[cur]?.p === p) showPlace(p); } }));
  box.append(name, ' ', map, ' · ', rename);
}

async function openDetail(i) {
  await peopleReady; // the names to tick (only waits in the first moments after the page opens)
  const it = items[i];
  if (!it) { $('detail').close(); return; }
  cur = i;
  const p = it.p;
  const dlg = $('detail');
  $('d-caption').value = p.caption || '';
  $('d-tags').value = it.tags.join(', ');
  $('d-tags').dispatchEvent(new Event('input')); // redraw the tag buttons for this photo
  $('d-date').value = dateBoxValue(p);
  $('d-date').dataset.was = $('d-date').value;
  dateHint($('d-date'), $('d-date-hint'));
  if (NEEDS_DATE_SOURCES.includes(p.taken_at_source)) $('d-date-hint').textContent = `No “date taken” in the file. It’s sorted by the day it was ${p.taken_at_source === 'email' ? 'sent' : 'added'}, ${p.taken_at.slice(0, 10)}.`;
  const again = reviewing() && it.done; // approved already, put back with "‹ Back" to fix
  $('d-save').textContent = again ? 'Save changes' : reviewing() ? 'Save and approve' : 'Save';
  $('d-keep').hidden = !reviewing() || again; // Save without approving: fix names now, approve later
  $('d-reopened').hidden = !again;
  paintFavorite($('d-fav'), p.favorite);
  showPlace(p);
  updateBack();
  $('d-prev').disabled = i === 0 && !backHere();
  $('d-next').disabled = i === items.length - 1;
  const status = $('d-status');

  $('d-who-list').replaceChildren();
  $('d-who-q').value = '';
  boxes = {};
  const start = new Set([...it.personIds, ...(reviewing() ? it.matches : [])]);
  for (const person of people) addWhoBox(it, person, start.has(person.id), false);
  showWho();

  const img = $('d-img'), video = $('d-video'), canvas = $('d-boxes');
  let picture = null; // resolves once a photo without a small copy shows
  canvas.width = 0; canvas.height = 0;
  img.classList.remove('stand-in');
  // The open photo is looked at before all others, right away.
  if (!isVideo(p) && !isPdf(p) && it.state !== 'done' && it.state !== 'failed') { goFirst(p); photoOpened(); }
  if (isVideo(p)) {
    img.hidden = true; img.removeAttribute('src');
    $('d-vid').hidden = false; video.src = media(p.r2_key);
    if (p.thumb_key) video.poster = media(p.thumb_key); else video.removeAttribute('poster');
    $('d-full').hidden = true;
    status.textContent = 'Video. Tick who is in it, then save.';
    showVideoCover();
  } else if (isPdf(p)) {
    video.pause(); video.removeAttribute('src'); video.load(); $('d-vid').hidden = true; $('d-vid-cover').hidden = true;
    img.hidden = !p.thumb_key; $('d-full').hidden = !p.thumb_key;
    if (p.thumb_key) showBig(img, media(p.thumb_key)); else img.removeAttribute('src');
    status.replaceChildren('PDF. Add a caption, tags and who it’s about, then save. ',
      Object.assign(document.createElement('a'), { href: media(p.r2_key), target: '_blank', rel: 'noopener', textContent: 'Open the PDF' }));
  } else {
    video.pause(); video.removeAttribute('src'); video.load(); $('d-vid').hidden = true; $('d-vid-cover').hidden = true;
    img.hidden = false; $('d-full').hidden = false;
    if (p.thumb_key) showBig(img, bigSrc(p), media(p.r2_key));
    else picture = showNewPhoto(it, () => cur === i && items[i] === it);
    status.textContent = it.state === 'done' ? '' : 'Looking for faces…';
  }
  if (!dlg.open) { dlg.showModal(); showWho(); } // the list's width (2 or 3 names a row) is only known once it shows
  // Fetch the next photo's picture now, so it's ready when this one is saved.
  const nextP = items[i + 1]?.p;
  if (nextP && !isVideo(nextP) && !isPdf(nextP) && !isHeic(nextP)) new Image().src = bigSrc(nextP);

  renderDetailSuggest(it); // recent tags show at once; the picture's own suggestions join once it's checked
  if (isVideo(p)) { await videoWho(it, i); return; }
  if (isPdf(p)) {
    if (!p.thumb_key) await ensureProcessed(it);
    if (cur === i && dlg.open && p.thumb_key) { showBig(img, media(p.thumb_key)); img.hidden = false; $('d-full').hidden = false; }
    return;
  }
  await ensureProcessed(it).finally(() => doneFirst(p));
  await picture; // face boxes go on the photo itself, not on its small stand-in
  if (cur !== i || !dlg.open) return;
  renderDetailSuggest(it);
  if (!isHeic(p) && img.dataset.full !== media(p.r2_key)) img.dataset.full = media(p.r2_key);
  if (it.state === 'failed') {
    status.textContent = isHeic(p)
      ? 'This iPhone (HEIC) photo couldn’t be opened here. Try this page in Safari. You can still tick names and save.'
      : `${it.error} You can still tick names and save.`;
    return;
  }
  // Kept between openings, so a name someone took off doesn't come back.
  // Each person goes on at most one box: someone already marked on a face isn't guessed for another.
  it.labels ||= [
    ...guessNames(it.faces, it.taught, (ds, opts) => matchFaces(humans(), ds, photoYear(it.p), opts)),
    ...guessNames(it.pets, it.petTaught, (ds, opts) => matchPets(pets(), ds, opts)),
  ];
  const labels = it.labels;
  if (it.size) drawBoxes(canvas, it.size.w, it.size.h, allBoxes(it), labels, markedBoxes(it));
  syncTicks(it);
  const known = labels.filter(Boolean).length;
  const found = [it.faces.length && plural(it.faces.length, 'face'), it.pets.length && plural(it.pets.length, 'pet')].filter(Boolean).join(' and ');
  status.textContent = !faceapi ? 'Tick who is in the photo.'
    : !found ? 'No faces found. Tick names by hand if needed.'
    : `Found ${found}, recognized ${known}. Tap a box to name it or change a wrong name (✓ means it was already marked), check the names, then save.`;
}

/**
 * A video has no face boxes: about ten of its frames are looked at (public/faces.js peopleInFrames) and the
 * people recognized are ticked in the list. Waits for that if this video hasn't been looked at yet.
 */
async function videoWho(it, i) {
  if (!reviewing() || modelsOk === false) return; // no face matching in this browser: tick by hand
  const status = $('d-status');
  if (it.state === 'waiting' || it.state === 'working') {
    status.textContent = 'Video. Looking for people in it… You can tick names now.';
    await ensureProcessed(it);
    if (cur !== i || !$('detail').open) return;
  }
  if (!faceapi) { status.textContent = 'Video. Tick who is in it, then save.'; return; }
  const found = it.matches.map((id) => people.find((x) => x.id === id && !x.pet)).filter(Boolean);
  for (const person of found) {
    const cb = boxes[person.id];
    if (cb && !cb.dataset.touched) cb.checked = true;
  }
  const list = found.map((x) => x.name);
  const said = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
  status.textContent = it.state === 'failed' ? 'Video. This browser couldn’t look at it. Tick who is in it, then save.'
    : said ? `Video. Recognized ${said} in it (ticked below). Check the names, then save.`
    : 'Video. Nobody recognized in it. Tick who is in it, then save.';
}

/** Names for a photo's faces (or pets): the marked ones as marked, the rest guessed by `match`. */
function guessNames(faces, taught, match) {
  const skip = faces.map((_, n) => !!taught?.[n]);
  const taken = Object.values(taught || {}).map((name) => people.find((x) => x.name === name)?.id).filter(Boolean);
  const guesses = match(faces.map((f) => f.descriptor), { taken, skip });
  return faces.map((_, n) => taught?.[n] || guesses[n]?.person.name || null);
}

/** One name to tick under "Who is in this photo?". `show` redraws the list straight away (showWho). */
function addWhoBox(it, person, checked, show = true) {
  const label = document.createElement('label');
  label.className = 'check';
  label.dataset.name = person.name;
  const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: person.id, checked });
  cb.addEventListener('change', () => {
    cb.dataset.touched = '1';
    // Unticking a wrong face match drops it at once, so the tile and "Approve" leave them off too.
    if (!cb.checked) it.matches = it.matches.filter((id) => id !== person.id);
    else if (reviewing() && !it.matches.includes(person.id)) it.matches.push(person.id);
    updateTile(it);
    // Picked from a search: clear it, ready for the next name. Otherwise rows stay put under the finger.
    if ($('d-who-q').value.trim()) clearWhoSearch(); else if (cb.checked) reorderWho();
  });
  label.dataset.id = person.id;
  // ☆ pins them to the top of this list and the "Who is this?" menu.
  label.append(cb, Object.assign(document.createElement('span'), { className: 'who-name', textContent: person.name, title: person.name }), pinButton(person, () => { showWho(); renderBulkPeople(); })); // checkbox first so tapping the name ticks it; CSS shows the ☆ in front
  $('d-who-list').append(label);
  boxes[person.id] = cb;
  if (show) showWho();
}

/**
 * "Who is in this photo?": a search box with WHO_ROWS rows of names under it, two or three to a row depending on
 * the screen width (whoMax). With nothing typed: whoever is
 * ticked, then people often in photos with them or at the photo's place, then pinned names (★), then people tagged lately, then everyone else by name. Typing narrows it to
 * matching names, with "+ Add <name>" for someone new. The rest stay on the page, hidden, so saving sees every tick.
 */
/** How many names fill WHO_ROWS rows: the list is a grid that fits 2 names a row on phones and 3 on wider screens. */
function whoCols() { return gridCols($('d-who-list')); }
function whoMax() { return WHO_ROWS * whoCols(); }
function showWho() {
  const list = $('d-who-list');
  const q = $('d-who-q').value;
  const typed = q.replace(/\s+/g, ' ').trim();
  const labels = new Map([...list.querySelectorAll('label[data-id]')].map((l) => [Number(l.dataset.id), l]));
  const all = whoOrder(people.filter((p) => labels.has(Number(p.id))), recent);
  let shown;
  const max = whoMax();
  if (typed) shown = filterPeople(all, typed).slice(0, max);
  else shown = defaultShown(all, { isOn: (id) => boxes[id]?.checked, max, cols: whoCols(), recent,
    place: peopleAt(items[cur]?.p, () => { if ($('detail').open && !$('d-who-q').value.trim()) showWho(); }) });
  const on = new Set(shown.map((p) => Number(p.id)));
  for (const p of shown) { const l = labels.get(Number(p.id)); l.hidden = false; list.append(l); }
  for (const [id, l] of labels) if (!on.has(id)) { l.hidden = true; list.append(l); }
  list.querySelector('p')?.remove();
  if (!people.length) list.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Type a name above to add someone, or add family on the People page (Admin › People).' }));
  else if (typed && !shown.length) refreshPeople(); // added on another page or device since this one loaded?
  if (people.length && typed && !shown.length) list.append(Object.assign(document.createElement('p'), { className: 'muted small-text', textContent: `No one called “${typed}”.` }));
  const isNew = isNewName(people, typed);
  $('d-who-add').hidden = !isNew;
  $('d-who-add-btn').textContent = `＋ Add “${typed}”`;
  const more = labels.size - shown.length;
  $('d-who-more').hidden = !!typed || more <= 0;
  $('d-who-more').textContent = `Type to find ${more === 1 ? 'the 1 other person' : `the other ${more} people`}.`;
}

/** After a tick, brings up the people often in photos with whoever is ticked, keeping the keyboard's place. */
const reorderWho = reorderSoon(() => {
  if (!$('detail').open || $('d-who-q').value.trim()) return;
  const at = $('d-who-list').contains(document.activeElement) ? document.activeElement : null;
  showWho();
  at?.focus({ preventScroll: true });
});

function clearWhoSearch() {
  $('d-who-q').value = '';
  showWho();
  if (window.matchMedia?.('(any-pointer: fine)').matches) $('d-who-q').focus();
}

/** Ticks someone from the search box (Enter or "+ Add"), like ticking their box by hand. */
function tickWho(person) {
  const it = items[cur];
  if (!it) return;
  if (!boxes[person.id]) addWhoBox(it, person, false, false);
  const cb = boxes[person.id];
  const already = cb.checked;
  if (!already) {
    cb.checked = true;
    cb.dispatchEvent(new Event('change')); // marks it touched, updates the tile, clears the search
  } else clearWhoSearch();
  $('d-status').textContent = already ? `${person.name} is already ticked.` : `Ticked ${person.name}. Press Save to keep it.`;
}

async function addWhoTyped() {
  const it = items[cur];
  const name = $('d-who-q').value.replace(/\s+/g, ' ').trim();
  if (!it || !isNewName(people, name)) return;
  const btn = $('d-who-add-btn');
  btn.disabled = true;
  try {
    const person = await addPerson(name, isAdmin && $('d-who-faces').checked);
    if (items[cur] === it) tickWho(person);
  } catch (err) { $('d-status').textContent = err.message; }
  finally { btn.disabled = false; $('d-who-faces').checked = false; }
}

function whoKeys(e) {
  const typed = $('d-who-q').value.replace(/\s+/g, ' ').trim();
  if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); clearWhoSearch(); return; }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  if (!typed) return;
  const exact = people.find((p) => p.name.toLowerCase() === typed.toLowerCase());
  const hits = filterPeople(people, typed);
  if (exact) tickWho(exact);
  else if (hits.length) tickWho(hits[0]); // the top name in the list
  else addWhoTyped();
}

/**
 * Picks up people added since this page loaded: on another page, computer or phone, or in another tab (a Review
 * page left open in the background keeps the list it started with). Runs when the page comes back into view and
 * when a name typed in "Who is in this photo?" isn't found, at most every PEOPLE_FRESH_MS. Reads only the people
 * list (?lite=1), not their photo counts.
 */
const PEOPLE_FRESH_MS = 30_000;
let peopleCheckedAt = Date.now();
let peopleCheck = null;
function refreshPeople() {
  if (peopleCheck || Date.now() - peopleCheckedAt < PEOPLE_FRESH_MS) return peopleCheck;
  peopleCheck = api('/api/admin/people?lite=1').then(({ people: latest = [] }) => {
    peopleCheckedAt = Date.now();
    const known = new Set(people.map((x) => Number(x.id)));
    const added = latest.filter((x) => !known.has(Number(x.id)));
    // Renamed elsewhere (Admin > Tags & names): show the new name.
    for (const x of latest) { const mine = people.find((y) => Number(y.id) === Number(x.id)); if (mine && mine.name !== x.name) { mine.name = x.name; names.set(mine.id, x.name); } }
    if (!added.length) return;
    people.push(...added);
    people.sort((a, b) => a.name.localeCompare(b.name));
    for (const x of added) names.set(x.id, x.name);
    renderBulkPeople();
    const it = items[cur];
    if (it && $('detail').open) { for (const x of added) if (!boxes[x.id]) addWhoBox(it, x, false, false); showWho(); }
  }).catch(() => {}).finally(() => { peopleCheck = null; });
  return peopleCheck;
}

/** Adds someone typed into the "Who is this?" menu to the family list (or finds them if they're on it already). */
async function addPerson(name, faces) {
  const { person } = await send('/api/admin/people', { name, noFaces: !faces });
  if (!person) throw new Error('Couldn’t add them. Try again.');
  if (person.pet) throw new Error(`${person.name} is a pet on the family list.`);
  rememberAdded(person.id);
  rememberRecent([person.id]);
  if (!people.some((x) => x.id === person.id)) {
    people.push(person);
    people.sort((a, b) => a.name.localeCompare(b.name));
    names.set(person.id, person.name);
    renderBulkPeople();
  }
  return people.find((x) => x.id === person.id);
}

/**
 * Suggested tags under the tags box: the last tags used on this device first, then the ones the
 * picture check suggested. Tapping one adds it to the box (saved with the photo).
 */
function renderDetailSuggest(it) {
  const inBox = splitTags($('d-tags').value);
  const recent = recentNotIn(inBox);
  const skip = new Set([...inBox, ...recent].map((t) => t.toLowerCase()));
  const left = [...recent, ...it.suggested.filter((t) => !skip.has(t.toLowerCase()))];
  $('d-suggest').hidden = !left.length;
  const box = $('d-suggest-chips');
  box.replaceChildren();
  for (const tag of left) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle suggest-chip', textContent: tag });
    if (recent.includes(tag)) { b.classList.add('recent-chip'); b.title = 'Used recently'; }
    b.addEventListener('click', () => {
      const v = $('d-tags').value.trim().replace(/,\s*$/, '');
      $('d-tags').value = v ? `${v}, ${tag}` : tag;
      $('d-tags').dispatchEvent(new Event('input')); // redraws the tag buttons and these suggestions
    });
    box.append(b);
  }
}

/** Tapping a face or pet box: say who it is. Saves it as a sample so the matcher learns, and ticks the name. */
async function nameFace(index, event) {
  const it = items[cur];
  if (!it?.faces || !allBoxes(it)[index]) return;
  const isPet = index >= it.faces.length;
  const n = isPet ? index - it.faces.length : index;
  // A face box can be a pet's face (the face finder sometimes boxes a dog), so pets are offered there too, after people.
  const choices = isPet ? pets() : [...humans(), ...pets()];
  if (!choices.length) {
    if (isPet) $('d-status').textContent = 'To name pets, add them on the Admin page and tick Pet.';
    return;
  }
  const taught = isPet ? it.petTaught : it.taught;
  const wasMarked = !!taught?.[n]; // marked before (✓): picking someone else moves it, "Not <name>" unmarks it
  const was = it.labels?.[index];
  // Faces only: a name that isn't on the list yet can be added right here. Only the admin chooses
  // whether they get face recognition; anyone else adds them without it (src/index.js POST /people).
  let person = await askWho(event, choices, { current: was, addNew: isPet ? null : { chooseFaces: isAdmin },
    recent: [...localRecent(), ...recent] });
  if (!person || items[cur] !== it) return;
  if (person.add) {
    try { person = await addPerson(person.add, person.faces); } catch (err) { $('d-status').textContent = err.message; return; }
    if (items[cur] !== it) return;
    if (!boxes[person.id]) addWhoBox(it, person, false);
  }
  if (person === NOT_THEM) {
    try {
      // The admin's marks are saved at once; for anyone else, unticking them on Save unmarks the face.
      if (wasMarked && isAdmin) await unmark(it, n, isPet, was);
    } catch (err) { $('d-status').textContent = err.message; return; }
    if (wasMarked) delete taught[n];
    it.labels[index] = null;
    untickIfGone(it, was);
    redrawBoxes(it);
    $('d-status').textContent = wasMarked && isAdmin ? `Took ${was} off that ${isPet ? 'pet' : 'face'}. It won’t teach the site ${was}’s face any more.`
      : `Took ${was} off. Press Save to keep it.`;
    return;
  }
  if (wasMarked && person.name === was) return;
  try {
    // Only the admin teaches face recognition; for everyone else tapping a box just ticks the name.
    if (isAdmin) {
      if (wasMarked) forgetSample(was, isPet ? it.pets[n] : it.faces[n]); // the server moves the mark (src/photo-faces.js)
      await (isPet ? markPet(it, n, person) : markFace(it, n, person));
    } else if (wasMarked) delete taught[n]; // unticking the old name on Save unmarks the face
    it.labels[index] = person.name;
    rememberRecent([person.id]); // comes right after the pins next time this menu opens
    takeOffOtherBoxes(it, index, person.name);
    // A pet picked on a face box: the face box shows where the dog is, so the pet matcher gets a look at it there.
    let petNote = '';
    if (isAdmin && person.pet && !isPet) petNote = await petFromFaceBox(it, it.faces[n].box, person).catch((err) => {
      console.warn('Pet sample from a face box failed', err);
      return ' The pet matcher couldn’t look at that spot, so no pet sample was saved.';
    });
    if (was && was !== person.name) untickIfGone(it, was); // the matcher guessed the wrong person
    if (boxes[person.id]) { boxes[person.id].checked = true; boxes[person.id].dataset.touched = '1'; }
    if (reviewing() && !it.matches.includes(person.id)) it.matches.push(person.id);
    showWho();
    redrawBoxes(it);
    $('d-status').textContent = !isAdmin ? `Ticked ${person.name}. Press Save to keep it.`
      : person.pet && !isPet ? `Marked that box as ${person.name}.${petNote}`
      : person.no_faces ? `Marked that face as ${person.name}.`
      : `Saved that ${isPet ? 'pet' : 'face'} as ${person.name}, so it will be recognized next time.`;
  } catch (err) { $('d-status').textContent = err.message; }
}

/**
 * The area around a face box where the rest of the animal probably is: about three times the face, centered a
 * little below it (the body is under the head), kept inside the photo. Natural-size pixels.
 */
export function petAreaAround(box, w, h) {
  const side = Math.min(Math.max(box.width, box.height) * 3, w, h);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2 + box.height * 0.5;
  const x = Math.min(Math.max(0, cx - side / 2), w - side), y = Math.min(Math.max(0, cy - side / 2), h - side);
  return { x, y, width: side, height: side };
}

/**
 * Admin picked a pet on a face box (the face finder boxed a dog). Face data can't teach the pet matcher, but the
 * box shows where the dog is: a pet box the site already found there is marked, or else the pet matcher looks
 * at the area around the face and that becomes a new pet box marked as them (one of their pet samples).
 * Returns a sentence for the status line.
 */
async function petFromFaceBox(it, faceBox, person) {
  const pets = it.pets || [];
  const from = it.faces.length;
  if (pets.some((_, j) => it.labels[from + j] === person.name && it.petTaught?.[j])) return ''; // already marked on a pet box
  const cx = faceBox.x + faceBox.width / 2, cy = faceBox.y + faceBox.height / 2;
  const there = pets.findIndex(({ box: b }, j) => !it.petTaught?.[j] && cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height);
  if (there >= 0) {
    await markPet(it, there, person);
    takeOffOtherBoxes(it, from + there, person.name);
    it.labels[from + there] = person.name;
    return ` The pet box around it is now marked as ${person.name} too, so pet matching learns from it.`;
  }
  // Pets found earlier but never stored on the server would get out of step with a new stored box.
  if (!it.size || (pets.length && !it.petsSaved)) return '';
  if (!(await loadPetModels())) return ' Pet matching isn’t available in this browser, so no pet sample was saved.';
  const img = await loadImage(media(it.p.r2_key)).catch(() => loadImage(bigSrc(it.p)));
  try {
    const k = img.naturalWidth / it.size.w; // a thumbnail is smaller than the photo the boxes were found on
    const area = petAreaAround(faceBox, it.size.w, it.size.h);
    const descriptor = await describePet(img, { x: area.x * k, y: area.y * k, width: area.width * k, height: area.height * k });
    const r = await send(`/api/admin/photos/${it.p.id}/pets/more`, { width: it.size.w, height: it.size.h, faces: [{ box: area, descriptor }], drawn: true });
    const idx = r.added?.[0];
    if (idx !== pets.length) return ''; // out of step with what's shown: it shows correctly next time the photo opens
    it.pets = [...pets, { box: area, descriptor }];
    it.petsSaved = true;
    it.labels.push(person.name);
    await markPet(it, idx, person);
    takeOffOtherBoxes(it, from + idx, person.name);
    return ` A pet box was added around it and saved as ${person.name}, so pet matching learns from it.`;
  } finally { img.src = ''; }
}

/**
 * A person is on one face (or pet) per photo: naming box `index` as `name` takes the name off any other box.
 * For the admin the server has already moved the mark (src/photo-faces.js assignFace), so it's forgotten here too;
 * anyone else only teaches by ticking names, so the stored mark is left for the admin.
 */
function takeOffOtherBoxes(it, index, name) {
  const isPet = index >= it.faces.length;
  const from = isPet ? it.faces.length : 0, to = isPet ? it.labels.length : it.faces.length;
  const taught = isPet ? it.petTaught : it.taught;
  for (let j = from; j < to; j++) {
    if (j === index || it.labels[j] !== name) continue;
    const n = j - from;
    if (taught?.[n]) {
      delete taught[n];
      if (isAdmin) forgetSample(name, isPet ? it.pets[n] : it.faces[n]);
    }
    it.labels[j] = null;
  }
}

/** Takes the admin's mark off face (or pet) `n`; the server forgets it as `name`'s sample. */
async function unmark(it, n, isPet, name) {
  await send(`/api/admin/photos/${it.p.id}/${isPet ? 'pets' : 'faces'}/${n}/assign`, undefined, 'DELETE');
  forgetSample(name, isPet ? it.pets[n] : it.faces[n]);
}

/** Drops a face from someone's samples on this page too, so the matcher here stops using it. */
function forgetSample(name, face) {
  const person = people.find((x) => x.name === name);
  if (!person || !face?.descriptor) return;
  const d = face.descriptor;
  const keep = person.descriptors.map((x) => x.length !== d.length || x.some((v, i) => Math.abs(v - d[i]) >= 1e-4));
  // The years go with the samples (public/face-years.js), so they're dropped together.
  if (person.sample_years) person.sample_years = person.sample_years.filter((_, i) => keep[i]);
  person.descriptors = person.descriptors.filter((_, i) => keep[i]);
}

/**
 * Makes the ticked names agree with the names on the boxes. The tile's guesses were made when the photo was
 * first checked (often in the background, right after upload); the boxes are matched again now with the
 * latest face samples. Guessed names no box shows any more are unticked, and every name on a box is ticked,
 * unless someone changed that tick by hand.
 */
function syncTicks(it) {
  const ids = [...new Set((it.labels || []).map((name) => people.find((x) => x.name === name)?.id).filter(Boolean))];
  const handled = (id) => !boxes[id] || boxes[id].dataset.touched;
  if (reviewing()) {
    for (const id of it.matches) if (!ids.includes(id) && !it.personIds.includes(id) && !handled(id)) boxes[id].checked = false;
    it.matches = ids.filter((id) => !boxes[id]?.dataset.touched || boxes[id].checked);
    updateTile(it);
  }
  for (const id of ids) if (!handled(id)) boxes[id].checked = true;
  showWho(); // a face guessed after opening shows in the list
}

/** Unticks a wrongly guessed person, unless another face or pet in the photo is still labeled as them. */
function untickIfGone(it, name) {
  if (!name || it.labels.includes(name)) return;
  const person = people.find((x) => x.name === name);
  if (!person) return;
  it.matches = it.matches.filter((id) => id !== person.id);
  if (boxes[person.id]) { boxes[person.id].checked = false; boxes[person.id].dataset.touched = '1'; }
  updateTile(it);
}

/** Saves the bigger view. `approve` (Review's "Save and approve") also marks the photo reviewed; plain Save keeps it waiting. */
async function saveDetail(approve = true) {
  const it = items[cur];
  if (!it) return;
  const p = it.p;
  const ids = Object.values(boxes).filter((b) => b.checked).map((b) => Number(b.value));
  const tags = splitTags($('d-tags').value);
  const date = $('d-date').value.trim();
  const dateChanged = date && date !== $('d-date').dataset.was;
  const parsed = dateChanged ? parseDateInput(date) : null;
  if (dateChanged && !parsed) { dateHint($('d-date'), $('d-date-hint')); $('d-date').focus(); return; }
  const buttons = [$('d-save'), $('d-keep')];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await send(`/api/admin/photos/${p.id}`, {
      caption: $('d-caption').value,
      tags,
      // Only send the date if it was changed, so the camera's date stays marked as such.
      ...(dateChanged ? { takenAt: date } : {}),
    }, 'PATCH');
    addKnownTags(tags);
    rememberTags(tags.filter((t) => !it.tags.includes(t.toLowerCase())));
    await send(`/api/admin/photos/${p.id}/people`, { personIds: ids, approve });
    rememberRecent(ids);
    if (!approve) { // still waiting for review: keep it on the page with the changes
      Object.assign(it, { personIds: ids, matches: it.matches.filter((id) => ids.includes(id)), tags: tags.map((t) => t.toLowerCase()) });
      p.caption = $('d-caption').value;
      if (parsed) Object.assign(p, { taken_at: parsed.takenAt, taken_at_source: 'manual', date_precision: parsed.precision === 'day' ? null : parsed.precision });
      $('d-date').dataset.was = $('d-date').value.trim();
      updateTile(it);
      $('d-status').textContent = 'Saved. It’s still waiting for review, so press Save and approve when it’s ready.';
      return;
    }
    // One face and one name: safe to learn from, so matching improves as the kids grow. Same for one pet.
    const humanIds = ids.filter((id) => humans().some((x) => x.id === id));
    const petIds = ids.filter((id) => pets().some((x) => x.id === id));
    if (isAdmin && it.faces?.length === 1 && humanIds.length === 1 && !it.taught) {
      const person = people.find((x) => x.id === humanIds[0]);
      if (person) await markFace(it, 0, person).catch(() => {});
    }
    if (isAdmin && it.pets?.length === 1 && petIds.length === 1 && !it.petTaught) {
      const pet = people.find((x) => x.id === petIds[0]);
      if (pet) await markPet(it, 0, pet).catch(() => {});
    }
    if (parsed) Object.assign(p, { taken_at: parsed.takenAt, taken_at_source: 'manual', date_precision: parsed.precision === 'day' ? null : parsed.precision });
    if (reviewing() || (mode === 'undated' && parsed)) {
      const i = cur;
      // Remember it as saved, so "‹ Back" can bring it back here, approved, to fix.
      Object.assign(it, { personIds: ids, matches: [], tags: tags.map((t) => t.toLowerCase()), done: true });
      p.caption = $('d-caption').value;
      handled = handled.filter((h) => h.it !== it);
      handled.push({ it, index: i });
      removeItems([p.id]);
      if (items[i]) openDetail(i); else $('detail').close();
    } else {
      p.caption = $('d-caption').value;
      it.personIds = ids;
      it.tags = tags.map((t) => t.toLowerCase());
      updateTile(it);
      $('d-status').textContent = 'Saved.';
    }
  } catch (err) {
    $('d-status').textContent = err.message;
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

/** True when "‹" should go back to the photo saved just before this one (it was in this spot). */
function backHere() {
  return cur >= 0 && handled.at(-1)?.index === cur;
}

function updateBack() {
  $('d-back').hidden = !handled.length;
}

/**
 * "‹ Back": opens the last photo saved again, to fix. It goes back into the list (so ‹ and › work) but not
 * into the grid of tiles, and leaves the list again when it's saved or the big view is closed.
 */
function reopenLast() {
  const h = handled.pop();
  if (!h) return;
  const { it } = h;
  if (items.includes(it)) { openDetail(items.indexOf(it)); return; }
  const at = Math.max(0, Math.min(cur >= 0 ? cur : h.index, items.length));
  it.reopened = true;
  it.el = null;
  items.splice(at, 0, it);
  openDetail(at);
}

/** The "‹" arrow: back to the photo just saved if it was in this spot, otherwise the one before in the list. */
function goPrev() {
  if (backHere()) reopenLast();
  else if (cur > 0) openDetail(cur - 1);
}

async function deleteDetail() {
  const it = items[cur];
  if (!it || !confirm('Move this photo to the Trash? It disappears for everyone. You can put it back from the Trash for 30 days.')) return;
  try {
    await api(`/api/admin/photos/${it.p.id}`, { method: 'DELETE' });
    const i = cur;
    removeItems([it.p.id]);
    if (items[i]) openDetail(i); else $('detail').close();
  } catch (err) { $('d-status').textContent = err.message; }
}

// ---- Wiring ------------------------------------------------------------------
function setMode(m) {
  if (m === mode) return;
  mode = m;
  handled = []; // "‹ Back" only goes back within one list
  for (const t of ['review', 'undated', 'batch', 'reviewed', 'all', 'merges']) $(`tab-${t}`).setAttribute('aria-pressed', String(m === t));
  $('batch-title').hidden = !(m === 'batch' && batchName);
  $('batch-note').hidden = !(m === 'batch' && batchNote);
  $('q').hidden = !SEARCH_MODES.includes(m);
  showSortControls();
  $('q').placeholder = m === 'all' ? 'Search: Emma beach 2024, June to August…' : 'Search: Lena (faces guessed too), beach, 2024…';
  const merges = m === 'merges';
  for (const id of ['r-main', 'r-select', 'r-help']) $(id).hidden = merges;
  $('type-filter').classList.toggle('off', merges);
  $('merges-view').hidden = !merges;
  if (merges) {
    ++gen;  // stop face matching for the photos that were showing
    items = []; selected.clear(); refreshSelection();
    loadMerges();
  } else load();
}

// ---- Show: All / Photos / Videos / PDFs ------------------------------------------
// Filters every list on the server (so "Videos" shows the oldest 300 videos waiting, not the videos among the
// oldest 300 photos). Only the kinds the site has are offered; none when everything is photos.
async function setUpKinds() {
  const box = $('type-filter');
  const fromLink = new URLSearchParams(location.search).get('type');
  if (['photo', 'video', 'pdf'].includes(fromLink)) kind = fromLink;
  for (const btn of box.querySelectorAll('[data-type]')) {
    btn.addEventListener('click', () => {
      if (kind === btn.dataset.type) return;
      kind = btn.dataset.type;
      showKind();
      const u = new URL(location.href);
      if (kind) u.searchParams.set('type', kind); else u.searchParams.delete('type');
      history.replaceState(null, '', u);
      api(`/api/admin/undated?count=1${kindQ('&')}`).then((d) => { undatedTotal = d.total; updateCount(); }).catch(() => {});
      handled = []; // "‹ Back" only goes back within one list
      if (mode !== 'merges') load();
    });
  }
  showKind();
  let present = [];
  try { present = (await api('/api/filters')).types || []; } catch {}
  const offered = new Set([...present, kind].filter(Boolean));
  for (const btn of box.querySelectorAll('[data-type]')) btn.hidden = !!btn.dataset.type && !offered.has(btn.dataset.type);
  box.hidden = offered.size < 2 && !kind;
}

function showKind() {
  for (const btn of $('type-filter').querySelectorAll('[data-type]')) btn.setAttribute('aria-pressed', String(btn.dataset.type === kind));
}

// ---- Merged copies (admin only) -------------------------------------------------
// The same picture sent twice as different files is merged into one when it arrives (src/near-dupes.js).
// Here the admin can check those and split two that are really different photos.
const shortDay = (s) => (s ? new Date(s.slice(0, 10) + 'T00:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }) : '');
let mergesTotal = 0;

function mergeSide(label, p) {
  const fig = document.createElement('figure');
  if (p) {
    const img = Object.assign(document.createElement('img'), { loading: 'lazy', alt: label, src: media(p.thumb_key || p.r2_key) });
    showHeicFallback(img, p, (x) => media(x.thumb_key || x.r2_key));
    fig.append(img);
  }
  fig.append(Object.assign(document.createElement('figcaption'), { textContent: `${label}${p?.taken_at ? ` · ${shortDay(p.taken_at)}` : ''}` }));
  return fig;
}

function updateMergesCount() {
  $('merges-count').textContent = mergesTotal ? `(${mergesTotal})` : '';
  $('merges-empty').hidden = mergesTotal > 0;
}

async function loadMerges() {
  let merges;
  try { ({ merges } = await api('/api/admin/merges')); } catch (err) { $('merges-empty').hidden = false; $('merges-empty').textContent = err.message; return; }
  mergesTotal = merges.length;
  $('tab-merges').hidden = false;
  updateMergesCount();
  $('merges').replaceChildren(...merges.map((m) => {
    const li = document.createElement('li');
    const split = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Different photos' });
    split.addEventListener('click', async () => {
      split.disabled = true;
      try {
        await send(`/api/admin/merges/${m.id}/split`, {});
        li.remove();
        mergesTotal--;
        updateMergesCount();
      } catch (err) { alert(err.message); split.disabled = false; }
    });
    li.append(mergeSide('Kept', m.kept), mergeSide('Merged in', m.dropped), split);
    return li;
  }));
}

// ---- ☆ Favorite and albums (public/favorite.js, public/album-picker.js) ----
// Saved straight away, not with Save: like "＋ Add to album", it doesn't wait for the photo to be approved.
async function detailFavorite() {
  const it = items[cur];
  if (!it) return;
  const on = !it.p.favorite;
  const job = setFavorite([it.p], on);
  paintFavorite($('d-fav'), on);
  updateTile(it);
  try {
    await job;
    $('d-status').textContent = on ? 'Added to Favorites.' : 'Taken out of Favorites.';
  } catch (err) { $('d-status').textContent = err.message; }
  if (items[cur] === it) paintFavorite($('d-fav'), it.p.favorite);
  updateTile(it);
}

async function bulkFavorite() {
  const picked = items.filter((it) => selected.has(it.p.id));
  if (!picked.length) return;
  // All favorites already: the button takes them out. Otherwise it adds the rest.
  const on = !picked.every((it) => it.p.favorite);
  $('bulk-fav').disabled = true;
  try {
    const r = await setFavorite(picked.map((it) => it.p), on);
    $('bulk-msg').textContent = on
      ? (r.added ? `Added ${plural(r.added, 'photo')} to Favorites.` : 'Those are already in Favorites.')
      : `Took ${plural(r.removed, 'photo')} out of Favorites.`;
  } catch (err) { $('bulk-msg').textContent = err.message; }
  picked.forEach(updateTile);
  paintBulkFavorite();
  $('bulk-fav').disabled = false;
}

function paintBulkFavorite() {
  const picked = items.filter((it) => selected.has(it.p.id));
  const all = picked.length > 0 && picked.every((it) => it.p.favorite);
  $('bulk-fav').textContent = all ? '★ Take out of Favorites' : '☆ Favorite';
}

function init() {
  $('d-who-q').addEventListener('input', showWho);
  // Turning a phone sideways can change 2 names a row into 3, so refill the rows.
  window.addEventListener('resize', () => { if ($('detail').open) showWho(); });
  $('d-who-q').addEventListener('keydown', whoKeys);
  $('d-who-add-btn').addEventListener('click', addWhoTyped);
  $('tab-review').addEventListener('click', () => setMode('review'));
  $('tab-all').addEventListener('click', () => setMode('all'));
  $('tab-undated').addEventListener('click', () => setMode('undated'));
  $('tab-reviewed').addEventListener('click', () => setMode('reviewed'));
  $('tab-batch').addEventListener('click', () => setMode('batch'));
  $('tab-merges').addEventListener('click', () => setMode('merges'));
  $('bulk-setdate').addEventListener('click', bulkDate);
  $('bulk-date').addEventListener('input', () => dateHint($('bulk-date'), $('bulk-date-hint')));
  $('bulk-date').addEventListener('keydown', (e) => { if (e.key === 'Enter') bulkDate(); });
  $('d-date').addEventListener('input', () => dateHint($('d-date'), $('d-date-hint')));
  $('d-tags').addEventListener('input', () => { if (items[cur]) renderDetailSuggest(items[cur]); });
  let timer = null;
  $('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(), 500); });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); load(); } });
  $('more').addEventListener('click', () => load({ append: true }));
  $('select-all').addEventListener('click', () => {
    if (selected.size === items.length) selected.clear();
    else items.forEach((it) => selected.add(it.p.id));
    refreshSelection();
  });
  $('bulk-clear').addEventListener('click', () => { selected.clear(); refreshSelection(); });
  // On phones the keyboard covers the bottom of the screen: lift the bar above it and keep the box being typed in showing.
  fitBulkToKeyboard.watch();
  // On phones the picked-photos bar stays small: date, people and tags open on request.
  $('bulk-toggle').addEventListener('click', () => {
    const open = !$('bulk').classList.contains('open');
    $('bulk').classList.toggle('open', open);
    $('bulk-toggle').setAttribute('aria-expanded', String(open));
    $('bulk-toggle').textContent = open ? 'Less ▴' : 'More ▾';
  });
  $('bulk-approve').addEventListener('click', () => bulk('approve'));
  $('bulk-add').addEventListener('click', () => bulk('add'));
  $('bulk-add-tags').addEventListener('click', () => bulk('add'));
  $('bulk-remove').addEventListener('click', () => bulk('remove'));
  $('bulk-delete').addEventListener('click', () => bulk('delete'));
  $('bulk-album').addEventListener('click', () => {
    const picked = items.filter((it) => selected.has(it.p.id));
    openAlbumPicker(picked.map((it) => it.p), { onChange: () => picked.forEach(updateTile) });
  });
  $('bulk-quote').addEventListener('click', () => openQuotePicker(items.filter((it) => selected.has(it.p.id)).map((it) => it.p)));
  $('d-quote').addEventListener('click', () => { if (items[cur]) openQuotePicker([items[cur].p]); });
  $('bulk-fav').addEventListener('click', bulkFavorite);
  $('d-fav').addEventListener('click', detailFavorite);
  $('d-album').addEventListener('click', () => {
    const it = items[cur];
    if (!it) return;
    openAlbumPicker([it.p], { onChange: () => { updateTile(it); if (items[cur] === it) paintFavorite($('d-fav'), it.p.favorite); } });
  });
  // Sharing goes by the photo itself, so a link made here keeps working once it's approved.
  $('bulk-share').addEventListener('click', () => openPickShare(items.filter((it) => selected.has(it.p.id)).map((it) => it.p)));
  $('d-share').addEventListener('click', () => {
    const p = items[cur]?.p;
    if (p) openShare({ kind: 'photo', target: p.id, what: p.content_type.startsWith('video/') ? 'video' : p.content_type === 'application/pdf' ? 'PDF' : 'photo' });
  });
  $('bulk-download').addEventListener('click', () => {
    const picked = items.filter((it) => selected.has(it.p.id)).map((it) => it.p);
    downloadPhotos(picked, (msg) => { $('bulk-msg').textContent = msg; });
  });
  $('d-download').addEventListener('click', () => {
    const it = items[cur];
    if (it) downloadPhotos([it.p], (msg) => { $('d-status').textContent = msg; });
  });
  $('bulk-list').addEventListener('click', () => {
    const picked = items.filter((it) => selected.has(it.p.id)).map((it) => it.p);
    const added = addToList(picked);
    $('bulk-msg').textContent = added ? `Added ${plural(added, 'photo')} to your share list.` : 'Those are already in your share list.';
    openList();
  });

  attachTagComplete($('bulk-tags'));
  // Enter in the tags box adds them, unless the suggestion list (attached just above) used it to pick a tag.
  $('bulk-tags').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.defaultPrevented && $('bulk-tags').value.trim()) { e.preventDefault(); bulk('add'); }
  });
  attachTagComplete($('d-tags'));
  attachTagChips($('d-tags'));
  const dlg = $('detail');
  clickableFaces($('d-boxes'), () => {
    const it = items[cur];
    return it?.size && it.faces ? { faces: allBoxes(it), width: it.size.w, height: it.size.h } : null;
  }, nameFace);
  $('d-close').addEventListener('click', () => dlg.close());
  const video = $('d-video');
  $('d-vid-cover').addEventListener('click', () => { $('d-vid-cover').hidden = true; video.play().catch(() => {}); });
  video.addEventListener('play', () => { $('d-vid-cover').hidden = true; });
  louder(video, $('d-louder'));
  videoBar(video, $('d-vid-bar'), { onSeek: () => { $('d-vid-cover').hidden = true; } });
  video.addEventListener('loadedmetadata', () => {
    if (cur < 0 || !items[cur] || !isVideo(items[cur].p)) return;
    rememberLength(media(items[cur].p.r2_key), video.duration);
    const t = formatDuration(video.duration);
    if (t && !$('d-vid-cover').hidden) $('d-vid-len').textContent = ` · ${t}`;
  });
  // The next photo stays hidden (face boxes too) until it has loaded, so the last photo isn't left showing.
  const loaded = () => $('d-img').parentElement.classList.remove('loading');
  $('d-img').addEventListener('load', loaded);
  $('d-img').addEventListener('error', loaded);
  const zoom = photoZoom($('zoom'), $('d-img'), {
    onPrev: goPrev, onNext: () => openDetail(cur + 1),
    canPrev: () => !$('d-prev').disabled, canNext: () => !$('d-next').disabled,
  });
  $('d-full').addEventListener('click', zoom.open);
  openOnDoubleTap($('d-img'), zoom.open, () => !$('d-full').hidden && !$('d-img').hidden);
  $('d-prev').addEventListener('click', goPrev);
  $('d-back').addEventListener('click', reopenLast);
  $('d-next').addEventListener('click', () => openDetail(cur + 1));
  $('d-save').addEventListener('click', () => saveDetail(true));
  $('d-keep').addEventListener('click', () => saveDetail(false));
  $('d-delete').addEventListener('click', deleteDetail);
  dlg.addEventListener('close', () => {
    if ($('zoom').open) $('zoom').close();
    $('d-video').pause(); cur = -1;
    const reopened = items.filter((it) => it.reopened && !it.el).map((it) => it.p.id);
    if (reopened.length) removeItems(reopened); // photos opened again with "‹ Back" were approved already
  });
  closeOnBackdrop(dlg);
  document.addEventListener('keydown', (e) => {
    if (!dlg.open || e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowLeft') goPrev();
    if (e.key === 'ArrowRight' && cur < items.length - 1) openDetail(cur + 1);
  });
}

async function start() {
  init();
  becomeHelper(); // this browser keeps checking new photos in the background on the rest of the site
  // Starting the face and pet models holds the page up for a few seconds, so the photos on screen come first.
  const photosFirst = Promise.race([firstList, new Promise((r) => setTimeout(r, 5000)), firstOpened])
    .then(() => Promise.race([previewsDone(), firstOpened]));
  modelsReady = photosFirst.then(loadModels).then((ok) => { modelsOk = ok; updateStatus(); });
  petsReady = photosFirst.then(loadPetModels);
  // The family list (with everyone's face samples, a few MB) and the tags load alongside the photos, not before
  // them: the photos show as soon as their list arrives, and names fill in on the tiles when the family list does.
  // Checking photos (processQueue) and the bigger view wait for both.
  peopleReady = api('/api/admin/people?review=1').then((d) => {
    people = d.people || []; recent = d.recent || [];
    peopleCheckedAt = Date.now();
    for (const p of people) names.set(p.id, p.name);
    renderBulkPeople();
    items.forEach(updateTile);
    // Guesses made under an older, looser face matching rule are redone with the current one.
    reguessStoredFaces(people, (matches) => {
      for (const it of items) {
        const ids = matches[it.p.id];
        if (!ids || it.state !== 'checked' || it.labels) continue; // opened already: its names were matched afresh
        it.matches = ids;
        updateTile(it);
      }
    }).catch((err) => console.warn('Matching faces again failed', err));
  }).catch((err) => { $('status').textContent = err.message; });
  loadTogether().then(() => { if ($('detail').open) showWho(); });
  tagsReady = loadTags().then((t) => { allTags = t; });
  isAdmin = (await whoAmI()).role === 'admin'; // also brings the admin's pins from the site
  document.querySelectorAll('.admin-only').forEach((el) => { el.hidden = !isAdmin; });
  $('tab-batch').hidden = !batch;
  $('batch-note').textContent = batchNote;
  if (batch && batchName) {
    $('batch-title').textContent = batchName;
    $('tab-batch').textContent = 'From this link';
    document.title = `${batchName} · Review photos`;
  }
  // Merged copies: the chip only shows for the admin, and only once there are some (or when linked here from Admin).
  const show = new URLSearchParams(location.search).get('show');
  $('tab-merges').hidden = true;
  if (isAdmin) api('/api/admin/merges').then(({ merges }) => { mergesTotal = merges.length; $('tab-merges').hidden = !mergesTotal && show !== 'merges'; updateMergesCount(); }).catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshPeople(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) refreshPeople(); }); // came back with the Back button
  renderBulkPeople();
  setUpKinds();
  setUpSort();
  api(`/api/admin/undated?count=1${kindQ('&')}`).then((d) => { undatedTotal = d.total; updateCount(); }).catch(() => {});
  if (batch) setMode('batch');
  else if (show === 'undated') setMode('undated');
  else if (show === 'merges' && isAdmin) setMode('merges');
  else await load();
  // Photos finished in another tab, or by this page's background helper after the ones shown here.
  helperChannel()?.addEventListener('message', (e) => { if (e.data?.type === 'checked') checkedElsewhere(e.data); });
}

if (typeof document !== 'undefined' && document.getElementById('grid')) start();
