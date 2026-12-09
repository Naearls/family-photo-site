// Slideshow / photo frame: a list of photos to show full screen, one after another.
//   show=new       the most recently added photos first (a frame picks up new ones as they arrive)
//   show=shuffle   photos from any time, in random order
//   show=album     one themed album (album=<key>, see src/albums.js), in the order the photos were taken
//   q=...          anything the search box understands ("Emma", "beach 2024", "on this day")
// Only pictures every browser can show: videos and iPhone photos still waiting for a JPEG copy are left out.
import { parseQuery, buildWhere } from './search.js';
import { addAlbumFilter } from './albums.js';
import { allTags } from './read-cache.js';

export const SLIDESHOW_MAX = 500;

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function slideshowPhotos(url, env) {
  const peopleRows = (await env.DB.prepare('SELECT id, name, birthday FROM people').all()).results;
  // Every tag, for reading the search words: only needed with a search, and kept ten minutes (src/read-cache.js).
  const tagRows = url.searchParams.get('q') ? await allTags(env) : [];
  const todayParam = url.searchParams.get('today') || '';
  const today = /^\d{4}-\d{2}-\d{2}$/.test(todayParam) ? todayParam : new Date().toISOString().slice(0, 10);
  const parsed = parseQuery(url.searchParams.get('q') || '', { people: peopleRows, tags: tagRows, today });
  const birthdays = Object.fromEntries(peopleRows.filter((p) => p.birthday).map((p) => [p.id, p.birthday]));
  const { where, args } = buildWhere(parsed, {
    mode: url.searchParams.get('mode') === 'any' ? 'any' : 'all', birthdays,
    manualOnly: url.searchParams.get('manual') === '1', exact: url.searchParams.get('exact') === '1', knownTags: tagRows,
  });
  where.push("p.content_type LIKE 'image/%' AND p.content_type NOT LIKE 'image/hei%'");
  const show = url.searchParams.get('show');
  if (show === 'album' && !(await addAlbumFilter(env.DB, url.searchParams.get('album'), where, args, env))) return json({ error: 'Album not found' }, 404);
  const shuffle = show === 'shuffle';
  const limit = Math.min(SLIDESHOW_MAX, Math.max(1, Number(url.searchParams.get('limit')) || 200));
  // A photo frame on shuffle asks for a new list every half hour, and sorting every photo at random read them
  // all each time. Without a search, photos are picked by random row numbers instead (a few times more than
  // needed, since some numbers are videos or deleted photos), which reads only those rows.
  if (shuffle && !url.searchParams.get('q')) {
    const { top } = (await env.DB.prepare('SELECT MAX(rowid) AS top FROM photos').first()) || {};
    if (top > limit * 4) {
      const rows = new Set();
      while (rows.size < Math.min(top, limit * 3)) rows.add(1 + Math.floor(Math.random() * top));
      where.push('p.rowid IN (SELECT value FROM json_each(?))');
      args.push(JSON.stringify([...rows]));
    }
  }
  const { results } = await env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.taken_at_source, p.date_precision, p.caption,
      (SELECT json_group_array(json_object('id', pe.id, 'name', pe.name, 'birthday', pe.birthday)) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS people
    FROM photos p WHERE ${where.join(' AND ')}
    ORDER BY ${shuffle ? 'random()' : show === 'album' ? 'p.taken_at, p.id' : 'p.created_at DESC, p.taken_at DESC, p.id DESC'} LIMIT ?`).bind(...args, limit).all();
  return json({ photos: results.map((r) => ({ ...r, people: JSON.parse(r.people || '[]') })) });
}
