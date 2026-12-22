// "Name this place" (src/named-places.js): from the 📍 line on the photo screen and in Review, the family
// gives the spot a photo was taken at their own name ("Mamaw's house") and says how far around it counts.
// Every photo taken there then shows that name and is found by it in search. If the photo is already in a
// named place, the same sheet renames, resizes or removes it. The list at the bottom shows every named place.
import { $, api } from './common.js';
import { closeOnBackdrop } from './dialog-close.js';

const SIZES = [
  [75, 'Just the house (about 250 ft)'],
  [150, 'House and next door (about 500 ft)'],
  [400, 'Farm or block (about ¼ mile)'],
  [1000, 'Whole area (about ½ mile)'],
];
const M_PER_DEG = 111320;

const HTML = `
  <form class="sheet-form" id="np-form">
    <div class="sheet-head"><strong id="np-title">Name this place</strong><button type="button" class="link" id="np-close">Close</button></div>
    <p class="muted small-text" id="np-intro"></p>
    <label class="field">What does your family call it?
      <input id="np-name" maxlength="80" placeholder="e.g. Mamaw's house" autocomplete="off" required></label>
    <label class="field">How far around it counts
      <select id="np-size"></select></label>
    <div class="row">
      <button type="submit" id="np-save">Save</button>
      <button type="button" class="secondary" id="np-remove" hidden>Remove this name</button>
    </div>
    <p id="np-status" class="small-text" role="status"></p>
    <details id="np-all-wrap" hidden><summary class="small-text">Places your family has named</summary><ul id="np-all" class="np-all small-text"></ul></details>
  </form>`;

let state = null; // { photo, current, onSaved }

function sheet() {
  let d = $('name-place');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'name-place', className: 'sheet' });
  d.innerHTML = HTML;
  document.body.append(d);
  $('np-size').replaceChildren(...SIZES.map(([m, text]) => Object.assign(document.createElement('option'), { value: String(m), textContent: text })));
  $('np-close').addEventListener('click', () => d.close());
  closeOnBackdrop(d);
  $('np-form').addEventListener('submit', (e) => { e.preventDefault(); save(); });
  $('np-remove').addEventListener('click', remove);
  return d;
}

/** Metres between two points. */
function meters(a, b) {
  const k = Math.cos(((+a.lat + +b.lat) / 2) * Math.PI / 180);
  const dy = (+a.lat - +b.lat) * M_PER_DEG, dx = (+a.lon - +b.lon) * M_PER_DEG * k;
  return Math.sqrt(dx * dx + dy * dy);
}

/** The named place a spot is in (the same rule as the server: nearest by share of its reach). */
export function placeAt(lat, lon, places) {
  let best = null, bestScore = Infinity;
  for (const n of places) {
    const m = meters({ lat, lon }, n);
    if (m <= n.radius_m && m / n.radius_m < bestScore) { best = n; bestScore = m / n.radius_m; }
  }
  return best;
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const sizeFor = (r) => SIZES.reduce((best, [m]) => (Math.abs(m - r) < Math.abs(best - r) ? m : best), SIZES[0][0]);

/**
 * Opens the sheet for a photo with a location ({ id, lat, lon }). onSaved(label) runs after a change with the
 * name the photo now shows (null when it goes back to the town and county).
 */
export async function openNamePlace(photo, { onSaved = null } = {}) {
  if (!photo || photo.lat == null || photo.lon == null) return;
  const d = sheet();
  state = { photo, current: null, onSaved };
  $('np-status').textContent = 'Loading…';
  $('np-name').value = '';
  $('np-size').value = '150';
  $('np-remove').hidden = true;
  $('np-title').textContent = 'Name this place';
  $('np-intro').textContent = 'Give the spot where this photo was taken your own name. Every photo taken around here will show it, and you can search for it.';
  if (!d.open) d.showModal();
  let places = [];
  try { ({ places } = await api('/api/named-places')); } catch (err) { $('np-status').textContent = err.message; return; }
  if (state?.photo !== photo) return;
  const current = placeAt(photo.lat, photo.lon, places);
  state.current = current;
  $('np-status').textContent = '';
  if (current) {
    $('np-title').textContent = `Change “${current.name}”`;
    $('np-intro').textContent = `This photo was taken at ${current.name} (${plural(current.count, 'photo')} there). Rename it, change how far around it counts, or remove the name.`;
    $('np-name').value = current.name;
    $('np-size').value = String(sizeFor(current.radius_m));
    $('np-remove').hidden = false;
  } else {
    $('np-name').focus();
  }
  drawAll(places);
}

function drawAll(places) {
  $('np-all-wrap').hidden = !places.length;
  $('np-all').replaceChildren(...places.map((p) => {
    const li = document.createElement('li');
    const a = Object.assign(document.createElement('a'), { href: `/?q=${encodeURIComponent(p.name)}`, textContent: p.name });
    li.append(a, ` · ${plural(p.count, 'photo')}`);
    return li;
  }));
}

async function save() {
  const s = state;
  if (!s) return;
  const name = $('np-name').value.trim();
  if (!name) return;
  const radius = Number($('np-size').value);
  $('np-save').disabled = true;
  $('np-status').textContent = 'Saving…';
  try {
    const r = s.current
      ? await api(`/api/named-places/${s.current.id}`, { method: 'PUT', body: JSON.stringify({ name, radius, photoId: s.photo.id }) })
      : await api('/api/named-places', { method: 'POST', body: JSON.stringify({ name, radius, photoId: s.photo.id }) });
    const shown = r.photoLabel ?? r.place.name;
    s.photo.place_label = shown;
    s.onSaved?.(shown);
    $('np-status').textContent = r.count
      ? `Saved. ${plural(r.count, 'photo')} now say “${r.place.name}”.`
      : `Saved. Photos taken here will say “${r.place.name}” once their place is looked up (within a few minutes).`;
    setTimeout(() => { if (state === s) $('name-place').close(); }, 1600);
  } catch (err) {
    $('np-status').textContent = err.message;
  } finally {
    $('np-save').disabled = false;
  }
}

async function remove() {
  const s = state;
  if (!s?.current) return;
  $('np-remove').disabled = true;
  $('np-status').textContent = 'Removing…';
  try {
    const r = await api(`/api/named-places/${s.current.id}?photo=${encodeURIComponent(s.photo.id)}`, { method: 'DELETE' });
    s.photo.place_label = r.photoLabel ?? null;
    s.onSaved?.(s.photo.place_label);
    $('np-status').textContent = `Removed. Those photos go back to the town and county name.`;
    setTimeout(() => { if (state === s) $('name-place').close(); }, 1400);
  } catch (err) {
    $('np-status').textContent = err.message;
  } finally {
    $('np-remove').disabled = false;
  }
}
