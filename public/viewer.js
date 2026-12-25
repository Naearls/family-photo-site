// Full-screen photo viewer shared by every page. Swipe or use the arrows to move through `list`.
import { attachTagComplete } from './tag-complete.js';
import { attachTagChips } from './tag-chips.js';
import { closeOnBackdrop } from './dialog-close.js';
import { $, DAY, TIME, ago, api, asDate, full, isPdf, isVideo, myName, setMyName, thumb, whoAmI, withAge } from './common.js';
import { ensurePdfThumb } from './pdf.js';
import { openRecorder, renderStories } from './stories.js';
import { openQuotePicker } from './quote-picker.js';
import { whoText, whenText } from './quote-form.js';
import { dateBoxValue, parseDateInput, roughDateLabel } from './date-input.js';
import { convertPhoto, isHeic } from './heic.js';
import { openShare } from './share.js';
import { inList, toggleInList, listItems } from './share-list.js';
import { openAlbumPicker } from './album-picker.js';
import { openNamePlace } from './name-place.js';
import { setFavorite, paintFavorite } from './favorite.js';
import { whoPicker, rememberAdded, rememberRecent } from './who-picker.js';
import { louder } from './video-sound.js';
import { photoZoom, openOnDoubleTap } from './photo-zoom.js';

const HTML = `
  <button type="button" class="close" id="v-close" aria-label="Close">×</button>
  <a href="/" class="home-link v-home" id="v-home" title="Home: all photos" aria-label="Home"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.5V20h4.5v-6h4v6h4.5V9.5"/></svg></a>
  <button type="button" class="nav prev" id="v-prev" aria-label="Previous photo">‹</button>
  <button type="button" class="nav next" id="v-next" aria-label="Next photo">›</button>
  <div class="v-media">
    <img id="v-img" alt="">
    <video id="v-video" controls playsinline preload="metadata" hidden></video>
    <button type="button" class="d-full vid-louder" id="v-louder" hidden></button>
    <p class="v-loading" id="v-loading" role="status" hidden><span class="v-spin" aria-hidden="true"></span> Loading photo…</p>
    <button type="button" class="d-full" id="v-full" title="Show the photo on the whole screen (or double-click the photo). Pinch or double-tap to zoom." hidden><span aria-hidden="true">⛶</span> Full screen</button>
  </div>
  <div class="v-info">
    <p class="v-caption" id="v-caption"></p>
    <p id="v-date"></p>
    <p id="v-people"></p>
    <p id="v-tags" class="chips"></p>
    <div id="v-labels" class="v-labels" hidden>
      <p class="chips" id="v-label-list"><span class="muted small-text" title="Spotted automatically. Tap one to make it a tag or take it off.">Spotted:</span></p>
      <p id="v-label-menu" class="v-label-menu" hidden>
        <strong id="v-label-name"></strong>
        <button type="button" class="soft" id="v-label-keep">Make it a tag</button>
        <button type="button" class="soft" id="v-label-hide">Not in this photo</button>
        <button type="button" class="link" id="v-label-cancel">Cancel</button>
      </p>
    </div>
    <p id="v-place"></p>
    <p id="v-from" class="muted"></p>
    <p id="v-pdf" hidden><a id="v-open-pdf" class="button" target="_blank" rel="noopener">Open the PDF</a></p>
    <p><a id="v-download" download>Download full size</a></p>
    <div class="v-actions">
      <button type="button" id="v-heart" class="heart" aria-pressed="false"><span aria-hidden="true">♥</span> <span id="v-heart-n"></span></button>
      <button type="button" id="v-fav" class="fav" aria-pressed="false">☆ Favorite</button>
      <button type="button" id="v-show-comments" class="soft">Comments</button>
      <button type="button" id="v-story" class="soft" title="Record the story behind this photo">🎙 Tell its story</button>
      <button type="button" id="v-more" class="soft" aria-haspopup="true" aria-expanded="false" aria-controls="v-more-menu">⋯ More</button>
      <div class="v-more-menu" id="v-more-menu" role="menu" hidden>
        <button type="button" id="v-quote" class="soft" title="Write down something funny the kids said or a story with this photo, or attach it to one already written">“” Quotes &amp; stories</button>
        <button type="button" id="v-fix" class="soft">Tag people &amp; edit</button>
        <button type="button" id="v-share" class="soft" title="A link anyone can open without the password">🔗 Share link</button>
        <button type="button" id="v-album" class="soft" title="Put this photo in one of the family's albums, or take it out of one">＋/− Album</button>
        <button type="button" id="v-unalbum" class="soft danger" hidden>− Remove from album</button>
        <button type="button" id="v-list" class="soft" title="Put this in this device's share list, to share several photos together with one link">＋ Share list</button>
        <button type="button" id="v-delete" class="soft danger" hidden>Delete</button>
      </div>
    </div>
    <p id="v-toast" class="v-toast small-text" role="status" hidden><span id="v-toast-text"></span> <button type="button" class="link" id="v-undo">Undo</button></p>
    <p id="v-hearts" class="muted small-text"></p>
    <section id="v-stories" class="v-stories" hidden><ul id="v-story-list"></ul></section>
    <section id="v-quotes" class="v-quotes" hidden><ul id="v-quote-list"></ul></section>
    <section id="v-comments" class="v-comments" hidden>
      <ul id="v-comment-list"></ul>
      <form id="v-comment-form" class="v-comment-form">
        <input id="v-comment-name" placeholder="Your name" autocomplete="name" maxlength="40" hidden>
        <textarea id="v-comment-text" rows="2" maxlength="1000" placeholder="Write a comment…" required></textarea>
        <button type="submit">Post</button>
      </form>
    </section>
  </div>
  <dialog id="v-name" class="sheet">
    <form method="dialog" id="v-name-form" class="sheet-form">
      <strong>What's your name?</strong>
      <p class="muted small-text">It shows next to your hearts and comments. You only type it once on this device.</p>
      <input id="v-name-input" autocomplete="name" maxlength="40" placeholder="e.g. Grandma" required>
      <div class="row"><button type="submit" value="ok">OK</button><button type="button" class="link" id="v-name-cancel">Cancel</button></div>
    </form>
  </dialog>
  <dialog id="v-fixer" class="sheet">
    <form id="v-fix-form" class="sheet-form">
      <div class="sheet-head"><strong id="f-title">Tag people &amp; edit</strong><button type="button" class="link" id="v-fix-cancel">Cancel</button></div>
      <p class="muted small-text" id="f-intro">Change anything that's wrong. The admin approves it before it shows for everyone.</p>
      <div id="f-fields" class="sheet-form">
      <label class="field">Caption <input id="f-caption" maxlength="300"></label>
      <label class="field" id="f-date-wrap">Date taken <input id="f-date" type="date"></label>
      <label class="field" id="f-when-wrap" hidden>Date taken <input id="f-when" placeholder="e.g. 6/15/2024, June 2024, or 2024" autocomplete="off"></label>
      <label class="field">Tags (tap one below to take it off, or type new ones with commas) <input id="f-tags" placeholder="No tags yet"></label>
      <fieldset class="who" id="f-people"><legend>Who is in it?</legend></fieldset>
      </div>
      <label class="field" id="f-note-wrap"><span id="f-note-label">Anything else?</span> <textarea id="f-note" rows="2" maxlength="500" placeholder="e.g. This was at Aunt Sue's, not the lake"></textarea></label>
      <label class="field" id="f-name-wrap">Your name <input id="f-name" autocomplete="name" maxlength="40"></label>
      <p id="f-status" class="small-text" role="status"></p>
      <button type="submit" id="f-submit">Send suggestion</button>
      <button type="button" class="link danger" id="f-remove">Ask to remove this photo</button>
    </form>
  </dialog>`;

