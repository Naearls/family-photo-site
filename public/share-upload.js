// "Share without adding to the site" on the Upload page: pick photos or videos,
// they go straight into a secret link (src/share.js, kind 'upload') and never onto the timeline,
// Review, search or anywhere else. The link shows up under More › Shared links like any other, where
// it can be stopped; stopping it (or the link running out) deletes the files.
// Kept apart from upload-engine.js on purpose: that one adds to the site.
import { partPlan, uploadSettings, backoffSeconds, isRetryable } from './upload-queue.js';
import { heicToJpeg, isHeic } from './heic.js';
import { EXPIRY_CHOICES, linkRow } from './share.js';

const $ = (id) => document.getElementById(id);
const IS_PHONE = matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
const CFG = uploadSettings(IS_PHONE);
const TRIES = 4;
const MAX_FILES = 100;

const HTML = `
  <form method="dialog" class="sheet-form">
    <div class="sheet-head"><strong>Share without adding to the site</strong><button type="button" class="link" id="su-close">Close</button></div>
    <p class="muted small-text">Send photos or videos to someone with a link. They won’t go on the timeline or anywhere else on the site. You’ll find the link later under More › Shared links, where you can stop it.</p>
    <div id="su-pick" class="sheet-form">
      <input id="su-files" type="file" accept="image/*,video/*,.heic,.heif,.mov,application/pdf,.pdf" multiple hidden>
      <button type="button" id="su-choose" class="secondary">Choose photos or videos</button>
      <ul id="su-list" class="su-list"></ul>
      <label class="field">How long should the link work? <select id="su-days"></select></label>
      <button type="button" id="su-go" disabled>Make a link</button>
    </div>
    <div id="su-progress" hidden>
      <strong id="su-progress-text"></strong>
      <progress id="su-bar" max="100" value="0"></progress>
      <p class="muted small-text">Keep this page open on screen until the link appears.</p>
    </div>
    <div id="su-done" class="share-links" hidden></div>
    <p id="su-status" class="small-text" role="status"></p>
  </form>`;

let files = [];
let busy = false;

function ensureSheet() {
  let d = $('share-upload-sheet');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'share-upload-sheet', className: 'sheet' });
  d.innerHTML = HTML;
  document.body.append(d);
  $('su-days').append(...EXPIRY_CHOICES.map((c) => Object.assign(document.createElement('option'), { value: c.days, textContent: c.label })));
  $('su-close').addEventListener('click', () => { if (!busy || confirm('Stop sending? Nothing will be shared.')) { busy = false; d.close(); } });
  d.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
  $('su-choose').addEventListener('click', () => $('su-files').click());
  $('su-files').addEventListener('change', () => { addFiles($('su-files').files); $('su-files').value = ''; });
  $('su-go').addEventListener('click', go);
  return d;
}

/** Opens the sheet fresh. `name` is who is sharing (shown as "Made by …" on Shared links). */
export function openShareUpload() {
  const d = ensureSheet();
  if (!busy) reset();
  if (!d.open) d.showModal();
}

function reset() {
  files = [];
  drawList();
  $('su-pick').hidden = false;
  $('su-progress').hidden = true;
  $('su-done').hidden = true;
  $('su-done').replaceChildren();
  $('su-status').textContent = '';
}

const isMedia = (f) => /^(image|video)\//.test(f.type) || f.type === 'application/pdf' || /\.(jpe?g|png|heic|heif|webp|gif|tiff?|mp4|m4v|mov|3gp|pdf)$/i.test(f.name);

function addFiles(list) {
  for (const f of list) {
    if (!isMedia(f) || files.some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified)) continue;
    if (files.length >= MAX_FILES) { $('su-status').textContent = `Up to ${MAX_FILES} at a time.`; break; }
    files.push(f);
  }
  drawList();
}

function drawList() {
  $('su-list').replaceChildren(...files.map((f, i) => {
    const li = document.createElement('li');
    const rm = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Remove' });
    rm.addEventListener('click', () => { files.splice(i, 1); drawList(); });
    li.append(Object.assign(document.createElement('span'), { textContent: `${f.type.startsWith('video/') ? '🎬' : '📷'} ${f.name}` }), rm);
    return li;
  }));
  $('su-choose').textContent = files.length ? 'Choose more' : 'Choose photos or videos';
  $('su-go').disabled = !files.length;
  $('su-go').textContent = files.length > 1 ? `Make a link to these ${files.length}` : 'Make a link';
}

