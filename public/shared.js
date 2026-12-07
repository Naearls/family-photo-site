// Shared links page: every link that works without the password (src/share.js), and a way to stop each one.
import { $, api, isVideo, setupPage, thumb } from './common.js';
import { linkRow } from './share.js';
import './share-list.js';

function what(s) {
  if (s.kind === 'album') return `Album: ${s.title || s.target}`;
  if (s.kind === 'list' && s.target === 'upload') {
    const n = s.photo_count;
    return `${s.title ? `${s.title}: ` : ''}${n === 1 ? (s.preview_type?.startsWith('video/') ? 'A video' : 'A photo') : `${n} photos and videos`} shared from Upload (not on the site)`;
  }
  if (s.kind === 'list') return `${s.title ? `List: ${s.title}` : 'Photo list'} (${s.photo_count} photo${s.photo_count === 1 ? '' : 's'})`;
  if (!s.photo_exists) return 'A photo that was deleted (the link shows nothing)';
  const kind = isVideo(s) ? 'Video' : s.content_type === 'application/pdf' ? 'PDF' : 'Photo';
  return s.caption ? `${kind}: ${s.caption}` : kind;
}

function card(s) {
  const box = Object.assign(document.createElement('section'), { className: 'share-card' });
  const open = Object.assign(document.createElement('a'), { href: s.url, target: '_blank', rel: 'noopener', className: 'share-pic' });
  if (s.preview && (s.preview_type || '').startsWith('image/')) {
    // Shared without adding to the site: its picture comes through the link itself.
    open.append(Object.assign(document.createElement('img'), { src: `${new URL(s.url).pathname}/thumb/${encodeURIComponent(s.preview)}`, alt: '', loading: 'lazy' }));
  } else if (s.preview) {
    open.textContent = s.preview_type?.startsWith('video/') ? '🎬' : '🔗';
  } else if (s.kind !== 'album' && s.photo_exists && (s.thumb_key || s.content_type.startsWith('image/'))) {
    open.append(Object.assign(document.createElement('img'), { src: thumb(s), alt: '', loading: 'lazy' }));
  } else {
    open.textContent = s.kind === 'album' ? '🖼' : '🔗';
  }
  const text = Object.assign(document.createElement('div'), { className: 'share-text' });
  text.append(Object.assign(document.createElement('strong'), { textContent: what(s) }),
    linkRow(s, { onStop: () => { box.remove(); $('status').textContent = s.preview ? 'Stopped. That link doesn’t work any more, and its files are gone.' : 'Stopped. That link doesn’t work any more.'; $('empty').hidden = $('list').children.length > 0; } }));
  box.append(open, text);
  return box;
}

async function init() {
  await setupPage();
  document.querySelector('.more-views a[href="/shared"]')?.setAttribute('aria-current', 'page');
  try {
    const { shares } = await api('/api/shares');
    $('list').replaceChildren(...shares.map(card));
    $('empty').hidden = shares.length > 0;
  } catch (err) {
    $('status').textContent = err.message;
  }
}

init();