// The full-screen photo with its own pinch zoom (photo-zoom.js, the same one Review uses). It's its own
// dialog on top of the viewer, outside it, so its swipes and taps don't also move or close the viewer.
const ZOOM_HTML = `
  <div class="zoom-stage"><img class="zoom-img" alt="" draggable="false"></div>
  <button type="button" class="zoom-close" aria-label="Close full screen">✕ Close</button>
  <button type="button" class="zoom-prev" aria-label="Previous photo">‹</button>
  <button type="button" class="zoom-next" aria-label="Next photo">›</button>
  <p class="zoom-hint">Pinch or double-tap to zoom</p>`;

let state = null; // { list, index, more, album }

function ensureDialog() {
  let d = $('viewer');
  if (d) return d;
  d = document.createElement('dialog');
  d.id = 'viewer';
  d.innerHTML = HTML;
  document.body.append(d);
  const zoomDlg = document.createElement('dialog');
  zoomDlg.id = 'v-zoom';
  zoomDlg.className = 'zoom';
  zoomDlg.setAttribute('aria-label', 'Photo on the whole screen');
  zoomDlg.innerHTML = ZOOM_HTML;
  document.body.append(zoomDlg);
  const zoom = photoZoom(zoomDlg, $('v-img'), {
    onPrev: () => go(state.index - 1), onNext: () => go(state.index + 1),
    canPrev: () => !$('v-prev').disabled, canNext: () => !$('v-next').disabled,
  });
  $('v-full').addEventListener('click', zoom.open);
  louder($('v-video'), $('v-louder'));
  openOnDoubleTap($('v-img'), zoom.open, () => !$('v-full').hidden && !$('v-img').hidden && !$('v-img').classList.contains('is-pdf'));
  $('v-close').addEventListener('click', () => d.close());
  d.addEventListener('close', () => { $('v-video').pause(); if (zoomDlg.open) zoomDlg.close(); });
  $('v-prev').addEventListener('click', () => go(state.index - 1));
  $('v-next').addEventListener('click', () => go(state.index + 1));
  closeOnBackdrop(d);
  document.addEventListener('keydown', (e) => {
    if (!d.open) return;
    if (e.target.closest?.('input, textarea')) return;
    if (e.key === 'ArrowLeft') go(state.index - 1);
    if (e.key === 'ArrowRight') go(state.index + 1);
  });
  $('v-heart').addEventListener('click', toggleHeart);
  $('v-show-comments').addEventListener('click', () => { $('v-comments').hidden ? openComments() : ($('v-comments').hidden = true); });
  $('v-comment-form').addEventListener('submit', postComment);
  $('v-story').addEventListener('click', recordStory);
  $('v-fix').addEventListener('click', openFixer);
  $('v-quote').addEventListener('click', () => { const p = current(); $('v-video').pause(); openQuotePicker([p], { onChange: () => loadQuotes(p) }); });
  $('v-list').addEventListener('click', () => { toggleInList(current()); drawListButton(); });
  $('v-fav').addEventListener('click', toggleFavorite);
  // Favorites is one of the albums too, so ticking it there redraws the star.
  $('v-album').addEventListener('click', () => { const p = current(); openAlbumPicker([p], { onChange: () => { if (current() === p) paintFavorite($('v-fav'), p.favorite); } }); });
  $('v-share').addEventListener('click', () => {
    const p = current();
    openShare({ kind: 'photo', target: p.id, what: isVideo(p) ? 'video' : isPdf(p) ? 'PDF' : 'photo' });
  });
  $('v-delete').addEventListener('click', deleteCurrent);
  $('v-undo').addEventListener('click', undoDelete);
  $('v-unalbum').addEventListener('click', removeFromAlbum);
  setUpMoreMenu();
  $('f-remove').addEventListener('click', askToRemove);
  $('v-fix-cancel').addEventListener('click', () => $('v-fixer').close());
  $('v-fix-form').addEventListener('submit', sendFix);
  $('v-name-cancel').addEventListener('click', () => $('v-name').close('cancel'));
  let x0 = null;
  d.addEventListener('touchstart', (e) => { if (e.target.closest('.v-info, .sheet')) return; x0 = e.touches[0].clientX; }, { passive: true });
  d.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 60) go(state.index + (dx < 0 ? 1 : -1));
  });
  return d;
}

