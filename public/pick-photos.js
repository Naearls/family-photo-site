// Picking several photos on the ordinary photo pages (Timeline and search, album pages, Growing up), like
// Review's picked photos: tap "Select" (or tick a photo's corner box on a computer, or press and hold one on
// a phone), tick photos, then use the bar at the bottom: add them to an album, share them (send the photo
// files from a phone, or make one link), or put them in this device's share list (share-list.js).
//
// Pages call pickable(tileButton, photo) on each tile they draw, and selectButton() for the "Select" button.
// What's picked is kept by photo id, so a page can redraw its tiles and the ticks stay.
import { $, api, full, myName } from './common.js';
import { openAlbumPicker } from './album-picker.js';
import { addToList, openList } from './share-list.js';
import { EXPIRY_CHOICES, linkRow } from './share.js';
import { closeOnBackdrop } from './dialog-close.js';
import { setFavorite } from './favorite.js';
import { whoPicker, rememberAdded, rememberRecent, samePlace } from './who-picker.js';
import { attachTagComplete, addKnownTags } from './tag-complete.js';
import { rememberTags } from './recent-tags.js';

const picked = new Map(); // id -> photo, in the order they were ticked
let picking = false;
let blocked = () => false; // a page can switch picking off (an album's "− Remove photos")
const plural = (n, w = 'photo') => `${n} ${w}${n === 1 ? '' : 's'}`;
const HOLD_MS = 450;
let skipClickUntil = 0;

/** A page can say when picking must stay off, e.g. while its own tick mode is on. */
export function blockPicking(fn) { blocked = fn; }
export const pickedPhotos = () => [...picked.values()];
export const isPicking = () => picking;

/**
 * Makes a grid tile pickable. `p` is its photo; for a "sent together" card pass `group` (its photos) and
 * ticking the card picks them all. The tile's own tap (open the photo) still works when not picking.
 */
export function pickable(btn, p, { group = null, hold = true } = {}) {
  const photos = group || [p];
  btn.classList.add('pickable');
  const box = Object.assign(document.createElement('span'), { className: 'pick-box', ariaHidden: 'true' });
  btn.append(box);
  btn._pickPhotos = photos;
  paintTile(btn);

  // Press and hold (phones): starts picking with this photo ticked.
  let timer = null, start = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || blocked() || !hold) return; // hold: false, the page uses press and hold itself
    start = { x: e.clientX, y: e.clientY };
    cancel();
    timer = setTimeout(() => {
      timer = null;
      // The finger lifting makes a tap of its own, which would open the photo, untick it again, or land on
      // the bar that just appeared under the finger. The next tap within a moment is swallowed, wherever it lands.
      skipClickUntil = Date.now() + 1500;
      if (!picking) setPicking(true);
      toggle(photos, true);
      navigator.vibrate?.(15);
    }, HOLD_MS);
  });
  btn.addEventListener('pointermove', (e) => { if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(ev, cancel);
  btn.addEventListener('contextmenu', (e) => { if (e.pointerType !== 'mouse' && (timer || Date.now() < skipClickUntil)) e.preventDefault(); });
  return btn;
}

/** Ticks photos (and turns picking on), for a page's own "Select" menu item. */
export const pickPhotos = (photos) => toggle(photos, true);

function toggle(photos, on = null) {
  const all = photos.every((x) => picked.has(x.id));
  const add = on ?? !all;
  for (const x of photos) add ? picked.set(x.id, x) : picked.delete(x.id);
  if (picked.size && !picking) setPicking(true);
  changed();
}

function paintTile(btn) {
  const photos = btn._pickPhotos || [];
  const n = photos.filter((x) => picked.has(x.id)).length;
  btn.classList.toggle('is-picked', n > 0 && n === photos.length);
  btn.classList.toggle('part-picked', n > 0 && n < photos.length);
  if (picking) btn.setAttribute('aria-pressed', String(n > 0 && n === photos.length));
  else btn.removeAttribute('aria-pressed');
}

function changed() {
  document.querySelectorAll('.pickable').forEach(paintTile);
  drawBar();
  if (picked.size && who && !$('pick-extra')?.hidden) who.render(); // the order depends on who is on the picked photos
}

/** Turns picking on or off. Off forgets what was picked. */
export function setPicking(on) {
  if (on && blocked()) return;
  picking = on;
  if (!on) { picked.clear(); if ($('pick-msg')) say(''); }
  document.body.classList.toggle('picking', on);
  document.querySelectorAll('.select-toggle').forEach((b) => {
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? 'Done picking' : '☐ Select';
  });
  changed();
}

/** The "☐ Select" button for a page's toolbar. */
export function selectButton({ className = 'chip-toggle' } = {}) {
  const b = Object.assign(document.createElement('button'), {
    type: 'button', className: `${className} select-toggle`, textContent: '☐ Select',
    title: 'Tick several photos to share them or add them to an album',
  });
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => setPicking(!picking));
  return b;
}

