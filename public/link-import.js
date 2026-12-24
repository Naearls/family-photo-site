// "Or add from a link" on the Upload page: paste an iCloud Shared Album, Google Photos album, Drive,
// Dropbox, OneDrive or WeTransfer link (or a Mail Drop link to one file) and the site fetches the photos itself (src/link-import.js), so nobody
// has to save them to their phone and upload them again.
// Pressing Get photos (with a note, if they like) puts the link in the list below and empties the box at
// once, so the next link can be pasted while the site is still reading this one ("Looking at the link").
// The link then goes in a queue that the server works through (src/link-queue.js): people can leave
// the page or close the browser, and more links wait their turn.
// Links come in one at a time, in line. Pause lets the next one start (Resume puts it back just
// behind the one coming in); Cancel asks first, and can also delete what already came in, for good.
// Pasting the same album again later brings in only what's new, so a cancelled import carries on.
// Albums and folders can list only some photos at first, so the server looks at those links again once
// they're in, then every few minutes while more turn up, and adds them; each row says when it looks next, with "Check now".
// Each link in the list has a note box ("Lake trip"), usable while it comes in or after. It saves by
// itself, and the list redrawing every few seconds leaves the box being typed in alone.
// Opening /upload?link=<link> fills the box (the email reply can link there).
import { loadJobs, onJobs, keepGoing, isOpen, mark } from './link-queue.js';
import { closeOnBackdrop } from './dialog-close.js';

const $ = (id) => document.getElementById(id);

function init() {
  $('link-form').addEventListener('submit', (e) => { e.preventDefault(); add(); });
  $('link-url').addEventListener('input', () => say(''));
  $('link-jobs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'again') read(looking.get(btn.dataset.id));
    else if (btn.dataset.act === 'dismiss') { looking.delete(btn.dataset.id); showJobs(latest); }
    else if (btn.dataset.act === 'cancel') askCancel(btn.dataset.id);
    else if (btn.dataset.act === 'check') checkAgain(btn.dataset.id, btn);
    else act(btn.dataset.act, btn.dataset.id, btn);
  });
  closeOnBackdrop($('link-cancel'));
  const given = new URLSearchParams(location.search).get('link');
  if (given) { $('link-url').value = given; $('link-note').focus(); }
  onJobs(showJobs);
  // While the site is checking links for late photos, see now and then whether any turned up.
  setInterval(() => {
    if (document.hidden || !latest.some((j) => j.recheckAt)) return;
    loadJobs().then((jobs) => { if (jobs.some(isOpen)) keepGoing(); }).catch(() => {});
  }, 60000);
  loadJobs().then((jobs) => { if (jobs.some(isOpen)) keepGoing(); }).catch(() => {});
}

function say(text, problem = false) {
  const el = $('link-status');
  el.textContent = text;
  el.classList.toggle('problem', problem);
  el.hidden = !text;
}

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

const nameOf = (data) => (data.title && data.kind === 'album' ? `“${data.title}”` : data.kind === 'album' ? 'This album' : `This ${data.title || ''} link`.replace('  ', ' '));

// Links the site is still reading, or couldn't (key -> { key, url, uploader, state, text }), shown in the
// list above the queued ones. The key becomes the job's id in `rows` once the link is queued.
const looking = new Map();

function add() {
  const url = $('link-url').value.trim();
  if (!url) return;
  const note = $('link-note').value.trim();
  if ([...looking.values()].some((l) => l.url === url && l.state === 'reading')) { say('That link is already in the list below.'); return; }
  for (const l of looking.values()) if (l.url === url) looking.delete(l.key); // tried before without luck: this replaces it
  const link = { key: crypto.randomUUID(), url, uploader: $('uploader')?.value.trim() || '' };
  looking.set(link.key, link);
  rowFor(link.key).note.start(note);
  $('link-url').value = '';
  $('link-note').value = '';
  $('link-url').focus();
  say('');
  read(link);
}