/**
 * Opens photo `index` of `list`. `more` (optional) is called when moving past the end;
 * it should load more photos into the same list and return whether there may be more after that.
 */
/**
 * Opens the photo screen on list[index]. `album` ({ id, title, special?, onChange? }) is set when the photos come
 * from an album the family made: the screen then has "− Remove from album" for the photo on it.
 */
export function showPhotos(list, index, { more = null, album = null } = {}) {
  ensureDialog();
  state = { list, index, more, hasMore: !!more, album };
  return go(index);
}

/**
 * The picture shown on the photo screen: the 800px copy when there is one (small, so it comes quickly, and
 * usually already loaded by the timeline), else the original. Full screen and "Download full size" use the original.
 */
const screenSrc = (p) => (p.thumb_key ? thumb(p) : full(p));

/** Loads `url` in the background; resolves once the browser has it ready to show (or it failed). */
function preload(url) {
  return new Promise((resolve) => {
    const img = new Image();
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => finish(true));
    img.onerror = () => finish(false);
    setTimeout(() => finish(false), 30000); // never wait forever: show what we have and let the photo finish loading itself
    img.src = url;
  });
}

/** Gets the photos either side ready, so the arrows usually show the next one at once. */
function preloadNeighbours(s, i) {
  for (const n of [i + 1, i - 1, i + 2]) {
    const p = s.list[n];
    if (p && !isVideo(p) && (p.thumb_key || !isPdf(p))) new Image().src = screenSrc(p);
  }
}

/**
 * On a big screen the 800px copy would be stretched, so swap in the original once it has loaded.
 * Phones show the 800px copy as it is (it's already sharp there), which saves their data.
 */
function sharpenIfNeeded(p) {
  const img = $('v-img');
  if (!p.thumb_key || isPdf(p) || isHeic(p) || isVideo(p)) return;
  const want = full(p);
  const check = () => {
    if (state.list[state.index] !== p || !img.naturalWidth) return;
    const shown = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
    if (shown <= 1.15) return;
    preload(want).then((ok) => { if (ok && state.list[state.index] === p) img.src = want; });
  };
  if (img.complete && img.naturalWidth) check(); else img.addEventListener('load', check, { once: true });
}

let goSeq = 0;

