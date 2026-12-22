// Review's "Sort by" and "Group by upload": the order photos waiting for review come back in.
//
// Sort by date uploaded (oldest or newest first) or by date taken (oldest or newest first). Both read straight
// from an index (photos_review_queue, and photos_review_taken from migration 0043), so only the photos shown are read.
//
// Group by upload keeps photos that came in together (one email, one upload, one link import, one run of phone
// shares: they share a batch_id) next to each other. Groups are ordered by their first photo in the chosen order,
// and photos inside a group by the same order. Grouping has to look at every photo in the list to find each
// group's first one, but only the ids and dates are read for that; the slower columns are read for the shown ones.
//
// Group by place keeps photos taken at the same spot together, so a day at the zoo can be tagged at once. It goes
// by the GPS positions themselves, not the looked-up place name (a name like "Indianapolis, Indiana" covers a
// whole city): photos within PLACE_METERS (a mile) of the group's first photo are in it (placeGroups below). The heading
// uses the group's place name (a park, zoo or attraction when OpenStreetMap knows one there, else the town). Photos with no location come last,
// together. This is worked out in the Worker from each waiting photo's id, date and position (one read per photo
// in the list, as Group by upload does); the slower columns are read just for the photos shown.

export const REVIEW_SORTS = {
  added: ['created_at', 'ASC'],
  'added-new': ['created_at', 'DESC'],
  taken: ['taken_at', 'ASC'],
  'taken-new': ['taken_at', 'DESC'],
};

/** The group of photos with no location (always shown last). */
export const NO_PLACE = 'none';

/** What each photo is grouped by: group=1 (or upload) by upload, group=place by where it was taken. */
const GROUP_KEYS = { upload: 'COALESCE(batch_id, id)' };

/** How far from a group's first photo a photo can be and still be "the same place". */
export const PLACE_METERS = 1609; // a mile
/** The sort and grouping asked for in a Review URL (?sort=taken&group=place); anything unknown is the old order. */
export function reviewOrder(params) {
  const sort = Object.hasOwn(REVIEW_SORTS, params.get('sort') || '') ? params.get('sort') : 'added';
  const g = params.get('group');
  const group = g === '1' || g === 'upload' ? 'upload' : g === 'place' ? 'place' : false;
  return { sort, group };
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
  const key = GROUP_KEYS.upload; // Group by place is placeGroupedList below
  return `SELECT ${columns}, pick.group_id AS group_id,
      (SELECT name FROM senders WHERE email = photos.sender) AS sender_name
    FROM (
      SELECT pick_id, group_id, ROW_NUMBER() OVER (ORDER BY group_at ${dir}, group_id, at ${dir}, pick_id ${dir}) AS pos
      FROM (
        SELECT id AS pick_id, ${key} AS group_id, ${col} AS at,
          ${first}(${col}) OVER (PARTITION BY ${key}) AS group_at
        FROM ${from} WHERE ${where})
      ORDER BY pos LIMIT ?) pick
    JOIN photos ON photos.id = pick.pick_id
    ORDER BY pick.pos`;
}

const M_PER_DEG = 111320;
/** Metres between two positions (flat-earth approximation, fine at these distances). */
function meters(a, b) {
  const k = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot((a.lat - b.lat) * M_PER_DEG, (a.lon - b.lon) * M_PER_DEG * k);
}

/**
 * Puts photos ({ id, at, lat, lon, place_label }) into place groups and orders them for Review.
 * Photos within `radius` (a mile) of a group's first photo are in that group, so a day around one park or
 * neighbourhood is one group, but places across a city are separate. Groups are ordered by their
 * first photo in the chosen direction, photos inside a group by date; no-location photos come last.
 * Returns [{ id, group_id, group_place }] in order. group_place: the group's most specific place name (a named
 * park or attraction before a bare town), then the one most of its photos have.
 */
