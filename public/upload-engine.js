// The part of uploading that doesn't depend on the Upload page, so any page of the site can carry
// it on. The list and the files are saved in the browser (IndexedDB), so after pressing Upload
// people can go and look at the timeline and the photos keep going up in the background.
//
// Built for phones on a shaky signal: one file at a time, big videos in small pieces, automatic
// retries. What a phone allows: uploads only run while the site is open on screen. Switching apps
// or locking an iPhone pauses them (Safari has no background uploads for websites), and they carry
// on by themselves when the site is open again.
import {
  MAX_TRIES, backoffSeconds, isRetryable, uploadSettings, partPlan, sameFile, FINISHED, saved,
} from './upload-queue.js';
import { heicToJpeg, isHeic } from './heic.js';
import { becomeHelper, wakeHelpers } from './photo-helper.js';

const IS_PHONE = matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
const CFG = uploadSettings(IS_PHONE);
const SAVE_FILE_LIMIT = 500 * 1024 * 1024; // files bigger than this aren't copied into the browser; after a refresh they're chosen again
const STALL_MS = 180_000;                  // no progress for this long counts as a dropped connection (phones report progress rarely)
const LOCK = 'fp-upload-runner';           // only one tab or page uploads at a time

/**
 * One file: { id, name, size, type, lastModified, file, hash, state, people: Set, caption, tags, sent,
 * multipart, note, pct, stored, wanted, netFail, photoId, needsDate, needsCopy, order }.
 * state: ready (not started) | queued (waiting in line) | working | done | dup | failed | needs-file.
 * wanted: the person pressed Upload and hasn't paused, so any page should carry on with it.
 */
export const up = {
  items: [],
  batchId: null,
  shared: { caption: '', tags: '', people: new Set() },
  running: false,
  paused: false,     // "Save for later" pressed: stop sending, keep everything on the phone
  copying: null,     // { n, of } while making JPEG copies of iPhone photos after the uploads
  waitingForOtherTab: false,
};

/**
 * Events: 'item' (detail: item) when one file's state, note or progress changes; 'change' when
 * the list or totals change; 'finished' (detail: { paused }) when a run ends.
 */
export const events = new EventTarget();
const emitItem = (item) => events.dispatchEvent(new CustomEvent('item', { detail: item }));
const emitChange = () => events.dispatchEvent(new Event('change'));

let wakeLock = null;
const activeXhrs = new Set();
const pauseSignal = new EventTarget();
const pendingSaves = new Map();      // item id -> promise of copying the file into the browser
let saveChain = Promise.resolve();   // files are copied into the browser one at a time
let orderSeq = Date.now();

