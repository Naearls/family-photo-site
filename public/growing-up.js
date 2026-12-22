// Growing up (a view on the timeline page): one photo of a child for each month, year, or year of
// age, side by side. The site picks a photo where they're on their own when it can; anyone can choose
// a different one. A month or year with no photos of its own borrows the closest photo from just before
// or after it (up to CLOSE_BY_DAYS away). Each year of age shows the photo closest to that birthday,
// within AGE_WINDOW_DAYS either side, so two ages never share a photo (or a day).
// Who is offered is chosen on the page itself: a search box adds anyone with photos, × takes them off.
// Tapping names ticks them (`sel`): one ticked shows that person by age/year/month; two or more with birthdays
// show side by side automatically.
// The list is remembered on this device (GROW_KEY); until it's been changed, it's the people with a birthday.
// "Side by side" puts two or more children next to each other at the same age: a row for each month of age
// (up to SIDE_MAX_MONTHS) or each year of age, with "At <age>" to show just one age, big.
import { $, MONTHS, SHORT_DAY, SHORT_MONTH, ageAt, api, asDate, noPicture, pad, tile } from './common.js';
import { showPhotos } from './viewer.js';
import { pickable, pickPhotos } from './pick-photos.js';
import { closeOnBackdrop } from './dialog-close.js';

let everyone = [], people = [], sel = [], singleStep = 'age', person = null, photos = [], picks = {}, step = 'year', started = false;
// Side by side: who is shown, by month or year of age, one age only ('' = every age), and each person's photos.
const side = { ids: [], unit: 'month', at: '', look: 'collage' };
// Remembered on this device: Collage or Grid, and the order the kids were dragged into.
const GROW_KEY = 'fp_grow_people', LOOK_KEY = 'fp_side_look', ORDER_KEY = 'fp_side_order', TILT_KEY = 'fp_side_tilts';
const remembered = (k, fallback) => { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } };
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const loaded = new Map(); // person id -> { photos, picks }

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
    return { main: n === 0 ? 'Newborn' : `Age ${n}`, sub: n === 0 ? `Born ${SHORT_MONTH.format(asDate(bd))}` : `Birthday ${SHORT_MONTH.format(asDate(addYears(bd, n)))}` };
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

/** How far either side of a birthday (in days) a photo still counts for that year of age: about 3 months. */
export const AGE_WINDOW_DAYS = 92;

/** The days that count for age `n`: a few months either side of that birthday, never before birth. */
export function ageWindow(n, birthday) {
  const day = addYears(birthday, n), shift = (k) => new Date((dayNum(day) + k) * 86400000).toISOString().slice(0, 10);
  return { day, from: n === 0 ? birthday : shift(-AGE_WINDOW_DAYS), to: shift(AGE_WINDOW_DAYS) };
}

/**
 * Photos for one year of age, best first: closest to the birthday, with a nudge toward photos of the
 * child on their own (up to 30 days' worth) and away from files with no picture. Each has `off`, days
 * from the birthday (negative before).
 */
export function aroundBirthday(n, birthday, photos) {
  const w = ageWindow(n, birthday), day = dayNum(w.day);
  const score = (x) => Math.abs(x.off) + 10 * Math.min(3, Math.max(0, (x.people_count || 1) - 1)) + 60 * noPicture(x);
  return photos
    .filter((p) => p.taken_at.slice(0, 10) >= w.from && p.taken_at.slice(0, 10) <= w.to)
    .map((p) => ({ ...p, off: dayNum(p.taken_at) - day }))
    .sort((a, b) => (score(a) - score(b)) || (Math.abs(a.off) - Math.abs(b.off)) || a.taken_at.localeCompare(b.taken_at));
}

/** Every year of age from the first to the last that has a photo near its birthday, each with its photos. */
export function ageSpots(photos, birthday) {
  const dated = photos.filter((p) => p.taken_at.slice(0, 10) >= birthday);
  if (!dated.length) return [];
  const last = new Date((dayNum(dated.at(-1).taken_at) + AGE_WINDOW_DAYS) * 86400000).toISOString().slice(0, 10);
  const spots = [];
  for (let n = 0; n <= fullYears(birthday, last); n++) spots.push({ period: `age-${n}`, list: aroundBirthday(n, birthday, dated) });
  while (spots.length && !spots[0].list.length) spots.shift();
  while (spots.length && !spots.at(-1).list.length) spots.pop();
  return spots;
}

/** "On the birthday", "3 days after the birthday", "2 months before the birthday". */
export function birthdayLabel(off) {
  return off === 0 ? 'On the birthday' : `${offLabel(off)} the birthday`;
}

/** The photo the site shows for a period when nobody chose one: someone on their own if possible. */
export function autoPick(list) {
  return [...list].sort((a, b) => (a.people_count - b.people_count) || (noPicture(a) - noPicture(b)) || a.taken_at.localeCompare(b.taken_at))[0];
}

/** Side by side by month of age goes this far (through age 4); after that, years of age. */
export const SIDE_MAX_MONTHS = 48;
/** How far either side of a month-birthday (in days) a photo still counts for that month of age. */
export const MONTH_WINDOW_DAYS = 15;

