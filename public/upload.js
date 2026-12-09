// Upload page: pick many photos/videos and upload them. When they're in, it opens the Review screen
// for just those photos, where people, captions, tags and dates are added.
// The uploading itself lives in upload-engine.js, so after pressing Upload people can add more,
// or go and look around the site while the photos keep going up (upload-status.js shows how far).
import { summarize, summaryText, FINISHED } from './upload-queue.js';
import { showThumb } from './upload-thumbs.js';
import * as engine from './upload-engine.js';
import { startHelper } from './photo-helper.js';
import { openShareUpload } from './share-upload.js';

const { up, events } = engine;
const $ = (id) => document.getElementById(id);
const rows = new Map(); // item id -> row element

async function init() {
  $('uploader').value = engine.getUploader();
  $('uploader').addEventListener('change', () => engine.setUploader($('uploader').value.trim()));
  const res = await fetch('/api/filters', { credentials: 'same-origin' });
  if (res.status === 401) { location.href = '/login'; return; }
  // Signed in as the admin: the name is filled in. Family members still type theirs.
  const me = await fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({}));
  if (me.role === 'admin' && me.adminName && !$('uploader').value.trim()) $('uploader').value = me.adminName;

  await engine.load();
  startHelper(); // photos already in get their faces found and iPhone copies made meanwhile (photo-helper.js)
  events.addEventListener('item', (e) => showState(e.detail));
  events.addEventListener('change', () => { syncRows(); refresh(); });
  events.addEventListener('finished', onFinished);
  syncRows();
  showResume();

  $('choose').addEventListener('click', () => $('files').click());
  $('share-only').addEventListener('click', openShareUpload);
  $('files').addEventListener('change', () => { addFiles($('files').files); $('files').value = ''; });
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('files').click(); } });

  $('start').addEventListener('click', () => start((i) => i.state === 'ready'));
  $('retry-failed').addEventListener('click', () => start((i) => i.state === 'failed'));
  $('save-later').addEventListener('click', saveForLater);
  $('resume-go').addEventListener('click', () => start((i) => i.state === 'ready' || i.state === 'failed'));
  $('resume-clear').addEventListener('click', clearAll);
  $('clear').addEventListener('click', clearAll);
  refresh();

  // Uploads someone started (here or on another page) that were interrupted carry on by themselves.
  engine.resumeWanted();
}

function start(pick) {
  $('resume').hidden = true;
  $('done').hidden = true;
  engine.setUploader($('uploader').value.trim());
  engine.queue(pick);
}

// ---- Rows ------------------------------------------------------------------------

/** Adds rows for new files and removes rows for files no longer in the list. */
function syncRows() {
  const ids = new Set(up.items.map((i) => i.id));
  for (const [id, el] of rows) if (!ids.has(id)) { el.remove(); rows.delete(id); }
  for (const item of up.items) {
    if (rows.has(item.id)) continue;
    const el = makeRow(item);
    rows.set(item.id, el);
    $('list').append(el);
    showState(item);
  }
}

function makeRow(item) {
  const el = $('item-tpl').content.firstElementChild.cloneNode(true);
  el.querySelector('.up-name').textContent = `${item.name} · ${formatSize(item.size)}`;
  el.querySelector('.up-remove').addEventListener('click', () => engine.remove(item));
  el.querySelector('.up-retry').addEventListener('click', () => start((i) => i === item));
  el.querySelector('.up-rechoose').addEventListener('click', () => $('files').click());
  const box = el.querySelector('.up-thumb');
  if (item.file || item.stored) preview(item, box);
  else box.textContent = FINISHED.has(item.state) ? '✓' : '📁';
  return el;
}

/** A small preview, made when the row is on screen (see upload-thumbs.js for why). */
function preview(item, box = rows.get(item.id)?.querySelector('.up-thumb')) {
  if (!box) return;
  if (item.type === 'application/pdf' || /\.pdf$/i.test(item.name)) { box.textContent = '📄'; return; }
  const video = (item.type || '').startsWith('video/') || /\.(mov|mp4|m4v|3gp)$/i.test(item.name);
  showThumb(box, () => item.file || engine.savedBlob(item.id), video);
}

function addFiles(fileList) {
  const { matched } = engine.addFiles(fileList);
  for (const item of matched) { preview(item); showState(item); }
  if (matched.length && !up.items.some((i) => i.state === 'needs-file')) $('resume').hidden = true;
  $('done').hidden = true;
}

