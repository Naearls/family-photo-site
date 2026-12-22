// Albums page: albums the family makes by hand (src/family-albums.js), themed albums the site makes
// by itself (src/albums.js), and one album's photos.
import { $, api, myName, setupPage, tile, thumb, useTile, withAge } from './common.js';
import { searchAlbums } from './album-search.js';
import { openPhotoPicker } from './album-picker.js';
import { showPhotos } from './viewer.js';
import { showHeicFallback } from './heic.js';
import { openShare } from './share.js';
import { blockPicking, pickable, selectButton, setPicking } from './pick-photos.js';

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
    const img = Object.assign(document.createElement('img'), { loading: 'lazy', decoding: 'async', alt: '' });
    if (!useTile(img, a.cover, '(max-width: 480px) 50vw, 260px')) img.src = thumb(a.cover);
    showHeicFallback(img, a.cover, thumb);
    pic.append(img);
  }
  link.append(pic, Object.assign(document.createElement('strong'), { textContent: a.special === 'favorites' ? `★ ${a.title}` : a.title }),
    Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: a.subtitle }));
  return link;
}

const send = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

const list = { albums: [], tags: null };

async function showList() {
  ({ albums: list.albums } = await api('/api/albums'));
  setUpSearch();
  drawList();
}

/** Every album, or the ones that match the search box. */
function drawList() {
  const typed = $('album-q').value.trim();
  const { albums, tags } = searchAlbums(list.albums, list.tags || [], typed);
  const family = albums.filter((a) => a.kind === 'family');
  $('family-grid').replaceChildren(...family.map(card));
  $('sections').replaceChildren(...SECTIONS.map((s) => {
    const inSection = albums.filter((a) => a.kind === s.kind);
    if (!inSection.length) return '';
    const sec = Object.assign(document.createElement('section'), { className: 'album-section' });
    const grid = Object.assign(document.createElement('div'), { className: 'album-grid' });
    grid.append(...inSection.map(card));
    sec.append(Object.assign(document.createElement('h2'), { textContent: s.title }), grid);
    return sec;
  }));
  // Tags on only a few photos have no album card, so a search lists them as plain links.
  $('more-tags').hidden = !tags.length;
  $('more-tags-title').textContent = albums.some((a) => a.kind === 'tag') ? 'More tags' : 'Tags';
  $('more-tags-list').replaceChildren(...tags.map((t) => Object.assign(document.createElement('a'), {
    className: 'chip-toggle', href: `/albums?${new URLSearchParams({ album: `tag:${t.tag}` })}`, textContent: `#${t.tag} · ${plural(t.count)}`,
  })));
  // While searching, only what was found shows.
  $('family-section').hidden = !!typed && !family.length;
  $('family-intro').hidden = !!typed;
  $('auto-intro').hidden = !!typed;
  $('none').hidden = !!typed || albums.some((a) => a.kind !== 'family');
  $('album-q-msg').textContent = typed && list.tags && !albums.length && !tags.length ? `No albums or tags called “${typed}”.` : '';
}

/** The search box. What's typed stays in the address, so coming back from an album keeps the search. */
function setUpSearch() {
  const box = $('album-q');
  const loadTags = async () => {
    if (list.tags) return;
    try { ({ tags: list.tags } = await api('/api/tags')); } catch { list.tags = []; } // the albums can still be searched
    drawList();
  };
  box.addEventListener('focus', loadTags, { once: true });
  box.addEventListener('input', () => {
    const q = box.value.trim();
    history.replaceState(null, '', q ? `/albums?${new URLSearchParams({ q })}` : '/albums');
    loadTags();
    drawList();
  });
  $('list-view').addEventListener('click', rememberSearch);
  box.value = new URLSearchParams(location.search).get('q') || '';
  if (box.value) loadTags();
}

const FROM_SEARCH = 'album-from-search'; // this tab only: the album opened from a search, and what was typed