async function go() {
  const name = ($('uploader')?.value || '').trim();
  const days = Number($('su-days').value);
  busy = true;
  $('su-pick').hidden = true;
  $('su-progress').hidden = false;
  $('su-status').textContent = '';
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  let before = 0;
  const sent = [];
  try {
    for (const [i, f] of files.entries()) {
      if (!busy) return;
      const show = (b) => {
        $('su-progress-text').textContent = files.length > 1 ? `Sending ${i + 1} of ${files.length}…` : 'Sending…';
        $('su-bar').value = Math.floor(((before + b) / total) * 100);
      };
      show(0);
      const key = await sendFile(f, show);
      let viewKey = null;
      if (isHeic(f)) {
        // iPhone photo: also a JPEG copy, since most browsers can't show HEIC. The original stays the download.
        $('su-progress-text').textContent = 'Making a copy every phone can show…';
        try { viewKey = (await withRetry(() => put(fileUrl(`${f.name}.jpg`, 'image/jpeg', true), heicToJpeg(f)))).key; }
        catch (err) { console.warn('HEIC copy failed', err); }
      }
      sent.push({ key, viewKey, name: f.name, type: f.type });
      before += f.size;
    }
    $('su-progress-text').textContent = 'Making the link…';
    const res = await fetch('/api/shares', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'upload', files: sent, days, name }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Couldn’t make the link. Please try again.');
    showDone(data.share);
  } catch (err) {
    $('su-progress').hidden = true;
    $('su-pick').hidden = false;
    $('su-status').textContent = err.network ? 'The connection dropped. Press Make a link to try again.' : err.message;
  } finally {
    busy = false;
  }
}

async function showDone(share) {
  $('su-progress').hidden = true;
  const box = $('su-done');
  box.hidden = false;
  box.replaceChildren(linkRow(share, { onStop: () => { box.replaceChildren(); $('su-status').textContent = 'Stopped. That link doesn’t work any more, and the files are gone.'; } }));
  const n = files.length;
  try { await navigator.clipboard.writeText(share.url); $('su-status').textContent = `Link made and copied. Paste it into a text or email. ${n > 1 ? 'These weren’t' : 'It wasn’t'} added to the site.`; }
  catch { $('su-status').textContent = `Link made. Copy it and paste it into a text or email. ${n > 1 ? 'These weren’t' : 'It wasn’t'} added to the site.`; }
  files = [];
}

// ---- Sending ----

const fileUrl = (name, type, view = false) => `/api/shares/files?${new URLSearchParams({ name, type: type || '', ...(view ? { view: '1' } : {}) })}`;

/** Sends one file; big ones in pieces. Returns its storage key. */
async function sendFile(f, onBytes) {
  if (f.size <= CFG.chunkOver) return (await withRetry(() => put(fileUrl(f.name, f.type), f, onBytes))).key;
  const { key, uploadId } = await withRetry(() => post('/api/shares/files/start', { name: f.name, type: f.type }));
  const parts = [];
  for (const p of partPlan(f.size, CFG.partSize)) {
    if (!busy) throw new Error('Stopped.');
    const q = new URLSearchParams({ key, uploadId, part: p.n });
    parts.push(await withRetry(() => put(`/api/shares/files/part?${q}`, f.slice(p.start, p.end), (b) => onBytes(p.start + b))));
  }
  return (await withRetry(() => post('/api/shares/files/complete', { key, uploadId, parts }))).key;
}

async function withRetry(fn) {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (err) {
      if (attempt >= TRIES || !isRetryable(err) || !busy) throw err;
      $('su-status').textContent = 'Connection hiccup, trying again…';
      await new Promise((r) => setTimeout(r, backoffSeconds(attempt + 1) * 1000));
      $('su-status').textContent = '';
    }
  }
}

async function post(url, body) {
  let res;
  try { res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw Object.assign(new Error('Network error'), { network: true }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Error ${res.status}`), { status: res.status });
  return data;
}

/** PUT with progress. `body` may be a promise (the HEIC copy). */
async function put(url, body, onBytes = () => {}) {
  const blob = await body;
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => onBytes(e.loaded);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(Object.assign(new Error(data.error || `Error ${xhr.status}`), { status: xhr.status }));
    };
    xhr.onerror = () => reject(Object.assign(new Error('Network error'), { network: true }));
    xhr.ontimeout = xhr.onerror;
    xhr.send(blob);
  });
}
