// Reads a date someone typed: a day, a month, or just a year. Shared by the site and the server.
//   "2024-06-15", "6/15/2024", "June 15 2024", "15 June 2024"  -> that day
//   "2024-06", "6/2024", "June 2024", "Jun 2024"                -> that month
//   "2024"                                                      -> that year
// Returns { takenAt: "YYYY-MM-DDTHH:MM:SS", precision: 'day'|'month'|'year', label } or null.
// Month and year dates are stored in the middle of the period so they sort sensibly.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const LABEL_MONTHS = MONTHS.map((m) => m[0].toUpperCase() + m.slice(1));
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthOf = (w) => {
  const i = MONTHS.findIndex((m) => m === w || (w.length >= 3 && m.startsWith(w)));
  return i >= 0 ? i + 1 : null;
};
const okYear = (y) => y >= 1850 && y <= 2200;

function day(y, m, d, time) {
  if (!okYear(y) || m < 1 || m > 12 || d < 1 || d > lastDay(y, m)) return null;
  return { takenAt: `${y}-${pad(m)}-${pad(d)}T${time || '12:00:00'}`, precision: 'day', label: `${LABEL_MONTHS[m - 1]} ${d}, ${y}`, hasTime: !!time };
}
function month(y, m) {
  if (!okYear(y) || m < 1 || m > 12) return null;
  return { takenAt: `${y}-${pad(m)}-15T12:00:00`, precision: 'month', label: `${LABEL_MONTHS[m - 1]} ${y}` };
}
function year(y) {
  if (!okYear(y)) return null;
  return { takenAt: `${y}-07-01T12:00:00`, precision: 'year', label: String(y) };
}

export function parseDateInput(text) {
  const s = String(text || '').trim().toLowerCase().replace(/,/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ');
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t ](\d{2}):(\d{2})(?::(\d{2}))?)?$/))) {
    return day(+m[1], +m[2], +m[3], m[4] ? `${m[4]}:${m[5]}:${m[6] || '00'}` : null);
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})$/))) return month(+m[1], +m[2]);
  if ((m = s.match(/^(\d{4})$/))) return year(+m[1]);
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return day(y, +m[1], +m[2]);
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{4})$/))) return month(+m[2], +m[1]);
  const words = s.split(' ');
  if (words.length === 2 && monthOf(words[0]) && /^\d{4}$/.test(words[1])) return month(+words[1], monthOf(words[0]));
  if (words.length === 3 && monthOf(words[0]) && /^\d{1,2}$/.test(words[1]) && /^\d{4}$/.test(words[2])) return day(+words[2], monthOf(words[0]), +words[1]);
  if (words.length === 3 && /^\d{1,2}$/.test(words[0]) && monthOf(words[1]) && /^\d{4}$/.test(words[2])) return day(+words[2], monthOf(words[1]), +words[0]);
  return null;
}

/** How to show a stored date, given its precision: "June 2024", "2024", or null for a full date. */
export function roughDateLabel(takenAt, precision) {
  if (precision === 'year') return takenAt.slice(0, 4);
  if (precision === 'month') return `${LABEL_MONTHS[+takenAt.slice(5, 7) - 1]} ${takenAt.slice(0, 4)}`;
  return null;
}

/** Where a photo's date came from tells us whether anyone knows when it was taken. */
export const NEEDS_DATE_SOURCES = ['email', 'file', 'received'];

/** What a photo's date looks like in an edit box: blank when nobody knows it. */
export function dateBoxValue(p) {
  if (NEEDS_DATE_SOURCES.includes(p.taken_at_source)) return '';
  return roughDateLabel(p.taken_at, p.date_precision) || p.taken_at.slice(0, 10);
}

/** A photo's date as people say it: "June 15, 2024", "June 2024" or "2024". */
export function friendlyDate(p) {
  const rough = roughDateLabel(p.taken_at, p.date_precision);
  if (rough) return rough;
  const [y, m, d] = p.taken_at.slice(0, 10).split('-').map(Number);
  return `${LABEL_MONTHS[m - 1]} ${d}, ${y}`;
}

/**
 * One line saying what date the picked photos already have, so it's clear the site read the date
 * from each photo: "Taken June 15, 2024", "Dates from each photo: June 3, 2024 to July 1, 2024",
 * plus how many have no date yet.
 */
export function pickedDatesText(photos) {
  const n = photos.length;
  if (!n) return '';
  const known = photos.filter((p) => !NEEDS_DATE_SOURCES.includes(p.taken_at_source));
  const missing = n - known.length;
  if (!known.length) return n === 1 ? 'This photo has no date yet. Type one below if you know it.' : `None of these ${n} photos have a date yet. Type one below if you know it.`;
  const labels = new Set(known.map(friendlyDate));
  let text;
  if (labels.size === 1) {
    const label = [...labels][0];
    text = n === 1 ? `Taken ${label}` : missing ? `${known.length} taken ${label}` : `All taken ${label}`;
  } else {
    const sorted = [...known].sort((a, b) => a.taken_at.localeCompare(b.taken_at));
    text = `Dates from each photo: ${friendlyDate(sorted[0])} to ${friendlyDate(sorted[sorted.length - 1])}`;
  }
  if (missing) text += ` · ${missing} ${missing === 1 ? 'has' : 'have'} no date yet`;
  return text;
}
