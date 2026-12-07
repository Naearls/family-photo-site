// Tags photos #birthday when they were taken on the birthday of someone tagged in them
// (birthdays are set on Admin > People).
// Runs after photos or people change and once an hour, so it also catches photos tagged later.
// A photo is only tagged once: if someone takes #birthday off, the site doesn't put it back.
import { NEEDS_DATE_SOURCES } from '../public/date-input.js';

export const BIRTHDAY_TAG = 'birthday';

// Photos with a real day (not just a month or year, and not a guessed date) taken on the
// month and day of the birthday of someone in the photo, not tagged by this before.
const MATCHES = `SELECT DISTINCT p.id FROM photos p
  JOIN photo_people pp ON pp.photo_id = p.id
  JOIN people pe ON pe.id = pp.person_id
  WHERE pe.birthday IS NOT NULL AND length(pe.birthday) = 10
    AND substr(p.taken_at, 6, 5) = substr(pe.birthday, 6, 5)
    AND p.date_precision IS NULL
    AND p.taken_at_source NOT IN (${NEEDS_DATE_SOURCES.map((s) => `'${s}'`).join(', ')})
    AND p.id NOT IN (SELECT photo_id FROM birthday_tagged)`;

/** Adds #birthday where it belongs. Returns how many photos were tagged. */
export async function applyBirthdayTags(db) {
  const { n } = await db.prepare(`SELECT COUNT(*) AS n FROM (${MATCHES})`).first();
  if (!n) return 0;
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO tags (photo_id, tag) SELECT id, ? FROM (${MATCHES})`).bind(BIRTHDAY_TAG),
    db.prepare(`INSERT OR IGNORE INTO birthday_tagged (photo_id) SELECT id FROM (${MATCHES})`),
  ]);
  return n;
}
