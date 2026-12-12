// Albums the family makes by hand (src/family-albums.js). Two sheets:
//   openAlbumPicker(photos)  "Add to album": from the photo screen (one photo) or Review's picked photos.
//                            Tap an album to put the photos in (or, for one photo, tap again to take it out),
//                            or type a name to make a new album with them.
//   openPhotoPicker(album)   "Add photos" on an album's page: search or scroll, tap photos, add them.
import { $, api, myName, thumb } from './common.js';
import { showHeicFallback } from './heic.js';
import { closeOnBackdrop } from './dialog-close.js';

const send = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---- Add to album ----
const PICK_HTML = `
  <div class="sheet-form">
    <div class="sheet-head"><strong id="ap-title">Add to an album</strong><button type="button" class="link" id="ap-close">Done</button></div>
    <p class="muted small-text" id="ap-intro"></p>
    <div id="ap-list" class="ap-list"></div>
    <p id="ap-empty" class="muted small-text" hidden>No albums yet. Make the first one below.</p>
    <form id="ap-new" class="row ap-new">
      <input id="ap-name" maxlength="80" placeholder="New album name, e.g. Summer at the lake" autocomplete="off" aria-label="New album name">
      <button type="submit" id="ap-make">Make album</button>
    </form>
    <p id="ap-status" class="small-text" role="status"></p>
  </div>`;

let pick = null; // { photos, onChange }

function pickSheet() {
  let d = $('album-picker');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'album-picker', className: 'sheet' });
  d.innerHTML = PICK_HTML;
  document.body.append(d);
  $('ap-close').addEventListener('click', () => d.close());
  closeOnBackdrop(d);
  $('ap-new').addEventListener('submit', (e) => { e.preventDefault(); makeAlbum(); });
  return d;
}

/** Opens "Add to album" for these photos. `onChange` runs after anything is saved. */
export async function openAlbumPicker(photos, { onChange = null } = {}) {
  photos = photos.filter((p) => p?.id);
  if (!photos.length) return;
  pick = { photos, onChange };
  const d = pickSheet();
  const one = photos.length === 1;
  $('ap-title').textContent = one ? 'Add to an album' : `Add ${plural(photos.length, 'photo')} to an album`;
  $('ap-intro').textContent = one
    ? 'Tap an album to put this photo in it. Tap again to take it out. The photo stays on the site either way.'
    : 'Tap an album to put these photos in it, or make a new one.';
  $('ap-status').textContent = '';
  $('ap-name').value = '';
  $('ap-list').replaceChildren();
  if (!d.open) d.showModal();
  await drawAlbums();
}

async function drawAlbums() {
  const one = pick.photos.length === 1;
  let albums = [];
  try {
    ({ albums } = await api(`/api/family-albums${one ? `?photo=${encodeURIComponent(pick.photos[0].id)}` : ''}`));
  } catch (err) { $('ap-status').textContent = err.message; return; }
  $('ap-empty').hidden = albums.length > 0;
  $('ap-list').replaceChildren(...albums.map((a) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ap-album' });
    const on = one && a.has;
    b.setAttribute('aria-pressed', String(on));
    b.append(
      Object.assign(document.createElement('span'), { className: 'ap-mark', textContent: on ? '✓' : '＋', ariaHidden: 'true' }),
      Object.assign(document.createElement('strong'), { textContent: a.special === 'favorites' ? `★ ${a.title}` : a.title }),
      Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: plural(a.count, 'photo') }),
    );
    b.addEventListener('click', () => toggle(a, on, b));
    return b;
  }));
}

async function toggle(a, on, b) {
  b.disabled = true;
  const ids = pick.photos.map((p) => p.id);
  try {
    const r = await send(`/api/family-albums/${a.id}/photos`, on ? { remove: ids } : { add: ids, name: myName() });
    if (a.special === 'favorites') pick.photos.forEach((p) => { p.favorite = !on; }); // the ☆ Favorite buttons follow
    $('ap-status').textContent = on ? `Took it out of “${a.title}”.`
      : r.added ? `Added ${plural(r.added, 'photo')} to “${a.title}”.` : `${ids.length === 1 ? 'It was' : 'They were'} already in “${a.title}”.`;
    pick.onChange?.();
    await drawAlbums();
  } catch (err) {
    $('ap-status').textContent = err.message;
    b.disabled = false;
  }
}

async function makeAlbum() {
  const title = $('ap-name').value.trim();
  if (!title) { $('ap-name').focus(); return; }
  $('ap-make').disabled = true;
  try {
    const r = await send('/api/family-albums', { title, photoIds: pick.photos.map((p) => p.id), name: myName() });
    $('ap-name').value = '';
    $('ap-status').replaceChildren(`Made “${r.album.title}” with ${plural(r.added, 'photo')}. `,
      Object.assign(document.createElement('a'), { href: `/albums?album=${encodeURIComponent(r.album.key)}`, textContent: 'Open it' }));
    pick.onChange?.();
    await drawAlbums();
  } catch (err) {
    $('ap-status').textContent = err.message;
  } finally { $('ap-make').disabled = false; }
}

