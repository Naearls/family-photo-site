// Growing up (a view on the timeline page): one photo of a child for each month, year, or year of
// age, side by side. The site picks a photo where they're on their own when it can; anyone can choose
// a different one. A spot with no photos of its own borrows the closest photo from just before or after
// it (up to CLOSE_BY_DAYS away), so a child photographed a week before their birthday isn't "missing".
import { $, MONTHS, SHORT_MONTH, ageAt, api, asDate, noPicture, pad, tile } from './common.js';
import { showPhotos } from './viewer.js';
import { closeOnBackdrop } from './dialog-close.js';

let people = [], person = null, photos = [], picks = {}, step = 'year', started = false;

/** Which period a photo belongs to, e.g. "2024", "2024-06" or "age-3". */
export function periodOf(takenAt, step, birthday) {
  if (step === 'month') return takenAt.slice(0, 7);
  if (step === 'year') return takenAt.slice(0, 4);
  if (!birthday || takenAt.slice(0, 10) < birthday) return null;
  return `age-${fullYears(birthday, takenAt.slice(0, 10))}`;
}

/** Every period from the first photo to the last, so gaps show. */
export function periodsBetween(first, last, step) {
  const out = [];
  if (step === 'age') {
    for (let n = +first.slice(4); n <= +last.slice(4); n++) out.push(`age-${n}`);
  } else if (step === 'year') {
    for (let y = +first; y <= +last; y++) out.push(String(y));
  } else {
    let [y, m] = first.split('-').map(Number);
    const [ly, lm] = last.split('-').map(Number);
    while (y < ly || (y === ly && m <= lm)) { out.push(`${y}-${pad(m)}`); m++; if (m > 12) { m = 1; y++; } }
  }
  return out;
}

const addYears = (date, n) => {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate();
  return `${y + n}-${pad(m)}-${pad(Math.min(d, last))}`;
};
const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** Whole years old on a date (negative before birth). */
const fullYears = (bd, date) => {
  const [by, bm, bdd] = bd.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bdd) ? 1 : 0);
};

/** First and last day of a period, "YYYY-MM-DD". */
export function periodRange(period, birthday) {
  if (period.startsWith('age-')) {
    const n = +period.slice(4);
    return { from: addYears(birthday, n), to: dayBefore(addYears(birthday, n + 1)) };
  }
  if (period.length === 4) return { from: `${period}-01-01`, to: `${period}-12-31` };
  const [y, m] = period.split('-').map(Number);
  return { from: `${period}-01`, to: `${period}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}` };
}

function labels(period) {
  const bd = person.birthday;
  if (period.startsWith('age-')) {
    const n = +period.slice(4);
    const r = periodRange(period, bd);
    return { main: n === 0 ? 'First year' : `Age ${n}`, sub: `${SHORT_MONTH.format(asDate(r.from))} – ${SHORT_MONTH.format(asDate(r.to))}` };
  }
  if (period.length === 4) {
    if (!bd || period < bd.slice(0, 4)) return { main: period, sub: '' };
    const start = fullYears(bd, `${period}-01-01`), end = fullYears(bd, `${period}-12-31`);
    return { main: period, sub: start < 0 ? 'Born this year' : start === end ? `Age ${start}` : `Age ${start}–${end}` };
  }
  const mid = `${period}-15`;
  return { main: `${MONTHS[+period.slice(5) - 1].slice(0, 3)} ${period.slice(0, 4)}`, sub: bd ? ageAt(bd, mid) || '' : '' };
}

/** How far outside a spot (in days) the site will look for a photo when the spot has none of its own. */
export const CLOSE_BY_DAYS = { age: 92, year: 92, month: 14 };

const dayNum = (date) => Math.round(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86400000);

/** Days a photo falls outside a period's range: negative before it, positive after, 0 inside. */
export function daysOutside(takenAt, range) {
  const d = dayNum(takenAt), from = dayNum(range.from), to = dayNum(range.to);
  return d < from ? d - from : d > to ? d - to : 0;
}