/** Has the site read a link and queue it. Meanwhile its row says so, and its note can be typed. */
async function read(link) {
  if (!link || link.state === 'reading') return;
  link.state = 'reading';
  showJobs(latest);
  const failed = (text) => { link.state = 'failed'; link.text = text; showJobs(latest); };
  const { note } = rowFor(link.key);
  const sent = note.value();
  let data;
  try {
    const res = await fetch('/api/upload/link/queue', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link.url, note: sent, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        meta: { uploader: link.uploader, batchId: crypto.randomUUID() } }) });
    if (res.status === 401) { location.href = '/login'; return; }
    data = await res.json().catch(() => ({ error: 'Something went wrong. Please try again.' }));
  } catch {
    failed('The site couldn’t be reached. Check your connection and try again.');
    return;
  }
  if (data.error) { failed(data.error); return; }
  if (data.again) {
    // The site was already checking this link for late photos: that group carries on.
    looking.delete(link.key);
    say(data.found ? `Found ${plural(data.found, 'more item')} on that link. ${data.found === 1 ? 'It’s' : 'They’re'} joining the group below.` : `Nothing new on that link yet.${data.job.recheckAt ? ` The site looks again at ${clock(data.job.recheckAt)}.` : ''}`);
    if (data.found) mark();
    if (note.value()) rowFor(data.job.id).note.fill(note.value());
    showJobs(latest);
    if ((await loadJobs().catch(() => [])).some(isOpen)) keepGoing();
    return;
  }
  if (data.nothing && !data.job) {
    link.state = 'nothing';
    link.text = data.total ? `${nameOf(data)}: everything in it is already on the site.` : `${nameOf(data)} is empty.`;
    showJobs(latest);
    return;
  }
  if (!data.nothing) mark();
  looking.delete(link.key);
  const { id } = data.job;
  if (!data.already) {
    // The same row (and note box, perhaps being typed in) carries on as the queued link's, in place of
    // one the list may have just made for it.
    rows.set(id, rows.get(link.key));
    rows.delete(link.key);
    note.queued(id, sent);
  } else {
    say('That link is already on its way in (see below).');
    if (note.value()) rowFor(id).note.fill(note.value());
  }
  if (!latest.some((j) => j.id === id)) latest = [...latest, data.job];
  showJobs(latest);
  await loadJobs().catch(() => {});
  keepGoing();
}

let latest = []; // the queued links, as last seen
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

/** "Check now" on an album or folder link: are there more photos on it than before? */
async function checkAgain(id, btn) {
  btn.textContent = 'Checking…';
  const r = await act('check', id, btn);
  if (r?.error) say(r.error, true);
  else if (r?.found) { mark(); say(`Found ${plural(r.found, 'more item')}.`); }
  else if (r) say('Nothing new on that link yet.');
}

const clock = (iso) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
};

