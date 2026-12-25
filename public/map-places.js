// Naming places on the map (src/named-places.js): "📍 Name a place" lets the family draw a circle around a
// spot (Mamaw's farm) and name it; every photo inside then shows that name. Tap the map to put the middle,
// or tap a bunch of photos to circle all of them; a slider sets how far around it counts. Places already
// named are drawn as dashed circles; tapping one lists its photos (public/map.js), and from there
// "Edit place" opens it to rename, move, resize or remove.
import { $, api } from './common.js';

/* global L */
const SIZES = [25, 50, 75, 100, 150, 200, 300, 400, 500, 650, 800, 1000, 1300, 1600, 2000];
const M_PER_DEG = 111320;
const FT_PER_M = 3.28084;

let map, cluster, getPins, onPlace, onNaming;
let placesLayer = null;
let places = [];
let draft = null; // { id?, lat, lon, radius, circle } while naming or changing a place

/** "about 500 ft" / "about ¼ mile" for a distance in metres (people here think in feet and miles). */
export function sizeText(m) {
  const ft = m * FT_PER_M;
  if (ft < 1000) return `about ${Math.max(50, Math.round(ft / 50) * 50)} ft`;
  const quarters = Math.max(1, Math.round((ft / 5280) * 4));
  const whole = Math.floor(quarters / 4), part = ['', '¼', '½', '¾'][quarters % 4];
  return `about ${whole || ''}${whole && part ? ' ' : ''}${part} mile${quarters > 4 ? 's' : ''}`;
}
const radiusText = (m) => `Reaches ${sizeText(m)} from the middle`;

