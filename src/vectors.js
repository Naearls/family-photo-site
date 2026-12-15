// "Describe it" search: each photo's 512 numbers from the in-browser picture model (saved with its spotted
// labels, src/labels.js), handed to browsers, which compare them with the words typed
// (public/describe-search.js). A browser keeps what it has fetched and asks only for what changed since,
// in pages, so a search doesn't read every photo from the database each time.
const PAGE = 2000;

/** Numbers saved after `after` ("<updated_at>:<photo_id>", or empty for all): { rows: [[id, vec]], next }. */
export async function vectorsSince(db, after = '', limit = PAGE) {
  const m = String(after || '').match(/^(\d{1,15}):([\w-]{0,80})$/);
  const [at, id] = m ? [Number(m[1]), m[2]] : [-1, ''];
  const { results } = await db.prepare(`SELECT photo_id, vec, updated_at FROM photo_vectors
    WHERE (updated_at, photo_id) > (?, ?) ORDER BY updated_at, photo_id LIMIT ?`).bind(at, id, limit + 1).all();
  const rows = results.slice(0, limit);
  const last = rows.at(-1);
  return {
    rows: rows.map((r) => [r.photo_id, r.vec]),
    cursor: last ? `${last.updated_at}:${last.photo_id}` : (m ? after : ''),
    more: results.length > limit,
  };
}

export async function vectorRoutes(request, url, env) {
  if (url.pathname !== '/api/vectors' || request.method !== 'GET') return null;
  const limit = Math.min(PAGE, Math.max(1, Number(url.searchParams.get('limit')) || PAGE));
  return new Response(JSON.stringify(await vectorsSince(env.DB, url.searchParams.get('after'), limit)), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
