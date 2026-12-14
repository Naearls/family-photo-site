// Full-screen photo viewer shared by every page. Swipe or use the arrows to move through `list`.
import { attachTagComplete } from './tag-complete.js';
import { attachTagChips } from './tag-chips.js';
import { closeOnBackdrop } from './dialog-close.js';
import { $, DAY, TIME, ago, api, asDate, full, isPdf, isVideo, myName, setMyName, thumb, whoAmI, withAge } from './common.js';
import { ensurePdfThumb } from './pdf.js';
import { openRecorder, renderStories } from './stories.js';
import { dateBoxValue, parseDateInput, roughDateLabel } from './date-input.js';
import { convertPhoto, isHeic } from './heic.js';
import { openShare } from './share.js';
import { inList, toggleInList, listItems } from './share-list.js';
import { openAlbumPicker } from './album-picker.js';
import { setFavorite, paintFavorite } from './favorite.js';
import { pinnedFirst, pinButton } from './pins.js';
import { photoZoom } from './photo-zoom.js';

const HTML = `
  <button type="button" class="close" id="v-close" aria-label="Close">×</button>
  <button type="button" class="nav prev" id="v-prev" aria-label="Previous photo">‹</button>
  <button type="button" class="nav next" id="v-next" aria-label="Next photo">›</button>
  <div class="v-media">
    <img id="v-img" alt="">
    <video id="v-video" controls playsinline preload="metadata" hidden></video>
    <button type="button" class="d-full" id="v-full" title="Show the photo on the whole screen. Pinch or double-tap to zoom." hidden><span aria-hidden="true">⛶</span> Full screen</button>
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
      <button type="button" id="v-fix" class="soft">Tag people &amp; edit</button>
      <button type="button" id="v-share" class="soft" title="A link anyone can open without the password">🔗 Share link</button>
      <button type="button" id="v-album" class="soft" title="Put this photo in one of the family's albums">＋ Album</button>
      <button type="button" id="v-list" class="soft" title="Collect photos to share together with one link">＋ Add to list</button>
      <button type="button" id="v-delete" class="soft danger" hidden>Delete</button>
    </div>
    <p id="v-toast" class="v-toast small-text" role="status" hidden><span id="v-toast-text"></span> <button type="button" class="link" id="v-undo">Undo</button></p>
    <p id="v-hearts" class="muted small-text"></p>
    <section id="v-stories" class="v-stories" hidden><ul id="v-story-list"></ul></section>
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
      <fieldset class="who"><legend>Who is in it?</legend><div id="f-people" class="chips-row"></div>
        <button type="button" class="link" id="f-new-open">+ Someone not on the list</button>
        <div class="row f-new" id="f-new" hidden><input id="f-new-name" placeholder="Their name" maxlength="60" autocomplete="off"><button type="button" id="f-new-add">Add</button></div>
      </fieldset>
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

let state = null; // { list, index, more }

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
  $('f-remove').addEventListener('click', askToRemove);
  $('v-fix-cancel').addEventListener('click', () => $('v-fixer').close());
  $('v-fix-form').addEventListener('submit', sendFix);
  $('f-new-open').addEventListener('click', () => { $('f-new').hidden = false; $('f-new-open').hidden = true; $('f-new-name').focus(); });
  $('f-new-add').addEventListener('click', addNewPerson);
  $('f-new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNewPerson(); } });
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
export function showPhotos(list, index, { more = null } = {}) {
  ensureDialog();
  state = { list, index, more, hasMore: !!more };
  return go(index);
}

async function go(i) {
  const s = state;
  if (i >= s.list.length && s.hasMore) s.hasMore = await s.more();
  if (i < 0 || i >= s.list.length) return;
  s.index = i;
  const p = s.list[i];
  const video = isVideo(p), pdf = isPdf(p);
  $('v-img').hidden = video;
  $('v-video').hidden = !video;
  $('v-full').hidden = video || (pdf && !p.thumb_key);
  if (video) { $('v-img').removeAttribute('src'); $('v-video').src = full(p); }
  else { $('v-video').pause(); $('v-video').removeAttribute('src'); $('v-img').src = full(p); }
  // A PDF shows its first page here; tapping it, or the button, opens the whole PDF in the browser's viewer.
  $('v-pdf').hidden = !pdf;
  $('v-img').classList.toggle('is-pdf', pdf);
  $('v-img').onclick = pdf ? () => window.open(full(p), '_blank', 'noopener') : null;
  if (pdf) {
    $('v-open-pdf').href = full(p);
    if (p.thumb_key) $('v-img').src = thumb(p);
    else {
      $('v-img').removeAttribute('src');
      ensurePdfThumb(p).then((key) => { if (key && state.list[state.index] === p) { $('v-img').src = thumb(p); $('v-full').hidden = false; } });
    }
  }
  // An iPhone (HEIC) photo this browser can't show: make a JPEG of it here, then show that.
  $('v-img').onerror = !isHeic(p) ? null : () => {
    convertPhoto(p).then(() => {
      if (state.list[state.index] !== p) return;
      $('v-img').src = full(p);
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
  $('v-prev').disabled = i === 0;
  $('v-next').disabled = i === s.list.length - 1 && !s.hasMore;
  drawListButton();
  $('v-delete').hidden = false; // anyone can delete; the admin can put it back from the Trash
  if (!$('viewer').open) $('viewer').showModal();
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
  if (!p.nearby) return;
  if (p.place_label) place.append(document.createElement('br'));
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
  $('v-list').textContent = on ? `✓ In your list (${listItems().length})` : '＋ Add to list';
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
  $('f-intro').textContent = editing ? 'Tap people to tag them. Changes show for everyone right away.'
    : 'Tap people to tag them. People and tags show for everyone right away. Someone new to the list, a caption or a date goes to the admin to approve first.';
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
  $('f-new').hidden = true; $('f-new-open').hidden = false; $('f-new-name').value = '';
  drawPeople();
  $('v-fixer').showModal();
}

const newNames = []; // people a family member added who aren't on the family list yet

function drawPeople() {
  const box = $('f-people');
  // Names pinned on this device (★) first, then everyone else in name order.
  box.replaceChildren(...pinnedFirst(everyone).map((x) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: x.name });
    b.setAttribute('aria-pressed', fixPeople.has(x.id));
    b.addEventListener('click', () => { fixPeople.has(x.id) ? fixPeople.delete(x.id) : fixPeople.add(x.id); b.setAttribute('aria-pressed', fixPeople.has(x.id)); });
    const chip = Object.assign(document.createElement('span'), { className: 'pin-chip' });
    chip.append(b, pinButton(x, drawPeople));
    return chip;
  }), ...newNames.map((name) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: `${name} (new) ×`, title: 'Take off' });
    b.setAttribute('aria-pressed', 'true');
    b.addEventListener('click', () => { newNames.splice(newNames.indexOf(name), 1); drawPeople(); });
    return b;
  }));
}

/** Someone not on the list: admins add them now; for family it goes to the admin with the rest. */
async function addNewPerson() {
  const name = $('f-new-name').value.replace(/\s+/g, ' ').trim();
  if (!name) { $('f-new-name').focus(); return; }
  const known = everyone.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (known) fixPeople.add(known.id);
  else if (editing) {
    try {
      // Someone new added while tagging is usually a friend's kid: no face recognition unless the admin turns it on.
      await api('/api/admin/people', { method: 'POST', body: JSON.stringify({ name, noFaces: true }) });
      everyone = (await api('/api/filters')).people;
      const added = everyone.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (added) fixPeople.add(added.id);
    } catch (err) { $('f-status').textContent = err.message; return; }
  } else if (!newNames.some((n) => n.toLowerCase() === name.toLowerCase())) {
    newNames.push(name);
    $('f-status').textContent = `${name} will be added once the admin approves.`;
  }
  $('f-new-name').value = '';
  $('f-new').hidden = true; $('f-new-open').hidden = false;
  drawPeople();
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
    $('v-fixer').close();
    if (current() === p) go(state.index);
  } catch (err) {
    $('f-status').textContent = err.message;
  } finally { btn.disabled = false; }
}

// ---- Deleting (admin) and asking to remove (family) ----
let removing = false; // the fix sheet is asking the admin to remove the photo
let lastDeleted = null; // { p, index, list } for Undo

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

async function undoDelete() {
  const d = lastDeleted;
  if (!d) return;
  lastDeleted = null;
  $('v-undo').hidden = true;
  try {
    await api('/api/admin/trash/restore', { method: 'POST', body: JSON.stringify({ photoIds: [d.p.id] }) });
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