async function go(i) {
  const s = state;
  if (i >= s.list.length && s.hasMore) s.hasMore = await s.more();
  if (i < 0 || i >= s.list.length) return;
  const p = s.list[i];
  const video = isVideo(p), pdf = isPdf(p);
  // Wait for the new photo before changing anything, so the photo and the words under it always match.
  // Meanwhile the last photo stays, dimmed, with "Loading photo…" over it.
  const seq = ++goSeq;
  const first = !$('viewer').open;
  if (!video && (p.thumb_key || !pdf)) {
    const url = screenSrc(p);
    const ready = new URL(url, location.href).href === $('v-img').src && $('v-img').complete;
    if (!ready) {
      const slow = setTimeout(() => { if (seq === goSeq) setLoading(true); }, 150);
      if (first) { $('viewer').classList.add('opening'); $('v-img').removeAttribute('src'); $('viewer').showModal(); }
      await preload(url);
      clearTimeout(slow);
      if (seq !== goSeq) return; // they've already moved on to another photo
      if (!$('viewer').open) { setLoading(false); return; } // closed while it was loading
    }
  }
  setLoading(false);
  s.index = i;
  $('v-img').hidden = video;
  $('v-video').hidden = !video;
  $('v-full').hidden = video || (pdf && !p.thumb_key);
  if (video) { $('v-img').removeAttribute('src'); delete $('v-img').dataset.full; $('v-video').src = full(p); }
  else {
    $('v-video').pause(); $('v-video').removeAttribute('src');
    $('v-img').dataset.full = full(p);
    $('v-img').src = screenSrc(p);
    sharpenIfNeeded(p);
  }
  // A PDF shows its first page here; tapping it, or the button, opens the whole PDF in the browser's viewer.
  $('v-pdf').hidden = !pdf;
  $('v-img').classList.toggle('is-pdf', pdf);
  $('v-img').onclick = pdf ? () => window.open(full(p), '_blank', 'noopener') : null;
  if (pdf) {
    $('v-open-pdf').href = full(p);
    if (!p.thumb_key) {
      $('v-img').removeAttribute('src');
      ensurePdfThumb(p).then((key) => { if (key && state.list[state.index] === p) { $('v-img').src = thumb(p); $('v-full').hidden = false; } });
    }
  }
  // An iPhone (HEIC) photo this browser can't show: make a JPEG of it here, then show that.
  $('v-img').onerror = !isHeic(p) ? null : () => {
    convertPhoto(p).then(() => {
      if (state.list[state.index] !== p) return;
      $('v-img').src = full(p);
      $('v-img').dataset.full = full(p);
      $('v-download').href = full(p);
    }).catch((err) => console.warn('HEIC convert failed', err));
  };
  $('v-img').alt = p.caption || 'Family photo';
  $('v-caption').textContent = p.caption || '';
  const d = asDate(p.taken_at);
  const when = { exif: '', manual: '', email: ' (date it was sent)', file: ' (date from the file)', received: ' (date it was added)', pdf: ' (date the PDF was made)' }[p.taken_at_source] ?? '';
  const rough = roughDateLabel(p.taken_at, p.date_precision);
  $('v-date').textContent = rough ? `Sometime in ${rough}` : when || p.taken_at_source === 'video' ? `${DAY.format(d)}${when}` : `${DAY.format(d)} at ${TIME.format(d)}`;
  const people = p.people || [];
  $('v-people').textContent = people.length ? `With ${people.map((x) => withAge(x, p.taken_at)).join(', ')}` : '';
  const tags = $('v-tags'); tags.replaceChildren();
  for (const t of p.tags || []) {
    const a = document.createElement('a');
    a.href = `/?q=${encodeURIComponent(t)}`; a.textContent = `#${t}`; a.className = 'chip';
    tags.append(a);
  }
  drawLabels(p);
  showNearby(p);
  $('v-from').textContent = p.sent_by ? `Sent by ${p.sent_by}` : '';
  $('v-download').href = full(p);
  $('v-download').textContent = pdf ? 'Download the PDF' : 'Download full size';
  showHearts(p);
  paintFavorite($('v-fav'), p.favorite);
  $('v-show-comments').textContent = p.comment_count ? `Comments (${p.comment_count})` : 'Comment';
  $('v-comments').hidden = true;
  if (p.comment_count) openComments();
  $('v-stories').hidden = true;
  if (p.story_count) loadStories(p);
  $('v-quotes').hidden = true;
  if (p.quote_count) loadQuotes(p);
  $('v-prev').disabled = i === 0;
  $('v-next').disabled = i === s.list.length - 1 && !s.hasMore;
  drawListButton();
  $('v-delete').hidden = false; // anyone can delete; the admin can put it back from the Trash
  $('v-unalbum').hidden = !s.album;
  if (s.album) $('v-unalbum').title = `Take this photo out of “${s.album.title}”. It stays on the site.`;
  if (!$('viewer').open) $('viewer').showModal();
  preloadNeighbours(s, i);
}

function setLoading(on) {
  if (!on) $('viewer').classList.remove('opening');
  $('v-loading').hidden = !on;
  $('viewer').classList.toggle('loading-next', on);
}

// ---- "See more photos from this location": only when other photos were taken near this one ----
// The place's name, when it has been looked up (src/places.js), comes first: "📍 Holiday World, Santa Claus, Indiana".
function drawNearby(p) {
  const place = $('v-place'); place.replaceChildren();
  if (p.place_label) {
    const name = document.createElement('span');
    name.className = 'v-place-name';
    name.textContent = `📍 ${p.place_label}`;
    place.append(name);
  }
  // "Name this place": the family's own name for the spot ("Mamaw's house"; public/name-place.js).
  if (p.lat != null && p.lon != null) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'link v-name-place', textContent: 'Name this place' });
    b.title = 'Give this spot your own name, like Mamaw’s house. Every photo taken around here will show it.';
    b.addEventListener('click', () => openNamePlace(p, { onSaved: () => { if (current() === p) drawNearby(p); } }));
    place.append(' ', b);
  }
  if (!p.nearby) return;
  place.append(document.createElement('br'));
  const a = document.createElement('a');
  a.href = `/?near=${encodeURIComponent(p.id)}`;
  a.textContent = `See more photos from this location (${p.nearby})`;
  place.append(a);
}

function showNearby(p) {
  drawNearby(p);
  if (p.lat == null || p.lon == null || p.nearby !== undefined) return;
  api(`/api/photos/${encodeURIComponent(p.id)}/nearby`)
    .then(({ count }) => { p.nearby = count; if (current() === p) drawNearby(p); })
    .catch(() => {});
}

// ---- Photo list to share (public/share-list.js) ----
function drawListButton() {
  const on = inList(current().id);
  $('v-list').textContent = on ? `✓ In share list (${listItems().length})` : '＋ Share list';
  $('v-list').setAttribute('aria-pressed', String(on));
}

// ---- Hearts, comments, suggested fixes ----
const current = () => state.list[state.index];

// ---- Voice stories (public/stories.js) ----
function showStories(p, stories) {
  p.story_count = stories.length;
  if (current() !== p) return;
  $('v-stories').hidden = !stories.length;
  whoAmI().then((me) => renderStories(p, stories, $('v-story-list'), (list) => showStories(p, list), me.role === 'admin'));
}

