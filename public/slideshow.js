// Slideshow / photo frame page. Settings live in the address (?show=new&secs=8&start=1), so a tablet
// can bookmark a link that starts straight away. Photos crossfade with a slow zoom; tap to get controls.
import { $, DAY, api, asDate, full, localToday, setupPage, withAge } from './common.js';
import { roughDateLabel } from './date-input.js';

const REFRESH_MS = 30 * 60 * 1000; // look for new photos this often
const CONTROLS_MS = 4000; // controls hide again after this long
const SETTINGS_KEY = 'fp_slideshow';

/** Settings from the address bar, else the last ones used on this device. */
export function readSettings(search, saved = {}) {
  const q = new URLSearchParams(search);
  const has = (k) => q.has(k);
  let show = ['new', 'shuffle', 'otd', 'search', 'album'].includes(q.get('show')) ? q.get('show') : (saved.show || 'new');
  const album = q.get('album') || '';
  if (show === 'album' && !album) show = 'new'; // an album is only ever picked from the Albums page
  const secs = Number(has('secs') ? q.get('secs') : saved.secs) || 8;
  return {
    show,
    q: has('q') ? q.get('q') : (saved.q || ''),
    album: show === 'album' ? album : '',
    secs: Math.min(3600, Math.max(3, secs)),
    captions: has('captions') ? q.get('captions') !== '0' : saved.captions !== false,
    start: q.get('start') === '1',
  };
}

/** The link that opens the slideshow with these settings and starts it. */
export function settingsQuery(s) {
  const q = new URLSearchParams({ show: s.show });
  if (s.show === 'search' && s.q) q.set('q', s.q);
  if (s.show === 'album') q.set('album', s.album);
  q.set('secs', String(s.secs));
  if (!s.captions) q.set('captions', '0');
  q.set('start', '1');
  return q.toString();
}

/** What /api/slideshow is asked for. */
export function apiQuery(s, today) {
  const q = new URLSearchParams({ show: s.show === 'new' || s.show === 'album' ? s.show : 'shuffle', limit: '500', today });
  if (s.show === 'album') q.set('album', s.album);
  if (s.show === 'otd') q.set('q', 'on this day');
  if (s.show === 'search' && s.q.trim()) q.set('q', s.q.trim());
  return q.toString();
}

/**
 * After fetching the list again: photos not seen before go right after the one showing now,
 * so a new photo appears next instead of waiting for the whole list to go round.
 */
export function mergeNew(list, index, fresh) {
  const known = new Set(list.map((p) => p.id));
  const stillThere = new Set(fresh.map((p) => p.id));
  const added = fresh.filter((p) => !known.has(p.id));
  const kept = list.filter((p, i) => i === index || stillThere.has(p.id)); // deleted photos drop out
  const at = kept.indexOf(list[index]);
  kept.splice(at + 1, 0, ...added);
  return { list: kept, index: Math.max(0, at) };
}

const state = { settings: null, list: [], index: -1, timer: null, paused: false, front: 'a', lock: null, refresher: null, hideTimer: null };

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch { return {}; }
}
function save(s) {
  // An album is a one-off choice from the Albums page, so it isn't remembered as the usual setting.
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ show: s.show === 'album' ? 'new' : s.show, q: s.q, secs: s.secs, captions: s.captions })); } catch { /* private mode */ }
}

function formSettings() {
  return {
    show: document.querySelector('input[name=show]:checked').value,
    q: $('q').value,
    album: $('album-choice').dataset.album || '',
    secs: Number($('secs').value),
    captions: $('captions').checked,
  };
}

function fillForm(s) {
  $('album-choice').hidden = s.show !== 'album';
  $('album-choice').dataset.album = s.album || '';
  if (s.show === 'album') showAlbumName(s.album);
  const radio = document.querySelector(`input[name=show][value="${s.show}"]`);
  if (radio) radio.checked = true;
  $('q').value = s.q;
  if (![...$('secs').options].some((o) => Number(o.value) === s.secs)) $('secs').append(new Option(`${s.secs} seconds`, String(s.secs)));
  $('secs').value = String(s.secs);
  $('captions').checked = s.captions;
  updateLink();
}

function updateLink() {
  const a = $('frame-link');
  a.href = `/slideshow?${settingsQuery(formSettings())}`;
  a.textContent = `${location.origin}${a.getAttribute('href')}`;
}

/** "Christmas", for the album choice on the settings form. */
async function showAlbumName(key) {
  const { albums } = await api('/api/albums').catch(() => ({ albums: [] }));
  const a = albums.find((x) => x.key === key);
  $('album-name').textContent = a ? a.title : 'this album';
}

async function fetchList(s) {
  const { photos } = await api(`/api/slideshow?${apiQuery(s, localToday())}`);
  return photos;
}

async function start(s) {
  state.settings = s;
  save(s);
  $('setup-status').textContent = 'Loading photos…';
  let photos;
  try { photos = await fetchList(s); } catch (err) { $('setup-status').textContent = err.message; return; }
  if (!photos.length) {
    $('setup-status').textContent = s.show === 'otd' ? 'No photos were taken on this day in past years.' : 'No photos match that yet.';
    return;
  }
  $('setup-status').textContent = '';
  state.list = photos;
  state.index = -1;
  state.paused = false;
  $('ss-pause').textContent = '❚❚';
  $('ss-text').hidden = !s.captions;
  document.body.classList.add('ss-running');
  $('show').hidden = false;
  keepAwake();
  clearInterval(state.refresher);
  state.refresher = setInterval(refresh, REFRESH_MS);
  next(1);
}

