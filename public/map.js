// Map page: every photo that has a location, as small photo pins that bunch together when zoomed out.
// Tapping a bunch zooms in and lists its photos under the map; tapping a named place lists the photos taken there.
// The site sends only pins (where, and the small picture); a tapped pin fetches the photos it opens.
// Map pictures come from OpenStreetMap; no account or key is needed.
import { $, api, noPicture, localToday, setupPage, tileSrc } from './common.js';
import { showPhotos } from './viewer.js';
import { changePlace, insidePlace, setupMapPlaces } from './map-places.js';

/* global L */
let map, cluster, pins = [], token = 0, timer = null;
// Photos are opened this many at a time; swiping past the last fetches the next lot.
const CHUNK = 40;
// Small pictures added to the list under the map at a time, as it's scrolled.
const TRAY_CHUNK = 60;
let trayPins = [], trayShown = 0, trayPlace = null;

function pin(p) {
  const html = noPicture(p) ? '<span class="pin-video">▶</span>' : `<img src="${tileSrc(p)}" alt="" loading="lazy">`;
  return L.divIcon({ className: 'photo-pin', html, iconSize: [46, 46], iconAnchor: [23, 23] });
}

async function init() {
  const params = new URLSearchParams(location.search);
  map = L.map('map', { worldCopyJump: true }).setView([39.5, -98.35], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    // OpenStreetMap needs to know which site is asking for map pictures (only the site name is sent).
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  cluster = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 60,
    // Handled below: a tapped bunch also lists its photos, so ones taken on the same spot needn't fan out.
    spiderfyOnMaxZoom: false, zoomToBoundsOnClick: false,
    iconCreateFunction: (c) => {
      const first = c.getAllChildMarkers()[0].options.photo;
      const img = noPicture(first) ? '' : `<img src="${tileSrc(first)}" alt="" loading="lazy">`;
      return L.divIcon({ className: 'photo-pin many', html: `${img}<span class="pin-count">${c.getChildCount()}</span>`, iconSize: [56, 56], iconAnchor: [28, 28] });
    },
  });
  map.addLayer(cluster);
  // "📍 Name a place" (public/map-places.js)
  setupMapPlaces(map, cluster, () => pins, { onPlace: showPlace, onNaming: closeTray });
  setupTray();

  await setupPage();
  if (params.get('q')) $('q').value = params.get('q');
  $('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 500); });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); load(); $('q').blur(); } });
  await load({ focus: params.get('photo') });
}

async function load({ focus = null } = {}) {
  const q = new URLSearchParams({ geo: '1', today: localToday() });
  const text = $('q').value.trim();
  if (text) q.set('q', text);
  history.replaceState(null, '', text ? `?q=${encodeURIComponent(text)}` : location.pathname);
  const mine = ++token;
  const data = await api(`/api/photos?${q}`);
  if (mine !== token) return;
  pins = data.pins;
  closeTray();
  cluster.clearLayers();
  const markers = pins.map((p) => {
    const m = L.marker([p.lat, p.lon], { icon: pin(p), photo: p });
    m.on('click', () => { if (!naming()) openNear(p); });
    return m;
  });
  cluster.addLayers(markers);
  $('map-note').textContent = pins.length
    ? `${pins.length}${data.nextOffset !== null ? '+' : ''} photo${pins.length === 1 ? '' : 's'} with a location. Tap a bunch or a named place to see its photos.`
    : text ? 'No photos with a location match that search.' : 'No photos with a location yet. Phone photos usually include where they were taken.';
  fitMap();
  const target = focus && pins.find((p) => p.id === focus);
  if (target) {
    map.setView([target.lat, target.lon], 15);
    openNear(target);
  } else if (pins.length) {
    map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lon])), { padding: [30, 30], maxZoom: 14 });
  }
}

/** The full photos behind some pins (captions, people, tags…), in the pins' order. */
async function details(list) {
  if (!list.length) return [];
  const { photos } = await api(`/api/photos?${new URLSearchParams({ ids: list.map((x) => x.id).join(',') })}`);
  const byId = new Map(photos.map((x) => [x.id, x]));
  return list.map((x) => byId.get(x.id)).filter(Boolean); // a photo deleted since the map loaded is skipped
}

/** While "Name a place" is open, taps on the map draw its circle instead of opening photos. */
const naming = () => map.getContainer().classList.contains('mp-picking');

