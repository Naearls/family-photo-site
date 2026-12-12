// Albums page: albums the family makes by hand (src/family-albums.js), themed albums the site makes
// by itself (src/albums.js), and one album's photos.
import { $, api, myName, setupPage, tile, thumb, withAge } from './common.js';
import { openPhotoPicker } from './album-picker.js';
import { showPhotos } from './viewer.js';
import { showHeicFallback } from './heic.js';
import { openShare } from './share.js';

const SECTIONS = [
  { kind: 'memory', title: 'In loving memory' },
  { kind: 'trip', title: 'Trips' },
  { kind: 'birthday', title: 'Birthdays' },
  { kind: 'holiday', title: 'Holidays' },
  { kind: 'tag', title: 'Tags' },
];

function card(a) {
  const link = Object.assign(document.createElement('a'), { className: 'album-card', href: `/albums?album=${encodeURIComponent(a.key)}` });
  const pic = Object.assign(document.createElement('span'), { className: 'album-cover' });
  if (a.cover && (a.cover.thumb_key || a.cover.content_type.startsWith('image/'))) {
    const img = Object.assign(document.createElement('img'), { loading: 'lazy', decoding: 'async', alt: '', src: thumb(a.cover) });
    showHeicFallback(img, a.cover, thumb);
    pic.append(img);
  }
  link.append(pic, Object.assign(document.createElement('strong'), { textContent: a.special === 'favorites' ? `★ ${a.title}` : a.title }),
    Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: a.subtitle }));
  return link;
}

const send = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

async function showList() {
  const { albums } = await api('/api/albums');
  const family = albums.filter((a) => a.kind === 'family');
  $('family-grid').replaceChildren(...family.map(card));
  $('none').hidden = albums.some((a) => a.kind !== 'family');
  $('sections').replaceChildren(...SECTIONS.map((s) => {
    const list = albums.filter((a) => a.kind === s.kind);
    if (!list.length) return '';
    const sec = Object.assign(document.createElement('section'), { className: 'album-section' });
    const grid = Object.assign(document.createElement('div'), { className: 'album-grid' });
    grid.append(...list.map(card));
    sec.append(Object.assign(document.createElement('h2'), { textContent: s.title }), grid);
    return sec;
  }));
}

function setUpNewAlbum() {
  const form = $('new-album');
  $('new-album-open').addEventListener('click', () => { form.hidden = false; $('new-album-open').hidden = true; $('new-album-name').focus(); });
  $('new-album-cancel').addEventListener('click', () => { form.hidden = true; $('new-album-open').hidden = false; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('new-album-name').value.trim();
    if (!title) return;
    $('new-album-make').disabled = true;
    try {
      const r = await send('/api/family-albums', { title, name: myName() });
      // Straight to the new album, ready to add photos.
      location.href = `/albums?${new URLSearchParams({ album: r.album.key, add: '1' })}`;
    } catch (err) {
      $('new-album-msg').textContent = err.message;
      $('new-album-make').disabled = false;
    }
  });
}

const state = { key: '', album: null, photos: [], nextOffset: 0, takingOut: false };

async function loadMore() {
  if (state.nextOffset === null) return false;
  const q = new URLSearchParams({ album: state.key, offset: state.nextOffset });
  const data = await api(`/api/photos?${q}`);
  // Albums read best in the order things happened.
  const start = state.photos.length;
  state.photos.push(...data.photos);
  state.nextOffset = data.nextOffset;
  const order = state.photos;
  $('album-grid').append(...data.photos.map((p, i) => tile(p, {
    label: p.people.length ? p.people.map((x) => withAge(x, p.taken_at)).join(', ') : '',
    onClick: (e) => (state.takingOut ? takeOut(p, e.currentTarget) : showPhotos(order, start + i, { more: loadMore })),
  })));
  $('more').hidden = data.nextOffset === null;
  $('album-empty').hidden = state.photos.length > 0 || !state.album || state.album.kind !== 'family';
  return data.nextOffset !== null;
}

/** Starts the album's photos over (after adding or taking some out). */
async function reloadAlbum() {
  state.photos = []; state.nextOffset = 0;
  $('album-grid').replaceChildren();
  const { albums } = await api('/api/albums');
  state.album = albums.find((x) => x.key === state.key) || state.album;
  $('album-sub').textContent = state.album?.subtitle || '';
  await loadMore();
}

