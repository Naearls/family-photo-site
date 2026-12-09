// Tags photos #birthday when they were taken on the birthday of someone tagged in them
// (birthdays are set on Admin > People).
// Runs after photos or people change and once an hour, so it also catches photos tagged later.
// A photo is only tagged once: if someone takes #birthday off, the site doesn't put it back.
import { NEEDS_DATE_SOURCES } from '../public/date-input.js';

export const BIRTHDAY_TAG = 'birthday';

// Photos with a real day (not just a month or year, and not a guessed date) taken on the
// month and day of the birthday of someone in the photo, not tagged by this before.
// Starts from the people with a birthday and finds the photos taken on that day of the year by index
// (photos_month_day, migration 0029), so it reads a few hundred rows instead of every tagged person
// on every photo: it runs after most changes, and the site's database has a daily read limit.
// `only` narrows it to some photos (SQL with ? marks).
const matches = (only = '') => `SELECT DISTINCT p.id FROM people pe CROSS JOIN photos p CROSS JOIN photo_people pp
  WHERE pe.birthday IS NOT NULL AND length(pe.birthday) = 10
    AND substr(p.taken_at, 6, 5) = substr(pe.birthday, 6, 5)
    AND pp.photo_id = p.id AND pp.person_id = pe.id
    AND p.date_precision IS NULL
    AND p.taken_at_source NOT IN (${NEEDS_DATE_SOURCES.map((s) => `'${s}'`).join(', ')})
    AND NOT EXISTS (SELECT 1 FROM birthday_tagged b WHERE b.photo_id = p.id)${only}`;

/**
 * Adds #birthday where it belongs. Returns how many photos were tagged. With `photoIds`, looks only at
 * those photos (after a change to one photo).
 */
export async function applyBirthdayTags(db, { photoIds = null } = {}) {
  const ids = photoIds ? [...new Set(photoIds.map(String))].slice(0, 50) : null;
  if (ids && !ids.length) return 0;
  const only = ids ? ` AND p.id IN (${ids.map(() => '?').join(',')})` : '';
  const args = ids || [];
  const { n } = await db.prepare(`SELECT COUNT(*) AS n FROM (${matches(only)})`).bind(...args).first();
  if (!n) return 0;
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO tags (photo_id, tag) SELECT id, ? FROM (${matches(only)})`).bind(BIRTHDAY_TAG, ...args),
    db.prepare(`INSERT OR IGNORE INTO birthday_tagged (photo_id) SELECT id FROM (${matches(only)})`).bind(...args),
  ]);
  return n;
}
