// The timeline's "Show" filter: All, Photos, Videos or PDFs. The kind of a file is worked out from its
// content type by the same expression as the index in migrations/0034_media_kind.sql, so a filtered
// timeline reads only the files of that kind, newest first (test/media-kind.test.js checks the query plan).
export const MEDIA_KINDS = ['photo', 'video', 'pdf'];

/** SQL for one photo's kind. `t` is the photos table's alias; the text must match the index. */
export const mediaKindSql = (t = 'p') =>
  `(CASE WHEN substr(${t}.content_type, 1, 6) = 'video/' THEN 'video' WHEN ${t}.content_type = 'application/pdf' THEN 'pdf' ELSE 'photo' END)`;

/** The kind asked for in a link (`type=video`), or null for all of them. */
export const mediaKindParam = (value) => (MEDIA_KINDS.includes(value) ? value : null);

/**
 * Which kinds the site holds at all, so the filter offers only those. One index lookup per kind
 * (LIMIT 1), so a page view reads at most three rows for it.
 */
export async function mediaKindsPresent(db) {
  const found = await Promise.all(MEDIA_KINDS.map((k) =>
    db.prepare(`SELECT 1 AS x FROM photos p WHERE ${mediaKindSql()} = ? LIMIT 1`).bind(k).first()));
  return MEDIA_KINDS.filter((_, i) => found[i]);
}