function formatSize(n) {
  return n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`;
}

async function clearAll() {
  if (up.running) return;
  if (engine.unfinished().length && !confirm('Remove everything from the list? Files that already finished stay on the site.')) return;
  await engine.clearAll();
  $('resume').hidden = true; $('done').hidden = true;
  refresh();
}

// ---- Saved for later -------------------------------------------------------------

/** Coming back to unfinished files that were paused, or that need choosing again. */
function showResume() {
  if (!up.items.length) return;
  const left = engine.unfinished();
  if (!left.length) { $('done').hidden = false; return; }
  if (left.some((i) => i.wanted && i.state === 'ready')) return; // carrying on by itself
  const finished = up.items.length - left.length;
  const needs = up.items.filter((i) => i.state === 'needs-file').length;
  $('resume-text').textContent = `Picking up where you left off: ${finished} of ${up.items.length} finished, ${left.length} still to go.`
    + (needs ? ` ${needs} big file${needs === 1 ? '' : 's'} need choosing again (use “Choose files” and pick ${needs === 1 ? 'it' : 'them'}).` : '');
  $('resume').hidden = false;
}

/** "Save for later": stop uploading, make sure every file is copied onto the phone, and say so. */
async function saveForLater() {
  $('save-later').disabled = true;
  $('save-later').textContent = 'Saving…';
  await engine.pause();
  $('save-later').disabled = false;
  showSavedBanner();
  refresh();
  $('resume').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Tells the person what is waiting on this phone and how to send it later. */
function showSavedBanner(reason = '') {
  const waiting = up.items.filter((i) => i.state === 'ready' || i.state === 'failed');
  const notKept = up.items.filter((i) => i.state === 'needs-file' || ((i.state === 'ready' || i.state === 'failed') && !i.stored));
  if (!waiting.length && !notKept.length) { $('resume').hidden = true; return; }
  const n = waiting.length;
  let text = `${reason}${n} file${n === 1 ? ' is' : 's are'} saved on this phone for later. `
    + 'When you have a better signal (Wi‑Fi is best), open this page again and press “Continue uploading”. It’s fine to close the page until then.';
  if (notKept.length) {
    text += ` ${notKept.length} very big file${notKept.length === 1 ? '' : 's'} couldn’t be saved on the phone; you’ll need to choose ${notKept.length === 1 ? 'it' : 'them'} again later.`;
  }
  $('resume-text').textContent = text;
  $('resume').hidden = false;
}

function onFinished(e) {
  refresh();
  if (e.detail.paused) return;
  const failed = up.items.filter((i) => i.state === 'failed').length;
  if (failed) showSavedBanner('The connection kept dropping. ');
  if (up.items.length && up.items.every((i) => FINISHED.has(i.state))) {
    // New photos went in: go straight to Review to say who is in them and add captions and tags.
    if (up.items.some((i) => i.state === 'done')) {
      $('done-review').hidden = false;
      setTimeout(() => { location.href = reviewUrl(); }, 1500);
    } else {
      $('done').hidden = false;
    }
  }
}

// ---- What the person sees ---------------------------------------------------------

const PILL = {
  ready: 'Not started', queued: 'Waiting', working: 'Uploading', done: 'Added ✓', dup: 'Already on the site',
  failed: 'Didn’t upload', 'needs-file': 'Choose it again',
};
function pillText(item) {
  if (item.state === 'working' && item.pct != null) return `Uploading ${Math.floor(item.pct)}%`;
  if (item.stored && item.state === 'ready') return 'Saved on phone';
  if (item.stored && item.state === 'failed') return 'Saved for later';
  return PILL[item.state];
}

/** Updates one file's label, bar and buttons from its state, note and progress. */
function showState(item) {
  const el = rows.get(item.id);
  if (!el) return;
  const pill = el.querySelector('.up-pill');
  pill.dataset.state = item.state;
  pill.textContent = pillText(item);
  el.querySelector('.up-status').textContent = item.note || '';
  const bar = el.querySelector('progress');
  bar.hidden = item.pct == null;
  if (item.pct != null) bar.value = item.pct;
  el.querySelector('.up-retry').hidden = item.state !== 'failed';
  el.querySelector('.up-rechoose').hidden = item.state !== 'needs-file';
  el.querySelector('.up-remove').hidden = item.state === 'working';
  el.classList.toggle('is-finished', FINISHED.has(item.state));
}

function refresh() {
  const c = summarize(up.items);
  const running = up.running;
  $('actions').hidden = up.items.length === 0;
  // While uploading, newly chosen files join in by themselves, so there's no button to press.
  $('start').hidden = running || c.ready === 0;
  $('start').textContent = `Upload ${c.ready} file${c.ready === 1 ? '' : 's'}`;
  $('retry-failed').hidden = running || c.failed === 0;
  $('retry-failed').textContent = c.failed === 1 ? 'Try the saved one again' : `Try the ${c.failed} saved ones again`;
  const unsent = c.ready + c.failed + c.queued + c.working;
  $('save-later').hidden = unsent === 0 || (!running && !$('resume').hidden);
  if (!$('save-later').disabled) $('save-later').textContent = running ? 'Pause and save for later' : 'Save for later';
  $('clear').hidden = running || up.items.length === 0;
  $('keep-open').hidden = !running;
  $('choose').textContent = running ? 'Add more' : 'Choose files';

  const bar = $('overall-bar');
  bar.hidden = c.inRun === 0;
  bar.value = c.percent;
  if (up.waitingForOtherTab) {
    $('overall-text').textContent = 'Another tab or window is uploading. These will go next.';
  } else if (up.copying) {
    $('overall-text').textContent = `Almost done: getting photo ${up.copying.n} of ${up.copying.of} ready for every browser`;
  } else if (running) {
    const now = c.finished + c.failed + 1;
    $('overall-text').textContent = `Uploading ${Math.min(now, c.inRun)} of ${c.inRun} · ${c.percent}%`;
  } else if (c.inRun && c.finished === c.inRun && !c.ready && !c.needsFile) {
    $('overall-text').textContent = 'All finished ✓';
  } else if (c.failed) {
    $('overall-text').textContent = `${c.failed} couldn’t get through and ${c.failed === 1 ? 'is' : 'are'} saved for later.`;
  } else {
    $('overall-text').textContent = `${up.items.length} file${up.items.length === 1 ? '' : 's'} chosen`;
  }
  $('summary').textContent = summaryText(c);
  // Some made it but not all (or the person paused): they can still go and tag the ones that are in.
  $('to-review').href = reviewUrl();
  $('to-review').hidden = running || !up.items.some((i) => i.state === 'done');
}

/** The Review screen, showing just the photos from this upload. */
const reviewUrl = () => `/review?batch=${encodeURIComponent(up.batchId)}`;

init();
