// Review's "Sort by" and "Group by upload": the order photos waiting for review come back in.
//
// Sort by date uploaded (oldest or newest first) or by date taken (oldest or newest first). Both read straight
// from an index (photos_review_queue, and photos_review_taken from migration 0043), so only the photos shown are read.
//
// Group by upload keeps photos that came in together (one email, one upload, one link import, one run of phone
// shares: they share a batch_id) next to each other. Groups are ordered by their first photo in the chosen order,
// and photos inside a group by the same order. Grouping has to look at every photo in the list to find each
// group's first one, but only the ids and dates are read for that; the slower columns are read for the shown ones.

export const REVIEW_SORTS = {
  added: ['created_at', 'ASC'],
  'added-new': ['created_at', 'DESC'],
  taken: ['taken_at', 'ASC'],
  'taken-new': ['taken_at', 'DESC'],
};

/** The sort and grouping asked for in a Review URL (?sort=taken&group=1); anything unknown is the old order. */
export function reviewOrder(params) {
  const sort = Object.hasOwn(REVIEW_SORTS, params.get('sort') || '') ? params.get('sort') : 'added';
  return { sort, group: params.get('group') === '1' };
}

/**
 * SQL for up to `?` photos matching `where` (on table `photos`), with `columns`, in the chosen order.
 * Bind the `where` arguments, then the limit.
 */
export function reviewListSql(columns, where, { sort = 'added', group = false } = {}) {
  const [col, dir] = REVIEW_SORTS[sort] || REVIEW_SORTS.added;
  const d = dir === 'DESC' ? ' DESC' : '';
  // The usual order (oldest upload first) as it always was.
  if (!group && sort === 'added') return `SELECT ${columns} FROM photos WHERE ${where} ORDER BY ${col}${d}, id${d} LIMIT ?`;
  // Other orders pick the ids first, so if the database has to sort, it sorts only ids and dates, and the
  // slower columns (tags, people, face guesses) are read just for the photos shown.
  // Needs review by date taken: its own small index (without stats SQLite would rather sort the pile).
  const from = col === 'taken_at' && /^faces_processed = 0\b/.test(where) ? 'photos INDEXED BY photos_review_taken' : 'photos';
  if (!group) {
    return `SELECT ${columns} FROM (
        SELECT id AS pick_id, ${col} AS at FROM ${from} WHERE ${where} ORDER BY ${col}${d}, id${d} LIMIT ?) pick
      JOIN photos ON photos.id = pick.pick_id
      ORDER BY pick.at${d}, photos.id${d}`;
  }
  const first = dir === 'ASC' ? 'MIN' : 'MAX';
  return `SELECT ${columns}, pick.group_id AS group_id,
      (SELECT name FROM senders WHERE email = photos.sender) AS sender_name
    FROM (
      SELECT pick_id, group_id, ROW_NUMBER() OVER (ORDER BY group_at ${dir}, group_id, at ${dir}, pick_id ${dir}) AS pos
      FROM (
        SELECT id AS pick_id, COALESCE(batch_id, id) AS group_id, ${col} AS at,
          ${first}(${col}) OVER (PARTITION BY COALESCE(batch_id, id)) AS group_at
        FROM ${from} WHERE ${where})
      ORDER BY pos LIMIT ?) pick
    JOIN photos ON photos.id = pick.pick_id
    ORDER BY pick.pos`;
}