function stop() {
  clearTimeout(state.timer);
  clearInterval(state.refresher);
  state.lock?.release?.().catch(() => {});
  state.lock = null;
  $('show').hidden = true;
  document.body.classList.remove('ss-running');
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  // Leave the address without ?start=1 so a refresh shows the settings, not the slideshow.
  history.replaceState(null, '', `/slideshow?${settingsQuery(state.settings).replace(/&?start=1/, '')}`);
}

async function refresh() {
  try {
    const fresh = await fetchList(state.settings);
    if (!fresh.length) return;
    const r = mergeNew(state.list, Math.max(0, state.index), fresh);
    state.list = r.list; state.index = r.index;
  } catch { /* offline for a moment: try again next time */ }
}

/** Loads a picture fully before it is shown, so the fade never shows half a photo. */
function preload(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve(src));
    img.onerror = reject;
    img.src = src;
  });
}

async function next(step) {
  clearTimeout(state.timer);
  const list = state.list;
  if (!list.length) return;
  // Try a few photos in case one fails to load (for example, it was just deleted).
  for (let tries = 0; tries < Math.min(5, list.length); tries++) {
    const i = (((state.index + step * (tries + 1)) % list.length) + list.length) % list.length;
    const p = list[i];
    try {
      await preload(full(p));
    } catch { continue; }
    if (state.list !== list || $('show').hidden) return; // stopped or refreshed meanwhile
    state.index = i;
    show(p);
    break;
  }
  schedule();
}

function schedule() {
  clearTimeout(state.timer);
  if (!state.paused) state.timer = setTimeout(() => next(1), state.settings.secs * 1000);
}

function show(p) {
  const back = state.front === 'a' ? 'b' : 'a';
  const layer = $(`layer-${back}`), old = $(`layer-${state.front}`);
  const src = full(p);
  layer.querySelector('.ss-bg').src = src;
  const img = layer.querySelector('.ss-img');
  img.src = src;
  img.alt = p.caption || 'Family photo';
  layer.style.setProperty('--ss-secs', `${state.settings.secs + 2}s`);
  layer.classList.remove('zoom');
  void layer.offsetWidth; // restart the slow zoom
  layer.classList.add('on', 'zoom');
  old.classList.remove('on');
  state.front = back;
  $('ss-caption').textContent = p.caption || '';
  const when = roughDateLabel(p.taken_at, p.date_precision) || DAY.format(asDate(p.taken_at));
  const people = (p.people || []).map((x) => withAge(x, p.taken_at)).join(', ');
  $('ss-meta').textContent = [when, people].filter(Boolean).join(' · ');
}

/** Keeps the screen from going to sleep while the slideshow runs (where the browser allows it). */
async function keepAwake() {
  try { state.lock = await navigator.wakeLock?.request('screen'); } catch { state.lock = null; }
}

function showControls() {
  $('ss-controls').hidden = false;
  $('show').classList.add('ss-cursor');
  clearTimeout(state.hideTimer);
  state.hideTimer = setTimeout(() => { $('ss-controls').hidden = true; $('show').classList.remove('ss-cursor'); }, CONTROLS_MS);
}

function togglePause() {
  state.paused = !state.paused;
  $('ss-pause').textContent = state.paused ? '▶' : '❚❚';
  $('ss-pause').setAttribute('aria-label', state.paused ? 'Play' : 'Pause');
  $('ss-msg').textContent = 'Paused';
  $('ss-msg').hidden = !state.paused;
  schedule();
}

function goFullScreen() {
  const el = document.documentElement;
  (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
}

async function init() {
  await setupPage();
  const s = readSettings(location.search, loadSaved());
  fillForm(s);
  $('setup').addEventListener('input', updateLink);
  $('q').addEventListener('focus', () => { document.querySelector('input[name=show][value=search]').checked = true; updateLink(); });
  $('setup').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formSettings();
    if (f.show === 'search' && !f.q.trim()) { $('setup-status').textContent = 'Type what to show, or pick another choice.'; $('q').focus(); return; }
    goFullScreen(); // only allowed straight after a tap, so do it here
    start({ ...f, start: false });
  });

  $('show').addEventListener('click', (e) => { if (!e.target.closest('.ss-controls')) showControls(); });
  $('show').addEventListener('mousemove', () => showControls());
  $('ss-prev').addEventListener('click', () => { showControls(); next(-1); });
  $('ss-next').addEventListener('click', () => { showControls(); next(1); });
  $('ss-pause').addEventListener('click', () => { showControls(); togglePause(); });
  $('ss-full').addEventListener('click', () => { goFullScreen(); showControls(); });
  $('ss-exit').addEventListener('click', stop);
  document.addEventListener('keydown', (e) => {
    if ($('show').hidden) return;
    if (e.key === 'ArrowRight') next(1);
    else if (e.key === 'ArrowLeft') next(-1);
    else if (e.key === ' ') { e.preventDefault(); togglePause(); }
    else if (e.key === 'Escape' && !document.fullscreenElement) stop();
  });
  // The screen lock is let go when the page is hidden; ask again when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !$('show').hidden) { keepAwake(); refresh(); }
  });

  if (s.start) start(s);
}

if (typeof document !== 'undefined' && $('setup')) init();
