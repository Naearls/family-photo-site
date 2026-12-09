// "Or add from a link" on the Upload page: paste an iCloud Shared Album link (or a Drive, Dropbox or
// Mail Drop link to one photo) and the site fetches the photos itself (src/link-import.js), so nobody
// has to save them to their phone and upload them again. Photos come in a few at a time; then the
// Review screen opens for just these photos, like after an upload.
// Pasting the same album again later brings in only what's new, so a stopped import carries on.
// Opening /upload?link=<link> fills the box and looks it up (the email reply can link there).

const $ = (id) => document.getElementById(id);
const AT_ONCE = 3;
const TRIES = 3;

let found = null;    // what /link/look said: { kind, title, total, already, items, utcDates }
let running = false;
let stopping = false;
let batchId = null;

function init() {
  $('link-form').addEventListener('submit', (e) => { e.preventDefault(); look(); });
  $('link-go').addEventListener('click', run);
  $('link-stop').addEventListener('click', () => { stopping = true; $('link-stop').disabled = true; say('Stopping after the ones on their way…'); });
  $('link-url').addEventListener('input', () => { if (!running) { found = null; $('link-actions').hidden = true; $('link-status').hidden = true; } });
  const given = new URLSearchParams(location.search).get('link');
  if (given) { $('link-url').value = given; look(); }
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

async function look() {
  const url = $('link-url').value.trim();
  if (!url || running) return;
  $('link-look').disabled = true;
  $('link-actions').hidden = true;
  $('link-review').hidden = true;
  say('Looking at the link…');
  try {
    const res = await fetch('/api/upload/link/look', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
    if (res.status === 401) { location.href = '/login'; return; }
    const data = await res.json().catch(() => ({ error: 'Something went wrong. Please try again.' }));
    if (data.error) { say(data.error, true); return; }
    found = { ...data, url };
    const name = data.title ? `“${data.title}”` : data.kind === 'album' ? 'This album' : `This ${data.title} link`;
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

/** The local date and time for an old-style album's UTC date, in this person's time zone. */
function localDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return undefined;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function fetchOne(item) {
  const body = {
    url: found.url,
    item: { ...item, localDate: found.utcDates && item.date ? localDate(item.date) : undefined },
    meta: { uploader: $('uploader').value.trim(), batchId },
  };
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('/api/upload/link/fetch', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.status === 401) { location.href = '/login'; throw new Error('signed out'); }
      const data = await res.json().catch(() => null);
      if (res.ok && data) return data;
      if (res.status === 422 && data?.error && attempt >= 2) return data;
    } catch (err) {
      if (attempt >= TRIES) return { error: 'The connection dropped.' };
    }
    if (attempt >= TRIES) return { error: 'It didn’t come through.' };
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
}

async function run() {
  if (running || !found?.items.length) return;
  running = true; stopping = false;
  batchId = crypto.randomUUID();
  const items = found.items;
  let next = 0, added = 0, dup = 0, failed = 0;
  const problems = [];
  $('link-go').hidden = true;
  $('link-stop').hidden = false; $('link-stop').disabled = false;
  $('link-look').disabled = true; $('link-url').disabled = true;
  $('link-bar').hidden = false; $('link-bar').value = 0;
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not available */ }

  const progress = () => {
    const done = added + dup + failed;
    $('link-bar').value = (done / items.length) * 100;
    if (!stopping) say(`Adding ${Math.min(done + 1, items.length).toLocaleString()} of ${items.length.toLocaleString()}… Keep this page open until it finishes.`);
  };
  progress();
  const worker = async () => {
    while (!stopping && next < items.length) {
      const item = items[next++];
      const r = await fetchOne(item);
      if (r.error) { failed++; problems.push(r.error); } else if (r.duplicate && !r.mine) dup++; else added++;
      progress();
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  lock?.release?.().catch(() => {});

  running = false;
  $('link-stop').hidden = true;
  $('link-look').disabled = false; $('link-url').disabled = false;
  $('link-bar').hidden = true;
  const left = items.length - added - dup - failed;
  const parts = [added && `Added ${plural(added, 'item')}`, dup && `${plural(dup, 'item')} ${dup === 1 ? 'was' : 'were'} already on the site`,
    failed && `${plural(failed, 'item')} didn’t come through`, left && `${left.toLocaleString()} not started`].filter(Boolean);
  let text = `${parts.join(', ')}.`;
  if (failed || left) text += ' Press Get photos again to fetch the rest; what’s already in is skipped.';
  if (failed && problems.length) text += ` (${[...new Set(problems)][0]})`;
  say(text, !!failed && !added);
  found = null;
  $('link-actions').hidden = !added;
  $('link-go').hidden = true;
  const review = `/review?batch=${encodeURIComponent(batchId)}`;
  $('link-review').href = review;
  $('link-review').hidden = !added;
  // Like after an upload: straight to Review to say who is in them, unless something needs a look here.
  if (added && !failed && !left) {
    say(`${text} Taking you to the Review screen to say who is in them…`);
    setTimeout(() => { location.href = review; }, 2000);
  }
}

init();