function meters(a, b) {
  const k = Math.cos(((+a.lat + +b.lat) / 2) * Math.PI / 180);
  const dy = (+a.lat - +b.lat) * M_PER_DEG, dx = (+a.lon - +b.lon) * M_PER_DEG * k;
  return Math.sqrt(dx * dx + dy * dy);
}
const nearestSize = (r) => SIZES.reduce((best, s, i) => (Math.abs(s - r) < Math.abs(SIZES[best] - r) ? i : best), 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Whether a photo was taken inside a named place's circle. */
export const insidePlace = (photo, place) => meters(photo, place) <= place.radius_m;

/**
 * Sets up naming on the map page. pins() gives the photo pins currently loaded (for the "N photos inside" count),
 * onPlace(place) runs when a named place is tapped, onNaming() when naming or changing one starts.
 */
export function setupMapPlaces(theMap, theCluster, pins, handlers) {
  map = theMap; cluster = theCluster; getPins = pins;
  ({ onPlace, onNaming } = handlers);
  placesLayer = L.layerGroup().addTo(map);
  $('mp-start').addEventListener('click', () => (draft ? stop() : start()));
  $('mp-cancel').addEventListener('click', stop);
  $('mp-size').max = String(SIZES.length - 1);
  $('mp-size').addEventListener('input', () => { if (!draft) return; draft.radius = SIZES[+$('mp-size').value]; drawDraft(); });
  $('mp-panel').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  $('mp-remove').addEventListener('click', remove);
  map.on('click', (e) => { if (draft) moveTo(e.latlng.lat, e.latlng.lng, { fit: !draft.circle }); });
  // While naming, tapping a bunch circles all its photos instead of listing them.
  cluster.on('clusterclick', (e) => {
    if (!draft) return;
    const pts = e.layer.getAllChildMarkers().map((m) => m.getLatLng());
    const lat = pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon = pts.reduce((s, p) => s + p.lng, 0) / pts.length;
    const far = Math.max(...pts.map((p) => meters({ lat, lon }, { lat: p.lat, lon: p.lng })));
    draft.radius = SIZES.find((s) => s >= far * 1.15 + 15) ?? SIZES.at(-1);
    moveTo(lat, lon);
  });
  loadPlaces();
}

async function loadPlaces() {
  try { ({ places } = await api('/api/named-places')); } catch { places = []; }
  drawPlaces();
}

function drawPlaces() {
  placesLayer.clearLayers();
  for (const p of places) {
    if (draft?.id === p.id) continue; // being changed: the draft circle stands in for it
    const c = L.circle([p.lat, p.lon], { radius: p.radius_m, color: '#c2603a', weight: 2, dashArray: '6 6', fillOpacity: 0.08 });
    c.on('click', (e) => { if (draft) return; L.DomEvent.stopPropagation(e); onPlace(p); });
    // The name sits on the circle's top edge, so it doesn't cover the photos inside.
    const label = L.tooltip({ permanent: true, direction: 'top', className: 'mp-label', interactive: true })
      .setLatLng([p.lat + p.radius_m / M_PER_DEG, p.lon]).setContent(p.name);
    label.on('click', (e) => { if (draft) return; L.DomEvent.stopPropagation(e); onPlace(p); });
    placesLayer.addLayer(c).addLayer(label);
  }
}

/** Opens a named place to rename, move, resize or remove it. */
export const changePlace = (place) => start(place);

/** Starts naming a new place, or changing one already named. */
function start(existing = null) {
  onNaming();
  draft = existing
    ? { id: existing.id, lat: existing.lat, lon: existing.lon, radius: existing.radius_m, circle: null }
    : { id: null, lat: null, lon: null, radius: 150, circle: null };
  $('mp-panel').hidden = false;
  $('mp-start').textContent = 'Stop naming';
  $('mp-name').value = existing ? existing.name : '';
  $('mp-title').textContent = existing ? `Change “${existing.name}”` : 'Name a place';
  $('mp-remove').hidden = !existing;
  $('mp-status').textContent = '';
  $('mp-size').value = String(nearestSize(draft.radius));
  map.getContainer().classList.add('mp-picking');
  drawPlaces();
  if (existing) { drawDraft(); showWhole(); }
  else { $('mp-help').textContent = 'Tap the middle of the place on the map, or tap a bunch of photos to circle them all.'; $('mp-save').disabled = true; }
}

function stop() {
  if (draft?.circle) draft.circle.remove();
  draft = null;
  $('mp-panel').hidden = true;
  $('mp-start').textContent = '📍 Name a place';
  map.getContainer().classList.remove('mp-picking');
  drawPlaces();
}

function moveTo(lat, lon, { fit = true } = {}) {
  draft.lat = lat; draft.lon = lon;
  $('mp-size').value = String(nearestSize(draft.radius));
  drawDraft();
  if (fit) showWhole();
  if (!$('mp-name').value) $('mp-name').focus({ preventScroll: true });
}

/** Zooms so the circle fills a good part of the map (zoomed out, a farm is a dot under one photo). */
function showWhole() {
  if (!draft?.circle) return;
  const size = map.getSize();
  const b = draft.circle.getBounds();
  const px = map.latLngToContainerPoint(b.getNorthEast()).x - map.latLngToContainerPoint(b.getSouthWest()).x;
  const inView = map.getBounds().contains(b);
  if (!inView || px < Math.min(size.x, size.y) * 0.3) map.fitBounds(b, { padding: [40, 40], maxZoom: 18 });
}

function drawDraft() {
  if (draft.lat == null) return;
  if (!draft.circle) draft.circle = L.circle([draft.lat, draft.lon], { radius: draft.radius, color: '#c2603a', weight: 3, fillOpacity: 0.18, interactive: false }).addTo(map);
  draft.circle.setLatLng([draft.lat, draft.lon]);
  draft.circle.setRadius(draft.radius);
  const inside = getPins().filter((p) => meters(p, draft) <= draft.radius).length;
  $('mp-size-text').textContent = radiusText(draft.radius);
  $('mp-help').textContent = `${plural(inside, 'photo')} inside the circle. Tap the map to move it, or drag the slider to make it bigger or smaller.`;
  $('mp-save').disabled = false;
}

async function save() {
  const d = draft;
  const name = $('mp-name').value.trim();
  if (!d || d.lat == null || !name) return;
  $('mp-save').disabled = true;
  $('mp-status').textContent = 'Saving…';
  const body = JSON.stringify({ name, lat: d.lat, lon: d.lon, radius: d.radius });
  try {
    const r = d.id
      ? await api(`/api/named-places/${d.id}`, { method: 'PUT', body })
      : await api('/api/named-places', { method: 'POST', body });
    stop();
    await loadPlaces();
    $('map-note').textContent = r.count
      ? `Saved. ${plural(r.count, 'photo')} now say “${r.place.name}”.`
      : `Saved “${r.place.name}”. Photos taken there will show it once their place is looked up (within a few minutes).`;
  } catch (err) {
    $('mp-status').textContent = err.message;
    $('mp-save').disabled = false;
  }
}

async function remove() {
  const d = draft;
  if (!d?.id) return;
  $('mp-remove').disabled = true;
  try {
    await api(`/api/named-places/${d.id}`, { method: 'DELETE' });
    stop();
    await loadPlaces();
    $('map-note').textContent = 'Removed. Those photos go back to the town and county name.';
  } catch (err) {
    $('mp-status').textContent = err.message;
  } finally {
    $('mp-remove').disabled = false;
  }
}