const local = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const splitTags = (s) => s.split(/[,;#]/).map((t) => t.trim()).filter(Boolean);
export const unfinished = () => up.items.filter((i) => !FINISHED.has(i.state));

/** Sets a file's state line. `note` is the detail text; `pct` shows a progress bar (null hides it). */
export function setNote(item, note = '', pct = null) {
  item.note = note; item.pct = pct;
  emitItem(item);
}

/**
 * Upload progress arrives many times a second. Only pass it on when the whole-number percent
 * moves, and the totals at most a few times a second, so the page stays quick to tap.
 */
function progress(item, note, pct) {
  const key = `${note}|${Math.floor(pct)}`;
  if (item.lastProgress === key) return;
  item.lastProgress = key;
  setNote(item, note, pct);
  changeSoon();
}
let changeTimer = null;
function changeSoon() {
  if (changeTimer) return;
  changeTimer = setTimeout(() => { changeTimer = null; emitChange(); }, 300);
}

// ---- Saved list ---------------------------------------------------------------

let loaded = null;
/** Reads the saved list once per page. Starts a fresh batch when everything from last time finished. */
export function load() {
  loaded ||= (async () => {
    setupPage();
    up.batchId = (await saved.getSetting('batchId')) || crypto.randomUUID();
    const s = await saved.getSetting('shared');
    if (s) up.shared = { caption: s.caption || '', tags: s.tags || '', people: new Set(s.people || []) };
    const recs = (await saved.loadItems()).sort((a, b) => a.order - b.order);
    if (!recs.length || recs.every((r) => FINISHED.has(r.state))) {
      await clearSaved();
      return;
    }
    const have = await saved.blobIds();
    for (const r of recs) {
      const item = makeItem({ ...r, people: new Set(r.people || []), file: null });
      item.stored = have.has(r.id);
      if (!FINISHED.has(r.state)) item.state = item.stored ? (r.state === 'failed' ? 'failed' : 'ready') : 'needs-file';
      item.sent = item.multipart ? item.multipart.parts.length * item.multipart.partSize : 0;
      up.items.push(item);
    }
  })();
  return loaded;
}

/** Carries on with whatever the person already asked to upload, on whichever page this is. */
export function resumeWanted() {
  if (up.items.some((i) => i.wanted && i.state === 'ready')) queue((i) => i.wanted && i.state === 'ready');
  else autoRetry();
}

function record(item) {
  return {
    id: item.id, order: item.order, name: item.name, size: item.size, type: item.type, lastModified: item.lastModified,
    state: item.state === 'working' || item.state === 'queued' ? 'ready' : item.state,
    hash: item.hash, caption: item.caption, tags: item.tags, people: [...item.people], multipart: item.multipart || null,
    photoId: item.photoId || null, needsDate: !!item.needsDate, wanted: !!item.wanted, netFail: !!item.netFail,
  };
}
const persist = (item) => saved.putItem(record(item));

async function clearSaved() {
  up.batchId = crypto.randomUUID();
  up.shared = { caption: '', tags: '', people: new Set() };
  await saved.clearItems();
  await saved.setSetting('batchId', up.batchId);
  await saved.setSetting('shared', { caption: '', tags: '', people: [] });
}

/** Empties the list. Files that already finished stay on the site. */
export async function clearAll() {
  if (up.running) return;
  up.items.splice(0);
  await clearSaved();
  emitChange();
}

// ---- Building the list ----------------------------------------------------------

export function isMedia(f) {
  return /^(image|video)\//.test(f.type) || f.type === 'application/pdf'
    || /\.(jpe?g|png|heic|heif|webp|gif|tiff?|mp4|m4v|mov|3gp|pdf)$/i.test(f.name);
}

function makeItem(r) {
  return { hash: null, multipart: null, sent: 0, caption: '', tags: '', note: '', pct: null, order: orderSeq++, ...r };
}

/**
 * Adds chosen files to the list. While an upload is running they join it straight away.
 * Returns { added: [items], matched: [items] } (matched: saved files that had to be chosen again).
 */
export function addFiles(fileList) {
  const added = [], matched = [];
  for (const file of fileList) {
    if (!isMedia(file)) continue;
    // A file saved from before a refresh that has to be chosen again.
    const waiting = up.items.find((i) => i.state === 'needs-file' && sameFile(i, file));
    if (waiting) {
      waiting.file = file; waiting.state = 'ready'; matched.push(waiting);
      continue;
    }
    if (up.items.some((i) => sameFile(i, file))) continue;
    const item = makeItem({
      id: crypto.randomUUID(), name: file.name, size: file.size, type: file.type, lastModified: file.lastModified,
      file, state: 'ready', people: new Set(),
    });
    up.items.push(item);
    added.push(item);
    persist(item);
    // Keep a copy in the browser so another page, a refresh or a closed tab can carry on.
    if (file.size <= SAVE_FILE_LIMIT) storeFile(item, file);
  }
  askToKeepStorage();
  if (up.running && !up.paused) queue((i) => (added.includes(i) || matched.includes(i)) && i.state === 'ready');
  emitChange();
  return { added, matched };
}

export function remove(item) {
  if (item.state === 'working') return;
  up.items.splice(up.items.indexOf(item), 1);
  saved.deleteItem(item.id);
  emitChange();
}

/**
 * Copies a file into the browser. One at a time: copying a whole camera roll at once kept the
 * phone too busy to respond. Skipped if the file is removed or finishes uploading first.
 */
function storeFile(item, file) {
  const p = saveChain.then(() => {
    if (!up.items.includes(item) || FINISHED.has(item.state)) return false;
    return saved.putBlob(item.id, file);
  }).then((ok) => {
    item.stored = ok;
    pendingSaves.delete(item.id);
    emitItem(item);
    return ok;
  });
  pendingSaves.set(item.id, p);
  saveChain = p.catch(() => {});
  return p;
}

// Ask the browser not to clear our saved files when the phone is low on space.
let askedStorage = false;
function askToKeepStorage() {
  if (askedStorage) return;
  askedStorage = true;
  navigator.storage?.persist?.().catch(() => {});
}

/** "Save for later": stop uploading, make sure every file is copied onto the phone. */
export async function pause() {
  if (up.running) {
    up.paused = true;
    pauseSignal.dispatchEvent(new Event('pause'));
    for (const x of activeXhrs) x.abort();
  }
  await Promise.all(pendingSaves.values());
  while (up.running) await new Promise((r) => setTimeout(r, 50));
  for (const i of unfinished()) if (i.wanted) { i.wanted = false; persist(i); }
  emitChange();
}

// ---- Uploading -----------------------------------------------------------------------

/** Puts the files `pick` chooses in line and starts uploading if it isn't already. */
export function queue(pick) {
  up.paused = false;
  becomeHelper(); // this browser also gets the new photos ready for Review in the background (photo-helper.js)
  saved.setSetting('batchId', up.batchId);
  for (const i of up.items) {
    if (pick(i) && i.state !== 'needs-file' && !FINISHED.has(i.state) && i.state !== 'working') {
      i.state = 'queued'; i.wanted = true; persist(i); setNote(i);
    }
  }
  emitChange();
  run();
}

let autoRetryUsed = 0;
/** Tries the ones the connection beat again, by themselves: when back online or back on the page. */
export function autoRetry() {
  if (up.running || !navigator.onLine || autoRetryUsed >= 3) return;
  if (!up.items.some((i) => i.state === 'failed' && i.netFail)) return;
  autoRetryUsed++;
  queue((i) => i.state === 'failed' && i.netFail);
}

/** Runs the queue, unless another tab is already uploading; then it waits for that one to finish. */
async function run() {
  if (up.running) return;
  up.running = true;
  holdScreenOn();
  emitChange();
  try {
    if (navigator.locks?.request) {
      const got = await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => { if (lock) await loop(); return !!lock; });
      if (!got) {
        up.waitingForOtherTab = true; emitChange();
        await navigator.locks.request(LOCK, async () => { up.waitingForOtherTab = false; emitChange(); await loop(); });
      }
    } else {
      await loop();
    }
  } finally {
    up.running = false;
    up.waitingForOtherTab = false;
    releaseScreen();
    emitChange();
    events.dispatchEvent(new CustomEvent('finished', { detail: { paused: up.paused } }));
  }
}

async function loop() {
  const next = () => (up.paused ? null : up.items.find((i) => i.state === 'queued'));
  await Promise.all(Array.from({ length: CFG.concurrency }, async () => {
    for (let item = next(); item; item = next()) {
      item.state = 'working';
      setNote(item, '', 0);
      emitChange();
      // Another tab may have finished it while this one waited.
      const rec = await saved.getItem(item.id);
      if (rec && FINISHED.has(rec.state)) {
        Object.assign(item, { state: rec.state, photoId: rec.photoId, sent: item.size });
        setNote(item);
        continue;
      }
      try {
        const r = await uploadOne(item);
        item.state = r.state;
        // Which photo on the site this file is, new or already there (for sending them on, public/upload.js).
        if (r.siteId || r.id) item.siteId = r.siteId || r.id;
        if (r.state === 'done' && r.id) { item.photoId = r.id; item.needsDate = !!r.needsDate; item.needsCopy = r.needsCopy; wakeHelpers(); }
        item.sent = item.size;
        item.multipart = null;
        item.netFail = false;
        setNote(item, r.state === 'dup' ? 'This exact file was already on the site, so it wasn’t added again.' : '');
        if (!item.needsCopy) saved.deleteBlob(item.id);
      } catch (err) {
        if (err.paused || up.paused) { item.state = 'ready'; item.sent = item.multipart ? item.sent : 0; setNote(item, 'Paused. It will carry on from here next time.'); }
        else if (err.needsFile) { item.state = 'needs-file'; setNote(item, 'Choose this file again to finish it.'); }
        else { item.state = 'failed'; item.netFail = !!err.network; setNote(item, friendly(err)); }
      }
      persist(item);
      emitChange();
    }
  }));
  if (up.paused) for (const i of up.items) if (i.state === 'queued') { i.state = 'ready'; setNote(i); persist(i); }
  if (!up.paused) await makeCopies();
  if (up.items.length && up.items.every((i) => FINISHED.has(i.state))) autoRetryUsed = 0;
}

/**
 * JPEG copies of the iPhone (HEIC) photos just uploaded, made here where the file already is, one
 * at a time with a progress bar and retries. They're made after every original is in, so on a slow
 * signal the photos themselves arrive first. Best-effort: if one fails, or the person pauses or
 * leaves, the Review page makes it later.
 */
async function makeCopies() {
  const todo = up.items.filter((i) => i.needsCopy && i.photoId);
  for (const [n, item] of todo.entries()) {
    if (up.paused) break;
    up.copying = { n: n + 1, of: todo.length };
    emitChange();
    item.lastProgress = null;
    const note = 'Making a copy every browser can show…';
    try {
      setNote(item, note, 0);
      const jpeg = await heicToJpeg(await fileFor(item));
      const url = `/api/photos/${encodeURIComponent(item.photoId)}/jpeg`;
      await withRetry(item, () => put(url, jpeg, {}, (b) => progress(item, note, (b / jpeg.size) * 100)));
    } catch (err) {
      console.warn('HEIC convert failed', err);
      if (up.paused) { setNote(item); break; }
    }
    setNote(item);
    item.needsCopy = false;
    saved.deleteBlob(item.id);
  }
  up.copying = null;
}

function friendly(err) {
  if (err.network) return 'The connection kept dropping. It’s saved on this phone and will try again when you have a better signal.';
  if (err.status === 413) return 'This file is too big to upload.';
  return err.message || 'Something went wrong.';
}

/** Runs one request, trying again with growing waits when the connection drops. */
async function withRetry(item, fn) {
  for (let attempt = 1; ; attempt++) {
    if (up.paused) throw pausedError();
    try {
      return await fn();
    } catch (err) {
      if (up.paused) throw pausedError();
      if (!isRetryable(err) || attempt >= MAX_TRIES) throw err;
      if (!navigator.onLine) {
        setNote(item, 'No internet right now. It will carry on when you’re back online.', pctOf(item));
        await waitFor(Infinity);
        if (up.paused) throw pausedError();
      }
      for (let s = backoffSeconds(attempt + 1); s > 0; s--) {
        setNote(item, `Connection dropped. Trying again in ${s}s (try ${attempt + 1} of ${MAX_TRIES})`, pctOf(item));
        if (await waitFor(1000)) break; // came back online or back to this tab: go now
        if (up.paused) throw pausedError();
      }
      setNote(item, `Trying again (try ${attempt + 1} of ${MAX_TRIES})`, pctOf(item));
    }
  }
}
const pausedError = () => Object.assign(new Error('paused'), { paused: true, fatal: true });
const pctOf = (item) => (item.size ? (item.sent / item.size) * 100 : 0);

/** Waits `ms`, or less if the phone comes back online or back to this tab. Resolves true when cut short. */
function waitFor(ms) {
  return new Promise((resolve) => {
    let timer;
    const done = (early) => {
      clearTimeout(timer);
      window.removeEventListener('online', onWake);
      document.removeEventListener('visibilitychange', onWake);
      pauseSignal.removeEventListener('pause', onPause);
      resolve(early);
    };
    const onPause = () => done(true);
    pauseSignal.addEventListener('pause', onPause);
    const onWake = () => { if (navigator.onLine && document.visibilityState === 'visible') done(true); };
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);
    if (ms !== Infinity) timer = setTimeout(() => done(false), ms);
  });
}

