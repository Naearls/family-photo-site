// "Or add from a link" on the Upload page: paste an iCloud Shared Album, Google Photos album, Drive,
// Dropbox, OneDrive or WeTransfer link (or a Mail Drop link to one file) and the site fetches the photos itself (src/link-import.js), so nobody
// has to save them to their phone and upload them again.
// Pressing Add puts the link in a queue that the server works through (src/link-queue.js): people
// can leave the page or close the browser, and paste more links, which wait their turn.
// Links come in one at a time, in line. Pause lets the next one start (Resume puts it back just
// behind the one coming in); Cancel asks first, and can also delete what already came in, for good.
// Pasting the same album again later brings in only what's new, so a cancelled import carries on.
// Each link in the list has a note box ("Lake trip"), usable while it comes in or after. It saves by
// itself, and the list redrawing every few seconds leaves the box being typed in alone.
// Opening /upload?link=<link> fills the box and looks it up (the email reply can link there).
import { loadJobs, onJobs, keepGoing, isOpen, mark } from './link-queue.js';
import { closeOnBackdrop } from './dialog-close.js';

const $ = (id) => document.getElementById(id);

let found = null;    // what /link/look said: { kind, title, total, already, items }
let busy = false;

function init() {
  $('link-form').addEventListener('submit', (e) => { e.preventDefault(); look(); });
  $('link-go').addEventListener('click', add);
  $('link-url').addEventListener('input', () => { if (!busy) { found = null; $('link-actions').hidden = true; $('link-status').hidden = true; } });
  $('link-jobs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'cancel') askCancel(btn.dataset.id);
    else act(btn.dataset.act, btn.dataset.id, btn);
  });
  closeOnBackdrop($('link-cancel'));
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

let shown = [];

/** Pause or Resume (and Cancel, from its window). */
async function act(what, id, btn, extra = {}) {
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`/api/upload/link/${what}`, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...extra }) });
    if (res.status === 401) { location.href = '/login'; return null; }
    const data = await res.json().catch(() => ({}));
    const jobs = await loadJobs();
    if (jobs.some(isOpen)) keepGoing();
    return data;
  } catch {
    if (btn) btn.disabled = false;
    return null;
  }
}

/** Are you sure? With "also remove the items already added from this link". */
function askCancel(id) {
  const job = shown.find((j) => j.id === id);
  if (!job) return;
  const d = $('link-cancel');
  $('link-cancel-title').textContent = `Cancel “${titleOf(job)}”?`;
  $('link-cancel-left').textContent = job.left
    ? `${job.left === 1 ? 'The 1 item' : `The ${job.left.toLocaleString()} items`} that haven’t come in yet won’t be brought in. To get ${job.left === 1 ? 'it' : 'them'} later, paste the link again.`
    : 'Nothing else will be brought in from it.';
  const box = $('link-cancel-remove');
  box.checked = false;
  $('link-cancel-remove-row').hidden = !job.added;
  $('link-cancel-remove-text').textContent = job.added === 1
    ? 'Also delete the 1 item already added from this link'
    : `Also delete the ${job.added.toLocaleString()} items already added from this link`;
  const go = $('link-cancel-go');
  const label = () => { go.textContent = box.checked ? `Cancel and delete ${plural(job.added, 'item')}` : 'Cancel this link'; };
  box.onchange = label;
  label();
  d.returnValue = '';
  d.onclose = async () => {
    if (d.returnValue !== 'cancel') return;
    const remove = box.checked && !!job.added;
    const r = await act('cancel', id, null, { remove });
    if (r?.error) say(r.error, true);
    else if (remove && r) say(r.removed ? `Cancelled. ${plural(r.removed, 'item')} from it deleted.` : 'Cancelled.');
  };
  d.showModal();
}

const titleOf = (job) => (job.title && job.kind === 'album' ? job.title : job.kind === 'album' ? 'Shared album' : `${job.title || 'Link'} photo`);