/**
 * Photos close to (but outside) a period, closest first, for a spot with none of its own.
 * `skip` holds photos already shown in their own spot, so the same picture isn't shown twice.
 */
export function closeBy(period, step, birthday, photos, skip = new Set()) {
  const range = periodRange(period, birthday), max = CLOSE_BY_DAYS[step];
  return photos
    .map((p) => ({ p, off: daysOutside(p.taken_at, range) }))
    .filter(({ p, off }) => off !== 0 && Math.abs(off) <= max && !skip.has(p.id))
    .sort((a, b) => (Math.abs(a.off) - Math.abs(b.off)) || (a.p.people_count - b.p.people_count) || (noPicture(a.p) - noPicture(b.p)))
    .map(({ p, off }) => ({ ...p, off }));
}

/** "3 weeks before", "2 days after", "1 month before" for a borrowed photo. */
export function offLabel(off) {
  const n = Math.abs(off), side = off < 0 ? 'before' : 'after';
  const [k, unit] = n < 14 ? [n, 'day'] : n < 60 ? [Math.round(n / 7), 'week'] : [Math.round(n / 30.4), 'month'];
  return `${k} ${unit}${k === 1 ? '' : 's'} ${side}`;
}

/** The photo the site shows for a period when nobody chose one: someone on their own if possible. */
export function autoPick(list) {
  return [...list].sort((a, b) => (a.people_count - b.people_count) || (noPicture(a) - noPicture(b)) || a.taken_at.localeCompare(b.taken_at))[0];
}

/** Shows the Growing up view (the timeline page has already set itself up). Remembers where it was. */
export async function startGrowing() {
  if (started) { if (person) draw(); return; }
  started = true;
  ({ people } = await api('/api/filters'));
  people = people.filter((p) => p.count > 0).sort((a, b) => (!!b.birthday - !!a.birthday) || a.name.localeCompare(b.name));
  const params = new URLSearchParams(location.search);
  if (!people.length) {
    $('grow-note').textContent = 'Once photos have names on them (from the admin page or @names in emails), each person gets a growing-up view here.';
    $('steps').hidden = true;
    return;
  }
  for (const p of people) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: p.name.split(' ')[0] });
    b.title = p.name; b.dataset.id = p.id;
    b.addEventListener('click', () => choosePerson(p.id));
    $('kids').append(b);
  }
  for (const b of $('steps').querySelectorAll('button')) b.addEventListener('click', () => { step = b.dataset.step; draw(); });
  $('choose-close').addEventListener('click', () => $('choose').close());
  closeOnBackdrop($('choose'));
  const wanted = people.find((p) => String(p.id) === params.get('person')) || people[0];
  if (['age', 'year', 'month'].includes(params.get('by'))) step = params.get('by');
  else step = wanted.birthday ? 'age' : 'year';
  choosePerson(wanted.id, true);
}

async function choosePerson(id, keepStep = false) {
  person = people.find((p) => p.id === id);
  for (const b of $('kids').children) b.setAttribute('aria-pressed', b.dataset.id === String(id));
  if (!keepStep && step === 'age' && !person.birthday) step = 'year';
  ({ photos, picks } = await api(`/api/growing?person=${id}`));
  draw();
}