// ---- The bar at the bottom ----
function ensureBar() {
  let bar = $('pick-bar');
  if (bar) return bar;
  bar = Object.assign(document.createElement('div'), { id: 'pick-bar', className: 'pick-bar', hidden: true });
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Picked photos');
  bar.innerHTML = `
    <div class="pick-count"><strong id="pick-n"></strong><button type="button" class="link" id="pick-clear">Clear</button><button type="button" class="link pick-done" id="pick-done">Done</button></div>
    <div class="pick-actions">
      <button type="button" id="pick-share">Share</button>
      <button type="button" class="secondary" id="pick-album">＋ Album</button>
      <button type="button" class="secondary" id="pick-list" title="Put these in this device's share list, to share later with others">＋ Share list</button>
      <button type="button" class="secondary" id="pick-fav">☆ Favorite</button>
      <button type="button" class="secondary" id="pick-download">⬇ Download</button>
      <button type="button" class="secondary" id="pick-more" aria-expanded="false">Tags &amp; people ▾</button>
      <button type="button" class="secondary danger" id="pick-trash">🗑 Trash</button>
    </div>
    <div class="pick-extra" id="pick-extra" hidden>
      <div class="pick-tags">
        <label class="small-text" for="pick-tags-in"><strong>Tags</strong></label>
        <div class="row"><input id="pick-tags-in" placeholder="beach, birthday" autocomplete="off" enterkeyhint="done"><button type="button" id="pick-tags-add">Add</button><button type="button" class="link" id="pick-tags-off">Take off</button></div>
      </div>
      <fieldset class="pick-people" id="pick-people"><legend class="small-text"><strong>People</strong></legend>
        <div id="pick-who"></div>
        <div class="row"><button type="button" id="pick-people-add">Add</button><button type="button" class="link" id="pick-people-off">Take off</button></div>
      </fieldset>
    </div>
    <p class="small-text pick-msg" id="pick-msg" role="status"></p>`;
  document.body.append(bar);
  $('pick-clear').addEventListener('click', () => { picked.clear(); changed(); });
  $('pick-done').addEventListener('click', () => setPicking(false));
  $('pick-album').addEventListener('click', () => openAlbumPicker(pickedPhotos()));
  $('pick-share').addEventListener('click', () => openPickShare(pickedPhotos()));
  $('pick-list').addEventListener('click', () => {
    const list = pickedPhotos();
    const added = addToList(list);
    say(added === list.length ? `Added ${plural(added)} to your share list.`
      : added ? `Added ${plural(added)} to your share list (the rest were already there).` : 'Those are already in your share list.');
    openList();
  });
  $('pick-fav').addEventListener('click', favorite);
  $('pick-download').addEventListener('click', download);
  $('pick-trash').addEventListener('click', trash);
  $('pick-more').addEventListener('click', () => {
    const open = $('pick-extra').hidden;
    $('pick-extra').hidden = !open;
    $('pick-more').setAttribute('aria-expanded', String(open));
    $('pick-more').textContent = open ? 'Tags & people ▴' : 'Tags & people ▾';
    if (open) drawWho();
  });
  attachTagComplete($('pick-tags-in'));
  $('pick-tags-in').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.defaultPrevented && $('pick-tags-in').value.trim()) { e.preventDefault(); editTags(false); }
  });
  $('pick-tags-add').addEventListener('click', () => editTags(false));
  $('pick-tags-off').addEventListener('click', () => editTags(true));
  $('pick-people-add').addEventListener('click', () => editPeople(false));
  $('pick-people-off').addEventListener('click', () => editPeople(true));
  return bar;
}

function drawBar() {
  const bar = ensureBar();
  const n = picked.size;
  bar.hidden = !picking;
  document.body.classList.toggle('has-pick-bar', picking);
  $('pick-n').textContent = n ? `${plural(n)} picked` : 'Tap photos to pick them';
  $('pick-clear').hidden = !n;
  for (const b of bar.querySelectorAll('.pick-actions button, .pick-extra button')) b.disabled = !n;
  const allFav = n > 0 && pickedPhotos().every((p) => p.favorite);
  $('pick-fav').textContent = allFav ? '★ Unfavorite' : '☆ Favorite';
}

