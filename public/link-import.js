// "Or add from a link" on the Upload page: paste an iCloud Shared Album link (or a Drive, Dropbox or
// Mail Drop link to one photo) and the site fetches the photos itself (src/link-import.js), so nobody
// has to save them to their phone and upload them again.
// Pressing Add puts the link in a queue that the server works through (src/link-queue.js): people
// can leave the page or close the browser, and paste more links, which wait their turn.
// Pasting the same album again later brings in only what's new, so a stopped import carries on.
// Opening /upload?link=<link> fills the box and looks it up (the email reply can link there).
import { loadJobs, onJobs, keepGoing, isOpen, mark } from './link-queue.js';

const $ = (id) => document.getElementById(id);

let found = null;    // what /link/look said: { kind, title, total, already, items }
let busy = false;

function init() {
  $('link-form').addEventListener('submit', (e) => { e.preventDefault(); look(); });
  $('link-go').addEventListener('click', add);
  $('link-url').addEventListener('input', () => { if (!busy) { found = null; $('link-actions').hidden = true; $('link-status').hidden = true; } });
  $('link-jobs').addEventListener('click', (e) => {
    const stop = e.target.closest('[data-stop]');
    if (stop) stopJob(stop.dataset.stop, stop);
  });
  const given = new URLSearchParams(location.search).get('link');
  if (given) { $('link-url').value = given; look(); }
  onJobs(showJobs);
  loadJobs().then((jobs) => { if (jobs.some(isOpen)) keepGoing(); }).catch(() => {});
}

function say(text, problem = false) {
  const el = $('link-status');
  el.textContent = text;
  el.classList.toggle('problem', problem);
  el.hidden = !text;
}

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function describe(items) {
  const videos = items.filter((i) => i.video).length;
  const photos = items.length - videos;
  return [photos && plural(photos, 'photo'), videos && plural(videos, 'video')].filter(Boolean).join(' and ');
}

const nameOf = (data) => (data.title && data.kind === 'album' ? `“${data.title}”` : data.kind === 'album' ? 'This album' : `This ${data.title || ''} link`.replace('  ', ' '));

async function look() {
  const url = $('link-url').value.trim();
  if (!url || busy) return;
  $('link-look').disabled = true;
  $('link-actions').hidden = true;
  say('Looking at the link…');
  try {
    const res = await fetch('/api/upload/link/look', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    if (res.status === 401) { location.href = '/login'; return; }
    const data = await res.json().catch(() => ({ error: 'Something went wrong. Please try again.' }));
    if (data.error) { say(data.error, true); return; }
    found = { ...data, url };
    const name = nameOf(data);
    if (!data.items.length) {
      say(data.total ? `${name}: everything in it is already on the site.` : `${name} is empty.`);
      return;
    }
    const already = data.already ? ` ${plural(data.already, 'item')} ${data.already === 1 ? 'is' : 'are'} already on the site and will be skipped.` : '';
    say(data.kind === 'album' ? `${name} has ${describe(data.items)} to add.${already}` : `${name} is ready to add.`);
    $('link-go').textContent = data.items.length === 1 ? 'Add it' : `Add ${data.items.length.toLocaleString()}`;
    $('link-go').hidden = false;
    $('link-actions').hidden = false;
  } catch {
    say('The site couldn’t be reached. Check your connection and try again.', true);
  } finally {
    $('link-look').disabled = false;
  }
}

async function add() {
  if (busy || !found?.items.length) return;
  busy = true;
  $('link-go').disabled = true;
  say('Adding it to the list…');
  try {
    const res = await fetch('/api/upload/link/queue', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: found.url, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        meta: { uploader: $('uploader')?.value.trim() || '', batchId: crypto.randomUUID() } }) });
    if (res.status === 401) { location.href = '/login'; return; }
    const data = await res.json().catch(() => ({ error: 'Something went wrong. Please try again.' }));
    if (data.error) { say(data.error, true); return; }
    if (data.nothing) { say(`${nameOf(data)}: everything in it is already on the site.`); return; }
    mark();
    say(data.already
      ? 'That link is already on its way in (see below).'
      : 'On its way. You can leave this page or close it: the photos keep coming in, and they’ll be waiting on the Review screen. Paste another link to add more.');
    $('link-url').value = '';
    found = null;
    $('link-actions').hidden = true;
    await loadJobs().catch(() => {});
    keepGoing();
  } catch {
    say('The site couldn’t be reached. Check your connection and try again.', true);
  } finally {
    busy = false;
    $('link-go').disabled = false;
  }
}

async function stopJob(id, btn) {
  btn.disabled = true;
  try {
    await fetch('/api/upload/link/stop', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    await loadJobs();
  } catch {
    btn.disabled = false;
  }
}

function showJobs(jobs) {
  const box = $('link-jobs');
  box.replaceChildren();
  box.hidden = !jobs.length;
  if (!jobs.length) return;
  const head = document.createElement('p');
  head.className = 'link-jobs-head';
  head.textContent = jobs.some(isOpen) ? 'Coming in from links (you can leave this page)' : 'Added from links';
  box.append(head);
  // The one being worked on at the top, then the ones waiting their turn, then finished ones (newest first).
  const ordered = [...jobs.filter(isOpen).reverse(), ...jobs.filter((j) => !isOpen(j))];
  let firstOpen = true;
  for (const job of ordered) {
    const row = document.createElement('div');
    row.className = 'link-job';
    row.dataset.status = job.status;
    const title = document.createElement('strong');
    title.textContent = job.title && job.kind === 'album' ? job.title : job.kind === 'album' ? 'Shared album' : `${job.title || 'Link'} photo`;
    const done = job.added + job.dup + job.failed;
    const line = document.createElement('span');
    line.className = 'muted';
    const parts = [];
    if (isOpen(job)) {
      parts.push(firstOpen ? `${done.toLocaleString()} of ${job.total.toLocaleString()} in` : `Waiting its turn · ${plural(job.total, 'item')}`);
      firstOpen = false;
    } else {
      if (job.added) parts.push(`Added ${plural(job.added, 'item')}`);
      if (job.dup) parts.push(`${job.dup.toLocaleString()} already on the site`);
      if (job.failed) parts.push(`${job.failed.toLocaleString()} didn’t come through`);
      if (job.status === 'stopped') parts.push(job.left ? `stopped with ${job.left.toLocaleString()} left` : 'stopped');
      if (job.failed || job.left) parts.push('paste the link again to get the rest');
    }
    if (job.by) parts.push(`by ${job.by}`);
    line.textContent = parts.join(' · ');
    row.append(title, line);
    if (isOpen(job)) {
      const bar = document.createElement('progress');
      bar.max = job.total || 1;
      bar.value = done;
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'link';
      stop.dataset.stop = job.id;
      stop.textContent = 'Stop';
      row.append(bar, stop);
    } else if (job.added) {
      const a = document.createElement('a');
      a.href = `/review?batch=${encodeURIComponent(job.batchId)}`;
      a.textContent = 'Add names and captions';
      row.append(a);
    }
    box.append(row);
  }
}

init();
