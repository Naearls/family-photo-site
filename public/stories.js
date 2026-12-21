// Voice stories on the photo viewer: record the story behind a photo, and play the ones already told.
import { $, ago, myName } from './common.js';

const MAX_SECONDS = 10 * 60;
const UNDO_MINUTES = 15; // matches FAMILY_UNDO_MINUTES on the server

/** The best recording format this browser has: Safari makes MP4/AAC, Chrome and Firefox make WebM/Opus. */
export function pickMime(isSupported = (t) => window.MediaRecorder?.isTypeSupported?.(t)) {
  for (const t of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) if (isSupported(t)) return t;
  return '';
}

/** 75 → "1:15" */
export const clock = (secs) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;

const HTML = `
  <form method="dialog" class="sheet-form story-form">
    <div class="sheet-head"><strong id="st-title">Tell the story of this photo</strong><button type="button" class="link" id="st-cancel">Cancel</button></div>
    <p class="muted small-text" id="st-help">Who is in it, where it was, what was going on, what happened next. Everyone can listen to it later, and it is kept with the photo.</p>
    <p class="st-clock" id="st-clock" hidden>0:00</p>
    <audio id="st-preview" controls hidden></audio>
    <p id="st-status" class="small-text" role="status"></p>
    <div class="row st-buttons">
      <button type="button" id="st-record" class="st-big">● Start recording</button>
      <button type="button" id="st-stop" class="st-big" hidden>■ Stop</button>
      <button type="button" id="st-save" hidden>Save the story</button>
      <button type="button" id="st-again" class="link" hidden>Record again</button>
    </div>
  </form>`;

let rec = null; // { recorder, stream, chunks, started, timer, blob, mime, secs }
let target = null; // { photo, name, onSaved, onRecorded }

function ensureSheet() {
  let d = $('story-sheet');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'story-sheet', className: 'sheet' });
  d.innerHTML = HTML;
  document.body.append(d);
  $('st-cancel').addEventListener('click', () => d.close());
  d.addEventListener('close', () => stopStream());
  $('st-record').addEventListener('click', startRecording);
  $('st-stop').addEventListener('click', stopRecording);
  $('st-again').addEventListener('click', () => { reset(); startRecording(); });
  $('st-save').addEventListener('click', save);
  return d;
}

function reset() {
  stopStream();
  rec = null;
  $('st-clock').hidden = true; $('st-clock').textContent = '0:00';
  $('st-preview').hidden = true; $('st-preview').removeAttribute('src');
  $('st-record').hidden = false; $('st-stop').hidden = true; $('st-save').hidden = true; $('st-again').hidden = true;
  $('st-status').textContent = '';
}

function stopStream() {
  if (rec?.recorder?.state === 'recording') { rec.discard = true; rec.recorder.stop(); }
  rec?.stream?.getTracks().forEach((t) => t.stop());
  clearInterval(rec?.timer);
}

const PHOTO_HELP = 'Who is in it, where it was, what was going on, what happened next. Everyone can listen to it later, and it is kept with the photo.';

/**
 * Opens the recorder for `photo`. `name` is who is telling it; `onSaved(stories)` gets the new list.
 * With `onRecorded` (Quotes & stories, public/quote-form.js) nothing is sent: it gets { blob, mime, secs } to keep
 * until the quote is saved, and `title` and `help` say what the recording is for.
 */
export function openRecorder(photo, name, onSaved, { onRecorded = null, title = '', help = '' } = {}) {
  target = { photo, name, onSaved, onRecorded };
  const d = ensureSheet();
  // Inside the photo screen when it's open (a dialog can't show inside a closed one), otherwise on the page.
  const host = $('viewer')?.open ? $('viewer') : document.body;
  if (d.parentElement !== host) host.append(d);
  $('st-title').textContent = title || 'Tell the story of this photo';
  $('st-help').textContent = help || PHOTO_HELP;
  $('st-save').textContent = onRecorded ? 'Keep this recording' : 'Save the story';
  reset();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    $('st-record').hidden = true;
    $('st-status').textContent = 'This browser can’t record sound. Try the site on a phone, or in Chrome or Safari.';
  }
  d.showModal();
}

