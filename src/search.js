// Understands one search box: people, tags, words in captions, and dates, in any order.
//   "Emma beach 2024"          Emma + tag/caption "beach" + during 2024
//   "Emma Jack"                photos with both (or either, with mode=any)
//   "june to august 2024"      a date range
//   "july 4 2023", "7/4/2023"  a single day
//   "june"                     June of any year
//   "on this day"              today's month and day in past years
//   "Emma age 2"               while Emma was 2 (needs her birthday)
// Tags and words also find "spotted" labels (things a browser saw in the photo, public/labels.js), unless
// the search is limited to tags people added (manualOnly).
// Tags and words also find where photos were taken (src/places.js: "Michigan", "Holiday World"). With manualOnly
// only places the family named itself count ("Mamaw's house"): the looked-up names of everything around a photo
// (parks, schools, lakes, counties) would make "park" find every photo taken inside something called a park.
// Tags and words also find similar words (src/similar.js: hugs/hugging, pool/swimming, pets → dogs), unless
// the search is exact.
import { singular } from '../public/labels.js';
import { similarTo, formsFor } from './similar.js';
import { words as wordsOf, SEARCH_SRC } from './search-index.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthOf = (w) => {
  const i = MONTHS.findIndex((m) => m === w || (w.length >= 3 && m.startsWith(w)));
  return i >= 0 ? i + 1 : null;
};
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const STOP = new Set(['and', 'with', 'in', 'at', 'of', 'the', 'photos', 'photo', 'pictures', 'pics', 'from', 'on', 'during']);