function say(text, undo = null) {
  const msg = $('pick-msg');
  msg.replaceChildren(text);
  if (undo) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Undo' });
    b.addEventListener('click', undo);
    msg.append(' ', b);
  }
}

/** Something is saving: the bar's buttons wait. */
async function busy(fn) {
  const buttons = [...$('pick-bar').querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  try { await fn(); } catch (err) { say(err.message); } finally { buttons.forEach((b) => { b.disabled = false; }); drawBar(); }
}

// ---- ☆ Favorite: all of them already favorites takes them out, otherwise puts the rest in ----
function favorite() {
  const list = pickedPhotos();
  const on = !list.every((p) => p.favorite);
  return busy(async () => {
    const r = await setFavorite(list, on);
    for (const p of list) document.querySelectorAll(`.tile[data-photo-id="${CSS.escape(p.id)}"]`).forEach((t) => t.classList.toggle('is-fav', on));
    say(on ? (r.added ? `Added ${plural(r.added)} to Favorites.` : 'Those are already in Favorites.') : `Took ${plural(r.removed)} out of Favorites.`);
  });
}

// ---- ⬇ Download: on a phone the share menu has "Save images"; on a computer each file downloads ----
const DOWNLOAD_MAX = 50;
const isPhone = () => window.matchMedia?.('(pointer: coarse)').matches && canSendFiles();
function download() { downloadPhotos(pickedPhotos(), say); }

/**
 * Downloads photos (Review uses this too). Phones get the share menu's "Save images"; computers download
 * each original, a little apart since browsers drop downloads started all at once. `tell` gets a message.
 */
export function downloadPhotos(list, tell = () => {}) {
  if (!list.length) return;
  if (isPhone()) { openPickShare(list, { save: true }); return; }
  const some = list.slice(0, DOWNLOAD_MAX), used = new Set();
  some.forEach((p, i) => setTimeout(() => {
    const a = Object.assign(document.createElement('a'), { href: full(p), download: fileName(p, p.content_type, used) });
    document.body.append(a); a.click(); a.remove();
  }, i * 400));
  if (some.length === 1) tell('Downloading. Look in your Downloads.');
  else tell(`Downloading ${plural(some.length)}${list.length > some.length ? ` (the first ${DOWNLOAD_MAX}; download the rest after)` : ''}. If the browser asks, allow it to download several files.`);
}

// ---- 🗑 Trash, with Undo (family can undo for a while; src/family-access.js) ----
function trash() {
  const list = pickedPhotos();
  if (!confirm(`Move ${plural(list.length)} to the Trash? They disappear for everyone. They can be put back from the Trash for 30 days.`)) return;
  const ids = list.map((p) => p.id);
  return busy(async () => {
    await api('/api/admin/bulk-delete', { method: 'POST', body: JSON.stringify({ photoIds: ids }) });
    const tiles = ids.flatMap((id) => [...document.querySelectorAll(`.tile[data-photo-id="${CSS.escape(id)}"]`)]);
    tiles.forEach((t) => { t.hidden = true; });
    picked.clear();
    changed();
    say(`Moved ${plural(ids.length)} to the Trash.`, () => busy(async () => {
      await api('/api/admin/trash/restore', { method: 'POST', body: JSON.stringify({ photoIds: ids }) });
      tiles.forEach((t) => { t.hidden = false; });
      for (const p of list) picked.set(p.id, p);
      changed();
      say(`Put ${plural(ids.length)} back.`);
    }));
  });
}

// ---- Tags & people: add to or take off every picked photo (src/bulk.js), the same as Review ----
const splitTags = (text) => String(text || '').split(/[,;#]/).map((t) => t.trim()).filter(Boolean);

function editTags(remove) {
  const tags = splitTags($('pick-tags-in').value);
  if (!tags.length) { say('First type the tags, then try again.'); return; }
  const n = picked.size;
  return busy(async () => {
    await api('/api/admin/bulk', { method: 'POST', body: JSON.stringify({ photoIds: [...picked.keys()], [remove ? 'removeTags' : 'addTags']: tags }) });
    if (!remove) { addKnownTags(tags); rememberTags(tags); }
    $('pick-tags-in').value = '';
    const what = tags.map((t) => `#${t}`).join(', ');
    say(remove ? `Took ${what} off ${plural(n)}.` : `Added ${what} to ${plural(n)}.`);
  });
}

const chosenPeople = new Map(); // id -> name
let everyone = null, who = null;
async function drawWho() {
  if (!everyone) {
    try { everyone = (await api('/api/filters')).people || []; } catch (err) { say(err.message); everyone = []; }
  }
  who ||= whoPicker($('pick-who'), {
    people: () => everyone,
    isOn: (id) => chosenPeople.has(id),
    toggle: (person, on) => { on ? chosenPeople.set(person.id, person.name) : chosenPeople.delete(person.id); },
    photo: () => samePlace(pickedPhotos()),
    tagged: () => pickedPhotos().map((p) => (p.people || []).map((x) => x.id)),
    onAdd: async (name) => {
      const { person } = await api('/api/admin/people', { method: 'POST', body: JSON.stringify({ name, noFaces: true }) });
      if (!person) throw new Error('Couldn’t add them. Try again.');
      rememberAdded(person.id);
      if (!everyone.some((x) => x.id === person.id)) everyone = [...everyone, person].sort((a, b) => a.name.localeCompare(b.name));
      return everyone.find((x) => x.id === person.id);
    },
  });
  who.render();
}

function editPeople(remove) {
  const ids = [...chosenPeople.keys()];
  if (!ids.length) { say('First tick the people, then try again.'); return; }
  const n = picked.size, what = [...chosenPeople.values()].join(', ');
  return busy(async () => {
    await api('/api/admin/bulk', { method: 'POST', body: JSON.stringify({ photoIds: [...picked.keys()], [remove ? 'removePersonIds' : 'addPersonIds']: ids }) });
    if (!remove) rememberRecent(ids);
    chosenPeople.clear();
    who?.render();
    say(remove ? `Took ${what} off ${plural(n)}.` : `Added ${what} to ${plural(n)}.`);
  });
}

// ---- Share the picked photos: send the files (phones), or make one link ----
const SEND_MAX_FILES = 40;
const SEND_MAX_BYTES = 200 * 1024 * 1024; // phones' share menus struggle past this; a link is better then

const SHARE_HTML = `
  <div class="sheet-form">
    <div class="sheet-head"><strong id="ps-title">Share</strong><button type="button" class="link" id="ps-close">Done</button></div>
    <section id="ps-send-box" class="sheet-form" hidden>
      <p class="small-text" id="ps-send-what"><strong>Send the photos themselves</strong> in a text, WhatsApp, email and so on.</p>
      <p class="small-text" id="ps-send-hint" hidden></p>
      <button type="button" id="ps-send">Send the photos</button>
      <p id="ps-send-status" class="small-text" role="status"></p>
    </section>
    <section class="sheet-form" id="ps-link-box">
      <p class="small-text"><strong>Make a link</strong> to just these photos. Anyone you send it to can see them without the password, and nothing else on the site.</p>
      <label class="field">Name it (optional) <input id="ps-name" maxlength="80" placeholder="e.g. Beach day" autocomplete="off"></label>
      <label class="field">How long should the link work? <select id="ps-days"></select></label>
      <button type="button" id="ps-make" class="secondary">Make a link</button>
      <div id="ps-links" class="share-links"></div>
      <p id="ps-status" class="small-text" role="status"></p>
    </section>
  </div>`;

let sharing = []; // the photos the sheet is for
let ready = null; // File[] fetched for "Send the photos", kept for a second tap if the phone wants one

function shareSheet() {
  let d = $('pick-share-sheet');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'pick-share-sheet', className: 'sheet' });
  d.innerHTML = SHARE_HTML;
  document.body.append(d);
  $('ps-days').append(...EXPIRY_CHOICES.map((c) => Object.assign(document.createElement('option'), { value: c.days, textContent: c.label })));
  $('ps-close').addEventListener('click', () => d.close());
  closeOnBackdrop(d);
  $('ps-make').addEventListener('click', makeLink);
  $('ps-send').addEventListener('click', sendFiles);
  return d;
}

/** Can this browser hand files to the phone's (or computer's) share menu? */
function canSendFiles() {
  try { return !!navigator.canShare?.({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] }); } catch { return false; }
}