function draw() {
  if (step === 'age' && !person.birthday) step = 'year';
  history.replaceState(null, '', `?grow=1&person=${person.id}&by=${step}`);
  for (const b of $('steps').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', b.dataset.step === step);
    if (b.dataset.step === 'age') b.hidden = !person.birthday;
  }
  const byPeriod = new Map();
  for (const p of photos) {
    const k = periodOf(p.taken_at, step, person.birthday);
    if (!k) continue;
    if (!byPeriod.has(k)) byPeriod.set(k, []);
    byPeriod.get(k).push(p);
  }
  const keys = [...byPeriod.keys()].sort((a, b) => (step === 'age' ? +a.slice(4) - +b.slice(4) : a.localeCompare(b)));
  const grow = $('grow');
  grow.replaceChildren();
  grow.classList.toggle('by-month', step === 'month');
  $('grow-note').textContent = !keys.length
    ? `No photos of ${person.name} yet.`
    : `${person.name}, ${photos.length} photo${photos.length === 1 ? '' : 's'}. Tap any one to choose a different photo for that spot.${person.birthday ? '' : ' Add a birthday on the admin page to see each year of age.'}`;
  if (!keys.length) return;
  const periods = periodsBetween(keys[0], keys.at(-1), step);
  // Spots with photos of their own first, so a spot that borrows doesn't repeat a picture shown elsewhere.
  const shown = new Map();
  for (const period of periods) {
    const list = byPeriod.get(period) || [];
    if (list.length) shown.set(period, list.find((p) => p.id === picks[period]) || autoPick(list));
  }
  const usedIds = new Set([...shown.values()].map((p) => p.id));
  for (const period of periods) {
    const list = byPeriod.get(period) || [];
    const { main, sub } = labels(period);
    const card = document.createElement('figure');
    card.className = 'grow-card';
    let chosen = shown.get(period), near = [];
    if (!chosen) {
      near = closeBy(period, step, person.birthday, photos, usedIds);
      chosen = near.find((p) => p.id === picks[period]) || near[0] || null;
      if (chosen) usedIds.add(chosen.id);
    }
    const choices = list.length ? list : near;
    if (chosen) {
      card.append(tile(chosen, { onClick: () => openChooser(period, choices, !list.length) }));
    } else {
      card.append(Object.assign(document.createElement('div'), { className: 'tile none', textContent: 'No photo' }));
    }
    const cap = document.createElement('figcaption');
    cap.append(Object.assign(document.createElement('strong'), { textContent: main }));
    if (sub) cap.append(Object.assign(document.createElement('span'), { textContent: sub }));
    if (chosen && !list.length) cap.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: `Closest photo, ${offLabel(chosen.off)}` }));
    if (list.length > 1) cap.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: `${list.length} photos` }));
    card.append(cap);
    grow.append(card);
  }
}

function openChooser(period, list, borrowed = false) {
  const { main } = labels(period);
  $('choose-title').textContent = `${person.name.split(' ')[0]}: ${main}${borrowed ? ' (closest photos, none from this time)' : ''}`;
  const grid = $('choose-grid');
  grid.replaceChildren();
  const current = picks[period];
  for (const p of list) {
    const t = tile(p, { onClick: async () => {
      await api('/api/growing/pick', { method: 'PUT', body: JSON.stringify({ personId: person.id, period, photoId: p.id }) });
      picks[period] = p.id;
      $('choose').close();
      draw();
    } });
    if (p.id === current) t.classList.add('picked');
    grid.append(t);
  }
  $('choose-auto').hidden = !current;
  $('choose-auto').onclick = async () => {
    await api('/api/growing/pick', { method: 'PUT', body: JSON.stringify({ personId: person.id, period, photoId: null }) });
    delete picks[period];
    $('choose').close();
    draw();
  };
  $('choose-view').onclick = async () => {
    const r = periodRange(period, person.birthday);
    if (borrowed) { // no photos of its own: show the close-by ones instead
      const days = CLOSE_BY_DAYS[step] * 86400000;
      r.from = new Date(Date.parse(`${r.from}T00:00:00Z`) - days).toISOString().slice(0, 10);
      r.to = new Date(Date.parse(`${r.to}T00:00:00Z`) + days).toISOString().slice(0, 10);
    }
    const full = [];
    let offset = 0;
    while (offset !== null) {
      const data = await api(`/api/photos?person=${person.id}&q=${encodeURIComponent(`${r.from} to ${r.to}`)}&offset=${offset}`);
      full.push(...data.photos); offset = data.nextOffset;
    }
    $('choose').close();
    showPhotos(full.reverse(), 0);
  };
  $('choose').showModal();
}

