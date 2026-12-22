// Which faces each person's new photos are compared with (people.descriptors, with people.sample_years).
// The list is rebuilt from every face marked as them (by hand, a guess confirmed when a photo was approved,
// or the only face on an approved photo of only them) plus samples added from files (face_extra_samples),
// leaving out faces too small to compare well and ones set aside on the People page (usableSample).
// Up to PER_YEAR faces are kept for each year the photos were taken, spread through the year, so children
// are recognized at every age; the matcher (public/face-years.js) compares with faces from near the photo's year.
// Anything that changes a person's marks sets people.samples_stale; the list is rebuilt the next time the
// family list is loaded (refreshStaleSamples). A face moved or unmarked stops counting, since it's no longer theirs.
import { NEEDS_DATE_SOURCES } from '../public/date-input.js';

/** How dogs and cats are cropped for matching now (public/pets.js PET_CROP); see migration 0055. */
export const PET_CROP = 2;

export const SAMPLE_LIMITS = {
  face: { items: 'photo_faces', dims: 128, perYear: 8, max: 120, extras: 40, pet: 0, minSize: 80 },
  pet: { items: 'photo_pets', dims: 1280, perYear: 4, max: 20, extras: 20, pet: 1, minSize: 0 },
};
// A face narrower than minSize pixels in the photo is too blurry to compare well once it's scaled up, and
// such faces end up looking "close enough" to any child. They stay marked but aren't used as samples.
// Faces an admin set aside on the People page (no_sample) aren't used either.
// Pet data from before dogs were cropped to their own box (crop 1, migration 0055) isn't used until it's redone.
export const usableSample = (L, alias = 'f') => `${alias}.no_sample = 0 AND ${alias}.descriptor <> '[]'${L.minSize
  ? ` AND COALESCE(json_extract(${alias}.box, '$.width'), 0) >= ${L.minSize}` : ''}${L.pet ? ` AND ${alias}.crop = ${PET_CROP}` : ''}`;
const DATED = `p.taken_at_source NOT IN (${NEEDS_DATE_SOURCES.map((s) => `'${s}'`).join(', ')})`;
const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-4);

/** Statement that has a person's sample list rebuilt next time. */
export const staleStatement = (db, personId) => db.prepare('UPDATE people SET samples_stale = 1 WHERE id = ?').bind(personId);

/** Statement that has the sample lists of everyone marked on a photo rebuilt (its date or faces changed). */
export const stalePhotoStatement = (db, photoId) => db.prepare(`UPDATE people SET samples_stale = 1 WHERE id IN (
  SELECT person_id FROM photo_faces WHERE photo_id = ?1 UNION SELECT person_id FROM photo_pets WHERE photo_id = ?1
  UNION SELECT person_id FROM face_extra_samples WHERE photo_id = ?1)`).bind(photoId);

/**
 * Statements run when a photo is approved, after the matcher's guesses are confirmed: if it has exactly one
 * face (or animal) and exactly one person (or pet) is tagged, that face is theirs. Confirmed faces count as
 * samples from this photo, and everyone marked on it gets their list rebuilt.
 */
export const learnOnApproveStatements = (db, photoId) => [
  ...Object.values(SAMPLE_LIMITS).map((L) => db.prepare(`UPDATE ${L.items} SET person_id = (SELECT pp.person_id FROM photo_people pp
      JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = ?1 AND pe.pet = ${L.pet} AND pe.no_faces = 0)
    WHERE photo_id = ?1 AND person_id IS NULL AND descriptor <> '[]'
      AND (SELECT COUNT(*) FROM ${L.items} WHERE photo_id = ?1) = 1
      AND (SELECT COUNT(*) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = ?1 AND pe.pet = ${L.pet}) = 1
      AND EXISTS (SELECT 1 FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = ?1 AND pe.pet = ${L.pet} AND pe.no_faces = 0)`).bind(photoId)),
  db.prepare(`INSERT OR IGNORE INTO face_sample_photos (person_id, photo_id)
    SELECT person_id, photo_id FROM photo_faces WHERE photo_id = ?1 AND person_id IS NOT NULL AND descriptor <> '[]'
    UNION SELECT person_id, photo_id FROM photo_pets WHERE photo_id = ?1 AND person_id IS NOT NULL AND descriptor <> '[]'`).bind(photoId),
  stalePhotoStatement(db, photoId),
];

/** Rebuilds one person's sample list. `person` is { id, pet, no_faces }. Returns how many samples they have. */
export async function refreshSamples(db, person) {
  const L = person.pet ? SAMPLE_LIMITS.pet : SAMPLE_LIMITS.face;
  if (person.no_faces) {
    await db.prepare("UPDATE people SET descriptors = '[]', sample_years = '[]', samples_stale = 0 WHERE id = ?").bind(person.id).run();
    return 0;
  }
  // Up to perYear marked faces a year, spread evenly through it (NTILE), newest years first.
  const { results: marks } = await db.prepare(`WITH s AS (
      SELECT f.descriptor, p.taken_at, CASE WHEN ${DATED} THEN CAST(substr(p.taken_at, 1, 4) AS INTEGER) END AS yr
      FROM ${L.items} f JOIN photos p ON p.id = f.photo_id WHERE f.person_id = ?1 AND ${usableSample(L)}),
    t AS (SELECT *, NTILE(?2) OVER (PARTITION BY yr ORDER BY taken_at) AS tile FROM s),
    r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY yr, tile ORDER BY taken_at) AS rn FROM t)
    SELECT descriptor, yr FROM r WHERE rn = 1 ORDER BY yr IS NULL, yr DESC, taken_at DESC LIMIT ?3`).bind(person.id, L.perYear, L.max).all();
  const { results: extras } = await db.prepare(`SELECT e.descriptor, CASE WHEN p.id IS NOT NULL AND ${DATED}
      THEN CAST(substr(p.taken_at, 1, 4) AS INTEGER) END AS yr
    FROM face_extra_samples e LEFT JOIN photos p ON p.id = e.photo_id
    WHERE e.person_id = ? AND e.kind = ?${person.pet ? ` AND e.crop = ${PET_CROP}` : ''} ORDER BY e.id DESC LIMIT ?`).bind(person.id, person.pet ? 'pet' : 'face', L.extras).all();
  const list = [], years = [];
  for (const r of [...marks, ...extras]) {
    let d;
    try { d = JSON.parse(r.descriptor); } catch { continue; }
    if (!Array.isArray(d) || d.length !== L.dims || list.some((x) => same(x, d))) continue;
    list.push(d);
    years.push(r.yr ?? null);
  }
  await db.prepare('UPDATE people SET descriptors = ?, sample_years = ?, samples_stale = 0 WHERE id = ?')
    .bind(JSON.stringify(list), JSON.stringify(years), person.id).run();
  return list.length;
}

/** Rebuilds the sample lists that are out of date. */
export async function refreshStaleSamples(db) {
  const { results } = await db.prepare('SELECT id, pet, no_faces FROM people WHERE samples_stale = 1').all();
  for (const p of results) await refreshSamples(db, p);
  return results.length;
}