/** `date` plus `n` months, "YYYY-MM-DD" (the 31st becomes the month's last day). */
export function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const t = y * 12 + (m - 1) + n, ny = Math.floor(t / 12), nm = (t % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, new Date(Date.UTC(ny, nm, 0)).getUTCDate()))}`;
}

/** The month of age a date is nearest to (4 for a day closer to 4 months than to 3 or 5), null before birth. */
export function nearestMonth(birthday, date) {
  date = date.slice(0, 10);
  if (!birthday || date < birthday) return null;
  const [by, bm] = birthday.split('-').map(Number), [y, m] = date.split('-').map(Number);
  let k = (y - by) * 12 + (m - bm);
  if (addMonths(birthday, k) > date) k--;
  const d = dayNum(date);
  return d - dayNum(addMonths(birthday, k)) <= dayNum(addMonths(birthday, k + 1)) - d ? k : k + 1;
}

/**
 * Photos for one month of age, best first: taken nearest to that month-birthday (within MONTH_WINDOW_DAYS),
 * nudged toward the child on their own. A photo only ever counts for its nearest month. `off` is days from it.
 */
export function aroundMonth(n, birthday, photos) {
  const day = dayNum(addMonths(birthday, n));
  const score = (x) => Math.abs(x.off) + 3 * Math.min(3, Math.max(0, (x.people_count || 1) - 1)) + 20 * noPicture(x);
  return photos
    .filter((p) => nearestMonth(birthday, p.taken_at) === n)
    .map((p) => ({ ...p, off: dayNum(p.taken_at) - day }))
    .filter((p) => Math.abs(p.off) <= MONTH_WINDOW_DAYS)
    .sort((a, b) => (score(a) - score(b)) || (Math.abs(a.off) - Math.abs(b.off)) || a.taken_at.localeCompare(b.taken_at));
}

/** The saved-choice key for an age: "agem-4" (4 months) or "age-4" (4 years, the same as Growing up's). */
export const sidePeriod = (unit, n) => (unit === 'month' ? `agem-${n}` : `age-${n}`);

/** "Newborn", "1 month", "18 months", "Age 3". */
export function sideAgeName(period) {
  const n = +period.slice(period.indexOf('-') + 1);
  if (n === 0) return 'Newborn';
  return period.startsWith('agem-') ? `${n} month${n === 1 ? '' : 's'}` : `Age ${n}`;
}

/** For "At ___": "birth", "4 months", "age 3". */
export function sideAtName(period) {
  const n = +period.slice(period.indexOf('-') + 1);
  return n === 0 ? 'birth' : period.startsWith('agem-') ? `${n} month${n === 1 ? '' : 's'}` : `age ${n}`;
}

/**
 * Rows for side by side: one per month (or year) of age that at least one of `kids` has a photo near.
 * kids: [{ id, birthday, photos }]. Each row: { period, n, lists: { [id]: photos best first } }.
 */
export function sideRows(kids, unit) {
  const rows = [];
  const most = unit === 'month' ? SIDE_MAX_MONTHS : Math.max(0, ...kids.flatMap((k) => k.photos.map((p) => fullYears(k.birthday, p.taken_at.slice(0, 10)) + 1)));
  for (let n = 0; n <= most; n++) {
    const lists = {};
    let any = false;
    for (const k of kids) {
      const dated = k.photos.filter((p) => p.taken_at.slice(0, 10) >= k.birthday);
      lists[k.id] = unit === 'month' ? aroundMonth(n, k.birthday, dated) : aroundBirthday(n, k.birthday, dated);
      any ||= lists[k.id].length > 0;
    }
    if (any) rows.push({ period: sidePeriod(unit, n), n, lists });
  }
  return rows;
}

/** Shows the Growing up view (the timeline page has already set itself up). Remembers where it was. */
export async function startGrowing() {
  if (started) { if (person) draw(); return; }
  started = true;
  ({ people: everyone } = await api('/api/filters'));
  everyone = everyone.filter((p) => p.count > 0);
  const params = new URLSearchParams(location.search);
  const saved = remembered(GROW_KEY, null);
  const ids = saved == null ? everyone.filter((p) => p.birthday).map((p) => p.id) : saved.split(',').map(Number);
  // Someone linked to (?person= or ?people=) is added for this visit.
  for (const id of [params.get('person'), ...(params.get('people') || '').split(',')].map(Number)) if (id && !ids.includes(id)) ids.push(id);
  people = ids.map((id) => everyone.find((p) => p.id === id)).filter(Boolean).sort(byKids);
  setUpSearch();
  drawChips();
  for (const b of $('steps').querySelectorAll('button')) b.addEventListener('click', () => { step = singleStep = b.dataset.step; draw(); });
  for (const b of $('side-bar').querySelectorAll('[data-unit]')) b.addEventListener('click', () => { side.unit = b.dataset.unit; side.at = ''; draw(); });
  $('side-age').addEventListener('change', () => { side.at = $('side-age').value; draw(); });
  side.look = remembered(LOOK_KEY, 'collage') === 'grid' ? 'grid' : 'collage';
  for (const b of $('side-bar').querySelectorAll('[data-look]')) b.addEventListener('click', () => { side.look = b.dataset.look; remember(LOOK_KEY, side.look); draw(); });
  $('choose-close').addEventListener('click', () => $('choose').close());
  closeOnBackdrop($('choose'));
  if (!people.length) return noOne();
  const wanted = people.find((p) => String(p.id) === params.get('person')) || people[0];
  if (['age', 'year', 'month'].includes(params.get('by'))) singleStep = params.get('by');
  if (params.get('ages') === 'year') side.unit = 'year';
  side.at = /^agem?-\d{1,3}$/.test(params.get('at') || '') ? params.get('at') : '';
  if (params.get('by') === 'side') {
    sel = (params.get('people') || '').split(',').map(Number).filter((id) => people.some((p) => p.id === id));
    if (!sel.length) sel = people.filter((p) => p.birthday).map((p) => p.id); // the old Side by side link: every kid
  }
  if (!sel.length) sel = [wanted.id];
  person = wanted;
  showSelection();
}

/**
 * Shows whoever is ticked: two or more with a birthday side by side (in the order last dragged into), otherwise the
 * one person (the last one ticked) by age, year or month.
 */
function showSelection() {
  const born = sel.filter((id) => people.find((p) => p.id === id)?.birthday);
  if (born.length >= 2) {
    step = 'side';
    side.ids = inSavedOrder(born);
    person = people.find((p) => p.id === sel.at(-1)) || person;
    return draw();
  }
  step = singleStep;
  const id = sel.at(-1) ?? people[0].id;
  sel = [id]; // one person shown, so only their name is ticked
  person = people.find((p) => p.id === id);
  if (step === 'age' && !person.birthday) step = 'year';
  loadPerson(id).then(() => { if (step !== 'side' && person.id === id) draw(); });
}

/** A name was tapped: tick or untick it (one always stays ticked). */
function tapPerson(id) {
  if (sel.includes(id)) { if (sel.length > 1) sel = sel.filter((x) => x !== id); }
  else sel = [...sel, id];
  showSelection();
}

/** Kids first (people with a birthday), then by name. */
const byKids = (a, b) => (!!b.birthday - !!a.birthday) || a.name.localeCompare(b.name);

/** Nobody picked yet: just the search box and a hint. */
function noOne() {
  person = null;
  $('steps').hidden = true; $('side-bar').hidden = true;
  $('grow').replaceChildren();
  $('grow').classList.remove('side', 'side-one');
  $('grow-note').textContent = everyone.length
    ? 'Search for someone above to see them growing up.'
    : 'Once photos have names on them (from Review or @names in emails), each person gets a growing-up view here.';
}

/** The chosen people as chips (tap to show them, × to take them off), from `people`. */
function drawChips() {
  $('kids').replaceChildren(...people.map((p) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle', textContent: p.name.split(' ')[0] });
    b.title = p.name; b.dataset.id = p.id; b.dataset.name = p.name;
    b.addEventListener('click', () => tapPerson(p.id));
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 'grow-chip-x', textContent: '×' });
    x.setAttribute('aria-label', `Take ${p.name} off Growing up`);
    x.addEventListener('click', () => removePerson(p.id));
    const wrap = Object.assign(document.createElement('span'), { className: 'grow-chip' });
    wrap.append(b, x);
    return wrap;
  }));
}

const saveChosen = () => remember(GROW_KEY, people.map((p) => p.id).join(','));

/** Adds someone from the search box and shows them (or adds them to side by side). */
function addPerson(id) {
  const p = everyone.find((x) => x.id === id);
  if (!p) return;
  if (!people.includes(p)) { people = [...people, p].sort(byKids); saveChosen(); drawChips(); }
  $('grow-search').value = ''; drawSuggest();
  if (!sel.includes(id)) sel = [...sel, id];
  showSelection();
}

/** Takes someone off the list (on this device); shows the next person, or the hint when nobody's left. */
function removePerson(id) {
  people = people.filter((p) => p.id !== id);
  sel = sel.filter((x) => x !== id);
  saveChosen(); drawChips();
  if (!people.length) return noOne();
  if (!sel.length) sel = [people[0].id];
  showSelection();
}

/** The "Add someone" box: matching names from everyone with photos who isn't listed yet. */
function setUpSearch() {
  const box = $('grow-search');
  box.addEventListener('input', drawSuggest);
  box.addEventListener('focus', drawSuggest);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { box.value = ''; drawSuggest(); }
    if (e.key === 'Enter') { e.preventDefault(); $('grow-suggest').querySelector('li')?.click(); }
  });
  box.addEventListener('blur', () => setTimeout(() => { $('grow-suggest').hidden = true; }, 200));
}

function drawSuggest() {
  const q = $('grow-search').value.trim().toLowerCase();
  const list = $('grow-suggest');
  const matches = (name) => name.split(/\s+/).some((w) => w.startsWith(q)) || (q.length > 1 && name.includes(q));
  const hits = q ? everyone.filter((p) => !people.includes(p) && matches(p.name.toLowerCase())) : [];
  list.replaceChildren(...hits.slice(0, 8).map((p) => {
    const li = document.createElement('li');
    li.append(p.name, Object.assign(document.createElement('small'), { textContent: `${p.count} photo${p.count === 1 ? '' : 's'}` }));
    li.addEventListener('mousedown', (e) => e.preventDefault()); // keep the box focused
    li.addEventListener('click', () => addPerson(p.id));
    return li;
  }));
  if (q && !hits.length) list.append(Object.assign(document.createElement('li'), { className: 'muted', textContent: `Nobody called “${$('grow-search').value.trim()}” with photos.` }));
  list.hidden = !list.childElementCount;
}

async function choosePerson(id) {
  person = people.find((p) => p.id === id);
  await loadPerson(id);
  draw();
}

/** One person's photos and chosen photos, fetched once per visit. */
async function loadPerson(id) {
  if (!loaded.has(id)) {
    const { photos, picks } = await api(`/api/growing?person=${id}`);
    loaded.set(id, { photos, picks });
  }
  return loaded.get(id);
}

function draw() {
  if (step === 'age' && !person.birthday) step = 'year';
  for (const b of $('steps').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', b.dataset.step === step);
    if (b.dataset.step === 'age') b.hidden = !person.birthday;
  }
  $('side-bar').hidden = step !== 'side';
  $('steps').hidden = step === 'side'; // side by side has its own bar (by month/year of age, Collage/Grid)
  $('grow').classList.remove('side', 'side-one');
  if (step === 'side') return drawSide();
  for (const b of $('kids').querySelectorAll('[data-id]')) { b.disabled = false; b.title = b.dataset.name; b.setAttribute('aria-pressed', b.dataset.id === String(person.id)); }
  if (!loaded.has(person.id)) return choosePerson(person.id);
  ({ photos, picks } = loaded.get(person.id));
  history.replaceState(null, '', `?grow=1&person=${person.id}&by=${step}`);
  if (step === 'age') return drawAges();
  const byPeriod = new Map();
  for (const p of photos) {
    const k = periodOf(p.taken_at, step, person.birthday);
    if (!k) continue;
    if (!byPeriod.has(k)) byPeriod.set(k, []);
    byPeriod.get(k).push(p);
  }
  const keys = [...byPeriod.keys()].sort();
  const grow = $('grow');
  grow.replaceChildren();
  grow.classList.toggle('by-month', step === 'month');
  note(keys.length);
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
    let chosen = shown.get(period), near = [];
    if (!chosen) {
      near = closeBy(period, step, person.birthday, photos, usedIds);
      chosen = near.find((p) => p.id === picks[period]) || near[0] || null;
      if (chosen) usedIds.add(chosen.id);
    }
    const lines = [];
    if (chosen && !list.length) lines.push(`Closest photo, ${offLabel(chosen.off)}`);
    if (list.length > 1) lines.push(`${list.length} photos`);
    grow.append(card(period, chosen, list.length ? list : near, lines, !list.length));
  }
}

/** The line above the photos: how many there are, and how to choose another one. */
function note(hasAny) {
  $('grow-note').textContent = !hasAny
    ? `No photos of ${person.name} yet.`
    : `${person.name}, ${photos.length} photo${photos.length === 1 ? '' : 's'}. Tap any one to choose a different photo for that spot.${person.birthday ? '' : ' Add a birthday on the admin page to see each year of age.'}`;
}

function card(period, chosen, choices, lines, borrowed) {
  const { main, sub } = labels(period);
  const fig = document.createElement('figure');
  fig.className = 'grow-card';
  if (chosen) fig.append(pickable(tile(chosen, { onClick: () => openChooser(period, choices, borrowed) }), chosen));
  else fig.append(Object.assign(document.createElement('div'), { className: 'tile none', textContent: 'No photo' }));
  const cap = document.createElement('figcaption');
  cap.append(Object.assign(document.createElement('strong'), { textContent: main }));
  if (sub) cap.append(Object.assign(document.createElement('span'), { textContent: sub }));
  for (const line of lines) cap.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: line }));
  fig.append(cap);
  return fig;
}

/** Years of age: the photo closest to each birthday (a few months either side), or one the family chose. */
function drawAges() {
  const grow = $('grow');
  grow.replaceChildren();
  grow.classList.remove('by-month');
  const spots = ageSpots(photos, person.birthday);
  note(spots.length);
  if (!spots.length && photos.length) $('grow-note').textContent += ` None are from within ${Math.round(AGE_WINDOW_DAYS / 30.4)} months of a birthday yet.`;
  for (const { period, list } of spots) {
    // A photo the family chose stays, even one from further off (chosen back when any photo that year counted).
    let chosen = list.find((p) => p.id === picks[period]);
    if (!chosen && picks[period]) {
      const p = photos.find((x) => x.id === picks[period]);
      if (p) chosen = { ...p, off: dayNum(p.taken_at) - dayNum(ageWindow(+period.slice(4), person.birthday).day) };
    }
    chosen ||= list[0] || null;
    const choices = chosen && !list.some((p) => p.id === chosen.id) ? [chosen, ...list] : list;
    const lines = [];
    if (chosen) lines.push(birthdayLabel(chosen.off));
    if (list.length > 1) lines.push(`${list.length} photos near this birthday`);
    grow.append(card(period, chosen, choices, lines, false));
  }
}

function openChooser(period, list, borrowed = false) {
  const { main } = labels(period);
  const extra = borrowed ? ' (closest photos, none from this time)' : period.startsWith('age-') ? ' (closest to the birthday first)' : '';
  chooser({ who: person, period, list, title: `${person.name.split(' ')[0]}: ${main}${extra}`, viewRange: () => {
    const r = period.startsWith('age-') ? ageWindow(+period.slice(4), person.birthday) : periodRange(period, person.birthday);
    if (borrowed) { // no photos of its own: show the close-by ones instead
      const days = CLOSE_BY_DAYS[step] * 86400000;
      r.from = new Date(Date.parse(`${r.from}T00:00:00Z`) - days).toISOString().slice(0, 10);
      r.to = new Date(Date.parse(`${r.to}T00:00:00Z`) + days).toISOString().slice(0, 10);
    }
    return r;
  } });
}

/**
 * The "choose a different photo" sheet for one person and spot. The choice is saved for everyone; Growing up
 * and Side by side share it for years of age. viewRange() gives the dates "View these photos full size" shows.
 */
function chooser({ who, period, list, title, viewRange }) {
  const mine = loaded.get(who.id).picks;
  $('choose-title').textContent = title;
  const grid = $('choose-grid');
  grid.replaceChildren();
  const current = mine[period];
  for (const p of list) {
    const t = tile(p, { onClick: async () => {
      await api('/api/growing/pick', { method: 'PUT', body: JSON.stringify({ personId: who.id, period, photoId: p.id }) });
      mine[period] = p.id;
      $('choose').close();
      draw();
    } });
    if (p.id === current) t.classList.add('picked');
    grid.append(t);
  }
  $('choose-auto').hidden = !current;
  $('choose-auto').onclick = async () => {
    await api('/api/growing/pick', { method: 'PUT', body: JSON.stringify({ personId: who.id, period, photoId: null }) });
    delete mine[period];
    $('choose').close();
    draw();
  };
  $('choose-view').onclick = async () => {
    const r = viewRange();
    const full = [];
    let offset = 0;
    while (offset !== null) {
      const data = await api(`/api/photos?person=${who.id}&q=${encodeURIComponent(`${r.from} to ${r.to}`)}&offset=${offset}`);
      full.push(...data.photos); offset = data.nextOffset;
    }
    $('choose').close();
    showPhotos(full.reverse(), 0);
  };
  $('choose').showModal();
}

// ---- Side by side ----

/** Kids in the order last dragged into on this device (oldest first for anyone not placed yet). */
function inSavedOrder(ids) {
  const saved = String(remembered(ORDER_KEY, '')).split(',').map(Number);
  const born = (id) => people.find((p) => p.id === id)?.birthday || '';
  const rank = (id) => (saved.includes(id) ? saved.indexOf(id) : saved.length);
  return [...ids].sort((a, b) => (rank(a) - rank(b)) || born(a).localeCompare(born(b)));
}

/** Moves kid `id` to where kid `onto` is (the others shift along), keeps that order, and redraws. */
function moveKid(id, onto) {
  const ids = side.ids.filter((x) => x !== id);
  const at = ids.indexOf(onto), from = side.ids.indexOf(id), to = side.ids.indexOf(onto);
  ids.splice(from < to ? at + 1 : at, 0, id);
  side.ids = ids;
  sel = [...ids, ...sel.filter((x) => !ids.includes(x))];
  const all = inSavedOrder(people.filter((p) => p.birthday).map((p) => p.id)).filter((x) => !ids.includes(x));
  remember(ORDER_KEY, [...ids, ...all].join(','));
  draw();
}

async function drawSide() {
  for (const b of $('kids').querySelectorAll('[data-id]')) {
    const p = people.find((x) => String(x.id) === b.dataset.id);
    b.title = p.birthday ? p.name : `${p.name}: add a birthday on Admin > People to see them side by side`;
    b.setAttribute('aria-pressed', side.ids.includes(p.id));
  }
  for (const b of $('side-bar').querySelectorAll('[data-unit]')) b.setAttribute('aria-pressed', b.dataset.unit === side.unit);
  for (const b of $('side-bar').querySelectorAll('[data-look]')) b.setAttribute('aria-pressed', b.dataset.look === side.look);
  const q = new URLSearchParams({ grow: '1', by: 'side', people: side.ids.join(','), ages: side.unit });
  if (side.at) q.set('at', side.at);
  history.replaceState(null, '', `?${q}`.replace(/%2C/g, ','));
  const want = [...side.ids];
  const data = await Promise.all(want.map(loadPerson));
  if (step !== 'side' || want.join() !== side.ids.join()) return; // changed while loading
  // In the chosen order (oldest first until someone drags them about), the same at every age.
  const kids = want.map((id, i) => ({ ...people.find((p) => p.id === id), photos: data[i].photos, picks: data[i].picks }));
  const rows = sideRows(kids, side.unit);
  // "At" list: every age with a photo of anyone shown.
  const atBox = $('side-age');
  atBox.replaceChildren(new Option('every age', ''), ...rows.map((r) => new Option(sideAtName(r.period), r.period)));
  if (side.at && !rows.some((r) => r.period === side.at)) side.at = '';
  atBox.value = side.at;
  const grow = $('grow');
  grow.replaceChildren();
  grow.classList.remove('by-month');
  grow.classList.add('side');
  grow.classList.toggle('side-grid', side.look === 'grid');
  // Grouped rather than in one line: 3 make a triangle (2 over 1), 4 a square, 5 are 3 over 2.
  const cols = Math.ceil(Math.sqrt(kids.length)), phoneCols = Math.min(cols, 3);
  grow.style.setProperty('--cols', cols);
  grow.style.setProperty('--rows', Math.ceil(kids.length / (matchMedia('(max-width: 600px)').matches ? phoneCols : cols)));
  const names = kids.map((k) => k.name.split(' ')[0]);
  const left = sel.filter((id) => !side.ids.includes(id)).map((id) => people.find((p) => p.id === id)?.name.split(' ')[0]).filter(Boolean);
  $('grow-note').textContent = (left.length ? `${left.join(' and ')} ${left.length > 1 ? 'have' : 'has'} no birthday saved, so ${left.length > 1 ? 'aren’t' : 'isn’t'} shown. ` : '') + (!rows.length
      ? `No photos of ${names.join(' or ')} from near the same ${side.unit} of age yet.`
      : `${names.join(', ').replace(/, ([^,]*)$/, ' and $1')} at the same age. Tap a name to take them out. Tap a photo to choose a different one; drag ✥ to move someone${side.look === 'collage' ? '; press and hold (or right-click) a photo to select or tilt it' : ''}.`);
  const shown = side.at ? rows.filter((r) => r.period === side.at) : rows;
  grow.classList.toggle('side-one', !!side.at);
  if (side.at) grow.append(sideNav(rows));
  else if (shown.length) grow.append(saveAgesBar());
  for (const row of shown) grow.append(sideRow(row, kids));
}

/** ‹ Younger · Older › under "At 4 months", stepping through the ages that have photos. */
function sideNav(rows) {
  const i = rows.findIndex((r) => r.period === side.at);
  const nav = Object.assign(document.createElement('div'), { className: 'side-nav' });
  const go = (r, text) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: text, disabled: !r });
    if (r) b.addEventListener('click', () => { side.at = r.period; draw(); });
    return b;
  };
  const all = go({ period: '' }, 'Every age');
  const save = Object.assign(document.createElement('button'), { type: 'button', className: 'secondary side-save', textContent: 'Save as a picture' });
  save.addEventListener('click', () => busy(save, () => savePictures([growEl().querySelector('.side-row')], true)));
  nav.append(go(rows[i - 1], '‹ Younger'), all, go(rows[i + 1], 'Older ›'), save);
  return nav;
}

/** Each print's tilt (degrees) and nudge up or down (px), by its place, so the collage looks the same every time. */
const TILTS = [-4, 3, -2, 5, -5, 2, -3, 4, -1, 3.5];
const LIFTS = [0, 8, -4, 6, -8, 3, 7, -5, 4, -3];

function sideRow(row, kids) {
  const sec = Object.assign(document.createElement('section'), { className: 'side-row' });
  sec.dataset.period = row.period;
  const head = Object.assign(document.createElement('h3'), { className: 'side-head' });
  const name = sideAgeName(row.period);
  if (side.at) head.textContent = name;
  else {
    const open = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: name, title: 'Show just this age, bigger' });
    open.addEventListener('click', () => { side.at = row.period; draw(); scrollTo(0, 0); });
    head.append(open);
  }
  const cells = Object.assign(document.createElement('div'), { className: 'side-cells' });
  for (const k of kids) cells.append(sideCell({ ...row, kids }, k));
  sec.append(head, cells);
  return sec;
}

function sideCell(row, k) {
  const list = row.lists[k.id];
  let chosen = list.find((p) => p.id === k.picks[row.period]);
  // A photo chosen in Growing up from further off stays (years of age only).
  if (!chosen && k.picks[row.period]) {
    const p = k.photos.find((x) => x.id === k.picks[row.period]);
    if (p) chosen = { ...p, off: 0 };
  }
  chosen ||= list[0] || null;
  const choices = chosen && !list.some((p) => p.id === chosen.id) ? [chosen, ...list] : list;
  const fig = Object.assign(document.createElement('figure'), { className: 'grow-card print' });
  const i = row.kids.indexOf(k);
  fig.style.setProperty('--tilt', `${tiltOf(row.period, k.id) ?? TILTS[i % TILTS.length]}deg`);
  fig.style.setProperty('--lift', `${LIFTS[i % LIFTS.length]}px`);
  if (chosen) {
    const t = tile(chosen, { onClick: () => chooser({
      who: k, period: row.period, list: choices,
      title: `${k.name.split(' ')[0]}: ${sideAgeName(row.period)} (closest first)`,
      viewRange: () => {
        if (row.period.startsWith('age-')) return ageWindow(row.n, k.birthday);
        const day = dayNum(addMonths(k.birthday, row.n)), at = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
        return { from: at(day - MONTH_WINDOW_DAYS), to: at(day + MONTH_WINDOW_DAYS) };
      },
    }) });
    { // a print shows the whole picture, not the square tile; loaded now so "Save as a picture" has it
      const img = t.querySelector('img');
      if (img) img.loading = 'eager';
      if (img && chosen.thumb_key) { img.removeAttribute('srcset'); img.removeAttribute('sizes'); img.src = `/media/${encodeURI(chosen.thumb_key)}`; }
      if (img) evenSize(img);
    }
    // In the collage, press and hold (or right-click) opens the print's menu (Select this photo + tilt), so the
    // tile's own press-and-hold picking is off; ☐ Select and then tapping still ticks it.
    fig.append(pickable(t, chosen, { hold: side.look === 'grid' }));
    fig._photo = chosen;
  } else {
    // Not that age yet (their birthday for it is still to come): say so rather than "No photo".
    const due = row.period.startsWith('agem-') ? addMonths(k.birthday, row.n) : addMonths(k.birthday, 12 * row.n);
    const notYet = due > new Date().toISOString().slice(0, 10);
    if (notYet) fig.dataset.notYet = '1';
    fig.append(Object.assign(document.createElement('div'), { className: 'tile none', textContent: notYet ? 'Not yet' : 'No photo' }));
  }
  const cap = document.createElement('figcaption');
  cap.append(Object.assign(document.createElement('strong'), { textContent: k.name.split(' ')[0] }));
  if (chosen) cap.append(Object.assign(document.createElement('span'), { textContent: `${(ageAt(k.birthday, chosen.taken_at) || '').replace(/^0 days$/, 'Birth day') || 'Newborn'} · ${SHORT_DAY.format(asDate(chosen.taken_at.slice(0, 10)))}` }));
  if (list.length > 1) cap.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: `${list.length} photos near this age` }));
  fig.append(cap);
  fig.dataset.kid = k.id;
  if (row.kids.length > 1) draggable(fig, k.id);
  if (side.look === 'collage') tiltable(fig, row.period, k);
  return fig;
}

/**
 * Collage prints all look the same size whatever their shape: each picture gets about the same area, so a wide
 * photo is shorter (not smaller) than a tall one next to it. Sets --k, which scales the print's height limit.
 */
function evenSize(img) {
  const fit = () => {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const shape = img.naturalWidth / img.naturalHeight;
    img.style.setProperty('--k', Math.min(1.1, Math.max(0.5, Math.sqrt(0.75 / shape))).toFixed(3));
  };
  if (img.complete) fit(); else img.addEventListener('load', fit, { once: true });
}

/**
 * Draws the collage on screen (one age) into one JPEG, as laid out: each print where it sits, at its tilt,
 * with its names and ages, and the age as a title. Phones get the share sheet; computers download it.
 */
const growEl = () => $('grow');

/** Runs a save with its button saying so, and back again after. */
async function busy(btn, fn) {
  const text = btn.textContent;
  btn.disabled = true; btn.textContent = 'Making the picture…';
  try { await fn(); } finally { btn.disabled = false; btn.textContent = text; }
}

/** Every age on screen: "Save as pictures…" opens a list of the ages to save, together or one picture each. */
function saveAgesBar() {
  const bar = Object.assign(document.createElement('div'), { className: 'side-nav' });
  const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'secondary side-save', textContent: 'Save as pictures…' });
  btn.addEventListener('click', openSaveAges);
  bar.append(btn);
  return bar;
}

function openSaveAges() {
  const rows = [...growEl().querySelectorAll('.side-row')];
  let dlg = $('side-save');
  if (!dlg) {
    dlg = Object.assign(document.createElement('dialog'), { id: 'side-save', className: 'sheet' });
    dlg.innerHTML = `<div class="sheet-head"><strong>Save ages as pictures</strong><button type="button" class="link" data-close>Cancel</button></div>
      <p class="row"><button type="button" class="link" data-all>Tick all</button><button type="button" class="link" data-none>Untick all</button></p>
      <div class="save-ages"></div>
      <fieldset class="save-how"><legend>Save as</legend>
        <label><input type="radio" name="save-how" value="one" checked> One picture with all of them</label>
        <label><input type="radio" name="save-how" value="each"> A separate picture for each age</label>
      </fieldset>
      <fieldset class="save-look"><legend>Look (one picture with all of them)</legend>
        <label><input type="radio" name="save-look" value="collage"> Collage: tilted prints, a bit informal</label>
        <label><input type="radio" name="save-look" value="grid"> Neat rows: straight prints, all the same shape</label>
      </fieldset>
      <p class="row"><button type="button" data-save>Save</button></p>`;
    document.body.append(dlg);
    closeOnBackdrop(dlg);
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-all]').addEventListener('click', () => { for (const c of dlg.querySelectorAll('.save-ages input')) c.checked = true; });
    dlg.querySelector('[data-none]').addEventListener('click', () => { for (const c of dlg.querySelectorAll('.save-ages input')) c.checked = false; });
  }
  const list = dlg.querySelector('.save-ages');
  list.replaceChildren(...rows.map((row, i) => {
    const label = document.createElement('label');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true });
    box.dataset.i = i;
    label.append(box, ` ${row.querySelector('.side-head').textContent}`);
    return label;
  }));
  // The sheet's look starts as the page's Collage/Grid choice; it's only for "one picture with all of them".
  dlg.querySelector(`input[name="save-look"][value="${side.look === 'grid' ? 'grid' : 'collage'}"]`).checked = true;
  const lookBox = dlg.querySelector('.save-look');
  const showLook = () => { lookBox.hidden = dlg.querySelector('input[name="save-how"]:checked').value === 'each'; };
  for (const r of dlg.querySelectorAll('input[name="save-how"]')) r.onchange = showLook;
  showLook();
  const save = dlg.querySelector('[data-save]');
  save.onclick = () => busy(save, async () => {
    const chosen = [...list.querySelectorAll('input:checked')].map((c) => rows[+c.dataset.i]);
    if (!chosen.length) return;
    const each = dlg.querySelector('input[name="save-how"]:checked').value === 'each';
    await savePictures(chosen, !each, dlg.querySelector('input[name="save-look"]:checked').value);
    dlg.close();
  });
  dlg.showModal();
}

/** Each print's picture, loaded afresh at its full 800 px size (the one on screen may be a smaller copy). */
const fresh = new Map();
function freshImage(fig) {
  const p = fig._photo, img = fig.querySelector('img');
  const src = p?.thumb_key ? `/media/${encodeURI(p.thumb_key)}` : img?.currentSrc || img?.src;
  if (!src) return Promise.resolve(null);
  if (!fresh.has(src)) {
    fresh.set(src, new Promise((done) => {
      const im = new Image();
      im.onload = () => done(im); im.onerror = () => { fresh.delete(src); done(null); };
      im.src = src;
    }));
  }
  return fresh.get(src);
}

/**
 * Saves rows of the collage (each an age) as JPEGs, drawn as laid out on screen: each print where it sits, at its
 * tilt, with names and ages, and the age as a title. together: one picture, ages one under another; otherwise one
 * picture per age. Phones get the share sheet; computers download them.
 */
async function savePictures(rowEls, together, look = side.look) {
  rowEls = rowEls.filter((r) => r?.querySelector('.side-cells'));
  if (!rowEls.length) return;
  // Several ages in one picture: a compact printable sheet. One age: the collage as it looks on screen.
  const canvases = together ? [rowEls.length > 1 ? await drawSheet(rowEls, look) : await drawRows(rowEls)] : await Promise.all(rowEls.map((r) => drawRows([r])));
  const titles = together
    ? [rowEls.length === 1 ? rowEls[0].querySelector('.side-head').textContent : 'Side by side']
    : rowEls.map((r) => r.querySelector('.side-head').textContent);
  const files = [];
  for (const [i, canvas] of canvases.entries()) {
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    files.push(new File([blob], `${titles[i].replace(/[^\w ]+/g, '').trim() || 'side-by-side'}.jpg`, { type: 'image/jpeg' }));
  }
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) { await navigator.share({ files }).catch(() => {}); return; }
  for (const file of files) {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    if (files.length > 1) await new Promise((r) => setTimeout(r, 300)); // browsers drop downloads started all at once
  }
}

/**
 * How to lay out a printable sheet of `ages` ages for `kids` children: each age is a block (its title over the kids'
 * photos side by side), blocks flow left to right in `cols` columns. Picks the number of columns whose sheet is
 * closest to a printed page (letter, either way up). Sizes are in photo widths.
 */
export function sheetLayout(ages, kids, look = 'grid') {
  const PHOTO_H = 1.25, CAP = 0.36, BORDER = 0.05, GAP = look === 'collage' ? 0.02 : 0.1, TITLE = 0.42, BLOCK_GAP = 0.32, MARGIN = 0.45, HEAD = 0.75;
  const cellW = 1 + 2 * BORDER, cellH = PHOTO_H + 2 * BORDER + CAP;
  const blockW = kids * cellW + (kids - 1) * GAP, blockH = TITLE + cellH;
  let best = null;
  for (let cols = 1; cols <= ages; cols++) {
    const rows = Math.ceil(ages / cols);
    if (cols > 1 && Math.ceil(ages / (cols - 1)) === rows) continue; // same rows with fewer columns: no gain
    const width = 2 * MARGIN + cols * blockW + (cols - 1) * BLOCK_GAP;
    const height = 2 * MARGIN + HEAD + rows * blockH + (rows - 1) * BLOCK_GAP;
    const r = width / height, off = Math.min(Math.abs(Math.log(r / (11 / 8.5))), Math.abs(Math.log(r / (8.5 / 11))));
    if (!best || off < best.off - 1e-9) best = { cols, rows, width, height, off };
  }
  return { ...best, PHOTO_H, CAP, BORDER, GAP, TITLE, BLOCK_GAP, MARGIN, HEAD, cellW, cellH, blockW, blockH };
}

/**
 * One informal print on the sheet, inside its cell (x, y; L.cellW by L.cellH): the whole picture (not cropped), sized
 * so tall and wide photos cover about the same area, in a white border with its caption, tilted and nudged a little.
 */
function collagePrint(g, text, L, fig, pic, x, y, j, tilt) {
  const shape = pic?.naturalWidth ? pic.naturalWidth / pic.naturalHeight : 0.8;
  const area = 0.9;
  let w = Math.sqrt(area * shape), h = Math.sqrt(area / shape);
  const fit = Math.min(1, 1.12 / w, 1.2 / h); w *= fit; h *= fit;
  const B = 0.045, CAP = 0.27, pw = w + 2 * B, ph = h + B + CAP;
  const cx = x + L.cellW / 2, cy = y + L.cellH / 2 + LIFTS[j % LIFTS.length] * 0.004;
  g.save();
  g.translate(cx, cy); g.rotate((tilt * Math.PI) / 180); g.translate(-pw / 2, -ph / 2);
  const scale = Math.hypot(g.getTransform().a, g.getTransform().b); // pixels per unit (shadows are in pixels)
  g.shadowColor = 'rgba(0,0,0,0.25)'; g.shadowBlur = 0.06 * scale; g.shadowOffsetY = 0.02 * scale;
  g.fillStyle = '#fff'; g.fillRect(0, 0, pw, ph);
  g.shadowColor = 'transparent';
  if (pic?.naturalWidth) g.drawImage(pic, B, B, w, h);
  else {
    g.fillStyle = '#f1ece6'; g.fillRect(B, B, w, h);
  }
  // Text is drawn in real pixels by text(), which resets the transform, so work out where the tilted points land.
  const at = (px, py) => { const p = new DOMPoint(px, py).matrixTransform(g.getTransform()); return [p.x, p.y]; };
  const cap = fig.querySelector('figcaption');
  const name = cap?.querySelector('strong')?.textContent || '';
  const line = [...(cap?.children || [])].find((c) => c.tagName === 'SPAN' && !c.classList.contains('muted'))?.textContent || '';
  const lines = [];
  if (!pic?.naturalWidth) lines.push([fig.dataset.notYet ? 'Not yet' : 'No photo', pw / 2, B + h / 2, { size: 0.09, color: '#9a8f86' }]);
  lines.push([name, pw / 2, B + h + CAP * 0.36, { size: 0.095, weight: 700, max: pw - 0.06 }]);
  if (line) lines.push([line, pw / 2, B + h + CAP * 0.72, { size: 0.07, color: '#6f655d', max: pw - 0.04 }]);
  for (const [t, px, py, o] of lines) { const [X, Y] = at(px, py); text(t, X / scale, Y / scale, { ...o, rotate: tilt }); }
  g.restore();
}

/**
 * Several ages as one printable sheet: straight, even prints (photos cropped to the same 4:5 shape), each age a small
 * block with its title, blocks packed into columns so the sheet is close to a letter page. About 300 dpi at letter size.
 */
async function drawSheet(rowEls, look = 'grid') {
  const ages = rowEls.map((row) => ({ title: row.querySelector('.side-head').textContent, period: row.dataset.period, figs: [...row.querySelectorAll('.side-cells .print')] }));
  const kids = Math.max(...ages.map((a) => a.figs.length));
  const collage = look === 'collage';
  const L = sheetLayout(ages.length, kids, look);
  const u = 3300 / Math.max(L.width, L.height); // pixels per photo width: the long side is 11 inches at 300 dpi
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(L.width * u), height: Math.round(L.height * u) });
  const g = canvas.getContext('2d');
  g.scale(u, u);
  g.fillStyle = collage ? '#faf6f1' : '#ffffff'; g.fillRect(0, 0, L.width, L.height);
  // Text is drawn in real pixels (tiny font sizes in scaled units can be rounded off), centred on (x, y), cut to fit `max`.
  const text = (t, x, y, { size, weight = 400, color = '#2a2522', max = Infinity, rotate = 0 }) => {
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    if (rotate) { g.translate(x * u, y * u); g.rotate((rotate * Math.PI) / 180); g.translate(-x * u, -y * u); }
    g.font = `${weight} ${Math.round(size * u)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    while (t.length > 1 && g.measureText(t).width > max * u) t = `${t.slice(0, -2)}…`;
    g.fillText(t, x * u, y * u);
    g.restore();
  };
  const names = ages[0].figs.map((f) => f.querySelector('figcaption strong')?.textContent || '').filter(Boolean);
  text(`${names.join(' & ')} growing up`, L.width / 2, L.MARGIN + L.HEAD * 0.4, { size: 0.3, weight: 700, max: L.width - 2 * L.MARGIN });
  const pics = await Promise.all(ages.flatMap((a) => a.figs.map((f) => (f.querySelector('img') ? freshImage(f) : null))));
  let n = 0;
  for (const [i, age] of ages.entries()) {
    const col = i % L.cols, row = Math.floor(i / L.cols);
    const bx = L.MARGIN + col * (L.blockW + L.BLOCK_GAP), by = L.MARGIN + L.HEAD + row * (L.blockH + L.BLOCK_GAP);
    text(age.title, bx + L.blockW / 2, by + L.TITLE * 0.45, { size: 0.2, weight: 700, max: L.blockW });
    for (const [j, fig] of age.figs.entries()) {
      const pic = pics[n++];
      const x = bx + j * (L.cellW + L.GAP), y = by + L.TITLE;
      if (collage) { collagePrint(g, text, L, fig, pic, x, y, j, tiltOf(age.period, Number(fig.dataset.kid)) ?? TILTS[j % TILTS.length]); continue; }
      g.strokeStyle = '#e3dcd4'; g.lineWidth = 0.012; g.strokeRect(x, y, L.cellW, L.cellH);
      const px = x + L.BORDER, py = y + L.BORDER;
      if (pic?.naturalWidth) {
        const k = Math.max(1 / pic.naturalWidth, L.PHOTO_H / pic.naturalHeight), sw = 1 / k, sh = L.PHOTO_H / k;
        g.drawImage(pic, (pic.naturalWidth - sw) / 2, (pic.naturalHeight - sh) / 2, sw, sh, px, py, 1, L.PHOTO_H);
      } else {
        g.fillStyle = '#f4f0eb'; g.fillRect(px, py, 1, L.PHOTO_H);
        text(fig.dataset.notYet ? 'Not yet' : 'No photo', px + 0.5, py + L.PHOTO_H / 2, { size: 0.1, color: '#9a8f86' });
      }
      const cap = fig.querySelector('figcaption');
      const name = cap?.querySelector('strong')?.textContent || '';
      const line = [...(cap?.children || [])].find((c) => c.tagName === 'SPAN' && !c.classList.contains('muted'))?.textContent || '';
      text(name, x + L.cellW / 2, py + L.PHOTO_H + L.CAP * 0.34, { size: 0.1, weight: 700, max: 0.96 });
      if (line) text(line, x + L.cellW / 2, py + L.PHOTO_H + L.CAP * 0.7, { size: 0.075, color: '#6f655d', max: 0.98 });
    }
  }
  return canvas;
}

