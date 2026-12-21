// The "Add a quote or story" form (src/quotes.js), used on the Quotes & stories page, and from the photo screen
// and Review through public/quote-picker.js, so a quote can be written down without leaving the photo.
// Photos, videos and PDFs can be attached (picked from the site, or uploaded here: they go on the site like any
// upload and show in Review), and voice recordings made (public/stories.js), sent once the quote is saved.
import { $, MONTHS, SHORT_DAY, api, asDate, localToday, myName, setMyName, tile } from './common.js';
import { openPhotoPicker } from './album-picker.js';
import { openRecorder, clock } from './stories.js';

export const KIND_TEXT = {
  quote: { icon: '❝', name: 'Quote', who: 'Who said it?', body: 'What did they say?', bodyHint: 'Write it the way they said it, e.g. Can I have more pasghetti?', note: 'What was going on?', noteHint: 'e.g. at breakfast, or: her word for spaghetti' },
  story: { icon: '📖', name: 'Story', who: 'Who is it about?', body: 'The story', bodyHint: 'What happened? Or record it below.', note: 'A short title', noteHint: 'e.g. The great cookie heist' },
};
const ITEMS_MAX = 40; // attached to one (src/quotes.js)
const RECORDINGS_MAX = 10;
const UPLOAD_MAX = 90 * 1024 * 1024; // one request; bigger videos go up on the Upload page first

// ---- Ages and dates ----

/** The day to work an age out from: the middle of the month or year when that's all that's known. */
export const ageDay = (q) => (q.precision === 'year' ? `${q.said_on.slice(0, 4)}-07-01` : q.precision === 'month' ? `${q.said_on.slice(0, 7)}-15` : q.said_on);

/** Whole months from `birthday` to `day` (both YYYY-MM-DD), or null before they were born. */
export function monthsOld(birthday, day) {
  if (!birthday || !day || day < birthday) return null;
  const [by, bm, bd] = birthday.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
}