async function loadStories(p) {
  const { stories } = await api(`/api/photos/${encodeURIComponent(p.id)}/stories`).catch(() => ({ stories: [] }));
  showStories(p, stories);
}

// ---- Quotes & stories this photo is attached to (public/quote-picker.js, src/quotes.js) ----
async function loadQuotes(p) {
  const { quotes } = await api(`/api/quotes?photo=${encodeURIComponent(p.id)}`).catch(() => ({ quotes: [] }));
  p.quote_count = quotes.length;
  if (current() !== p) return;
  $('v-quotes').hidden = !quotes.length;
  $('v-quote-list').replaceChildren(...quotes.map((q) => {
    const li = document.createElement('li');
    const said = q.kind === 'story'
      ? Object.assign(document.createElement('p'), { className: 'v-quote-story', textContent: `📖 ${q.note ? `${q.note}: ` : ''}${q.body}` })
      : Object.assign(document.createElement('p'), { className: 'v-quote-said', textContent: `“${q.body}”${q.note ? ` (${q.note})` : ''}` });
    const who = Object.assign(document.createElement('p'), { className: 'muted small-text', textContent: `${whoText(q)} · ${whenText(q)}` });
    li.append(said, who);
    for (const r of q.recordings || []) li.append(Object.assign(document.createElement('audio'), { controls: true, preload: 'none', src: `/media/${encodeURI(r.r2_key)}` }));
    return li;
  }), Object.assign(document.createElement('li'), { className: 'v-quote-all' }));
  $('v-quote-list').lastChild.append(Object.assign(document.createElement('a'), { href: '/quotes', textContent: 'All quotes & stories ›' }));
}

async function recordStory() {
  const p = current();
  const name = await askName();
  if (!name) return;
  $('v-video').pause();
  openRecorder(p, name, (stories) => showStories(p, stories));
}

/** Asks for the viewer's name once; resolves to '' if they cancel. */
function askName() {
  const known = myName();
  if (known) return Promise.resolve(known);
  return new Promise((resolve) => {
    const dlg = $('v-name');
    $('v-name-input').value = '';
    dlg.onclose = () => {
      const name = dlg.returnValue === 'ok' ? $('v-name-input').value.trim() : '';
      if (name) setMyName(name);
      resolve(name);
    };
    dlg.returnValue = '';
    dlg.showModal();
  });
}

function showHearts(p) {
  const hearts = p.hearts || [];
  const me = myName();
  $('v-heart').setAttribute('aria-pressed', !!me && hearts.includes(me));
  $('v-heart').setAttribute('aria-label', hearts.includes(me) ? 'Remove your heart' : 'Give this photo a heart');
  $('v-heart-n').textContent = hearts.length || '';
  $('v-hearts').textContent = hearts.length ? `♥ from ${hearts.length > 6 ? `${hearts.slice(0, 5).join(', ')} and ${hearts.length - 5} more` : hearts.join(', ')}` : '';
}

async function toggleHeart() {
  const p = current();
  const name = await askName();
  if (!name) return;
  const on = !(p.hearts || []).includes(name);
  p.hearts = on ? [...(p.hearts || []), name] : (p.hearts || []).filter((n) => n !== name);
  showHearts(p); // feels instant; corrected below
  try {
    const r = await api(`/api/photos/${encodeURIComponent(p.id)}/hearts`, { method: 'POST', body: JSON.stringify({ name, on }) });
    p.hearts = r.hearts;
  } catch { /* keep what we showed; it'll be right after a reload */ }
  if (current() === p) showHearts(p);
}

async function toggleFavorite() {
  const p = current();
  const on = !p.favorite;
  try {
    const job = setFavorite([p], on);
    paintFavorite($('v-fav'), on);
    await job;
    toast(on ? 'Added to Favorites.' : 'Taken out of Favorites.');
  } catch (err) { toast(err.message); }
  if (current() === p) paintFavorite($('v-fav'), p.favorite);
  document.querySelectorAll(`.tile[data-photo-id="${CSS.escape(p.id)}"]`).forEach((t) => t.classList.toggle('is-fav', !!p.favorite));
}

async function openComments() {
  const p = current();
  $('v-comments').hidden = false;
  $('v-comment-name').hidden = !!myName();
  const { comments } = await api(`/api/photos/${encodeURIComponent(p.id)}/comments`);
  if (current() === p) renderComments(comments);
}

function renderComments(comments) {
  const list = $('v-comment-list');
  list.replaceChildren(...comments.map((c) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('strong'), { textContent: c.name }), ' ',
      Object.assign(document.createElement('span'), { className: 'muted', textContent: ago(c.created_at) }),
      Object.assign(document.createElement('p'), { textContent: c.body }));
    return li;
  }));
}

async function postComment(e) {
  e.preventDefault();
  const p = current();
  let name = myName();
  if (!name) {
    name = $('v-comment-name').value.trim();
    if (!name) { $('v-comment-name').hidden = false; $('v-comment-name').focus(); return; }
    setMyName(name);
  }
  const body = $('v-comment-text').value.trim();
  if (!body) return;
  const btn = e.submitter || $('v-comment-form').querySelector('button');
  btn.disabled = true;
  try {
    const { comments } = await api(`/api/photos/${encodeURIComponent(p.id)}/comments`, { method: 'POST', body: JSON.stringify({ name, body }) });
    $('v-comment-text').value = '';
    $('v-comment-name').hidden = true;
    p.comment_count = comments.length;
    $('v-show-comments').textContent = `Comments (${comments.length})`;
    if (current() === p) renderComments(comments);
  } catch (err) {
    alertInline($('v-comment-form'), err.message);
  } finally { btn.disabled = false; }
}