// ---- Add photos (from an album's page) ----
const PHOTOS_HTML = `
  <div class="sheet-form">
    <div class="sheet-head"><strong id="pp-title">Add photos</strong><button type="button" class="link" id="pp-cancel">Cancel</button></div>
    <form id="pp-search" class="row">
      <input id="pp-q" type="search" placeholder="Search: a name, a tag, a year…" autocomplete="off" aria-label="Search photos">
      <button type="submit" class="secondary">Search</button>
    </form>
    <p class="muted small-text">Tap the photos you want, then tap Add.</p>
    <div id="pp-grid" class="pl-grid pp-grid"></div>
    <button type="button" id="pp-more" class="link" hidden>Show more</button>
    <p id="pp-status" class="small-text" role="status"></p>
    <button type="button" id="pp-add" disabled>Add</button>
  </div>`;

let pp = null; // { album, onAdded, chosen: Set, offset, q, have: Set }

function photoSheet() {
  let d = $('photo-picker');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'photo-picker', className: 'sheet' });
  d.innerHTML = PHOTOS_HTML;
  document.body.append(d);
  $('pp-cancel').addEventListener('click', () => d.close());
  $('pp-search').addEventListener('submit', (e) => { e.preventDefault(); pp.q = $('pp-q').value.trim(); pp.offset = 0; $('pp-grid').replaceChildren(); loadPhotos(); });
  $('pp-more').addEventListener('click', loadPhotos);
  $('pp-add').addEventListener('click', addChosen);
  return d;
}

/** Opens "Add photos" for album { id, title }. `have` are ids already in it (shown ticked, can't be picked). */
export function openPhotoPicker(album, { have = [], onAdded = null } = {}) {
  pp = { album, onAdded, chosen: new Set(), offset: 0, q: '', have: new Set(have) };
  const d = photoSheet();
  $('pp-title').textContent = `Add photos to “${album.title}”`;
  $('pp-q').value = '';
  $('pp-status').textContent = '';
  $('pp-grid').replaceChildren();
  drawAddButton();
  d.showModal();
  loadPhotos();
}

async function loadPhotos() {
  if (pp.offset === null) return;
  const q = new URLSearchParams({ offset: pp.offset });
  if (pp.q) q.set('q', pp.q);
  $('pp-more').hidden = true;
  try {
    const data = await api(`/api/photos?${q}`);
    pp.offset = data.nextOffset;
    $('pp-grid').append(...data.photos.map(cell));
    $('pp-more').hidden = data.nextOffset === null;
    if (!$('pp-grid').children.length) $('pp-status').textContent = pp.q ? 'No photos match that search.' : 'No photos on the site yet.';
    else if ($('pp-status').textContent.startsWith('No photos')) $('pp-status').textContent = '';
  } catch (err) { $('pp-status').textContent = err.message; }
}

function cell(p) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'pl-cell pp-cell' });
  if (p.thumb_key || p.content_type.startsWith('image/')) {
    const img = Object.assign(document.createElement('img'), { loading: 'lazy', decoding: 'async', alt: p.caption || '', src: thumb(p) });
    showHeicFallback(img, p, thumb);
    b.append(img);
  } else b.append(p.content_type.startsWith('video/') ? '▶' : '📄');
  const mark = Object.assign(document.createElement('span'), { className: 'pp-mark', ariaHidden: 'true' });
  b.append(mark);
  if (pp.have.has(p.id)) {
    b.disabled = true; b.classList.add('in-album'); mark.textContent = '✓';
    b.title = 'Already in this album';
    return b;
  }
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => {
    const on = !pp.chosen.has(p.id);
    on ? pp.chosen.add(p.id) : pp.chosen.delete(p.id);
    b.classList.toggle('picked', on);
    b.setAttribute('aria-pressed', String(on));
    mark.textContent = on ? '✓' : '';
    drawAddButton();
  });
  return b;
}

function drawAddButton() {
  const n = pp.chosen.size;
  $('pp-add').disabled = !n;
  $('pp-add').textContent = n ? `Add ${plural(n, 'photo')}` : 'Add';
}

async function addChosen() {
  const ids = [...pp.chosen];
  if (!ids.length) return;
  $('pp-add').disabled = true;
  $('pp-status').textContent = 'Adding…';
  try {
    const r = await send(`/api/family-albums/${pp.album.id}/photos`, { add: ids, name: myName() });
    $('photo-picker').close();
    pp.onAdded?.(r.added);
  } catch (err) {
    $('pp-status').textContent = err.message;
    drawAddButton();
  }
}