export function placeGroups(rows, { dir = 'ASC', radius = PLACE_METERS } = {}) {
  const spots = rows.filter((r) => r.lat != null && r.lon != null && Number.isFinite(+r.lat) && Number.isFinite(+r.lon))
    .map((r) => ({ ...r, lat: +r.lat, lon: +r.lon }));
  // Each group has a centre: the first photo that started it. A photo joins the nearest group whose centre is
  // within `radius`, or starts its own. So every photo is within a mile of its group's centre, and a group can't
  // creep across a whole city through a chain of photos. Centres are kept in a grid of radius-sized squares, so a
  // photo only checks its own square and the 8 around it.
  const order = [...spots].sort((a, b) => (a.at ?? '') < (b.at ?? '') ? -1 : (a.at ?? '') > (b.at ?? '') ? 1 : a.id < b.id ? -1 : 1);
  const cellLat = radius / M_PER_DEG;
  const grid = new Map();
  const cellOf = (r) => [Math.floor(r.lat / cellLat), Math.floor(r.lon / (cellLat / Math.max(0.01, Math.cos((r.lat * Math.PI) / 180))))];
  const groupOf = new Map();
  for (const r of order) {
    const [y, x] = cellOf(r);
    let best = null, bestM = Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const c of grid.get(`${y + dy},${x + dx}`) || []) {
        const m = meters(r, c);
        if (m <= radius && m < bestM) { best = c; bestM = m; }
      }
    }
    if (best) { groupOf.set(r.id, best.id); continue; }
    groupOf.set(r.id, r.id);
    const key = `${y},${x}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(r);
  }
  // SQLite's order: no date first going up, last going down; ties by id.
  const cmp = (a, b) => {
    const x = a.at ?? null, y = b.at ?? null;
    if (x !== y) return x === null ? -1 : y === null ? 1 : x < y ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
  const sign = dir === 'DESC' ? -1 : 1;
  const byDate = (a, b) => sign * cmp(a, b);
  const groups = new Map();
  spots.forEach((r) => {
    const g = groupOf.get(r.id);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
  });
  const list = [...groups.values()].map((members) => {
    members.sort(byDate);
    const names = new Map();
    const family = new Set(); // names the family gave ("Mamaw's house", src/named-places.js) come first
    for (const m of members) {
      if (!m.place_label) continue;
      names.set(m.place_label, (names.get(m.place_label) || 0) + 1);
      if (m.place_named_id) family.add(m.place_label);
    }
    // A name that starts with a park, zoo or attraction ("Indianapolis Zoo, Indianapolis, Indiana") beats a bare
    // town ("Indianapolis, Indiana") even if only some photos at the edge of the spot were looked up as it.
    const parts = (n) => n.split(',').length;
    const place = [...names].sort((a, b) => family.has(b[0]) - family.has(a[0]) || parts(b[0]) - parts(a[0]) || b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] || null;
    return { members, id: `g:${members[0].id}`, place };
  });
  list.sort((a, b) => byDate(a.members[0], b.members[0]));
  const placed = new Set(spots.map((r) => r.id));
  const none = rows.filter((r) => !placed.has(r.id)).sort(byDate);
  if (none.length) list.push({ members: none, id: NO_PLACE, place: null });
  return list.flatMap((g) => g.members.map((m) => ({ id: m.id, group_id: g.id, group_place: g.place })));
}

/**
 * Review's Needs review grouped by place: up to `limit` photos matching `where` (bind `args`), with `columns`.
 * Rows come back in order with group_id and group_place added.
 */
export async function placeGroupedList(db, columns, where, args, { sort = 'added', limit }) {
  const [col, dir] = REVIEW_SORTS[sort] || REVIEW_SORTS.added;
  const { results: all } = await db.prepare(`SELECT id, ${col} AS at, lat, lon, place_label, place_named_id FROM photos WHERE ${where}`).bind(...args).all();
  const order = placeGroups(all, { dir }).slice(0, limit);
  if (!order.length) return [];
  const { results } = await db.prepare(`SELECT ${columns}, (SELECT name FROM senders WHERE email = photos.sender) AS sender_name
    FROM photos WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(order.map((o) => o.id))).all();
  const byId = new Map(results.map((r) => [r.id, r]));
  return order.filter((o) => byId.has(o.id)).map((o) => ({ ...byId.get(o.id), group_id: o.group_id, group_place: o.group_place }));
}