function alertInline(form, msg) {
  let el = form.querySelector('.error');
  if (!el) { el = Object.assign(document.createElement('p'), { className: 'error small-text' }); form.append(el); }
  el.textContent = msg;
  setTimeout(() => el.remove(), 5000);
}

let everyone = null;
const fixPeople = new Set();

// Everyone changes the photo straight away. The suggestion path below is kept for
// older pages still open, and so it is easy to switch back.
let editing = true;

async function openFixer() {
  const p = current();
  if (!everyone) everyone = (await api('/api/filters')).people;
  removing = false;
  $('f-fields').hidden = false;
  $('f-remove').hidden = editing; // admins have the Delete button instead
  $('f-note').placeholder = "e.g. This was at Aunt Sue's, not the lake";
  $('f-note-label').textContent = 'Anything else?';
  $('f-title').textContent = 'Tag people & edit';
  $('f-intro').textContent = editing ? 'Tick people to tag them. Changes show for everyone right away.'
    : 'Tick people to tag them. People and tags show for everyone right away. Someone new to the list, a caption or a date goes to the admin to approve first.';
  $('f-submit').textContent = 'Save';
  $('f-date-wrap').hidden = editing; $('f-when-wrap').hidden = !editing;
  $('f-note-wrap').hidden = editing;
  $('f-when').value = $('f-when').dataset.was = dateBoxValue(p);
  $('f-caption').value = p.caption || '';
  $('f-date').value = p.taken_at.slice(0, 10);
  $('f-tags').value = (p.tags || []).join(', ');
  attachTagComplete($('f-tags'));
  attachTagChips($('f-tags'));
  $('f-tags').dispatchEvent(new Event('input')); // redraw the tag buttons for this photo
  $('f-note').value = '';
  $('f-status').textContent = '';
  $('f-name').value = myName();
  $('f-name-wrap').hidden = true; // asked for only when something goes to the admin
  fixPeople.clear();
  for (const x of p.people || []) fixPeople.add(x.id);
  newNames.length = 0;
  $('v-fixer').showModal();
  if (fixWho) fixWho.input.value = '';
  drawPeople(); // after showing, so the list knows its width (2 or 3 names a row)
}

const newNames = []; // people a family member added who aren't on the family list yet

/** "Who is in it?": a search box with rows of names under it, the same as on the Review page (public/who-picker.js). */
let fixWho = null;
function drawPeople() {
  fixWho ||= whoPicker($('f-people'), {
    people: () => [...(everyone || []), ...newNames.map((name) => ({ id: `new:${name}`, name: `${name} (new)` }))],
    isOn: (id) => fixPeople.has(id) || String(id).startsWith('new:'),
    toggle: (person, on) => {
      if (String(person.id).startsWith('new:')) { if (!on) newNames.splice(newNames.indexOf(String(person.id).slice(4)), 1); fixWho.render(); return; }
      on ? fixPeople.add(person.id) : fixPeople.delete(person.id);
    },
    onAdd: addNewPerson,
    photo: current,
  });
  fixWho.render();
}

/** Someone not on the list: added now (no face recognition unless the admin turns it on); on the older
 * suggestion path it goes to the admin with the rest. Resolves to the person to tick, or null. */
async function addNewPerson(name) {
  const known = everyone.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (known) return known;
  if (editing) {
    await api('/api/admin/people', { method: 'POST', body: JSON.stringify({ name, noFaces: true }) });
    everyone = (await api('/api/filters')).people;
    const added = everyone.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (added) rememberAdded(added.id);
    return added || null;
  }
  if (!newNames.some((n) => n.toLowerCase() === name.toLowerCase())) newNames.push(name);
  $('f-status').textContent = `${name} will be added once the admin approves.`;
  return null;
}

