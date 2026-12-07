// Map page: every photo that has a location, as small photo pins that bunch together when zoomed out.
// Map pictures come from OpenStreetMap; no account or key is needed.
import { $, api, noPicture, localToday, setupPage, thumb } from './common.js';
import { showPhotos } from './viewer.js';

/* global L */
let map, cluster, photos = [], token = 0, timer = null;

function pin(p) {
  const html = noPicture(p) ? '<span class="pin-video">▶</span>' : `<img src="${thumb(p)}" alt="" loading="lazy">`;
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
      const img = noPicture(first) ? '' : `<img src="${thumb(first)}" alt="" loading="lazy">`;
      return L.divIcon({ className: 'photo-pin many', html: `${img}<span class="pin-count">${c.getChildCount()}</span>`, iconSize: [56, 56], iconAnchor: [28, 28] });
    },
  });
  map.addLayer(cluster);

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
  photos = data.photos;
  cluster.clearLayers();
  const markers = photos.map((p) => {
    const m = L.marker([p.lat, p.lon], { icon: pin(p), photo: p, title: p.caption || '' });
    m.on('click', () => openNear(p));
    return m;
  });
  cluster.addLayers(markers);
  $('map-note').textContent = photos.length
    ? `${photos.length}${data.nextOffset !== null ? '+' : ''} photo${photos.length === 1 ? '' : 's'} with a location. Tap a bunch to zoom in, tap a photo to open it.`
    : text ? 'No photos with a location match that search.' : 'No photos with a location yet. Phone photos usually include where they were taken.';
  const target = focus && photos.find((p) => p.id === focus);
  if (target) {
    map.setView([target.lat, target.lon], 15);
    openNear(target);
  } else if (photos.length) {
    map.fitBounds(L.latLngBounds(photos.map((p) => [p.lat, p.lon])), { padding: [30, 30], maxZoom: 14 });
  }
}

/** Opens the tapped photo; swiping moves through the other photos currently on screen, newest first. */
function openNear(p) {
  const bounds = map.getBounds();
  const list = photos.filter((x) => x === p || bounds.contains([x.lat, x.lon]));
  showPhotos(list, list.indexOf(p));
}

init();