/** When the site looks at a link again for photos that weren't on it yet. */
function watchNote(job) {
  const note = document.createElement('p');
  note.className = 'link-watch muted';
  if (isOpen(job) || job.status === 'paused') {
    note.textContent = 'Checks for more photos once these are in.';
    return note;
  }
  if (new Date(job.recheckAt) <= new Date()) {
    note.textContent = 'Checking for more photos in a moment.';
    return note;
  }
  note.append(`${job.checkedAt ? `Checked for more photos at ${clock(job.checkedAt)}. Next check` : 'Checking for more photos'} at ${clock(job.recheckAt)}. `,
    button('check', job.id, 'Check now'));
  return note;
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
const settled = (job) => !isOpen(job) && job.status !== 'paused' && !job.removed && !(job.toReview > 0) && !(job.recheckAt && !job.total);

// The row and note box of each link (by job id), kept between redraws so typing isn't interrupted.
const rows = new Map(); // id -> { row, note }

function rowFor(id) {
  if (!rows.has(id)) {
    const row = document.createElement('div');
    row.className = 'link-job';
    rows.set(id, { row, note: noteBox(looking.has(id) ? null : id) });
  }
  return rows.get(id);
}

/**
 * A link's note box. It saves a moment after typing stops, and when leaving the box or pressing Enter.
 * While the site is still reading the link there's no job to save to (id null): what's typed is kept until queued().
 */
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
    if (!id || saving || value() === saved) return;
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
    label(name) { input.setAttribute('aria-label', `Note for ${name}`); },
    /** The note typed next to the link. */
    start(note) { input.value = note; },
    /** The link is now a job, saved with the note as it was when sent; anything typed since is saved now. */
    queued(jobId, sent) {
      id = jobId;
      saved = sent;
      savedAt = Date.now();
      save();
    },
    /** Puts a note in, unless there is one already, and saves it. */
    fill(note) {
      if (value()) return;
      input.value = note;
      save();
    },
    /** What the site has, unless something typed here is still to be saved. */
    update(job) {
      this.label(titleOf(job));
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

/** The row of a link the site is still reading, or that didn't work out. */
function lookingRow(link) {
  const { row, note } = rowFor(link.key);
  row.dataset.status = link.state;
  const title = document.createElement('strong');
  title.textContent = link.url.replace(/^https?:\/\/(www\.)?/, '').replace(/^([^/?#]+).*/, '$1');
  title.title = link.url;
  const line = document.createElement('span');
  line.className = 'muted';
  const cells = [title, line];
  if (link.state === 'reading') {
    line.textContent = 'Looking at the link…';
    note.label('this link');
    cells.push(note.el);
  } else {
    line.textContent = link.text;
    line.classList.toggle('link-problem', link.state === 'failed');
    line.classList.add('link-said');
    const acts = document.createElement('span');
    acts.className = 'link-acts';
    if (link.state === 'failed') acts.append(button('again', link.key, 'Try again'));
    acts.append(button('dismiss', link.key, 'Remove'));
    cells.push(acts);
  }
  putInOrder(row, cells);
  return row;
}

function showJobs(all) {
  latest = all;
  const typing = (j) => { const r = rows.get(j.id); return !!r && r.note.input === document.activeElement; };
  const jobs = all.filter((j) => !settled(j) || typing(j));
  shown = jobs;
  const box = $('link-jobs');
  for (const id of [...rows.keys()]) if (!looking.has(id) && !jobs.some((j) => j.id === id)) rows.delete(id);
  box.hidden = !jobs.length && !looking.size;
  if (box.hidden) { box.replaceChildren(); return; }
  const head = document.createElement('p');
  head.className = 'link-jobs-head';
  head.textContent = looking.size || jobs.some((j) => isOpen(j) || j.status === 'paused') ? 'Coming in from links (you can leave this page)' : 'Added from links';
  const list = [head, ...[...looking.values()].map(lookingRow)];
  // Links still being read come first. The server sends the rest in order: the one coming in, the rest in line, paused ones, then finished ones (newest first).
  for (const job of jobs) {
    const { row, note } = rowFor(job.id);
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
      if (!job.total) parts.push('No new photos on it yet');
      if (job.added) parts.push(`Added ${plural(job.added, 'item')}`);
      if (job.dup) parts.push(`${job.dup.toLocaleString()} already on the site`);
      if (job.failed) parts.push(`${job.failed.toLocaleString()} didn’t come through`);
      if (job.status === 'stopped') parts.push(job.left ? `cancelled with ${job.left.toLocaleString()} left` : 'cancelled');
      if (job.failed || job.left) parts.push('paste the link again to get the rest');
    }
    if (job.late) parts.push(`${job.late.toLocaleString()} turned up later`);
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
    } else if (!job.total && job.recheckAt) {
      const acts = document.createElement('span');
      acts.className = 'link-acts';
      acts.append(button('uncheck', job.id, 'Stop checking'));
      cells.push(acts);
    }
    if (job.recheckAt) cells.push(watchNote(job));
    putInOrder(row, cells);
    list.push(row);
  }
  putInOrder(box, list);
}

init();
