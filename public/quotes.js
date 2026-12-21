// Quotes & stories page (/quotes): funny things the kids said, words they say their own way, and stories,
// each with how old they were (src/quotes.js), plus the voice stories recorded on photos (src/stories.js),
// so every story the family has told is in one place. Anyone signed in can add, change and delete them.
// The form is public/quote-form.js; the photo screen and Review attach photos with public/quote-picker.js.
import { $, api, setupPage, tile } from './common.js';
import { showPhotos } from './viewer.js';
import { clock } from './stories.js';
import { KIND_TEXT, ageDay, ageText, kidsFirst, monthsOld, openQuoteForm, quotePeople, whenText } from './quote-form.js';

const LONG_STORY = 420; // characters shown before "Read more"
const ITEMS_SHOWN = 4;  // on a card before "+3"

let quotes = [], people = [], voices = [];
const filter = { who: null, kind: '', text: '', order: 'new' };
let undoTimer = null;

// Voice stories on photos, shaped like quotes so they sort, group and filter with them.
const asEntry = (v) => ({ ...v, kind: 'voice', key: `v${v.id}`, items: [v.photo], recordings: [v], body: '', note: v.photo.caption || '' });

/** The heading an entry goes under: its age when one person is picked, otherwise the year. */
function groupOf(q) {
  if (filter.who) {
    const p = q.people.find((x) => x.id === filter.who) || people.find((x) => x.id === filter.who);
    const months = monthsOld(p?.birthday, ageDay(q));
    if (months != null) return { key: `a${String(Math.floor(months / 12)).padStart(3, '0')}`, label: months < 12 ? 'Before turning 1' : `Age ${Math.floor(months / 12)}` };
  }
  return { key: `y${q.said_on.slice(0, 4)}`, label: q.said_on.slice(0, 4) };
}

function all() {
  return [...quotes.map((q) => ({ ...q, key: `q${q.id}` })), ...voices.map(asEntry)]
    .sort((a, b) => b.said_on.localeCompare(a.said_on) || b.key.localeCompare(a.key));
}

function shown() {
  const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
  const kinds = filter.kind === 'story' ? ['story', 'voice'] : [filter.kind];
  const list = all().filter((q) => (!filter.who || q.people.some((p) => p.id === filter.who))
    && (!filter.kind || kinds.includes(q.kind) || (filter.kind === 'voice' && q.recordings.length))
    && words.every((w) => `${q.body} ${q.note || ''} ${q.people.map((p) => p.name).join(' ')} ${q.added_by || ''} ${q.recordings.map((r) => r.name).join(' ')}`.toLowerCase().includes(w)));
  if (filter.order === 'old') list.reverse();
  return list;
}

function draw() {
  const any = quotes.length + voices.length > 0;
  $('q-empty').hidden = any;
  $('q-filters').hidden = !any;
  drawWhoFilter();
  const list = shown();
  $('q-none').hidden = !any || list.length > 0;
  const out = [];
  let group = null, section = null;
  for (const q of list) {
    const g = groupOf(q);
    if (g.key !== group) {
      group = g.key;
      section = el('section', 'q-group');
      section.append(el('h3', 'q-group-head', g.label));
      out.push(section);
    }
    section.append(card(q));
  }
  $('q-list').replaceChildren(...out);
}

const el = (tag, className, textContent) => Object.assign(document.createElement(tag), { className, ...(textContent != null ? { textContent } : {}) });
const button = (className, text) => Object.assign(el('button', className, text), { type: 'button' });