function button(act, id, text, extraClass = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `link ${extraClass}`.trim();
  b.dataset.act = act;
  b.dataset.id = id;
  b.textContent = text;
  return b;
}

/** Why a link isn't finished: its last items stopped part way, so the next link started. */
function heldNote(job) {
  const note = document.createElement('p');
  note.className = 'link-held';
  const n = job.held.count;
  const at = new Date(job.held.retryAt);
  const soon = at.getTime() - Date.now() < 60000;
  const when = soon ? 'in a moment' : `at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  note.append(`⚠️ ${n === 1 ? '1 item' : `${n} items`} stopped part way (usually a big video), so the next link started. `
    + `${n === 1 ? 'It' : 'They'}’ll be tried again ${when}, before the next link carries on. `,
  button('retry', job.id, 'Try again now'));
  return note;
}

/** A finished link whose photos have all been reviewed (or that brought nothing new) drops off the list. */
const settled = (job) => !isOpen(job) && job.status !== 'paused' && !job.removed && !(job.toReview > 0);

// The note box of each link (by job id), kept between redraws so typing isn't interrupted.
const rows = new Map(); // id -> { row, note }

/** A link's note box. It saves a moment after typing stops, and when leaving the box or pressing Enter. */
function noteBox(id) {
  const el = document.createElement('div');
  el.className = 'link-note';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 200;
  input.placeholder = 'Add a note…';
  input.autocomplete = 'off';
  input.enterKeyHint = 'done';
  const said = document.createElement('span');
  said.className = 'link-note-said';
  said.setAttribute('role', 'status');
  said.hidden = true;
  el.append(input, said);

  let saved = '', savedAt = 0, saving = false, timer = null;
  const tell = (text, problem = false) => {
    said.textContent = text;
    said.classList.toggle('problem', problem);
    said.hidden = !text;
  };
  const value = () => input.value.trim();
  async function save() {
    if (saving || value() === saved) return;
    clearTimeout(timer);
    saving = true;
    try {
      // One save at a time, so an older one can't land after a newer one.
      while (value() !== saved) {
        const note = value();
        const res = await fetch('/api/upload/link/note', { method: 'POST', credentials: 'same-origin', keepalive: true,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, note }) });
        if (res.status === 401) { location.href = '/login'; return; }
        if (!res.ok) throw new Error(`status ${res.status}`);
        saved = note;
        savedAt = Date.now();
      }
      tell('Saved');
      timer = setTimeout(() => tell(''), 2500);
    } catch {
      tell('Not saved yet. Trying again soon.', true);
      timer = setTimeout(save, 5000);
    } finally {
      saving = false;
    }
  }
  input.addEventListener('input', () => {
    tell('');
    clearTimeout(timer);
    timer = setTimeout(save, 1000);
    const link = el.parentElement?.querySelector('a[data-review]');
    if (link) link.href = reviewLink(shown.find((j) => j.id === id), value());
  });
  input.addEventListener('blur', save);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  return {
    el, input, value,
    /** What the site has, unless something typed here is still to be saved. */
    update(job) {
      input.setAttribute('aria-label', `Note for ${titleOf(job)}`);
      const site = job.note || '';
      if (saving || value() !== saved || document.activeElement === input) return;
      if (Date.now() - savedAt < 5000) return; // this look at the list may be from just before the save
      saved = site;
      input.value = site;
    },
  };
}

function reviewLink(job, note) {
  const q = new URLSearchParams({ batch: job.batchId, pending: '1' });
  if (job.kind === 'album' && job.title) q.set('name', titleOf(job));
  if (note) q.set('note', note);
  return `/review?${q}`;
}

/**
 * Makes `parent`'s children exactly `children`, in that order, never moving the one holding the cursor:
 * moving it would drop the cursor (and close a phone's keyboard), so the others are placed around it.
 */
function putInOrder(parent, children) {
  const active = parent.ownerDocument.activeElement;
  const keep = children.find((c) => c.parentNode === parent && c.contains(active)) || null;
  for (const old of [...parent.childNodes]) if (!children.includes(old)) old.remove();
  let before = !!keep;
  for (const c of children) {
    if (c === keep) before = false;
    else if (before) parent.insertBefore(c, keep);
    else parent.append(c);
  }
}

function showJobs(all) {
  const typing = (j) => { const r = rows.get(j.id); return !!r && r.note.input === document.activeElement; };
  const jobs = all.filter((j) => !settled(j) || typing(j));
  shown = jobs;
  const box = $('link-jobs');
  for (const id of [...rows.keys()]) if (!jobs.some((j) => j.id === id)) rows.delete(id);
  box.hidden = !jobs.length;
  if (!jobs.length) { box.replaceChildren(); return; }
  const head = document.createElement('p');
  head.className = 'link-jobs-head';
  head.textContent = jobs.some((j) => isOpen(j) || j.status === 'paused') ? 'Coming in from links (you can leave this page)' : 'Added from links';
  const list = [head];
  // The server sends them in order: the one coming in, the rest in line, paused ones, then finished ones (newest first).
  for (const job of jobs) {
    if (!rows.has(job.id)) {
      const el = document.createElement('div');
      el.className = 'link-job';
      rows.set(job.id, { row: el, note: noteBox(job.id) });
    }
    const { row, note } = rows.get(job.id);
    row.dataset.status = job.status;
    const title = document.createElement('strong');
    title.textContent = titleOf(job);
    const done = job.added + job.dup + job.failed;
    const line = document.createElement('span');
    line.className = 'muted';
    const parts = [];
    const soFar = `${done.toLocaleString()} of ${job.total.toLocaleString()} in`;
    if (isOpen(job)) {
      if (job.place === 1 || !job.place || job.status === 'running') parts.push(job.status === 'running' || done ? soFar : `Starting · ${plural(job.total, 'item')}`);
      else parts.push(`${job.place === 2 ? 'Next in line' : 'Waiting its turn'} · ${done ? soFar : plural(job.total, 'item')}`);
    } else if (job.status === 'paused') {
      parts.push(`Paused · ${soFar}`);
    } else if (job.status === 'stopped' && job.removed) {
      parts.push(job.added ? `Cancelled · the ${plural(job.added, 'item')} it added were deleted` : 'Cancelled');
    } else {
      if (job.added) parts.push(`Added ${plural(job.added, 'item')}`);
      if (job.dup) parts.push(`${job.dup.toLocaleString()} already on the site`);
      if (job.failed) parts.push(`${job.failed.toLocaleString()} didn’t come through`);
      if (job.status === 'stopped') parts.push(job.left ? `cancelled with ${job.left.toLocaleString()} left` : 'cancelled');
      if (job.failed || job.left) parts.push('paste the link again to get the rest');
    }
    if (job.by) parts.push(`by ${job.by}`);
    line.textContent = parts.join(' · ');
    note.update(job);
    const cells = [title, line];
    if (!job.removed) cells.push(note.el);
    if (isOpen(job) || job.status === 'paused') {
      const bar = document.createElement('progress');
      bar.max = job.total || 1;
      bar.value = done;
      const acts = document.createElement('span');
      acts.className = 'link-acts';
      acts.append(job.status === 'paused' ? button('resume', job.id, 'Resume') : button('pause', job.id, 'Pause'),
        button('cancel', job.id, 'Cancel', 'danger'));
      cells.push(bar, acts);
      if (job.held) cells.push(heldNote(job));
    } else if (job.added && !job.removed && job.toReview !== 0) {
      // Only while some of its photos are still waiting in Review, and then only those.
      const a = document.createElement('a');
      a.dataset.review = '';
      a.href = reviewLink(job, note.value());
      a.textContent = job.toReview ? `Add names and captions (${job.toReview.toLocaleString()} left)` : 'Add names and captions';
      cells.push(a);
    }
    putInOrder(row, cells);
    list.push(row);
  }
  putInOrder(box, list);
}

init();