export function openPickShare(photos, { save = false } = {}) {
  if (!photos.length) return;
  sharing = photos;
  ready = null;
  const d = shareSheet();
  $('ps-title').textContent = save ? `Save ${plural(photos.length)} to this phone` : `Share ${plural(photos.length)}`;
  $('ps-link-box').hidden = save;
  $('ps-send-hint').textContent = save ? 'Tap below, then choose “Save images” (iPhone) or “Save” (Android).' : '';
  $('ps-send-hint').hidden = !save;
  $('ps-send-what').hidden = save;
  $('ps-send-box').hidden = !canSendFiles();
  $('ps-send').disabled = false;
  const verb = save ? 'Save' : 'Send';
  $('ps-send').textContent = photos.length > SEND_MAX_FILES ? `${verb} the first ${SEND_MAX_FILES} photos` : `${verb} ${photos.length === 1 ? 'the photo' : `the ${photos.length} photos`}`;
  $('ps-send-status').textContent = photos.length > SEND_MAX_FILES ? `That's a lot to send at once. A link works better for ${photos.length}.` : '';
  $('ps-make').textContent = `Make a link to ${photos.length === 1 ? 'this photo' : `these ${photos.length} photos`}`;
  $('ps-make').disabled = false;
  $('ps-name').value = '';
  $('ps-links').replaceChildren();
  $('ps-status').textContent = '';
  if (!d.open) d.showModal();
}