/** Draws rows (ages) of prints one under another on one canvas, each with its age as a title. */
async function drawRows(rowEls) {
  const TITLE = 60, GAP = 24;
  const parts = rowEls.map((row) => ({ row, cells: row.querySelector('.side-cells'), box: row.querySelector('.side-cells').getBoundingClientRect() }));
  const width = Math.max(...parts.map((x) => x.box.width));
  const height = parts.reduce((h, x) => h + TITLE + x.box.height, 0) + GAP * (parts.length - 1) + 10;
  const scale = Math.min(2, 15000 / height); // stays under browsers' canvas size limits for many ages
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(width * scale), height: Math.round(height * scale) });
  const g = canvas.getContext('2d');
  g.scale(scale, scale);
  g.fillStyle = '#faf6f1'; g.fillRect(0, 0, width, height);
  const grid = side.look === 'grid';
  let top = 0;
  for (const { row, cells, box } of parts) {
    g.fillStyle = '#2a2522'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 26px system-ui, sans-serif';
    g.fillText(row.querySelector('.side-head').textContent, width / 2, top + 34);
    const left = (width - box.width) / 2;
    for (const fig of cells.querySelectorAll('.print')) {
      const w = fig.offsetWidth, h = fig.offsetHeight;
      // offsetLeft/Top ignore the tilt; the nudge is part of the transform, so add it back.
      const lift = grid ? 0 : parseFloat(fig.style.getPropertyValue('--lift')) || 0, tilt = grid ? 0 : parseFloat(fig.style.getPropertyValue('--tilt')) || 0;
      const cx = left + fig.offsetLeft - cells.offsetLeft + w / 2, cy = top + TITLE + fig.offsetTop - cells.offsetTop + h / 2 + lift;
      g.save();
      g.translate(cx, cy); g.rotate((tilt * Math.PI) / 180); g.translate(-w / 2, -h / 2);
      g.shadowColor = 'rgba(0,0,0,0.25)'; g.shadowBlur = 12; g.shadowOffsetY = 4;
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      g.shadowColor = 'transparent';
      const img = fig.querySelector('img'), pic = img && await freshImage(fig);
      if (pic?.naturalWidth) {
        const tileEl = img.offsetParent === fig ? null : img.offsetParent;
        const x = img.offsetLeft + (tileEl?.offsetLeft || 0), y = img.offsetTop + (tileEl?.offsetTop || 0);
        const w2 = img.offsetWidth, h2 = img.offsetHeight;
        // The box on screen has the picture's shape in the collage; the grid crops it to fill (object-fit: cover).
        const k = Math.max(w2 / pic.naturalWidth, h2 / pic.naturalHeight), sw = w2 / k, sh = h2 / k;
        g.drawImage(pic, (pic.naturalWidth - sw) / 2, (pic.naturalHeight - sh) / 2, sw, sh, x, y, w2, h2);
      } else if (img) {
        g.fillStyle = '#e8e1da'; g.fillRect(img.offsetLeft, img.offsetTop, img.offsetWidth, img.offsetHeight);
      } else {
        const none = fig.querySelector('.tile.none');
        if (none) {
          g.fillStyle = '#f1ece6'; g.fillRect(none.offsetLeft, none.offsetTop, none.offsetWidth, none.offsetHeight);
          g.fillStyle = '#8a7f76'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '400 14px system-ui, sans-serif';
          g.fillText(none.textContent, none.offsetLeft + none.offsetWidth / 2, none.offsetTop + none.offsetHeight / 2);
        }
      }
      const cap = fig.querySelector('figcaption');
      if (cap) {
        let y = cap.offsetTop + 10;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        for (const line of cap.children) {
          if (line.classList.contains('muted')) continue; // "3 photos near this age" is for the page, not the picture
          g.font = `${line.tagName === 'STRONG' ? 700 : 400} ${line.tagName === 'STRONG' ? 14 : 12}px system-ui, sans-serif`;
          g.fillStyle = '#2a2522';
          g.fillText(line.textContent, w / 2, y);
          y += line.offsetHeight || 16;
        }
      }
      g.restore();
    }
    top += TITLE + box.height + GAP;
  }
  return canvas;
}

