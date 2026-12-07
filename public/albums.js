// Albums page: themed albums the site makes by itself (src/albums.js), and one album's photos.
import { $, api, setupPage, tile, thumb, withAge } from './common.js';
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
  link.append(pic, Object.assign(document.createElement('strong'), { textContent: a.title }),
    Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: a.subtitle }));
  return link;
}

async function showList() {
  const { albums } = await api('/api/albums');
  $('none').hidden = albums.length > 0;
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

const state = { key: '', photos: [], nextOffset: 0 };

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
    onClick: () => showPhotos(order, start + i, { more: loadMore }),
  })));
  $('more').hidden = data.nextOffset === null;
  return data.nextOffset !== null;
}

async function showAlbum(key) {
  $('list-view').hidden = true;
  $('album-view').hidden = false;
  state.key = key;
  const { albums } = await api('/api/albums');
  const a = albums.find((x) => x.key === key);
  $('album-title').textContent = a ? a.title : 'Album';
  $('album-sub').textContent = a ? a.subtitle : '';
  document.title = `${a ? a.title : 'Album'} · ${document.title.split('·').pop().trim()}`;
  $('play').href = `/slideshow?${new URLSearchParams({ show: 'album', album: key, secs: '5', start: '1' })}`;
  $('more').addEventListener('click', loadMore);
  $('share-album').hidden = !a;
  $('share-album').addEventListener('click', () => openShare({ kind: 'album', target: key }));
  await loadMore();
}

async function init() {
  await setupPage();
  const key = new URLSearchParams(location.search).get('album');
  if (key) {
    // The Albums tab stays marked as the current page.
    document.querySelector('.views a[href="/albums"]')?.setAttribute('aria-current', 'page');
    await showAlbum(key);
  } else await showList();
}

init();
