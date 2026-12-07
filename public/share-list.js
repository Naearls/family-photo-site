// A hand-picked list of photos to share with one link (src/share.js, kind 'list').
// Photos are added from the photo viewer ("＋ Add to list") or the Review page's picked photos.
// The list lives on this device until a link is made; a button at the bottom of the page opens it.
import { $, api, myName, thumb } from './common.js';
import { EXPIRY_CHOICES, linkRow } from './share.js';

// The demo site keeps its own list (see upload-queue.js).
const KEY = typeof document !== 'undefined' && /(?:^|;\s*)fp_mode=demo(?:;|$)/.test(document.cookie) ? 'fp_share_list_demo' : 'fp_share_list';
export const LIST_LIMIT = 300; // same as src/share.js

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const write = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} changed(); };
const keep = (p) => ({ id: p.id, r2_key: p.r2_key, thumb_key: p.thumb_key || null, content_type: p.content_type, caption: p.caption || '' });

export const listItems = read;
export const inList = (id) => read().some((x) => x.id === id);

/** Adds photos (skipping ones already in it). Returns how many were added. */
export function addToList(photos) {
  const list = read(), have = new Set(list.map((x) => x.id));
  const fresh = photos.filter((p) => p?.id && !have.has(p.id)).slice(0, Math.max(0, LIST_LIMIT - list.length));
  write([...list, ...fresh.map(keep)]);
  return fresh.length;
}
export function removeFromList(id) { write(read().filter((x) => x.id !== id)); }
/** Adds the photo, or takes it off if it's already there. Returns true when it's now in the list. */
export function toggleInList(p) {
  if (inList(p.id)) { removeFromList(p.id); return false; }
  addToList([p]);
  return true;
}
export function clearList() { write([]); }

const listeners = new Set();
/** Calls fn whenever the list changes (here or in another tab). */
export function onListChange(fn) { listeners.add(fn); }
function changed() { drawButton(); listeners.forEach((fn) => fn(read())); }
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY) changed(); });

// ---- The button at the bottom of the page ----
function drawButton() {
  let b = $('list-pill');
  const n = read().length;
  if (!b) {
    if (!n) return;
    b = Object.assign(document.createElement('button'), { type: 'button', id: 'list-pill', className: 'list-pill' });
    b.addEventListener('click', openList);
    document.body.append(b);
  }
  b.hidden = !n;
  b.textContent = `📋 Your list (${n}) · Share`;
}

// ---- The list sheet ----
const HTML = `
  <div class="sheet-form">
    <div class="sheet-head"><strong>Your photo list</strong><button type="button" class="link" id="pl-close">Done</button></div>
    <p class="muted small-text">Share all of these with one link. Anyone you send it to can see just these photos, without the password. To add more, open a photo and tap ＋ Add to list.</p>
    <div id="pl-grid" class="pl-grid"></div>
    <p id="pl-empty" class="muted" hidden>The list is empty.</p>
    <div id="pl-make" class="sheet-form">
      <label class="field">Name it (optional) <input id="pl-title" maxlength="80" placeholder="e.g. Emma's first year" autocomplete="off"></label>
      <label class="field">How long should the link work? <select id="pl-days"></select></label>
      <button type="button" id="pl-go">Make a link</button>
    </div>
    <div id="pl-links" class="share-links"></div>
    <p id="pl-status" class="small-text" role="status"></p>
    <button type="button" class="link" id="pl-clear">Start a new list</button>
  </div>`;

function ensureSheet() {
  let d = $('list-sheet');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'list-sheet', className: 'sheet' });
  d.innerHTML = HTML;
  document.body.append(d);
  $('pl-days').append(...EXPIRY_CHOICES.map((c) => Object.assign(document.createElement('option'), { value: c.days, textContent: c.label })));
  $('pl-close').addEventListener('click', () => d.close());
  $('pl-go').addEventListener('click', makeLink);
  $('pl-clear').addEventListener('click', () => {
    clearList();
    $('pl-title').value = '';
    $('pl-links').replaceChildren();
    $('pl-status').textContent = '';
    drawList();
  });
  onListChange(() => { if (d.open) drawList(); });
  return d;
}

export function openList() {
  const d = ensureSheet();
  $('pl-status').textContent = '';
  drawList();
  if (!d.open) d.showModal();
}

function drawList() {
  const list = read();
  $('pl-empty').hidden = list.length > 0;
  $('pl-make').hidden = !list.length;
  $('pl-go').textContent = `Make a link to ${list.length === 1 ? 'this photo' : `these ${list.length} photos`}`;
  $('pl-grid').replaceChildren(...list.map((p) => {
    const cell = Object.assign(document.createElement('div'), { className: 'pl-cell' });
    if (p.thumb_key || p.content_type.startsWith('image/')) cell.append(Object.assign(document.createElement('img'), { src: thumb(p), alt: p.caption, loading: 'lazy' }));
    else cell.append(Object.assign(document.createElement('span'), { textContent: p.content_type.startsWith('video/') ? '▶' : '📄' }));
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 'pl-remove', textContent: '×', title: 'Take off the list', ariaLabel: 'Take off the list' });
    x.addEventListener('click', () => removeFromList(p.id));
    cell.append(x);
    return cell;
  }));
}

async function makeLink() {
  const btn = $('pl-go');
  btn.disabled = true;
  $('pl-status').textContent = '';
  try {
    const { share } = await api('/api/shares', { method: 'POST', body: JSON.stringify({
      kind: 'list', photoIds: read().map((p) => p.id), title: $('pl-title').value, days: Number($('pl-days').value), name: myName(),
    }) });
    $('pl-links').prepend(linkRow(share, { onStop: () => { $('pl-status').textContent = 'Stopped. That link doesn’t work any more.'; } }));
    try { await navigator.clipboard.writeText(share.url); $('pl-status').textContent = 'Link made and copied. Paste it into a text or email. Changing the list now won’t change this link.'; }
    catch { $('pl-status').textContent = 'Link made. Copy it and paste it into a text or email.'; }
  } catch (err) {
    $('pl-status').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

if (typeof document !== 'undefined') drawButton();