async function takeOut(p, el) {
  const a = state.album;
  if (el.disabled) return;
  el.disabled = true;
  try {
    await send(`/api/family-albums/${a.id}/photos`, { remove: [p.id] });
    el.remove();
    state.removed = (state.removed || 0) + 1;
    $('album-msg').textContent = `Took ${state.removed} photo${state.removed === 1 ? '' : 's'} out of the album.`;
    $('album-empty').hidden = $('album-grid').children.length > 0;
  } catch (err) { $('album-msg').textContent = err.message; el.disabled = false; }
}

function setTakingOut(on) {
  state.takingOut = on;
  $('album-grid').classList.toggle('taking-out', on);
  $('take-out-hint').hidden = !on;
  $('take-out').hidden = on;
}

/** Tools for an album the family made: add photos, take some out, rename, delete. */
function setUpFamilyTools() {
  const a = state.album;
  $('album-tools').hidden = false;
  // Favorites (☆ Favorite on any photo) keeps its name and can't be deleted.
  $('rename-album').hidden = !!a.special;
  $('delete-album').hidden = !!a.special;
  if (a.special === 'favorites') $('album-empty').textContent = 'No favorites yet. Open any photo and tap ☆ Favorite, or tap ＋ Add photos.';
  const addPhotos = () => openPhotoPicker(a, {
    have: state.nextOffset === null ? state.photos.map((p) => p.id) : [],
    onAdded: async (n) => { $('album-msg').textContent = n ? `Added ${n} photo${n === 1 ? '' : 's'}.` : 'Those were already in the album.'; await reloadAlbum(); },
  });
  $('add-photos').addEventListener('click', addPhotos);
  $('take-out').addEventListener('click', () => setTakingOut(true));
  $('take-out-done').addEventListener('click', async () => {
    setTakingOut(false);
    if (state.removed) { state.removed = 0; await reloadAlbum(); }
  });
  $('rename-album').addEventListener('click', () => {
    $('rename-title').value = state.album.title;
    $('rename-note').value = state.album.note || '';
    $('rename-form').hidden = false;
    $('rename-title').focus();
  });
  $('rename-cancel').addEventListener('click', () => { $('rename-form').hidden = true; });
  $('rename-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await send(`/api/family-albums/${a.id}`, { title: $('rename-title').value, note: $('rename-note').value }, 'PUT');
      Object.assign(state.album, r.album);
      $('album-title').textContent = r.album.title;
      document.title = `${r.album.title} · ${document.title.split('·').pop().trim()}`;
      $('rename-form').hidden = true;
      await reloadAlbum();
    } catch (err) { $('album-msg').textContent = err.message; }
  });
  $('delete-album').addEventListener('click', async () => {
    if (!confirm(`Delete the album “${state.album.title}”? The photos in it stay on the site.`)) return;
    try {
      await send(`/api/family-albums/${a.id}`, {}, 'DELETE');
      location.href = '/albums';
    } catch (err) { $('album-msg').textContent = err.message; }
  });
  if (new URLSearchParams(location.search).get('add') === '1') {
    history.replaceState(null, '', `/albums?${new URLSearchParams({ album: state.key })}`);
    addPhotos();
  }
}

async function showAlbum(key) {
  $('list-view').hidden = true;
  $('album-view').hidden = false;
  state.key = key;
  const { albums } = await api('/api/albums');
  const a = albums.find((x) => x.key === key);
  state.album = a || null;
  $('album-title').textContent = a ? a.title : 'Album';
  $('album-sub').textContent = a ? a.subtitle : '';
  document.title = `${a ? a.title : 'Album'} · ${document.title.split('·').pop().trim()}`;
  $('play').href = `/slideshow?${new URLSearchParams({ show: 'album', album: key, secs: '5', start: '1' })}`;
  $('more').addEventListener('click', loadMore);
  $('share-album').hidden = !a;
  $('share-album').addEventListener('click', () => openShare({ kind: 'album', target: key }));
  if (a?.kind === 'family') setUpFamilyTools();
  await loadMore();
}

async function init() {
  await setupPage();
  const key = new URLSearchParams(location.search).get('album');
  if (key) {
    // The Albums tab stays marked as the current page.
    document.querySelector('.views a[href="/albums"]')?.setAttribute('aria-current', 'page');
    await showAlbum(key);
  } else {
    setUpNewAlbum();
    await showList();
  }
}

init();
