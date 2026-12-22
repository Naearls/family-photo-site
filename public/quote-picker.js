// "“” Quotes & stories" on the photo screen and in Review: attach these photos to a quote or story the family
// already wrote down, take them off one, or write a new one with them (public/quote-form.js), like "＋/− Album".
import { $, api } from './common.js';
import { closeOnBackdrop } from './dialog-close.js';
import { KIND_TEXT, openQuoteForm, quotePeople, whenText, whoText } from './quote-form.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const SHORT = 110; // characters of a quote shown in the list

const HTML = `
  <div class="sheet-form">
    <div class="sheet-head"><strong id="qp-title">Quotes &amp; stories</strong><button type="button" class="link" id="qp-close">Done</button></div>
    <p class="muted small-text" id="qp-intro"></p>
    <button type="button" id="qp-new">＋ Write a new one</button>
    <input type="search" id="qp-search" placeholder="Find one: a name or a word…" aria-label="Find a quote or story" autocomplete="off">
    <div id="qp-list" class="ap-list qp-list"></div>
    <p id="qp-empty" class="muted small-text" hidden></p>
    <p id="qp-status" class="small-text" role="status"></p>
  </div>`;

let pick = null; // { photos, onChange, quotes }

function sheet() {
  let d = $('quote-picker');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'quote-picker', className: 'sheet' });
  d.innerHTML = HTML;
  d.querySelector('#qp-close').addEventListener('click', () => d.close());
  closeOnBackdrop(d);
  d.querySelector('#qp-search').addEventListener('input', draw);
  d.querySelector('#qp-new').addEventListener('click', writeNew);
  return d;
}

/** Opens the picker for these photos (objects with id, people, taken_at). `onChange` runs after anything is saved. */
export async function openQuotePicker(photos, { onChange = null } = {}) {
  photos = photos.filter((p) => p?.id);
  if (!photos.length) return;
  pick = { photos, onChange, quotes: [] };
  const d = sheet();
  // Over the photo screen when it's open (a dialog can't show inside a closed one).
  const host = $('viewer')?.open ? $('viewer') : document.body;
  if (d.parentElement !== host) host.append(d);
  const one = photos.length === 1;
  $('qp-title').textContent = one ? 'Quotes & stories' : `Quotes & stories for ${plural(photos.length, 'photo')}`;
  $('qp-intro').textContent = one
    ? 'Write down something funny that goes with this photo, or tap one already written to attach the photo to it.'
    : 'Write a new one with these photos, or tap one already written to attach them to it.';
  $('qp-search').value = '';
  $('qp-status').textContent = '';
  $('qp-list').replaceChildren();
  if (!d.open) d.showModal();
  await load();
}

async function load() {
  try {
    const data = await api('/api/quotes?brief=1');
    pick.quotes = data.quotes;
    quotePeople(data.people);
  } catch (err) { $('qp-status').textContent = err.message; return; }
  draw();
}

function draw() {
  const ids = new Set(pick.photos.map((p) => p.id));
  const words = $('qp-search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const theirs = new Set(pick.photos.flatMap((p) => [...(p.person_ids || []), ...(p.people || []).map((x) => x.id)]));
  const scored = pick.quotes
    .map((q) => ({ q, inIt: q.items.filter((p) => ids.has(p.id)).length }))
    .filter(({ q }) => words.every((w) => `${q.body} ${q.note || ''} ${q.people.map((p) => p.name).join(' ')}`.toLowerCase().includes(w)));
  // Ones these photos are already on come first, then ones about the people in them, then the rest (newest first).
  scored.sort((a, b) => (!!b.inIt - !!a.inIt) || (b.q.people.some((p) => theirs.has(p.id)) - a.q.people.some((p) => theirs.has(p.id))));
  $('qp-empty').hidden = scored.length > 0;
  $('qp-empty').textContent = pick.quotes.length ? 'None match. Try another word.' : 'Nothing written down yet. Tap ＋ Write a new one.';
  $('qp-list').replaceChildren(...scored.map(({ q, inIt }) => row(q, inIt, ids.size)));
}

function row(q, inIt, n) {
  const one = n === 1;
  const all = inIt >= n;
  const k = KIND_TEXT[q.kind];
  const r = Object.assign(document.createElement('div'), { className: 'ap-row' });
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ap-album qp-quote' });
  b.setAttribute('aria-pressed', String(all));
  const text = q.kind === 'story' && q.note ? q.note : q.body;
  b.append(
    Object.assign(document.createElement('span'), { className: 'ap-mark', textContent: all ? '✓' : '＋', ariaHidden: 'true' }),
    Object.assign(document.createElement('span'), { className: 'qp-text', textContent: `${k.icon} ${text.length > SHORT ? `${text.slice(0, SHORT)}…` : text}` }),
    Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: `${whoText(q)} · ${whenText(q)}${inIt && !all ? ` · ${inIt} of ${n} on it` : ''}` }),
  );
  b.title = all ? 'Already attached' : `Attach ${one ? 'this photo' : 'these photos'}`;
  b.addEventListener('click', () => (all ? ($('qp-status').textContent = `${one ? 'It’s' : 'They’re'} already on that one. Tap − Take off to remove ${one ? 'it' : 'them'}.`) : change(q, 'add', b)));
  r.append(b);
  if (inIt) {
    const out = Object.assign(document.createElement('button'), { type: 'button', className: 'ap-out secondary danger', textContent: '− Take off' });
    out.title = `Take ${one ? 'this photo' : 'these photos'} off it. ${one ? 'It stays' : 'They stay'} on the site.`;
    out.addEventListener('click', () => change(q, 'remove', out));
    r.append(out);
  }
  return r;
}

async function change(q, how, b) {
  b.disabled = true;
  const ids = pick.photos.map((p) => p.id);
  try {
    const r = await api(`/api/quotes/${q.id}/items`, { method: 'POST', body: JSON.stringify(how === 'add' ? { add: ids } : { remove: ids }) });
    pick.quotes = pick.quotes.map((x) => (x.id === q.id ? r.quote : x));
    $('qp-status').textContent = how === 'add' ? `Attached ${plural(r.added, 'photo')}.` : `Took ${plural(r.removed, 'photo')} off.`;
    pick.onChange?.();
    draw();
  } catch (err) {
    $('qp-status').textContent = err.message;
    b.disabled = false;
  }
}

/** A new quote with these photos, the people in them, and the day the first was taken. */
function writeNew() {
  const photos = pick.photos;
  const who = [...new Set(photos.flatMap((p) => [...(p.person_ids || []), ...(p.people || []).map((x) => x.id)]))]; // pets aren't offered
  const date = photos.map((p) => p.taken_at || '').filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d)).sort()[0]?.slice(0, 10) || '';
  $('quote-picker').close();
  openQuoteForm({
    photos, who, date,
    onSaved: () => { pick.onChange?.(); openQuotePicker(photos, { onChange: pick.onChange }); $('qp-status').textContent = 'Saved.'; },
  });
}
