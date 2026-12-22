// Map page: every photo that has a location, as small photo pins that bunch together when zoomed out.
// The site sends only pins (where, and the small picture); a tapped pin fetches the photos it opens.
// Map pictures come from OpenStreetMap; no account or key is needed.
import { $, api, noPicture, localToday, setupPage, tileSrc } from './common.js';
import { showPhotos } from './viewer.js';
import { setupMapPlaces } from './map-places.js';

/* global L */
let map, cluster, pins = [], token = 0, timer = null;
// Photos are opened this many at a time; swiping past the last fetches the next lot.
const CHUNK = 40;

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
    showCoverageOnHover: false, maxClusterRadius: 60, spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => {
      const first = c.getAllChildMarkers()[0].options.photo;
      const img = noPicture(first) ? '' : `<img src="${tileSrc(first)}" alt="" loading="lazy">`;
      return L.divIcon({ className: 'photo-pin many', html: `${img}<span class="pin-count">${c.getChildCount()}</span>`, iconSize: [56, 56], iconAnchor: [28, 28] });
    },
  });
  map.addLayer(cluster);
  setupMapPlaces(map, cluster, () => pins); // "📍 Name a place" (public/map-places.js)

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
  cluster.clearLayers();
  const markers = pins.map((p) => {
    const m = L.marker([p.lat, p.lon], { icon: pin(p), photo: p });
    m.on('click', () => { if (!map.getContainer().classList.contains('mp-picking')) openNear(p); });
    return m;
  });
  cluster.addLayers(markers);
  $('map-note').textContent = pins.length
    ? `${pins.length}${data.nextOffset !== null ? '+' : ''} photo${pins.length === 1 ? '' : 's'} with a location. Tap a bunch to zoom in, tap a photo to open it.`
    : text ? 'No photos with a location match that search.' : 'No photos with a location yet. Phone photos usually include where they were taken.';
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

/** Opens the tapped photo; swiping moves through the other photos currently on screen, newest first. */
async function openNear(p) {
  const bounds = map.getBounds();
  const onScreen = pins.filter((x) => x === p || bounds.contains([x.lat, x.lon]));
  const i = onScreen.indexOf(p);
  // A few before the tapped photo (to swipe back to) and more after it; the rest as swiping reaches them.
  const start = Math.max(0, i - CHUNK / 4);
  let end = Math.min(onScreen.length, start + CHUNK);
  const list = await details(onScreen.slice(start, end));
  const at = list.findIndex((x) => x.id === p.id);
  if (at < 0) return; // deleted since the map loaded
  const more = async () => {
    if (end >= onScreen.length) return false;
    const next = onScreen.slice(end, end + CHUNK);
    end += next.length;
    list.push(...await details(next));
    return end < onScreen.length;
  };
  showPhotos(list, at, { more: end < onScreen.length ? more : null });
}

init();