/** Tells the style sheet how far down the page the map starts, so on phones it ends above the bottom bar. */
function fitMap() {
  if (naming()) return;
  const wrap = document.querySelector('.map-wrap');
  wrap.style.setProperty('--map-top', `${Math.round(wrap.getBoundingClientRect().top + window.scrollY)}px`);
  map.invalidateSize({ pan: false });
}

function setupTray() {
  window.addEventListener('resize', fitMap);
  cluster.on('clusterclick', (e) => {
    if (naming()) return;
    const inBunch = new Set(e.layer.getAllChildMarkers().map((m) => m.options.photo));
    openTray(pins.filter((p) => inBunch.has(p))); // the pins' order: newest first
    e.layer.zoomToBounds({ padding: [30, 30] });
  });
  map.on('click', () => { if (!naming()) closeTray(); });
  $('map-tray-close').addEventListener('click', closeTray);
  $('map-tray-change').addEventListener('click', () => changePlace(trayPlace));
  $('map-tray-grid').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) openFrom(trayPins, trayPins[+b.dataset.i]);
  });
  $('map-tray-grid').addEventListener('scroll', (e) => {
    const g = e.currentTarget;
    if (g.scrollTop + g.clientHeight > g.scrollHeight - 300) addTrayPhotos();
  }, { passive: true });
}

/** Lists some pins' photos under the map (which gets shorter to make room). place: the named place they're at. */
function openTray(list, place = null) {
  trayPins = list; trayShown = 0; trayPlace = place;
  const count = `${list.length} photo${list.length === 1 ? '' : 's'}`;
  $('map-tray-title').textContent = !place ? count : list.length ? `${place.name} · ${count}`
    : `${place.name} · no photos${$('q').value.trim() ? ' match your search' : ' yet'}`;
  $('map-tray-change').hidden = !place;
  $('map-tray-grid').replaceChildren();
  $('map-tray').hidden = false;
  $('map-tray-grid').scrollTop = 0;
  addTrayPhotos();
  map.invalidateSize({ pan: false });
  // On a phone the bottom of the map can be below the screen's edge.
  document.querySelector('.map-wrap').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function addTrayPhotos() {
  const next = trayPins.slice(trayShown, trayShown + TRAY_CHUNK);
  $('map-tray-grid').append(...next.map((p, n) => {
    const i = trayShown + n;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.i = i;
    b.setAttribute('aria-label', `Open ${p.content_type.startsWith('video/') ? 'video' : 'photo'} ${i + 1} of ${trayPins.length}`);
    if (!noPicture(p)) {
      const img = document.createElement('img');
      img.src = tileSrc(p); img.alt = ''; img.loading = 'lazy';
      b.append(img);
    }
    if (p.content_type.startsWith('video/')) b.insertAdjacentHTML('beforeend', '<span class="map-tray-play" aria-hidden="true">▶</span>');
    return b;
  }));
  trayShown += next.length;
}

function closeTray() {
  if ($('map-tray').hidden) return;
  $('map-tray').hidden = true;
  $('map-tray-grid').replaceChildren();
  trayPins = []; trayShown = 0; trayPlace = null;
  map.invalidateSize({ pan: false });
}

/** A tapped named place: the photos taken there. */
const showPlace = (place) => openTray(pins.filter((p) => insidePlace(p, place)), place);

/** Opens the tapped photo; swiping moves through the other photos currently on screen, newest first. */
function openNear(p) {
  const bounds = map.getBounds();
  return openFrom(pins.filter((x) => x === p || bounds.contains([x.lat, x.lon])), p);
}

/** Opens one photo of a list; swiping moves through the rest of the list. */
async function openFrom(all, p) {
  const i = all.indexOf(p);
  // A few before the tapped photo (to swipe back to) and more after it; the rest as swiping reaches them.
  const start = Math.max(0, i - CHUNK / 4);
  let end = Math.min(all.length, start + CHUNK);
  const list = await details(all.slice(start, end));
  const at = list.findIndex((x) => x.id === p.id);
  if (at < 0) return; // deleted since the map loaded
  const more = async () => {
    if (end >= all.length) return false;
    const next = all.slice(end, end + CHUNK);
    end += next.length;
    list.push(...await details(next));
    return end < all.length;
  };
  showPhotos(list, at, { more: end < all.length ? more : null });
}

init();