/** What changed between the photo and the form. */
export function diffFix(p, form) {
  const changes = {};
  if (form.caption.trim() !== (p.caption || '')) changes.caption = form.caption.trim();
  if (form.date && form.date !== p.taken_at.slice(0, 10)) changes.takenAt = form.date;
  const norm = (t) => t.toLowerCase().replace(/^#/, '').replace(/\s+/g, ' ').trim();
  const before = new Set((p.tags || []).map(norm));
  const after = new Set(form.tags.split(',').map(norm).filter(Boolean));
  const add = [...after].filter((t) => !before.has(t)), remove = [...before].filter((t) => !after.has(t));
  if (add.length) changes.addTags = add;
  if (remove.length) changes.removeTags = remove;
  const had = new Set((p.people || []).map((x) => x.id));
  const addP = [...form.people].filter((id) => !had.has(id)), removeP = [...had].filter((id) => !form.people.has(id));
  if (addP.length) changes.addPeople = addP;
  if (removeP.length) changes.removePeople = removeP;
  return changes;
}

/** Splits a family member's changes: people and tags save right away, caption and date are suggested. */
export function splitFix(changes) {
  const now = {}, suggest = {};
  for (const [k, v] of Object.entries(changes)) (['addTags', 'removeTags', 'addPeople', 'removePeople'].includes(k) ? now : suggest)[k] = v;
  return { now, suggest };
}

async function sendFix(e) {
  e.preventDefault();
  if (editing) return saveEdit();
  if (removing) return sendRemoveRequest();
  const p = current();
  const form = { caption: $('f-caption').value, date: $('f-date').value, tags: $('f-tags').value, people: fixPeople };
  const { now, suggest } = splitFix(diffFix(p, form));
  if (newNames.length) suggest.newPeople = [...newNames];
  const note = $('f-note').value.trim();
  const suggesting = Object.keys(suggest).length > 0 || !!note;
  if (!Object.keys(now).length && !suggesting) { $('f-status').textContent = 'Nothing has been changed yet.'; return; }
  let name = myName();
  if (suggesting && !name) {
    name = $('f-name').value.trim();
    if (!name) { $('f-name-wrap').hidden = false; $('f-name').focus(); $('f-status').textContent = 'Please type your name so the admin knows who suggested it.'; return; }
    setMyName(name);
  }
  const btn = $('f-submit');
  btn.disabled = true;
  $('f-status').textContent = 'Saving…';
  try {
    if (Object.keys(now).length) {
      const r = await api(`/api/photos/${encodeURIComponent(p.id)}/people-tags`, { method: 'PUT', body: JSON.stringify({
        personIds: [...fixPeople], tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      }) });
      if (r.photo.id === p.id) Object.assign(p, { tags: r.photo.tags, labels: r.photo.labels, people: r.photo.people });
      rememberRecent([...fixPeople]);
      if (current() === p) go(state.index);
    }
    if (suggesting) {
      await api(`/api/photos/${encodeURIComponent(p.id)}/suggest`, { method: 'POST', body: JSON.stringify({ name, changes: suggest, note }) });
      $('f-status').textContent = Object.keys(now).length ? 'Saved! The rest goes to the admin to approve.' : 'Thanks! The admin will take a look.';
      setTimeout(() => $('v-fixer').close(), 1500);
    } else {
      $('v-fixer').close();
    }
  } catch (err) {
    $('f-status').textContent = err.message;
  } finally { btn.disabled = false; }
}

/** What an admin's edit sends: only the date if it was changed, so a camera date stays marked as one. */
export function editBody(form, wasDate) {
  const body = {
    caption: form.caption,
    tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
    personIds: [...form.people],
  };
  const date = form.when.trim();
  if (date && date !== wasDate) {
    if (!parseDateInput(date)) return { error: 'Type a date like 6/15/2024, June 2024, or 2024' };
    body.takenAt = date;
  }
  return { body };
}

async function saveEdit() {
  const p = current();
  const { body, error } = editBody({ caption: $('f-caption').value, tags: $('f-tags').value, people: fixPeople, when: $('f-when').value }, $('f-when').dataset.was);
  if (error) { $('f-status').textContent = error; $('f-when').focus(); return; }
  const btn = $('f-submit');
  btn.disabled = true;
  $('f-status').textContent = 'Saving…';
  try {
    const r = await api(`/api/admin/photos/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
    const { id, caption, taken_at, taken_at_source, date_precision, tags, labels, people } = r.photo;
    if (id === p.id) Object.assign(p, { caption, taken_at, taken_at_source, date_precision, tags, labels, people });
    rememberRecent([...fixPeople]);
    $('v-fixer').close();
    if (current() === p) go(state.index);
  } catch (err) {
    $('f-status').textContent = err.message;
  } finally { btn.disabled = false; }
}

// ---- Deleting (admin) and asking to remove (family) ----
let removing = false; // the fix sheet is asking the admin to remove the photo
let lastDeleted = null; // { p, index, list, album? } for Undo (album: it was taken out of that album, not deleted)

/** Family: turns the fix sheet into a request to remove the photo. The admin decides. */
function askToRemove() {
  removing = true;
  $('f-fields').hidden = true;
  $('f-remove').hidden = true;
  $('f-title').textContent = 'Ask to remove this photo';
  $('f-intro').textContent = "The admin will look at it and can take it off the site. Tell them why if you'd like (for example: blurry, a duplicate, or someone would rather it not be shared).";
  $('f-note').placeholder = 'e.g. Blurry, or a copy of another one';
  $('f-note-label').textContent = 'Why? (optional)';
  $('f-note-wrap').hidden = false;
  $('f-name').value = myName();
  $('f-name-wrap').hidden = !!myName();
  $('f-submit').textContent = 'Send request';
  $('f-status').textContent = '';
  $('f-note').focus();
}

async function sendRemoveRequest() {
  const p = current();
  let name = myName();
  if (!name) {
    name = $('f-name').value.trim();
    if (!name) { $('f-name-wrap').hidden = false; $('f-name').focus(); $('f-status').textContent = 'Please type your name so the admin knows who asked.'; return; }
    setMyName(name);
  }
  const btn = $('f-submit');
  btn.disabled = true;
  $('f-status').textContent = 'Sending…';
  try {
    await api(`/api/photos/${encodeURIComponent(p.id)}/suggest`, { method: 'POST', body: JSON.stringify({ name, changes: { remove: true }, note: $('f-note').value.trim() }) });
    $('f-status').textContent = 'Thanks! The admin will take a look.';
    setTimeout(() => $('v-fixer').close(), 1500);
  } catch (err) {
    $('f-status').textContent = err.message;
  } finally { btn.disabled = false; }
}

const tilesOf = (id) => document.querySelectorAll(`[data-photo-id="${CSS.escape(id)}"]`);

/** Moves the photo on screen to the Trash, with an Undo for a few seconds. */
async function deleteCurrent() {
  const p = current();
  if (!confirm('Move this photo to the Trash? It disappears for everyone. The admin can put it back from the Trash for 30 days.')) return;
  const btn = $('v-delete');
  btn.disabled = true;
  try {
    await api(`/api/admin/photos/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
  } catch (err) {
    toast(err.message, false);
    return;
  } finally { btn.disabled = false; }
  tilesOf(p.id).forEach((t) => { t.hidden = true; });
  const s = state;
  lastDeleted = { p, index: s.index, list: s.list };
  s.list.splice(s.index, 1);
  toast('Moved to the Trash.', true);
  if (!s.list.length) { $('viewer').close(); return; }
  go(Math.min(s.index, s.list.length - 1));
}

/** "− Remove from album": takes the photo on screen out of the album it was opened from. It stays on the site. */
async function removeFromAlbum() {
  const s = state, a = s.album, p = current();
  if (!a || !p) return;
  const btn = $('v-unalbum');
  btn.disabled = true;
  try {
    await api(`/api/family-albums/${a.id}/photos`, { method: 'POST', body: JSON.stringify({ remove: [p.id] }) });
  } catch (err) {
    toast(err.message, false);
    return;
  } finally { btn.disabled = false; }
  if (a.special === 'favorites') p.favorite = false;
  tilesOf(p.id).forEach((t) => { t.hidden = true; });
  lastDeleted = { p, index: s.index, list: s.list, album: a };
  s.list.splice(s.index, 1);
  a.onChange?.();
  toast(`Taken out of “${a.title}”.`, true);
  if (!s.list.length) { $('viewer').close(); return; }
  go(Math.min(s.index, s.list.length - 1));
}

async function undoDelete() {
  const d = lastDeleted;
  if (!d) return;
  lastDeleted = null;
  $('v-undo').hidden = true;
  try {
    if (d.album) {
      await api(`/api/family-albums/${d.album.id}/photos`, { method: 'POST', body: JSON.stringify({ add: [d.p.id], name: myName() }) });
      if (d.album.special === 'favorites') d.p.favorite = true;
      d.album.onChange?.();
    } else await api('/api/admin/trash/restore', { method: 'POST', body: JSON.stringify({ photoIds: [d.p.id] }) });
    tilesOf(d.p.id).forEach((t) => { t.hidden = false; });
    if (d.list === state.list) {
      d.list.splice(Math.min(d.index, d.list.length), 0, d.p);
      if (!$('viewer').open) $('viewer').showModal();
      go(d.list.indexOf(d.p));
    }
    toast('Put back.', false);
  } catch (err) { toast(err.message, false); }
}

let toastTimer = null;
function toast(text, undo) {
  $('v-toast-text').textContent = text;
  $('v-undo').hidden = !undo;
  $('v-toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('v-toast').hidden = true; if (undo) lastDeleted = null; }, undo ? 8000 : 3000);
}

// ---- Spotted labels (src/labels.js): greyed chips under the tags; tap one to keep it as a tag or take it off.
function drawLabels(p) {
  const list = $('v-label-list');
  list.querySelectorAll('button').forEach((b) => b.remove());
  $('v-label-menu').hidden = true;
  const labels = [...(p.labels || [])].sort((a, b) => (a.kind === 'text') - (b.kind === 'text')); // things first, then words
  $('v-labels').hidden = !labels.length;
  for (const l of labels) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip auto-label';
    b.textContent = l.kind === 'text' ? `“${l.label}”` : l.label;
    b.title = l.kind === 'text' ? 'A word read in the photo' : 'Spotted automatically';
    b.addEventListener('click', () => {
      $('v-label-name').textContent = b.textContent;
      $('v-label-keep').hidden = l.kind === 'text' && /^\d+$/.test(l.label);
      $('v-label-menu').hidden = false;
      $('v-label-keep').onclick = () => changeLabel(p, l, true);
      $('v-label-hide').onclick = () => changeLabel(p, l, false);
    });
    list.append(b);
  }
  $('v-label-cancel').onclick = () => { $('v-label-menu').hidden = true; };
}

async function changeLabel(p, l, keep) {
  try {
    await api(`/api/photos/${encodeURIComponent(p.id)}/labels/${keep ? 'keep' : 'hide'}`, { method: 'POST', body: JSON.stringify({ label: l.label }) });
    p.labels = (p.labels || []).filter((x) => x !== l);
    if (keep && !(p.tags || []).includes(l.label)) p.tags = [...(p.tags || []), l.label];
    if (state?.list[state.index] === p) go(state.index);
  } catch (err) {
    $('v-label-name').textContent = err.message;
  }
}

/** "⋯ More" on the photo screen: the less-used buttons (tag & edit, share, albums, delete) in a small menu. */
function setUpMoreMenu() {
  const btn = $('v-more');
  const menu = $('v-more-menu');
  const show = (open) => {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); show(menu.hidden); });
  // Any choice in it closes it (the choice opens its own sheet or shows a note).
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) show(false); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) show(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); show(false); btn.focus(); } }, true);
}
