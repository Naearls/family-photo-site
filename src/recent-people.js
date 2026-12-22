// Who was tagged most recently, for the order of names in Review's "Who is in this photo?" list
// (pinned names first, then these, then everyone else). Read from the last photos approved on Review,
// through the reviewed_at index (migrations/0027_reviewed_at.sql), so it reads a few dozen rows, not every photo.

import { cachedRead } from './read-cache.js';
import { nearSql, photoPlace } from './nearby.js';

/** Fewer photos together than this could be chance, so they aren't counted. */
export const TOGETHER_MIN = 3;

/**
 * Who is tagged together: { personId: { n: photos they're in, with: { otherId: photos with both } } }, for moving
 * people who are often together up the name lists (public/who-picker.js). It reads every tag, so it's kept six hours.
 */
export const peopleTogether = (env) => cachedRead(env, 'people-together', 6 * 3600, async () => {
  const { results } = await env.DB.prepare(`SELECT a.person_id AS a, b.person_id AS b, COUNT(*) AS n
    FROM photo_people a JOIN photo_people b ON b.photo_id = a.photo_id
    GROUP BY a.person_id, b.person_id HAVING COUNT(*) >= ?`).bind(TOGETHER_MIN).all();
  const out = {};
  for (const { a, b, n } of results) {
    out[a] ||= { n: 0, with: {} };
    if (a === b) out[a].n = n; else out[a].with[b] = n;
  }
  return out;
});

/** How far around a photo counts as the same place here: wider than "photos from this location", to take in a farm or a town park. */
export const PEOPLE_NEAR_METERS = 1000;

/**
 * Who is usually at the place a photo was taken: { n: tagged photos around there, with: { personId: how many } }, the
 * same shape as one person in peopleTogether. Null when the photo has no location. The spot is rounded to about
 * 100 m and the answer kept two minutes, so going through photos from one place doesn't read them all each time.
 */
export async function peopleNear(env, photoId) {
  const at = await photoPlace(env.DB, photoId);
  if (!at) return null;
  const lat = Number(at.lat.toFixed(3)), lon = Number(at.lon.toFixed(3));
  return cachedRead(env, `people-near:${lat},${lon}`, 120, async () => {
    const near = nearSql(lat, lon, PEOPLE_NEAR_METERS);
    const { results } = await env.DB.prepare(`WITH near AS MATERIALIZED (SELECT p.id FROM photos p
        WHERE p.lat IS NOT NULL AND ${near.sql} AND EXISTS (SELECT 1 FROM photo_people x WHERE x.photo_id = p.id))
      SELECT pp.person_id AS id, COUNT(*) AS n, (SELECT COUNT(*) FROM near) AS total
        FROM near CROSS JOIN photo_people pp ON pp.photo_id = near.id
       GROUP BY pp.person_id HAVING COUNT(*) >= ?`).bind(...near.args, TOGETHER_MIN).all();
    return { n: results[0]?.total || 0, with: Object.fromEntries(results.map((r) => [r.id, r.n])) };
  });
}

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
