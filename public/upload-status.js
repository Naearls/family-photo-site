// A small badge on every page while photos are uploading, so people can look around the site
// after pressing Upload. It carries on with the upload here (see upload-engine.js) and links back
// to the Upload page, or to Review once everything is in.
import { saved, summarize, FINISHED } from './upload-queue.js';
import { startHelper } from './photo-helper.js';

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