/** Turns a date phrase starting at words[i] into { from, to, len } or { monthDay } / { month }. */
function readDate(words, i) {
  const w = words[i], n1 = words[i + 1], n2 = words[i + 2];
  let m;
  if ((m = w.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return day(+m[1], +m[2], +m[3], 1);
  if ((m = w.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) return day(year4(+m[3]), +m[1], +m[2], 1);
  if ((m = w.match(/^(\d{1,2})\/(\d{4})$/))) return month(+m[2], +m[1], 1);
  if (/^(19|20)\d{2}$/.test(w)) return { from: `${w}-01-01`, to: `${w}-12-31`, len: 1, year: +w };
  const mo = monthOf(w);
  if (mo) {
    const d = n1 && n1.match(/^(\d{1,2})(st|nd|rd|th)?$/);
    if (d && +d[1] <= 31) {
      if (n2 && /^(19|20)\d{2}$/.test(n2)) return day(+n2, mo, +d[1], 3);
      return { monthDay: `${pad(mo)}-${pad(+d[1])}`, len: 2 };
    }
    if (n1 && /^(19|20)\d{2}$/.test(n1)) return month(+n1, mo, 2);
    return { month: mo, len: 1 };
  }
  return null;
}
const year4 = (y) => (y < 100 ? 2000 + y : y);
function day(y, m, d, len) {
  if (m < 1 || m > 12 || d < 1 || d > lastDay(y, m)) return null;
  const s = `${y}-${pad(m)}-${pad(d)}`;
  return { from: s, to: s, len };
}
function month(y, m, len) {
  if (m < 1 || m > 12) return null;
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}`, len, monthOnly: { y, m } };
}

/** Fills in a missing year on the left side of a range from the right side ("june to august 2024"). */
function joinRange(a, b) {
  const withYear = (x, y) => (x.month ? month(y, x.month, x.len) : x.monthDay ? day(y, +x.monthDay.slice(0, 2), +x.monthDay.slice(3), x.len) : x);
  const year = (b.from || '').slice(0, 4);
  if (b.from && !a.from && year) a = withYear(a, +year);
  if (a.from && !b.from) b = withYear(b, +(a.from.slice(0, 4)));
  if (!a?.from || !b?.from) return null;
  return a.from <= b.to ? { from: a.from, to: b.to } : { from: b.from, to: a.to };
}

/**
 * Parses the search box. `people` is [{ id, name, birthday }], `tags` is a list of known tags,
 * `today` is "YYYY-MM-DD" in the viewer's own time zone.
 */
export function parseQuery(q, { people = [], tags = [], today = new Date().toISOString().slice(0, 10) } = {}) {
  const out = { personIds: [], ranges: [], monthDays: [], months: [], ages: [], tags: [], words: [] };
  const words = String(q || '').toLowerCase().replace(/[,]/g, ' ').replace(/['’]s\b/g, '').split(/\s+/).filter(Boolean);
  const norm = (s) => s.toLowerCase().replace(/['’]s\b/g, '').replace(/[^\p{L}\p{N} ]/gu, '').trim();
  const tagSet = new Set(tags.map((t) => t.toLowerCase()));
  let lastPerson = null;

  for (let i = 0; i < words.length;) {
    const w = words[i].replace(/^[#@~]/, '');

    if (w === 'on' && words[i + 1] === 'this' && words[i + 2] === 'day') {
      out.monthDays.push(today.slice(5)); i += 3; continue;
    }
    if (w === 'today') { out.ranges.push({ from: today, to: today }); i += 1; continue; }

    // "age 2", "2 years old", "aged 2" refer to the person named just before.
    const ageM = (w === 'age' || w === 'aged') && words[i + 1]?.match(/^\d{1,2}$/);
    const oldM = /^\d{1,2}$/.test(w) && /^(years?|yrs?|yo)$/.test(words[i + 1] || '');
    if ((ageM || oldM) && lastPerson) {
      const age = +(ageM ? words[i + 1] : w);
      out.ages.push({ personId: lastPerson.id, age, missingBirthday: !lastPerson.birthday });
      i += oldM ? (words[i + 2] === 'old' ? 3 : 2) : 2; continue;
    }

    const d = readDate(words.map((x) => x.replace(/^[#@]/, '')), i);
    if (d) {
      let j = i + d.len;
      if (/^(to|through|thru|until|-|–)$/.test(words[j] || '')) {
        const e = readDate(words, j + 1);
        const r = e && joinRange(d, e);
        if (r) { out.ranges.push(r); i = j + 1 + e.len; continue; }
      }
      if (d.from) out.ranges.push({ from: d.from, to: d.to });
      else if (d.monthDay) out.monthDays.push(d.monthDay);
      else if (d.month) out.months.push(d.month);
      i = j; continue;
    }

    // People: try the longest run of words that matches a full name, then a first name.
    let matched = null, used = 0;
    for (let n = Math.min(3, words.length - i); n > 0 && !matched; n--) {
      const phrase = norm(words.slice(i, i + n).join(' ').replace(/^[#@]/, ''));
      matched = people.find((p) => norm(p.name) === phrase) || (n === 1 && people.find((p) => norm(p.name).split(' ')[0] === phrase));
      if (matched) used = n;
    }
    if (matched) {
      if (!out.personIds.includes(matched.id)) out.personIds.push(matched.id);
      lastPerson = matched; i += used; continue;
    }

    // Tags (including multi-word ones like "beach day"), else a caption word.
    let tag = null;
    for (let n = Math.min(4, words.length - i); n > 0 && !tag; n--) {
      const phrase = words.slice(i, i + n).join(' ').replace(/^#/, '');
      if (tagSet.has(phrase)) { tag = phrase; used = n; }
    }
    if (tag) { out.tags.push(tag); i += used; continue; }
    if (!STOP.has(w) && w.length > 1) out.words.push(w);
    i += 1;
  }
  return out;
}

const addYears = (date, n) => {
  const [y, m, d] = date.split('-').map(Number);
  const day = Math.min(d, lastDay(y + n, m));
  return `${y + n}-${pad(m)}-${pad(day)}`;
};

// Words are looked up in the search index (src/search-index.js), which reads only the rows for that word.
const TOP = '\u{10FFFF}'; // sorts after every other character, so [word, word + TOP) is every word starting with word
const MAX_PHRASE = 4;      // words in one phrase matched within a tag or label

/**
 * Lookups for photos where any of `forms` (words or phrases) is a whole word or words of one tag, label or caption.
 * Single words are looked up together; a phrase needs every word of it from the same tag, label or caption.
 */
// Text as an SQL string literal (SQLite strings have no escapes besides a doubled quote).
const sqlText = (v) => `'${String(v).replace(/\0/g, '').replace(/'/g, "''")}'`;
const inline = (sql, args) => { let i = 0; return sql.replace(/\?/g, () => sqlText(args[i++])); };
// Place names the family gave (src/named-places.js), without the ones looked up from GPS.
const NAMED_PLACE = 'named';
// Which sources count, as a condition on search_words (`t` is its name in the query, with a dot, or '').
// They are written into the SQL too (see term() in buildWhere).
const fromSrc = (srcs, t = '') => {
  const plain = `${t}src IN (${srcs.filter((s) => s !== NAMED_PLACE).map((s) => `'${s.replace(/[^a-z]/g, '')}'`).join(',')})`;
  return srcs.includes(NAMED_PLACE)
    ? `(${plain} OR (${t}src = '${SEARCH_SRC.place}' AND ${t}origin IN (SELECT name FROM named_places)))` : plain;
};

function wholeWords(forms, srcs) {
  const lists = forms.map((f) => wordsOf(f).slice(0, MAX_PHRASE)).filter((l) => l.length);
  const single = [...new Set(lists.filter((l) => l.length === 1).map((l) => l[0]))];
  const parts = [];
  if (single.length) parts.push({ sql: `SELECT photo_id FROM search_words WHERE word IN (${single.map(() => '?').join(',')}) AND ${fromSrc(srcs)}`, args: single });
  for (const list of lists.filter((l) => l.length > 1)) {
    const joins = list.slice(1).map((_, i) => `JOIN search_words w${i + 1} ON w${i + 1}.word = ? AND w${i + 1}.photo_id = w0.photo_id AND w${i + 1}.src = w0.src AND w${i + 1}.origin = w0.origin`);
    parts.push({ sql: `SELECT w0.photo_id FROM search_words w0 ${joins.join(' ')} WHERE w0.word = ? AND ${fromSrc(srcs, 'w0.')}`, args: [...list.slice(1), list[0]] });
  }
  return parts;
}

// Shorter words than this must match a whole word: "car" isn't carousel, "cat" isn't catering, "ball" isn't balloons.
const START_MIN = 5;
/** Photos with a word starting with `w` ("birth" finds "birthday"), or just the word `w` when it's a short one. */
function startsWith(w, srcs) {
  const list = wordsOf(w);
  if (list.length !== 1 || list[0].length < START_MIN) return wholeWords([w], srcs);
  return [{ sql: `SELECT photo_id FROM search_words WHERE word >= ? AND word < ? AND ${fromSrc(srcs)}`, args: [list[0], list[0] + TOP] }];
}

// The family's pets first (a handful of people rows), then their photos by person, not every photo_people row.
const PETS_SQL = 'SELECT pp.photo_id FROM people pe CROSS JOIN photo_people pp ON pp.person_id = pe.id WHERE pe.pet = 1';

/**
 * Builds the WHERE clause for a parsed query. `mode` is 'all' (default) or 'any' for people.
 * `manualOnly` leaves out everything the site worked out itself (spotted labels, place names looked up from GPS),
 * so only what people wrote counts: tags, captions and the family's own place names.
 * `exact` turns off similar words: a tag must be that tag, a word that whole word.
 * `knownTags` (every tag on the site) lets similar words find tags like "hugging" for "hugs".
 */
export function buildWhere(parsed, { mode = 'all', birthdays = {}, manualOnly = false, exact = false, knownTags = [], guessesToo = false } = {}) {
  const where = [], args = [];
  const { personIds, ranges, monthDays, months, ages, tags, words } = parsed;

  // Photos with these people. With guessesToo (the Review page), also photos where a face or pet has been
  // marked as them or guessed to be them but nobody has approved it yet. Each part reads its own index.
  const withPeople = (ids) => {
    const marks = ids.map(() => '?').join(',');
    const parts = [`SELECT photo_id FROM photo_people WHERE person_id IN (${marks})`];
    if (guessesToo) {
      for (const table of ['photo_faces', 'photo_pets']) {
        parts.push(`SELECT photo_id FROM ${table} WHERE person_id IN (${marks})`, `SELECT photo_id FROM ${table} WHERE suggested_id IN (${marks})`);
      }
    }
    where.push(`p.id IN (${parts.join(' UNION ')})`);
    for (let i = 0; i < parts.length; i++) args.push(...ids);
  };
  if (personIds.length) {
    if (mode === 'any' || personIds.length === 1) withPeople(personIds);
    else for (const id of personIds) withPeople([id]);
  }
  if (ranges.length) {
    where.push(`(${ranges.map(() => '(p.taken_at >= ? AND p.taken_at < ?)').join(' OR ')})`);
    for (const r of ranges) args.push(r.from, `${r.to}T99`);
  }
  if (monthDays.length) {
    where.push(`substr(p.taken_at, 6, 5) IN (${monthDays.map(() => '?').join(',')})`);
    args.push(...monthDays);
  }
  if (months.length) {
    where.push(`CAST(substr(p.taken_at, 6, 2) AS INTEGER) IN (${months.map(() => '?').join(',')})`);
    args.push(...months);
  }
  for (const a of ages) {
    const bd = birthdays[a.personId];
    if (!bd) { where.push('0'); continue; } // no birthday set: nothing can match
    where.push('(p.taken_at >= ? AND p.taken_at < ?)');
    args.push(addYears(bd, a.age), addYears(bd, a.age + 1));
  }
  // Each tag or word becomes one condition: the photos found by looking up its own match and its similar words
  // in the search index, together.
  const { tag: T, caption: C, label: L, place: P } = SEARCH_SRC;
  const typed = manualOnly ? [T, C, NAMED_PLACE] : [T, C, P];
  const term = (t, { tagEq = false, like = false, labels = false, words: forms = null, petsToo = false }) => {
    const parts = [];
    if (tagEq) parts.push({ sql: 'SELECT photo_id FROM tags WHERE tag = ?', args: [t] });
    if (like) parts.push(...startsWith(t, typed));
    // A spotted label, singular or plural: "dogs" finds "dog", "retriever" finds "golden retriever".
    if (labels) parts.push(...wholeWords([t, wordsOf(t).map(singular).join(' ')], [L]));
    if (forms) parts.push(...wholeWords(forms, manualOnly ? typed : [...typed, L]));
    if (petsToo) parts.push({ sql: PETS_SQL, args: [] });
    if (!parts.length) return; // nothing searchable left (only punctuation)
    // The words go into the SQL as quoted text rather than bound values: D1 allows only 100 bound values in a
    // query, and a few words with many similar words ("holiday vacation beach") went over that.
    // Each lookup is its own IN (…) joined by OR, not one UNION: D1 allows only a few SELECTs in a compound one.
    where.push(`(${parts.map((p) => `p.id IN (${inline(p.sql, p.args)})`).join(' OR ')})`);
  };
  // Similar words (whole words) for a tag or word, unless "Exact match only".
  const similarWords = (t) => {
    if (exact) return { words: null, petsToo: false };
    const sim = similarTo(t, knownTags);
    return { words: formsFor(sim), petsToo: !!sim.pets };
  };
  for (const t of tags) {
    if (manualOnly) { term(t, { tagEq: true, ...similarWords(t) }); continue; }
    if (exact) { term(t, { tagEq: true, words: [t] }); continue; }
    term(t, { tagEq: true, labels: true, ...similarWords(t) });
  }
  for (const w of words) {
    if (exact) { term(w, { words: [w] }); continue; }
    term(w, { like: true, labels: !manualOnly, ...similarWords(w) });
  }
  return { where, args };
}

/** For showing the search back: the other words each tag or word also found ({ pool: ['swimming', …] }). */
export function similarShown(parsed, knownTags = []) {
  const out = {};
  for (const t of [...parsed.tags, ...parsed.words]) {
    const sim = similarTo(t, knownTags);
    const also = [...new Set([...sim.words.slice(1), ...sim.tags])].filter((w) => w !== t);
    if (also.length) out[t] = also;
  }
  return out;
}

/** "3 yrs 2 mo", "5 mo", "2 wks" — how old someone was on a date. */
export function ageAt(birthday, date) {
  if (!birthday || !date || date.slice(0, 10) < birthday) return null;
  const [by, bm, bd] = birthday.split('-').map(Number);
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  let months = (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
  if (months < 1) {
    const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(by, bm - 1, bd)) / 86400000);
    return days < 14 ? `${days} day${days === 1 ? '' : 's'}` : `${Math.floor(days / 7)} wks`;
  }
  const yrs = Math.floor(months / 12); months %= 12;
  if (!yrs) return `${months} mo`;
  return months ? `${yrs} yr${yrs > 1 ? 's' : ''} ${months} mo` : `${yrs} yr${yrs > 1 ? 's' : ''}`;
}