async function fileFor(item) {
  if (item.file) return item.file;
  const blob = await saved.getBlob(item.id);
  if (!blob) throw Object.assign(new Error('Choose this file again'), { needsFile: true, fatal: true });
  return blob;
}

function metaFor(item) {
  return {
    filename: item.name, type: item.type, lastModified: item.lastModified,
    caption: item.caption.trim() || up.shared.caption.trim(),
    tags: [...splitTags(up.shared.tags), ...splitTags(item.tags)],
    personIds: [...new Set([...up.shared.people, ...item.people])],
    uploader: local.get('fp_uploader').trim(), batchId: up.batchId, hash: item.hash,
  };
}

async function sha256(file) {
  const d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function uploadOne(item) {
  const file = await fileFor(item);
  // Skip files that are already on the site (or that finished just before a refresh).
  if (!item.hash && item.size <= CFG.hashLimit) {
    setNote(item, 'Checking…', 0);
    item.hash = await sha256(file).catch(() => null);
    if (item.hash) persist(item);
  }
  if (item.hash && !item.multipart) {
    const r = await withRetry(item, () => post('/api/upload/check', { hashes: [item.hash], batchId: up.batchId, meta: metaFor(item) }));
    if (r.mine?.includes(item.hash)) return { state: 'done', siteId: r.ids?.[item.hash] };
    if (r.existing?.includes(item.hash)) return { state: 'dup', siteId: r.ids?.[item.hash] };
  }
  const r = item.size > CFG.chunkOver || item.multipart ? await uploadLarge(item, file) : await uploadSingle(item, file);
  // iPhone (HEIC) photo: it needs a JPEG copy for other browsers (see makeCopies).
  const needsCopy = !!(r.id && !r.duplicate && isHeic({ type: item.type, name: item.name }));
  return { state: r.duplicate && !r.mine ? 'dup' : 'done', id: r.duplicate ? null : r.id, siteId: r.id, needsDate: r.needsDate, needsCopy };
}

function uploadSingle(item, file) {
  return withRetry(item, () => {
    item.sent = 0;
    setNote(item, '', 0);
    return put('/api/upload', file, { 'X-Upload-Meta': encodeURIComponent(JSON.stringify(metaFor(item))) }, (n) => {
      item.sent = n;
      progress(item, '', pctOf(item));
    });
  });
}

async function uploadLarge(item, file, restarted = false) {
  const meta = metaFor(item);
  if (!item.multipart) {
    setNote(item, 'Starting…', 0);
    const start = await withRetry(item, () => post('/api/upload/large/start', meta));
    if (start.duplicate) return start;
    item.multipart = { id: start.id, key: start.key, uploadId: start.uploadId, partSize: CFG.partSize, parts: [] };
    persist(item);
  }
  const mp = item.multipart;
  const plan = partPlan(item.size, mp.partSize);
  const doneParts = new Set(mp.parts.map((p) => p.partNumber));
  const sentBefore = () => plan.filter((p) => doneParts.has(p.n)).reduce((n, p) => n + (p.end - p.start), 0);
  try {
    for (const p of plan) {
      if (doneParts.has(p.n)) continue;
      const chunk = file.slice(p.start, p.end);
      const q = new URLSearchParams({ key: mp.key, uploadId: mp.uploadId, part: p.n });
      const base = sentBefore();
      const res = await withRetry(item, () => put(`/api/upload/large/part?${q}`, chunk, {}, (b) => {
        item.sent = base + b;
        progress(item, `Piece ${p.n} of ${plan.length}`, pctOf(item));
      }));
      mp.parts.push(res);
      doneParts.add(p.n);
      item.sent = sentBefore();
      persist(item); // a refresh now carries on from the next piece
    }
    setNote(item, 'Finishing…', 100);
    return await withRetry(item, () => post('/api/upload/large/complete', {
      id: mp.id, key: mp.key, uploadId: mp.uploadId, parts: mp.parts, meta,
    }));
  } catch (err) {
    // The storage side forgot this upload (e.g. left unfinished for over a week): start it over once.
    if (err.status === 410 && !restarted) {
      item.multipart = null; item.sent = 0; persist(item);
      return uploadLarge(item, file, true);
    }
    throw err;
  }
}

function httpError(status, data) {
  return Object.assign(new Error(data?.error || `error ${status}`), { status });
}
const networkError = (msg = 'connection problem') => Object.assign(new Error(msg), { network: true });

async function post(url, body) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw networkError(); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = '/login'; throw Object.assign(new Error('logged out'), { fatal: true }); }
  if (!res.ok) throw httpError(res.status, data);
  return data;
}

