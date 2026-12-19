// A small badge on every page while photos are uploading, so people can look around the site
// after pressing Upload. It carries on with the upload here (see upload-engine.js) and links back
// to the Upload page, or to Review once everything is in.
import { saved, summarize, FINISHED } from './upload-queue.js';
import { startHelper } from './photo-helper.js';
import { marked, mark, loadJobs, onJobs, keepGoing, isOpen } from './link-queue.js';

// New photos get their faces found and iPhone copies made in the background, on any page (photo-helper.js).
startHelper();

async function start() {
  // Cheap check first: only load the uploader when something is actually waiting to go up.
  const recs = await saved.loadItems();
  if (!recs.some((r) => r.wanted && !FINISHED.has(r.state))) return;
  const engine = await import('./upload-engine.js');
  await engine.load();
  const { up, events } = engine;

  const badge = document.createElement('a');
  badge.className = 'upload-badge';
  badge.setAttribute('role', 'status');
  document.body.append(badge);

  const show = () => {
    const c = summarize(up.items);
    const left = c.queued + c.working;
    let text, href = '/upload';
    if (up.waitingForOtherTab) text = 'Photos are uploading in another tab';
    else if (up.copying) text = `Uploading · almost done`;
    else if (up.running && left) text = `Uploading ${Math.min(c.finished + c.failed + 1, c.inRun)} of ${c.inRun} · ${c.percent}%`;
    else if (c.failed || c.needsFile) text = `${c.failed + c.needsFile} didn’t upload · tap to see`;
    else if (c.done && !left) { text = `✓ ${c.done} added · tap to add names`; href = `/review?batch=${encodeURIComponent(up.batchId)}`; }
    else if (c.ready) text = `${c.ready} waiting to upload · tap to see`;
    else { badge.hidden = true; return; }
    badge.hidden = false;
    badge.textContent = text;
    badge.href = href;
    badge.dataset.done = String(href !== '/upload');
  };
  events.addEventListener('change', show);
  events.addEventListener('finished', show);
  show();
  engine.resumeWanted();
}

start().catch((err) => console.warn('Upload badge failed', err));

// Links queued on the Upload page come in on the server; this browser queued one, so show how far
// they've got and lend a hand while a page is open (link-queue.js). The Upload page shows its own list.
const DONE_SHOW_MS = 60000;
const DONE_KEY = 'fp_link_done_at';
let doneTimer = null;
/** When this browser first showed "✓ added from links" (kept so a page change doesn't restart the minute). */
function doneShownAt() {
  try {
    const at = Number(localStorage.getItem(DONE_KEY));
    if (at) return at;
    localStorage.setItem(DONE_KEY, String(Date.now()));
  } catch { /* private mode */ }
  return Date.now();
}
function finishDone() {
  mark(false);
  try { localStorage.removeItem(DONE_KEY); } catch { /* private mode */ }
}

async function links() {
  if (!marked() || location.pathname === '/upload') return;
  const since = (() => { try { return Number(localStorage.getItem('fp_link_jobs')) || 0; } catch { return 0; } })();
  const jobs = await loadJobs();
  const mine = (list) => list.filter((j) => Date.parse(j.createdAt) >= since - 60000);
  if (!mine(jobs).length) { mark(false); return; }
  const badge = document.createElement('a');
  badge.className = 'upload-badge link-badge';
  badge.setAttribute('role', 'status');
  badge.addEventListener('click', () => { if (badge.dataset.done === 'true') finishDone(); });
  document.body.append(badge);
  onJobs((all) => {
    const list = mine(all);
    const open = list.filter(isOpen);
    if (open.length) {
      const left = open.reduce((n, j) => n + j.left, 0);
      badge.textContent = `Adding from ${open.length === 1 ? 'a link' : `${open.length} links`} · ${left.toLocaleString()} left`;
      badge.href = '/upload';
      badge.dataset.done = 'false';
      badge.hidden = false;
      clearTimeout(doneTimer);
      try { localStorage.removeItem(DONE_KEY); } catch { /* private mode */ } // its minute starts once they're in
      return;
    }
    const added = list.reduce((n, j) => n + j.added, 0);
    if (!added) { badge.hidden = true; mark(false); return; }
    // "Added" shows for about a minute (counted across pages), then goes for good so it isn't in the way.
    const firstShown = doneShownAt();
    const leftMs = DONE_SHOW_MS - (Date.now() - firstShown);
    if (leftMs <= 0) { badge.hidden = true; finishDone(); return; }
    clearTimeout(doneTimer);
    doneTimer = setTimeout(() => { badge.hidden = true; finishDone(); }, leftMs);
    const finished = list.filter((j) => j.added);
    badge.textContent = `✓ ${added.toLocaleString()} added from ${finished.length === 1 ? 'a link' : 'links'} · tap to add names`;
    badge.href = finished.length === 1 ? `/review?batch=${encodeURIComponent(finished[0].batchId)}&pending=1${finished[0].kind === 'album' && finished[0].title ? `&name=${encodeURIComponent(finished[0].title)}` : ''}` : '/review';
    badge.dataset.done = 'true';
    badge.hidden = false;
  });
  if (jobs.some(isOpen)) keepGoing();
}

links().catch((err) => console.warn('Link badge failed', err));