/**
 * Drag a print onto another to move that child there (the new order holds at every age, on this device). With a mouse the whole print
 * drags; on a touch screen the ✥ grip does, so a finger on a photo still scrolls, taps and press-and-holds.
 */
function draggable(fig, id) {
  const grip = Object.assign(document.createElement('button'), { type: 'button', className: 'print-grip', textContent: '✥', title: 'Drag to move' });
  grip.setAttribute('aria-label', 'Drag to move');
  fig.append(grip);
  let drag = null, swallow = false;
  const start = (e, fromGrip) => {
    if (e.button > 0 || (!fromGrip && e.pointerType !== 'mouse')) return;
    drag = { x: e.clientX, y: e.clientY, on: false, el: e.currentTarget, pid: e.pointerId };
    if (fromGrip) { e.preventDefault(); e.stopPropagation(); }
  };
  const target = (e) => {
    fig.style.pointerEvents = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.print');
    fig.style.pointerEvents = '';
    return under && under !== fig && under.parentElement === fig.parentElement ? under : null;
  };
  const move = (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on && Math.hypot(dx, dy) < 8) return;
    if (!drag.on) { drag.on = true; drag.el.setPointerCapture?.(e.pointerId); fig.classList.add('dragging'); }
    e.preventDefault();
    fig.style.translate = `${dx}px ${dy}px`;
    const over = target(e);
    for (const p of fig.parentElement.querySelectorAll('.drop-here')) if (p !== over) p.classList.remove('drop-here');
    over?.classList.add('drop-here');
  };
  const end = (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const was = drag; drag = null;
    if (!was.on) return;
    swallow = true; setTimeout(() => { swallow = false; }, 0); // the click after a drag isn't a tap
    const over = e.type === 'pointerup' ? target(e) : null;
    fig.classList.remove('dragging'); fig.style.translate = '';
    for (const p of fig.parentElement.querySelectorAll('.drop-here')) p.classList.remove('drop-here');
    if (over) moveKid(id, Number(over.dataset.kid));
  };
  grip.addEventListener('pointerdown', (e) => start(e, true));
  fig.addEventListener('pointerdown', (e) => { if (e.target !== grip) start(e, false); });
  for (const el of [fig, grip]) {
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  fig.addEventListener('click', (e) => { if (swallow || e.target === grip) { e.preventDefault(); e.stopPropagation(); } }, true);
  fig.addEventListener('dragstart', (e) => e.preventDefault()); // the browser's own image drag
}

