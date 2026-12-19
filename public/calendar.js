// Calendar page: one month at a time, each day showing a photo and how many were taken.
import { $, DAY, MONTH, MONTHS, api, asDate, pad, setupPage, thumb, tile, useTile, withAge } from './common.js';
import { showPhotos } from './viewer.js';
import { showHeicFallback } from './heic.js';
import { pickable, selectButton, setPicking } from './pick-photos.js';

let months = []; // [{ month: "2024-06", count }]
let current = null;

// Weeks start on Sunday or Monday depending on the viewer's region.
const firstDay = (() => {
  try { return (new Intl.Locale(navigator.language).weekInfo?.firstDay ?? 7) % 7; } catch { return 0; }
})();
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });

async function init() {
  await setupPage();
  ({ months } = await api('/api/calendar'));
  const sel = $('month');
  const today = new Date();
  const thisMonth = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
  const all = new Set(months.map((m) => m.month));
  all.add(thisMonth);
  for (const m of [...all].sort().reverse()) {
    const count = months.find((x) => x.month === m)?.count || 0;
    sel.append(new Option(`${MONTH.format(asDate(`${m}-01`))}${count ? ` (${count})` : ''}`, m));
  }
  sel.addEventListener('change', () => show(sel.value));
  $('prev').addEventListener('click', () => step(-1));
  $('next').addEventListener('click', () => step(1));
  $('back').addEventListener('click', () => {
    setPicking(false);
    if (history.state?.fromMonth) history.back();
    else { history.replaceState(null, '', `?month=${current}`); route(); }
  });
  window.addEventListener('popstate', route);
  route();
}

/** Shows the month, or one day's photos when the address has ?day=. */
function route() {
  const q = new URLSearchParams(location.search);
  const day = q.get('day');
  if (/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return openDay(day, false);
  $('day-view').hidden = true;
  $('month-view').hidden = false;
  const asked = q.get('month');
  const today = new Date();
  show(/^\d{4}-\d{2}$/.test(asked || '') ? asked : months.at(-1)?.month || `${today.getFullYear()}-${pad(today.getMonth() + 1)}`);
}

/** Moves to the nearest earlier or later month that has photos. */
function step(dir) {
  const list = months.map((m) => m.month);
  const target = dir < 0 ? list.filter((m) => m < current).at(-1) : list.find((m) => m > current);
  if (target) show(target);
}

async function show(month) {
  current = month;
  history.replaceState(null, '', `?month=${month}`);
  $('day-view').hidden = true;
  $('month-view').hidden = false;
  if (![...$('month').options].some((o) => o.value === month)) {
    $('month').append(new Option(MONTH.format(asDate(`${month}-01`)), month));
  }
  $('month').value = month;
  const list = months.map((m) => m.month);
  $('prev').disabled = !list.some((m) => m < month);
  $('next').disabled = !list.some((m) => m > month);
  const [y, m] = month.split('-').map(Number);
  $('month-link').href = `/?q=${encodeURIComponent(`${MONTHS[m - 1]} ${y}`)}`;

  const { days } = await api(`/api/calendar?month=${month}`);
  if (current !== month) return;
  const byDay = Object.fromEntries(days.map((d) => [d.day, d]));
  const total = days.reduce((n, d) => n + d.count, 0);
  $('cal-note').textContent = total ? `${total} photo${total === 1 ? '' : 's'} on ${days.length} day${days.length === 1 ? '' : 's'}. Tap a day to see them.` : 'No photos this month.';

  const cal = $('cal');
  cal.replaceChildren();
  for (let i = 0; i < 7; i++) {
    const wd = (firstDay + i) % 7; // 0 = Sunday; 2023-01-01 was a Sunday
    cal.append(Object.assign(document.createElement('div'), { className: 'cal-wd', textContent: WEEKDAY.format(new Date(Date.UTC(2023, 0, 1 + wd))) }));
  }
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() - firstDay + 7) % 7;
  for (let i = 0; i < lead; i++) cal.append(Object.assign(document.createElement('div'), { className: 'cal-day empty-day' }));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = 1; d <= last; d++) {
    const day = `${month}-${pad(d)}`;
    const info = byDay[day];
    const cell = document.createElement(info ? 'button' : 'div');
    cell.className = 'cal-day';
    cell.append(Object.assign(document.createElement('span'), { className: 'cal-num', textContent: d }));
    if (info) {
      cell.type = 'button';
      cell.classList.add('has');
      cell.setAttribute('aria-label', `${d}: ${info.count} photo${info.count === 1 ? '' : 's'}`);
      const pics = info.photos.filter((p) => p.thumb_key || p.content_type.startsWith('image/'));
      if (pics.length) {
        const mosaic = document.createElement('span');
        mosaic.className = `cal-mosaic n${Math.min(pics.length, 4)}`;
        for (const p of pics.slice(0, 4)) {
          const img = document.createElement('img');
          img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
          if (!useTile(img, p, '(max-width: 480px) 14vw, 160px')) img.src = thumb(p);
          showHeicFallback(img, p, thumb);
          mosaic.append(img);
        }
        cell.prepend(mosaic);
      }
      if (info.count > 1) cell.append(Object.assign(document.createElement('span'), { className: 'cal-count', textContent: info.count > 4 ? `+${info.count - Math.min(pics.length, 4)}` : info.count }));
      cell.addEventListener('click', () => openDay(day, true));
    }
    cal.append(cell);
  }
}

/** A grid of every photo from one day; tap one to open it full size. */
async function openDay(day, push) {
  if (push) history.pushState({ fromMonth: true }, '', `?month=${day.slice(0, 7)}&day=${day}`);
  current = day.slice(0, 7);
  $('month-view').hidden = true;
  $('day-view').hidden = false;
  $('day-title').textContent = DAY.format(asDate(day));
  $('day-note').textContent = 'Loading…';
  $('day-grid').replaceChildren();
  window.scrollTo(0, 0);
  const list = [];
  let offset = 0;
  while (offset !== null) {
    const data = await api(`/api/photos?q=${day}&offset=${offset}`);
    list.push(...data.photos);
    offset = data.nextOffset;
  }
  list.reverse(); // morning first
  $('day-note').textContent = `${list.length} photo${list.length === 1 ? '' : 's'}. Tap one to see it full size.`;
  $('day-grid').replaceChildren(...list.map((p, i) => pickable(tile(p, {
    label: p.people.length ? p.people.map((x) => withAge(x, p.taken_at)).join(', ') : '',
    onClick: () => showPhotos(list, i),
  }), p)));
  // "☐ Select": tick several to share or add to an album (pick-photos.js).
  if (!$('day-note').nextElementSibling?.classList.contains('select-toggle')) $('day-note').after(selectButton());
}

init();