async function startRecording() {
  $('st-status').textContent = '';
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    $('st-status').textContent = 'The microphone isn’t allowed. Allow it for this site in your browser’s settings, then try again.';
    return;
  }
  const mime = pickMime();
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  rec = { recorder, stream, chunks: [], started: Date.now(), mime: recorder.mimeType || mime || 'audio/webm' };
  recorder.addEventListener('dataavailable', (e) => { if (e.data.size) rec.chunks.push(e.data); });
  recorder.addEventListener('stop', () => {
    if (rec.discard) return;
    rec.blob = new Blob(rec.chunks, { type: rec.mime });
    $('st-preview').src = URL.createObjectURL(rec.blob);
    $('st-preview').hidden = false;
    $('st-save').hidden = false; $('st-again').hidden = false;
    $('st-status').textContent = 'Listen back if you like, then save it.';
  });
  recorder.start(1000);
  $('st-record').hidden = true; $('st-stop').hidden = false; $('st-clock').hidden = false;
  $('st-status').textContent = 'Recording… take your time.';
  rec.timer = setInterval(() => {
    rec.secs = (Date.now() - rec.started) / 1000;
    $('st-clock').textContent = clock(rec.secs);
    if (rec.secs >= MAX_SECONDS) { stopRecording(); $('st-status').textContent = 'That’s the 10-minute limit. Save this part, then record another for the rest.'; }
  }, 250);
}

function stopRecording() {
  if (!rec || rec.recorder.state !== 'recording') return;
  rec.secs = (Date.now() - rec.started) / 1000;
  clearInterval(rec.timer);
  rec.recorder.stop();
  rec.stream.getTracks().forEach((t) => t.stop());
  $('st-stop').hidden = true;
}

async function save() {
  if (!rec?.blob) return;
  if (target.onRecorded) {
    target.onRecorded({ blob: rec.blob, mime: rec.mime, secs: Math.round(rec.secs || 0) });
    $('story-sheet').close();
    return;
  }
  const btn = $('st-save');
  btn.disabled = true;
  $('st-status').textContent = 'Saving…';
  try {
    const res = await fetch(`/api/photos/${encodeURIComponent(target.photo.id)}/stories`, {
      method: 'POST', credentials: 'same-origin', body: rec.blob,
      headers: { 'Content-Type': rec.mime, 'X-Story-Name': encodeURIComponent(target.name), 'X-Story-Seconds': String(Math.round(rec.secs || 0)) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Saving didn’t work. Please try again.');
    target.onSaved(data.stories);
    $('story-sheet').close();
  } catch (err) {
    $('st-status').textContent = err.message;
  } finally { btn.disabled = false; }
}

/** Fills `list` with players for each story; the teller can take theirs back for a few minutes. */
export function renderStories(photo, stories, list, onChange, isAdmin = false) {
  const me = myName();
  list.replaceChildren(...stories.map((s) => {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.append(Object.assign(document.createElement('strong'), { textContent: `🎙 ${s.name}` }), ' ',
      Object.assign(document.createElement('span'), { className: 'muted', textContent: [s.seconds ? clock(s.seconds) : '', ago(s.created_at)].filter(Boolean).join(' · ') }));
    const fresh = Date.now() - Date.parse(s.created_at) < UNDO_MINUTES * 60000;
    if (isAdmin || (fresh && s.name === me)) {
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger small-text', textContent: 'Delete' });
      del.addEventListener('click', async () => {
        if (!confirm(`Delete ${s.name}’s story? This can’t be undone.`)) return;
        const res = await fetch(`/api/photos/${encodeURIComponent(photo.id)}/stories/${s.id}?name=${encodeURIComponent(me)}`, { method: 'DELETE', credentials: 'same-origin' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { alert(data.error || 'Couldn’t delete it'); return; }
        onChange(data.stories);
      });
      head.append(' ', del);
    }
    const audio = Object.assign(document.createElement('audio'), { controls: true, preload: 'none', src: `/media/${encodeURI(s.r2_key)}` });
    li.append(head, audio);
    return li;
  }));
}