/** Remembers the search when an album is opened from it, for its "‹ All albums" link. */
function rememberSearch(e) {
  const link = e.target.closest('a[href^="/albums?album="]');
  if (!link) return;
  const key = new URL(link.href).searchParams.get('album');
  try { sessionStorage.setItem(FROM_SEARCH, JSON.stringify({ key, q: $('album-q').value.trim() })); } catch { /* storage off */ }
}

/** "‹ All albums" goes back to the search the album was opened from. */
function keepSearchInBackLink(key) {
  let from = null;
  try { from = JSON.parse(sessionStorage.getItem(FROM_SEARCH)); } catch { /* storage off */ }
  if (!from?.q || from.key !== key) return;
  $('back').href = `/albums?${new URLSearchParams({ q: from.q })}`;
  $('back').textContent = `‹ Albums matching “${from.q}”`;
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

const state = { key: '', album: null, photos: [], nextOffset: 0, takingOut: false, chosen: new Set() };

async function loadMore() {
  if (state.nextOffset === null) return false;
  const q = new URLSearchParams({ album: state.key, offset: state.nextOffset });
  const data = await api(`/api/photos?${q}`);
  // Albums read best in the order things happened.
  state.photos.push(...data.photos);
  state.nextOffset = data.nextOffset;
  const order = state.photos;
  $('album-grid').append(...data.photos.map((p) => pickable(tile(p, {
    label: p.people.length ? p.people.map((x) => withAge(x, p.taken_at)).join(', ') : '',
    // The list can lose photos (taken out from the photo screen), so look the photo up when it's tapped.
    onClick: (e) => (state.takingOut ? choose(p, e.currentTarget) : showPhotos(order, order.indexOf(p), { more: loadMore, album: familyAlbum() })),
  }), p)));
  $('more').hidden = data.nextOffset === null;
  $('album-empty').hidden = state.photos.length > 0 || !state.album || state.album.kind !== 'family';
  return data.nextOffset !== null;
}

/** The album for the photo screen's "− Remove from album" button: only albums the family made. */
function familyAlbum() {
  const a = state.album;
  if (a?.kind !== 'family') return null;
  return { id: a.id, title: a.title, special: a.special, onChange: refreshCount };
}

/** Starts the album's photos over (after adding or taking some out). */
async function reloadAlbum() {
  state.photos = []; state.nextOffset = 0;
  $('album-grid').replaceChildren();
  await refreshCount();
  await loadMore();
}

/** Updates "N photos" under the title. */
async function refreshCount() {
  const { albums } = await api('/api/albums');
  state.album = albums.find((x) => x.key === state.key) || state.album;
  $('album-sub').textContent = state.album?.subtitle || '';
  $('album-empty').hidden = state.photos.length > 0;
}

const plural = (n) => `${n} photo${n === 1 ? '' : 's'}`;

function say(text, undo = null) {
  $('album-msg-text').textContent = text;
  $('album-undo').hidden = !undo;
  $('album-undo').onclick = undo;
}

// ---- − Remove photos: tap the ones to take out, then "Remove from album". Nothing changes until then. ----
function choose(p, el) {
  const on = !state.chosen.has(p.id);
  on ? state.chosen.add(p.id) : state.chosen.delete(p.id);
  el.classList.toggle('out-picked', on);
  el.setAttribute('aria-pressed', String(on));
  drawTakeOut();
}

function drawTakeOut() {
  const n = state.chosen.size;
  $('take-out-go').disabled = !n;
  $('take-out-go').textContent = n ? `Remove ${plural(n)} from album` : 'Remove from album';
  $('take-out-text').textContent = n
    ? `${plural(n)} picked. They stay on the site, just not in this album.`
    : 'Tap the photos to take out of this album. They stay on the site.';
}

function setTakingOut(on) {
  if (on) setPicking(false); // one kind of ticking at a time
  state.takingOut = on;
  state.chosen.clear();
  $('album-grid').classList.toggle('taking-out', on);
  $('album-grid').querySelectorAll('.tile').forEach((t) => { t.classList.remove('out-picked'); on ? t.setAttribute('aria-pressed', 'false') : t.removeAttribute('aria-pressed'); });
  $('take-out-hint').hidden = !on;
  $('take-out').hidden = on;
  $('add-photos').hidden = on;
  if (on) { say(''); drawTakeOut(); }
}

async function takeOutChosen() {
  const a = state.album;
  const ids = [...state.chosen];
  if (!ids.length) return;
  $('take-out-go').disabled = true;
  try {
    const r = await send(`/api/family-albums/${a.id}/photos`, { remove: ids });
    setTakingOut(false);
    await reloadAlbum();
    say(`Took ${plural(r.removed)} out of “${a.title}”.`, async () => {
      say('Putting them back…');
      try {
        await send(`/api/family-albums/${a.id}/photos`, { add: ids, name: myName() });
        await reloadAlbum();
        say(`Put ${plural(ids.length)} back.`);
      } catch (err) { say(err.message); }
    });
  } catch (err) { say(err.message); drawTakeOut(); }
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
    onAdded: async (n) => { say(n ? `Added ${plural(n)}.` : 'Those were already in the album.'); await reloadAlbum(); },
  });
  $('add-photos').addEventListener('click', addPhotos);
  $('take-out').addEventListener('click', () => setTakingOut(true));
  $('take-out-done').addEventListener('click', () => setTakingOut(false));
  $('take-out-go').addEventListener('click', takeOutChosen);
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
    } catch (err) { say(err.message); }
  });
  $('delete-album').addEventListener('click', async () => {
    if (!confirm(`Delete the album “${state.album.title}”? The photos in it stay on the site.`)) return;
    try {
      await send(`/api/family-albums/${a.id}`, {}, 'DELETE');
      location.href = '/albums';
    } catch (err) { say(err.message); }
  });
  if (new URLSearchParams(location.search).get('add') === '1') {
    history.replaceState(null, '', `/albums?${new URLSearchParams({ album: state.key })}`);
    addPhotos();
  }
}

