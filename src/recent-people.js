// Who was tagged most recently, for the order of names in Review's "Who is in this photo?" list
// (pinned names first, then these, then everyone else). Read from the last photos approved on Review,
// through the reviewed_at index (migrations/0027_reviewed_at.sql), so it reads a few dozen rows, not every photo.

export const RECENT_PHOTOS = 60;
export const RECENT_PEOPLE = 30;

/** Person ids, most recently tagged first. CROSS JOIN keeps the few recent photos as the outer loop (else SQLite walks all tags). */
export async function recentlyTagged(db, { photos = RECENT_PHOTOS, limit = RECENT_PEOPLE } = {}) {
  const { results } = await db.prepare(
    `SELECT pp.person_id AS id, MAX(r.reviewed_at) AS at
       FROM (SELECT id, reviewed_at FROM photos
              WHERE reviewed_at IS NOT NULL ORDER BY reviewed_at DESC LIMIT ?) r
       CROSS JOIN photo_people pp ON pp.photo_id = r.id
      GROUP BY pp.person_id ORDER BY at DESC LIMIT ?`).bind(photos, limit).all();
  return results.map((r) => r.id);
}
