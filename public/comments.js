// "New comments" page: the newest comments on any photo, so nobody needs email alerts.
import { $, SHORT_DAY, ago, api, asDate, markCommentsSeen, setupPage, tile } from './common.js';
import { showPhotos } from './viewer.js';

async function init() {
  await setupPage();
  let seen = null;
  try { seen = localStorage.getItem('fp_comments_seen'); } catch { /* private mode */ }
  const { comments } = await api('/api/comments');
  markCommentsSeen();
  $('feed-empty').hidden = comments.length > 0;
  $('feed').replaceChildren(...comments.map((c) => {
    const li = document.createElement('li');
    if (seen && c.created_at > seen) li.className = 'is-new';
    const t = tile(c, { onClick: () => openPhoto(c.photo_id) });
    const text = document.createElement('div');
    const head = document.createElement('p');
    head.append(Object.assign(document.createElement('strong'), { textContent: c.name }), ' ',
      Object.assign(document.createElement('span'), { className: 'muted', textContent: ago(c.created_at) }));
    if (seen && c.created_at > seen) head.append(' ', Object.assign(document.createElement('span'), { className: 'badge', textContent: 'new' }));
    text.append(head, Object.assign(document.createElement('p'), { className: 'feed-body', textContent: c.body }),
      Object.assign(document.createElement('p'), { className: 'muted small-text', textContent: `On ${c.caption ? `“${c.caption}”, ` : 'a photo from '}${SHORT_DAY.format(asDate(c.taken_at))}` }));
    li.append(t, text);
    return li;
  }));
}

async function openPhoto(id) {
  const { photos } = await api(`/api/photos?id=${encodeURIComponent(id)}`);
  if (photos.length) showPhotos(photos, 0);
}

init();