/** A tag on too few photos for an album card, found with the search box: it opens like any other album. */
async function smallTag(key) {
  if (!key.startsWith('tag:')) return null;
  const { tags } = await api('/api/tags').catch(() => ({ tags: [] }));
  const t = tags.find((x) => `tag:${x.tag}` === key);
  return t ? { key, kind: 'tag', title: `#${t.tag}`, subtitle: plural(t.count), small: true } : null;
}

async function showAlbum(key) {
  keepSearchInBackLink(key);
  $('list-view').hidden = true;
  $('album-view').hidden = false;
  const { albums } = await api('/api/albums');
  // ?album=favorites (the Favorites tab under Albums) is the family's built-in Favorites album, whatever its number.
  const a = albums.find((x) => x.key === key || (key === 'favorites' && x.special === 'favorites')) || await smallTag(key);
  if (a) key = a.key;
  state.key = key;
  state.album = a || null;
  $('album-title').textContent = a ? a.title : 'Album';
  $('album-sub').textContent = a ? a.subtitle : '';
  document.title = `${a ? a.title : 'Album'} · ${document.title.split('·').pop().trim()}`;
  $('play').href = `/slideshow?${new URLSearchParams({ show: 'album', album: key, secs: '5', start: '1' })}`;
  $('more').addEventListener('click', loadMore);
  $('share-album').hidden = !a || a.small; // share links are for albums on the Albums page
  $('share-album').addEventListener('click', () => openShare({ kind: 'album', target: key }));
  // "☐ Select": tick some of the album's photos to share or put in another album (pick-photos.js).
  blockPicking(() => state.takingOut);
  $('share-album').after(selectButton({ className: 'secondary' }));
  if (a?.kind === 'family') setUpFamilyTools();
  await loadMore();
}

async function init() {
  await setupPage();
  const key = new URLSearchParams(location.search).get('album');
  if (key) {
    await showAlbum(key);
  } else {
    setUpNewAlbum();
    await showList();
  }
}

init();