/** PUT with upload progress (fetch can't report it). Gives up if nothing moves for three minutes. */
function put(url, body, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stall;
    const watch = () => { clearTimeout(stall); stall = setTimeout(() => xhr.abort(), STALL_MS); };
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers || {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { watch(); if (e.lengthComputable) onProgress?.(e.loaded); };
    xhr.upload.onload = watch; // all sent; now give the site time to answer
    activeXhrs.add(xhr);
    xhr.onloadend = () => activeXhrs.delete(xhr);
    xhr.onload = () => {
      clearTimeout(stall);
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }
      if (xhr.status === 401) { location.href = '/login'; return reject(Object.assign(new Error('logged out'), { fatal: true })); }
      xhr.status < 300 ? resolve(data) : reject(httpError(xhr.status, data));
    };
    xhr.onerror = () => { clearTimeout(stall); reject(networkError()); };
    xhr.onabort = () => reject(networkError('connection stalled'));
    xhr.ontimeout = () => reject(networkError('connection timed out'));
    watch();
    xhr.send(body);
  });
}

// ---- Page hooks ------------------------------------------------------------------------

let pageSetUp = false;
function setupPage() {
  if (pageSetUp) return;
  pageSetUp = true;
  // Leaving the page only needs a warning when a file isn't saved in the browser yet, since the
  // next page (or the next visit) carries on with the saved ones.
  window.addEventListener('beforeunload', (e) => {
    const unsaved = up.items.some((i) => (i.state === 'queued' || i.state === 'working') && !i.stored);
    if (up.running && (unsaved || pendingSaves.size)) e.preventDefault();
  });
  window.addEventListener('online', autoRetry);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (up.running) holdScreenOn();
    autoRetry();
  });
}
export function setUploader(name) { local.set('fp_uploader', name); }
export function getUploader() { return local.get('fp_uploader'); }
export const savedBlob = (id) => saved.getBlob(id);

// Stop the phone's screen from going to sleep mid-upload (which pauses the page).
async function holdScreenOn() {
  try { if (!wakeLock && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* not allowed */ }
}
function releaseScreen() { wakeLock?.release().catch(() => {}); wakeLock = null; }