/** A print's tilt set by hand on this device ({ "agem-4:12": -6 }), or null for the collage's own. */
function tiltOf(period, id) {
  try { const v = JSON.parse(remembered(TILT_KEY, '{}'))[`${period}:${id}`]; return typeof v === 'number' ? v : null; } catch { return null; }
}
function saveTilt(period, id, deg) {
  let all = {};
  try { all = JSON.parse(remembered(TILT_KEY, '{}')) || {}; } catch {}
  if (deg == null) delete all[`${period}:${id}`]; else all[`${period}:${id}`] = deg;
  remember(TILT_KEY, JSON.stringify(all));
}

/** Press and hold (touch) or right-click (mouse) a print in the collage: a small menu to tilt it. */
function tiltable(fig, period, k) {
  let timer = null, at = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  const open = (x, y) => {
    cancel();
    fig.dataset.noTap = '1'; setTimeout(() => delete fig.dataset.noTap, 700); // the finger lifting isn't a tap
    navigator.vibrate?.(15);
    tiltMenu(fig, period, k, x, y);
  };
  fig.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target.closest('.print-grip')) return;
    at = { x: e.clientX, y: e.clientY };
    cancel();
    timer = setTimeout(() => open(at.x, at.y), 500);
  });
  fig.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 10) cancel(); });
  for (const ev of ['pointerup', 'pointercancel']) fig.addEventListener(ev, cancel);
  fig.addEventListener('contextmenu', (e) => {
    e.preventDefault(); // no browser menu (or phone image menu) over the print
    if (e.pointerType === 'mouse' || !fig.dataset.noTap) open(e.clientX, e.clientY);
  });
  fig.addEventListener('click', (e) => { if (fig.dataset.noTap) { e.preventDefault(); e.stopPropagation(); } }, true);
}