/** "4 yrs 2 mo", "18 mo", "3 wks"; "about 4" when only the year is known. `q` is { said_on, precision }. */
export function ageText(birthday, q) {
  const day = ageDay(q);
  const months = monthsOld(birthday, day);
  if (months == null) return '';
  if (q.precision === 'year') return months < 12 ? 'about 1' : `about ${Math.round(months / 12)}`;
  if (months < 1) {
    const days = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${birthday}T00:00:00Z`)) / 86400000);
    return days < 14 ? `${days} day${days === 1 ? '' : 's'}` : `${Math.floor(days / 7)} wks`;
  }
  if (months < 24) return `${months} mo`;
  const yrs = Math.floor(months / 12), mo = months % 12;
  return `${yrs} yrs${mo ? ` ${mo} mo` : ''}`;
}

export function whenText(q) {
  const d = asDate(q.said_on);
  if (q.precision === 'year') return q.said_on.slice(0, 4);
  if (q.precision === 'month') return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return SHORT_DAY.format(d);
}

/** "Lena (4 yrs 2 mo) and Ian (2 yrs)" */
export function whoText(q) {
  const names = q.people.map((p) => { const a = ageText(p.birthday, q); return a ? `${p.name} (${a})` : p.name; });
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || 'Someone';
}

/** Kids first (ticked "In Growing up", then the youngest), then everyone else by name. */
export function kidsFirst(a, b) {
  return (b.growing_up - a.growing_up) || (!!b.birthday - !!a.birthday) || (b.birthday || '').localeCompare(a.birthday || '') || a.name.localeCompare(b.name);
}

// ---- The form ----

const HTML = `
  <form method="dialog" class="q-form">
    <div class="sheet-head">
      <h3 id="qf-title">Add a quote or story</h3>
      <button type="button" class="link" id="qf-cancel">Cancel</button>
    </div>
    <div class="q-field">
      <span class="q-label">What is it?</span>
      <div class="chips-row" id="qf-kind" role="group" aria-label="What is it?">
        <button type="button" class="chip-toggle" data-kind="quote" aria-pressed="true">❝ Something they said</button>
        <button type="button" class="chip-toggle" data-kind="story" aria-pressed="false">📖 A story</button>
      </div>
    </div>
    <div class="q-field">
      <span class="q-label" id="qf-who-label">Who said it?</span>
      <div class="chips-row" id="qf-people" role="group" aria-labelledby="qf-who-label"></div>
      <button type="button" class="link small-text q-more-people" id="qf-more-people" hidden>Show everyone</button>
    </div>
    <label class="q-field">
      <span class="q-label" id="qf-body-label">What did they say?</span>
      <textarea id="qf-body" rows="3" maxlength="5000"></textarea>
    </label>
    <label class="q-field">
      <span class="q-label" id="qf-note-label">What was going on?</span>
      <input id="qf-note" maxlength="500" autocomplete="off">
    </label>
    <div class="q-field">
      <span class="q-label">When?</span>
      <div class="q-when">
        <input type="date" id="qf-date" required aria-label="Date">
        <select id="qf-precision" aria-label="How sure">
          <option value="day">That day</option>
          <option value="month">Sometime that month</option>
          <option value="year">Sometime that year</option>
        </select>
      </div>
      <p id="qf-age" class="muted small-text q-age"></p>
    </div>
    <div class="q-field">
      <span class="q-label">Voice recording <span class="muted">(optional)</span></span>
      <ul id="qf-recordings" class="q-recordings"></ul>
      <div><button type="button" class="chip-toggle" id="qf-record">🎙 Record it</button></div>
    </div>
    <div class="q-field">
      <span class="q-label">Photos, videos or files <span class="muted">(optional)</span></span>
      <div id="qf-items" class="q-items q-form-items"></div>
      <div class="q-attach">
        <button type="button" class="chip-toggle" id="qf-attach-site">＋ From the site</button>
        <button type="button" class="chip-toggle" id="qf-attach-file">⬆ Upload new</button>
        <input type="file" id="qf-file" accept="image/*,video/*,application/pdf,.heic,.heif" multiple hidden>
      </div>
      <p id="qf-upload-status" class="muted small-text q-upload-status" role="status"></p>
    </div>
    <label class="q-field" id="qf-name-field" hidden>
      <span class="q-label">Your name</span>
      <input id="qf-name" maxlength="40" autocomplete="name">
    </label>
    <p id="qf-error" class="danger small-text" role="alert" hidden></p>
    <div class="q-save-row">
      <button type="submit" id="qf-save">Save</button>
      <button type="button" class="link danger" id="qf-delete" hidden>Delete</button>
    </div>
  </form>`;

let people = null; // everyone who can be picked, from /api/quotes?brief=1 (no pets)
let editing = null; // the quote being changed, or null when adding
let form = null;    // { kind, who: Set, items: [photo], recordings: [saved], newRecordings: [{ blob, mime, secs, url }], dropRecordings: Set }
let opts = {};
let uploading = false;
let showEveryone = false;

/** The people who can be picked (cached for the page). Pass a list to use one already loaded. */
export async function quotePeople(list = null) {
  if (list) people = list;
  if (!people) ({ people } = await api('/api/quotes?brief=1'));
  return people;
}

function sheet() {
  let d = $('quote-form');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'quote-form', className: 'sheet q-sheet' });
  d.innerHTML = HTML;
  document.body.append(d);
  $('qf-cancel').addEventListener('click', () => d.close());
  d.querySelector('form').addEventListener('submit', save);
  $('qf-delete').addEventListener('click', remove);
  $('qf-more-people').addEventListener('click', () => { showEveryone = true; draw(); });
  $('qf-date').addEventListener('input', draw);
  $('qf-precision').addEventListener('change', draw);
  for (const b of $('qf-kind').querySelectorAll('button')) b.addEventListener('click', () => { form.kind = b.dataset.kind; draw(); });
  $('qf-attach-site').addEventListener('click', attachFromSite);
  $('qf-attach-file').addEventListener('click', () => $('qf-file').click());
  $('qf-file').addEventListener('change', () => { const f = $('qf-file').files; if (f?.length) uploadFiles(f).finally(() => { $('qf-file').value = ''; }); });
  $('qf-record').addEventListener('click', record);
  d.addEventListener('close', () => form?.newRecordings.forEach((r) => URL.revokeObjectURL(r.url)));
  return d;
}

/**
 * Opens the form. To change one: { quote }. To add one: { photos, who: [person ids], date: 'YYYY-MM-DD' }, all optional.
 * `onSaved(quote)` gets the saved quote (with its recordings); `onDeleted(quote)` runs after Delete.
 */
export async function openQuoteForm({ quote = null, photos = [], who = [], date = '', onSaved = null, onDeleted = null } = {}) {
  await quotePeople();
  opts = { onSaved, onDeleted };
  editing = quote;
  showEveryone = false;
  const known = new Set(people.map((p) => p.id));
  form = {
    kind: quote?.kind || 'quote',
    who: new Set(quote ? quote.people.map((p) => p.id).filter(Boolean) : who.filter((id) => known.has(id))),
    items: quote ? [...quote.items] : photos.filter(Boolean).slice(0, ITEMS_MAX),
    recordings: quote ? [...(quote.recordings || [])] : [],
    newRecordings: [],
    dropRecordings: new Set(),
  };
  const d = sheet();
  $('qf-title').textContent = quote ? 'Change this one' : 'Add a quote or story';
  $('qf-body').value = quote?.body || '';
  $('qf-note').value = quote?.note || '';
  const today = localToday();
  $('qf-date').value = quote?.said_on || (date && date <= today ? date : today);
  $('qf-date').max = today;
  $('qf-precision').value = quote?.precision || 'day';
  $('qf-name').value = myName();
  $('qf-name-field').hidden = !!myName();
  $('qf-delete').hidden = !quote;
  $('qf-delete').textContent = 'Delete';
  delete $('qf-delete').dataset.sure;
  $('qf-error').hidden = true;
  $('qf-upload-status').textContent = '';
  draw();
  // Over the photo screen when it's open (a dialog can't show inside a closed one).
  const host = $('viewer')?.open ? $('viewer') : document.body;
  if (d.parentElement !== host) host.append(d);
  d.showModal();
  if (!quote) setTimeout(() => (form.who.size ? $('qf-body') : $('qf-people').querySelector('button'))?.focus(), 50);
}

/** The people offered: the kids (or everyone, when nobody's marked), plus anyone already picked. */
function offered() {
  const kids = people.filter((p) => p.growing_up);
  const base = showEveryone || !kids.length ? people : kids;
  return [...new Set([...base, ...people.filter((p) => form.who.has(p.id))])].sort(kidsFirst);
}

function draw() {
  const k = KIND_TEXT[form.kind];
  for (const b of $('qf-kind').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.kind === form.kind));
  $('qf-who-label').textContent = k.who;
  $('qf-body-label').textContent = k.body;
  $('qf-body').placeholder = k.bodyHint;
  $('qf-body').rows = form.kind === 'story' ? 7 : 3;
  $('qf-note-label').replaceChildren(k.note, ' ', Object.assign(document.createElement('span'), { className: 'muted', textContent: '(optional)' }));
  $('qf-note').placeholder = k.noteHint;

  const list = offered();
  $('qf-people').replaceChildren(...list.map((p) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: p.name });
    b.setAttribute('aria-pressed', String(form.who.has(p.id)));
    b.addEventListener('click', () => { form.who.has(p.id) ? form.who.delete(p.id) : form.who.add(p.id); draw(); });
    return b;
  }));
  if (!people.length) $('qf-people').replaceChildren(Object.assign(document.createElement('p'), { className: 'muted small-text', textContent: 'Nobody is on the site yet. Add people on Admin › People first.' }));
  $('qf-more-people').hidden = showEveryone || list.length >= people.length;

  const draft = { said_on: $('qf-date').value, precision: $('qf-precision').value };
  $('qf-age').textContent = draft.said_on
    ? people.filter((p) => form.who.has(p.id)).map((p) => { const a = ageText(p.birthday, draft); return a ? `${p.name} was ${a}` : ''; }).filter(Boolean).join(' · ')
    : '';
  drawRecordings();
  drawItems();
}

function drawRecordings() {
  const kept = form.recordings.filter((r) => !form.dropRecordings.has(r.id));
  const rows = [
    ...kept.map((r) => recordingRow(`/media/${encodeURI(r.r2_key)}`, `${r.name}${r.seconds ? ` · ${clock(r.seconds)}` : ''}`, () => { form.dropRecordings.add(r.id); drawRecordings(); })),
    ...form.newRecordings.map((r) => recordingRow(r.url, `New${r.secs ? ` · ${clock(r.secs)}` : ''} (saved with the rest)`, () => {
      URL.revokeObjectURL(r.url); form.newRecordings = form.newRecordings.filter((x) => x !== r); drawRecordings();
    })),
  ];
  $('qf-recordings').replaceChildren(...rows);
  $('qf-record').disabled = kept.length + form.newRecordings.length >= RECORDINGS_MAX;
  $('qf-record').textContent = rows.length ? '🎙 Record another' : '🎙 Record it';
}

function recordingRow(src, label, onRemove) {
  const li = document.createElement('li');
  const x = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger small-text', textContent: 'Remove' });
  x.addEventListener('click', onRemove);
  li.append(Object.assign(document.createElement('span'), { className: 'small-text', textContent: `🎙 ${label}` }), x,
    Object.assign(document.createElement('audio'), { controls: true, preload: 'none', src }));
  return li;
}

function record() {
  const name = $('qf-name').value.trim() || myName();
  if (!name) { $('qf-name-field').hidden = false; error('Type your name first, so everyone knows whose voice it is.'); $('qf-name').focus(); return; }
  openRecorder(null, name, null, {
    title: form.kind === 'story' ? 'Tell the story' : 'Record it',
    help: form.kind === 'story' ? 'Tell it in your own words. Everyone can listen to it later.' : 'Say it the way they said it, or play a recording of them saying it.',
    onRecorded: ({ blob, mime, secs }) => { form.newRecordings.push({ blob, mime, secs, url: URL.createObjectURL(blob) }); drawRecordings(); },
  });
}

/** What's attached, each with ✕ to take it off (it stays on the site). */
function drawItems() {
  $('qf-items').replaceChildren(...form.items.map((p) => {
    const box = Object.assign(document.createElement('div'), { className: 'q-item' });
    const t = tile(p);
    t.tabIndex = -1;
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 'q-item-x', textContent: '✕', title: 'Take this off (it stays on the site)' });
    x.setAttribute('aria-label', 'Take this off');
    x.addEventListener('click', () => { form.items = form.items.filter((i) => i !== p); drawItems(); });
    box.append(t, x);
    return box;
  }));
  const full = form.items.length >= ITEMS_MAX;
  $('qf-attach-site').disabled = full || uploading;
  $('qf-attach-file').disabled = full || uploading;
}

function attachFromSite() {
  openPhotoPicker({ id: 0, title: '' }, { title: 'Attach photos, videos or PDFs', have: form.items.map((p) => p.id), pick: addItems });
}

function addItems(photos) {
  const have = new Set(form.items.map((p) => p.id));
  for (const p of photos) if (p && !have.has(p.id)) { have.add(p.id); form.items.push(p); }
  form.items = form.items.slice(0, ITEMS_MAX);
  drawItems();
}

/** Uploads chosen files straight onto the site (with the people picked), then attaches them. */
async function uploadFiles(files) {
  const list = [...files].filter((f) => /^(image|video)\//.test(f.type) || f.type === 'application/pdf' || /\.(heic|heif|pdf)$/i.test(f.name));
  const status = $('qf-upload-status');
  if (!list.length) { status.textContent = 'Only photos, videos and PDFs can be attached.'; return; }
  const small = list.filter((f) => f.size <= UPLOAD_MAX);
  const problems = list.filter((f) => f.size > UPLOAD_MAX).map((f) => `${f.name} is too big here: put it on the Upload page first, then attach it from the site.`);
  uploading = true; drawItems();
  const batchId = crypto.randomUUID();
  let done = 0;
  for (const f of small) {
    status.textContent = `Uploading ${done + 1} of ${small.length}…`;
    try {
      const meta = { filename: f.name, type: f.type, lastModified: f.lastModified, personIds: [...form.who], uploader: $('qf-name').value.trim() || myName(), batchId };
      const res = await fetch('/api/upload', { method: 'PUT', body: f, credentials: 'same-origin', headers: { 'X-Upload-Meta': encodeURIComponent(JSON.stringify(meta)) } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) throw new Error(data.error || 'it didn’t go up');
      const { photos } = await api(`/api/photos?id=${encodeURIComponent(data.id)}`);
      addItems(photos);
      done++;
    } catch (err) {
      problems.push(`${f.name}: ${err.message}`);
    }
  }
  uploading = false; drawItems();
  status.textContent = problems.length ? problems.join(' ') : done ? `${done === 1 ? 'It’s' : 'They’re'} on the site now too, in Review.` : '';
}

function error(text) { $('qf-error').textContent = text; $('qf-error').hidden = false; }

async function save(e) {
  e.preventDefault();
  if (!form.who.size) return error(people.length ? `Tap ${KIND_TEXT[form.kind].who.toLowerCase().replace('?', '')} first.` : 'Add people on Admin › People first.');
  const hasVoice = form.newRecordings.length || form.recordings.some((r) => !form.dropRecordings.has(r.id));
  let text = $('qf-body').value.trim();
  if (!text && hasVoice && form.kind === 'story') text = '(Recorded)';
  if (!text) return error(form.kind === 'story' ? 'Write the story or record it first.' : 'Type what they said first.');
  const name = $('qf-name').value.trim();
  if (!editing && !name) { $('qf-name-field').hidden = false; return error('Type your name, so everyone knows who added it.'); }
  if (uploading) return error('Wait for the upload to finish.');
  if (name && name !== myName()) setMyName(name);
  const body = {
    kind: form.kind, body: text, note: $('qf-note').value,
    saidOn: $('qf-date').value, precision: $('qf-precision').value,
    personIds: [...form.who], photoIds: form.items.map((p) => p.id),
  };
  $('qf-save').disabled = true;
  $('qf-error').hidden = true;
  try {
    let { quote } = editing
      ? await api(`/api/quotes/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) })
      : await api('/api/quotes', { method: 'POST', body: JSON.stringify({ ...body, name }) });
    editing = quote; // saved: trying again changes this one rather than adding a second
    for (const id of form.dropRecordings) ({ quote } = await api(`/api/quotes/${quote.id}/recordings/${id}`, { method: 'DELETE' }));
    form.dropRecordings.clear();
    while (form.newRecordings.length) {
      const r = form.newRecordings[0];
      $('qf-error').hidden = false; $('qf-error').textContent = 'Saving the recording…';
      const res = await fetch(`/api/quotes/${quote.id}/recordings`, {
        method: 'POST', credentials: 'same-origin', body: r.blob,
        headers: { 'Content-Type': r.mime, 'X-Story-Name': encodeURIComponent(name || myName() || 'Someone'), 'X-Story-Seconds': String(r.secs || 0) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`The words are saved, but the recording isn’t: ${data.error || 'please try again'}.`);
      quote = data.quote;
      URL.revokeObjectURL(r.url);
      form.newRecordings.shift();
    }
    $('qf-error').hidden = true;
    $('quote-form').close();
    opts.onSaved?.(quote);
  } catch (x) {
    error(x.message);
  } finally {
    $('qf-save').disabled = false;
  }
}

async function remove() {
  const btn = $('qf-delete');
  if (!btn.dataset.sure) { btn.dataset.sure = '1'; btn.textContent = 'Tap again to delete'; return; }
  const q = editing;
  await api(`/api/quotes/${q.id}`, { method: 'DELETE' });
  $('quote-form').close();
  opts.onDeleted?.(q);
}