function card(q) {
  const voice = q.kind === 'voice';
  const c = el('article', `q-card is-${voice ? 'story is-voice' : q.kind}`);
  c.dataset.key = q.key;
  c.append(el('p', 'q-kind', voice ? '🎙 Told out loud' : `${KIND_TEXT[q.kind].icon} ${KIND_TEXT[q.kind].name}`));

  if (voice) {
    c.append(el('p', 'q-teller', `${q.name} told the story of this photo${q.note ? `: “${q.note}”` : ''}`));
  } else if (q.kind === 'story') {
    if (q.note) c.append(el('h4', 'q-title', q.note));
    if (q.body !== '(Recorded)') {
      const body = el('p', 'q-story', q.body);
      c.append(body);
      if (q.body.length > LONG_STORY) {
        body.classList.add('is-long');
        const more = button('link small-text', 'Read more');
        more.addEventListener('click', () => { const open = body.classList.toggle('is-long'); more.textContent = open ? 'Read more' : 'Show less'; });
        c.append(more);
      }
    }
  } else {
    c.append(el('p', 'q-said', `“${q.body}”`));
    if (q.note) c.append(el('p', 'q-note', q.note));
  }

  if (q.recordings.length) {
    const list = el('ul', 'q-recordings');
    for (const r of q.recordings) {
      const li = document.createElement('li');
      const label = voice ? (r.seconds ? clock(r.seconds) : '') : `🎙 ${r.name}${r.seconds ? ` · ${clock(r.seconds)}` : ''}`;
      if (label) li.append(el('span', 'small-text muted', label));
      li.append(Object.assign(document.createElement('audio'), { controls: true, preload: 'none', src: `/media/${encodeURI(r.r2_key)}` }));
      list.append(li);
    }
    c.append(list);
  }

  if (q.items.length) {
    const strip = el('div', 'q-items');
    q.items.slice(0, ITEMS_SHOWN).forEach((p, i) => {
      const t = tile(p, { onClick: () => openItems(q.items, i) });
      if (i === ITEMS_SHOWN - 1 && q.items.length > ITEMS_SHOWN) t.append(el('span', 'q-more', `+${q.items.length - ITEMS_SHOWN + 1}`));
      strip.append(t);
    });
    c.append(strip);
  }

  const who = el('p', 'q-who');
  const names = q.people.length ? q.people : [{ name: voice ? 'The photo' : 'Someone' }];
  names.forEach((p, i) => {
    if (i) who.append(i === names.length - 1 ? ' and ' : ', ');
    who.append(el('strong', '', p.name));
    const age = p.birthday ? ageText(p.birthday, q) : '';
    if (age) who.append(el('span', 'q-age-tag', age));
  });
  who.append(el('span', 'muted', ` · ${whenText(q)}`));
  c.append(who);

  const foot = el('p', 'q-foot muted small-text');
  if (voice) {
    const open = button('link small-text', 'Open the photo');
    open.addEventListener('click', () => openItems(q.items, 0));
    foot.append(open);
  } else {
    if (q.added_by) foot.append(`Added by ${q.added_by} `);
    const edit = button('link small-text', 'Edit');
    edit.addEventListener('click', () => openQuoteForm({ quote: quotes.find((x) => x.id === q.id), onSaved: saved, onDeleted: deleted }));
    foot.append(edit);
  }
  c.append(foot);
  return c;
}

function drawWhoFilter() {
  const counts = new Map();
  for (const q of all()) for (const p of q.people) counts.set(p.id, (counts.get(p.id) || 0) + 1);
  const withAny = people.filter((p) => counts.has(p.id)).sort(kidsFirst);
  if (filter.who && !counts.has(filter.who)) filter.who = null;
  const chip = (text, id) => {
    const b = button('chip-toggle', text);
    b.setAttribute('aria-pressed', String(filter.who === id));
    b.addEventListener('click', () => { filter.who = id; draw(); });
    return b;
  };
  $('q-who').replaceChildren(chip('Everyone', null), ...withAny.map((p) => chip(`${p.name} (${counts.get(p.id)})`, p.id)));
  $('q-who').hidden = withAny.length < 2;
}

/** Opens the photo screen on items[index], with the full details the photo screen shows. */
async function openItems(items, index) {
  const { photos } = await api(`/api/photos?ids=${items.map((p) => encodeURIComponent(p.id)).join(',')}`).catch(() => ({ photos: [] }));
  const byId = new Map(photos.map((p) => [p.id, p]));
  const list = items.map((p) => byId.get(p.id)).filter(Boolean);
  const at = list.findIndex((p) => p.id === items[index].id);
  if (list.length) showPhotos(list, Math.max(0, at));
}

// ---- Adding, changing, deleting ----

function saved(quote) {
  const had = quotes.some((x) => x.id === quote.id);
  quotes = had ? quotes.map((x) => (x.id === quote.id ? quote : x)) : [...quotes, quote];
  if (!had) {
    if (filter.who && !quote.people.some((p) => p.id === filter.who)) filter.who = null;
    if (filter.kind && filter.kind !== quote.kind) { filter.kind = ''; drawKindFilter(); }
  }
  draw();
  document.querySelector(`[data-key="q${quote.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function deleted(q) {
  quotes = quotes.filter((x) => x.id !== q.id);
  draw();
  clearTimeout(undoTimer);
  $('q-toast-text').textContent = `Deleted ${q.kind === 'story' ? 'the story' : 'it'}.`;
  $('q-toast').hidden = false;
  $('q-undo').onclick = async () => {
    $('q-toast').hidden = true;
    const { quote } = await api(`/api/quotes/${q.id}/restore`, { method: 'POST' });
    saved(quote);
  };
  undoTimer = setTimeout(() => { $('q-toast').hidden = true; }, 20000);
}

function drawKindFilter() {
  for (const b of $('q-kinds').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.kind === filter.kind));
}

async function init() {
  await setupPage();
  ({ quotes, people, voices } = await api('/api/quotes'));
  quotePeople(people);
  draw();

  $('q-add').addEventListener('click', () => openQuoteForm({ onSaved: saved, onDeleted: deleted }));
  for (const b of $('q-kinds').querySelectorAll('button')) b.addEventListener('click', () => { filter.kind = b.dataset.kind; drawKindFilter(); draw(); });
  $('q-search').addEventListener('input', () => { filter.text = $('q-search').value; draw(); });
  $('q-order').addEventListener('change', () => { filter.order = $('q-order').value; draw(); });
}

init();