function tiltMenu(fig, period, k, x, y) {
  document.querySelector('.tilt-menu')?.remove();
  const start = parseFloat(fig.style.getPropertyValue('--tilt')) || 0;
  const menu = Object.assign(document.createElement('div'), { className: 'tilt-menu' });
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', `Tilt ${k.name.split(' ')[0]}'s photo`);
  const head = Object.assign(document.createElement('strong'), { textContent: `Tilt ${k.name.split(' ')[0]}’s photo` });
  const pick = fig._photo && Object.assign(document.createElement('button'), { type: 'button', className: 'secondary tilt-select', textContent: '☑ Select this photo' });
  pick?.addEventListener('click', () => { close(); pickPhotos([fig._photo]); });
  const range = Object.assign(document.createElement('input'), { type: 'range', min: -30, max: 30, step: 1, value: Math.round(start) });
  range.setAttribute('aria-label', 'Tilt');
  const show = (deg) => { fig.style.setProperty('--tilt', `${deg}deg`); range.value = deg; };
  const set = (deg) => { show(deg); saveTilt(period, k.id, deg); };
  range.addEventListener('input', () => set(+range.value));
  const btn = (text, fn) => { const b = Object.assign(document.createElement('button'), { type: 'button', className: 'secondary', textContent: text }); b.addEventListener('click', fn); return b; };
  const row = Object.assign(document.createElement('div'), { className: 'tilt-buttons' });
  row.append(
    btn('↺', () => set(Math.max(-30, +range.value - 5))),
    btn('Straight', () => set(0)),
    btn('↻', () => set(Math.min(30, +range.value + 5))),
  );
  const foot = Object.assign(document.createElement('div'), { className: 'tilt-buttons' });
  foot.append(
    btn('Reset', () => { saveTilt(period, k.id, null); const i = [...fig.parentElement.children].indexOf(fig); show(TILTS[i % TILTS.length]); }),
    btn('Done', () => close()),
  );
  foot.lastChild.className = '';
  menu.append(...(pick ? [pick] : []), head, range, row, foot);
  document.body.append(menu);
  // Next to where it was pressed, kept on screen.
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x - r.width / 2, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y + 12, innerHeight - r.height - 8))}px`;
  fig.classList.add('tilting');
  const outside = (e) => { if (!menu.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  function close() {
    menu.remove(); fig.classList.remove('tilting');
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key);
  }
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', key); }, 0);
  range.focus({ preventScroll: true });
}