const extOf = (type) => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'application/pdf': 'pdf' }[type] || '');

/** A file name for the share menu: "2024-06-03 Beach day.jpg" style, from the taken date and the key. */
export function fileName(p, type, used) {
  const ext = extOf(type) || (p.r2_key.split('.').pop() || 'jpg').toLowerCase();
  const base = `${(p.taken_at || '').slice(0, 10) || 'photo'}${p.caption ? ` ${p.caption.replace(/[\\/:*?"<>|#]+/g, '').slice(0, 40).trim()}` : ''}` || 'photo';
  let name = `${base}.${ext}`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i}).${ext}`;
  used.add(name.toLowerCase());
  return name;
}

async function sendFiles() {
  const btn = $('ps-send'), status = $('ps-send-status');
  btn.disabled = true;
  try {
    if (!ready) {
      const list = sharing.slice(0, SEND_MAX_FILES);
      const files = [], used = new Set();
      let bytes = 0;
      for (let i = 0; i < list.length; i++) {
        status.textContent = `Getting ${i + 1} of ${list.length} ready…`;
        const p = list[i];
        const res = await fetch(full(p), { credentials: 'same-origin' });
        if (!res.ok) throw new Error(`Couldn't get one of the photos (${res.status}). Try again, or make a link instead.`);
        const blob = await res.blob();
        bytes += blob.size;
        if (bytes > SEND_MAX_BYTES) throw new Error('These are too big to send as files all at once (videos take a lot of room). Make a link instead, or pick fewer.');
        const type = blob.type || p.content_type;
        files.push(new File([blob], fileName(p, type, used), { type }));
      }
      if (!navigator.canShare({ files })) throw new Error('This phone can\'t send these files from here. Make a link instead.');
      ready = files;
    }
    status.textContent = '';
    try {
      await navigator.share({ files: ready });
      status.textContent = 'Done.';
    } catch (err) {
      if (err.name === 'AbortError') { status.textContent = ''; }
      else if (err.name === 'NotAllowedError') {
        // Getting the photos took a while, and the phone wants a fresh tap before opening its share menu.
        btn.textContent = `Ready: tap again for ${plural(ready.length)}`;
        status.textContent = '';
      } else throw err;
    }
  } catch (err) {
    status.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function makeLink() {
  const btn = $('ps-make');
  btn.disabled = true;
  $('ps-status').textContent = '';
  try {
    const { share } = await api('/api/shares', { method: 'POST', body: JSON.stringify({
      kind: 'list', photoIds: sharing.map((p) => p.id), title: $('ps-name').value, days: Number($('ps-days').value), name: myName(),
    }) });
    $('ps-links').prepend(linkRow(share, { onStop: () => { $('ps-status').textContent = 'Stopped. That link doesn’t work any more.'; } }));
    try { await navigator.clipboard.writeText(share.url); $('ps-status').textContent = 'Link made and copied. Paste it into a text or email.'; }
    catch { $('ps-status').textContent = 'Link made. Copy it and paste it into a text or email.'; }
    btn.textContent = 'Make another link';
  } catch (err) {
    $('ps-status').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

if (typeof document !== 'undefined') {
  // Ticking: any tap on a tile while picking, or a tap on its corner box (computers show it on hover).
  // Listened for on the whole page before the tile's own "open the photo" handler gets the tap.
  document.addEventListener('click', (e) => {
    if (Date.now() < skipClickUntil) { skipClickUntil = 0; e.preventDefault(); e.stopPropagation(); return; }
    const btn = e.target.closest?.('.pickable');
    if (!btn || blocked()) return;
    if (!picking && !e.target.closest('.pick-box')) return;
    e.preventDefault(); e.stopPropagation();
    toggle(btn._pickPhotos || []);
  }, true);
  // Esc leaves picking (when no sheet is open).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picking && !document.querySelector('dialog[open]')) setPicking(false); });
}
