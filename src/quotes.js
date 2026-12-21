// Quotes & stories (migration 0054): funny things the kids said (words they say their own way too),
// and stories, each with who said it and when, so the /quotes page can show how old they were at the time.
// Photos, videos and PDFs on the site can be attached to each one (quote_items).
// Anyone signed in can add, change and delete them (the site is family-only).
//   GET    /api/quotes                 every quote, newest first, plus the people to pick from
//   POST   /api/quotes                 { kind, body, note?, saidOn, precision?, personIds, photoIds?, name? }
//   PUT    /api/quotes/<id>            the same fields; only the ones sent change
//   DELETE /api/quotes/<id>            delete it (kept a day, so the page's Undo can bring it back)
//   POST   /api/quotes/<id>/items      { add?: [photo ids], remove?: [photo ids] } attach or take off (photo screen, Review)
//   POST   /api/quotes/<id>/restore    Undo a delete
//   POST   /api/quotes/<id>/recordings a voice recording (audio body; X-Story-Name, X-Story-Seconds headers)
//   DELETE /api/quotes/<id>/recordings/<rid>
// The page also lists the voice stories recorded on photos (photo_stories, src/stories.js) next to these,
// so every story the family has told is in one place.
import { audioType, MAX_STORY_BYTES, MAX_STORY_SECONDS } from './stories.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const oneLine = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// Stories keep their line breaks; runs of blank lines are squeezed to one.
const manyLines = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

export const KINDS = ['quote', 'story'];
export const PRECISIONS = ['day', 'month', 'year'];
export const BODY_MAX = 5000; // a long story fits
export const NOTE_MAX = 500;
export const PEOPLE_MAX = 12;
export const ITEMS_MAX = 40;
export const QUOTE_LIMIT = 5000; // on one page; a family adds a few a month
export const RECORDINGS_MAX = 10; // on one quote or story
export const UNDO_HOURS = 24; // a deleted one is kept this long, then removed with its recordings

/** A real calendar date as YYYY-MM-DD, or null. */
function cleanDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && +m[1] >= 1900 && +m[1] <= 2200 ? m[0] : null;
}

/** The date as far as it's known: the 1st of the month, or January 1st, when only that much is. */
export const datePart = (date, precision) => (precision === 'year' ? `${date.slice(0, 4)}-01-01` : precision === 'month' ? `${date.slice(0, 7)}-01` : date);

/**
 * Checks and tidies a quote from the page. `partial` allows leaving fields out (for a change).
 * Returns { fields } or { error }.
 */
export function cleanQuote(input, { partial = false } = {}) {
  const b = input || {};
  const fields = {};
  if (!partial || 'kind' in b) {
    if (!KINDS.includes(b.kind)) return { error: 'Pick quote or story' };
    fields.kind = b.kind;
  }
  if (!partial || 'body' in b) {
    const kind = fields.kind || b.kind;
    fields.body = kind === 'story' ? manyLines(b.body, BODY_MAX) : manyLines(b.body, BODY_MAX).replace(/\n+/g, '\n');
    if (!fields.body) return { error: kind === 'story' ? 'Write the story first' : 'Type what they said first' };
  }
  if (!partial || 'note' in b) fields.note = manyLines(b.note, NOTE_MAX) || null;
  if (!partial || 'saidOn' in b || 'precision' in b) {
    const precision = PRECISIONS.includes(b.precision) ? b.precision : 'day';
    const date = cleanDate(b.saidOn);
    if (!date) return { error: 'Pick when it was said' };
    fields.said_on = datePart(date, precision);
    fields.precision = precision;
  }
  if (!partial || 'personIds' in b) {
    const ids = [...new Set((Array.isArray(b.personIds) ? b.personIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) return { error: 'Pick who said it' };
    if (ids.length > PEOPLE_MAX) return { error: `At most ${PEOPLE_MAX} people` };
    fields.personIds = ids;
  }
  if (!partial || 'photoIds' in b) {
    const ids = [...new Set((Array.isArray(b.photoIds) ? b.photoIds : []).map(String))];
    if (ids.some((id) => !/^[\w-]{1,80}$/.test(id))) return { error: 'Something attached isn’t on the site' };
    if (ids.length > ITEMS_MAX) return { error: `At most ${ITEMS_MAX} attached` };
    fields.photoIds = ids;
  }
  return { fields };
}

/** Every quote, newest first, each with its people ({ id, name, birthday }) and what's attached that's on the site. */
export async function listQuotes(db, { id = null, photoId = null } = {}) {
  const { results } = await db.prepare(`SELECT q.id, q.kind, q.body, q.note, q.said_on, q.precision, q.added_by, q.created_at, q.updated_at,
      (SELECT json_group_array(json_object('id', pe.id, 'name', pe.name, 'birthday', pe.birthday)) FROM quote_people qp JOIN people pe ON pe.id = qp.person_id WHERE qp.quote_id = q.id) AS people,
      (SELECT json_group_array(json_object('id', p.id, 'r2_key', p.r2_key, 'thumb_key', p.thumb_key, 'content_type', p.content_type, 'taken_at', p.taken_at, 'caption', p.caption, 'width', p.width, 'height', p.height))
        FROM (SELECT p.* FROM quote_items qi JOIN photos p ON p.id = qi.photo_id WHERE qi.quote_id = q.id ORDER BY qi.position, qi.rowid) p) AS items,
      (SELECT json_group_array(json_object('id', r.id, 'name', r.name, 'r2_key', r.r2_key, 'content_type', r.content_type, 'seconds', r.seconds, 'created_at', r.created_at))
        FROM (SELECT * FROM quote_recordings WHERE quote_id = q.id ORDER BY created_at, id) r) AS recordings
    FROM quotes q
    WHERE q.deleted_at IS NULL ${id == null ? '' : 'AND q.id = ?'} ${photoId == null ? '' : 'AND q.id IN (SELECT quote_id FROM quote_items WHERE photo_id = ?)'} ORDER BY q.said_on DESC, q.id DESC LIMIT ?`).bind(...(id == null ? [] : [id]), ...(photoId == null ? [] : [photoId]), QUOTE_LIMIT).all();
  return results.map(({ people, items, recordings, ...q }) => ({
    ...q,
    people: JSON.parse(people || '[]').sort((a, b) => a.name.localeCompare(b.name)),
    items: JSON.parse(items || '[]'),
    recordings: JSON.parse(recordings || '[]'),
  }));
}

/**
 * The voice stories recorded on photos (src/stories.js), each with its photo and the people in it, so the
 * page can show them with the rest. Dated by the photo; newest first.
 */
export async function listVoiceStories(db) {
  const { results } = await db.prepare(`SELECT s.id, s.photo_id, s.name, s.r2_key, s.content_type, s.seconds, s.created_at,
      p.r2_key AS p_r2_key, p.thumb_key, p.content_type AS p_type, p.taken_at, p.caption, p.width, p.height, p.date_precision,
      (SELECT json_group_array(json_object('id', pe.id, 'name', pe.name, 'birthday', pe.birthday)) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id AND pe.pet = 0) AS people
    FROM photo_stories s JOIN photos p ON p.id = s.photo_id ORDER BY p.taken_at DESC, s.id DESC LIMIT ?`).bind(QUOTE_LIMIT).all();
  return results.map((r) => ({
    id: r.id, name: r.name, r2_key: r.r2_key, content_type: r.content_type, seconds: r.seconds, created_at: r.created_at,
    said_on: r.taken_at.slice(0, 10),
    precision: r.date_precision === 'year' ? 'year' : r.date_precision === 'month' ? 'month' : 'day',
    people: JSON.parse(r.people || '[]').sort((a, b) => a.name.localeCompare(b.name)),
    photo: { id: r.photo_id, r2_key: r.p_r2_key, thumb_key: r.thumb_key, content_type: r.p_type, taken_at: r.taken_at, caption: r.caption, width: r.width, height: r.height },
  }));
}

/** People to pick from: kids first (ticked "In Growing up", then anyone with a birthday), no pets. */
export async function quotePeople(db) {
  const { results } = await db.prepare(`SELECT pe.id, pe.name, pe.birthday, pe.growing_up, pe.deceased,
      (SELECT COUNT(*) FROM quote_people qp WHERE qp.person_id = pe.id) AS quotes
    FROM people pe WHERE pe.pet = 0 ORDER BY pe.name`).all();
  return results.map((p) => ({ ...p, growing_up: !!p.growing_up, deceased: !!p.deceased }));
}

/** The ids in `ids` that are on the site (not in the Trash), in the same order. */
async function onSite(db, ids) {
  if (!ids.length) return [];
  const { results } = await db.prepare(`SELECT id FROM photos WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  const have = new Set(results.map((r) => r.id));
  return ids.filter((x) => have.has(x));
}

async function peopleExist(db, ids) {
  const { results } = await db.prepare(`SELECT id FROM people WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
  return results.length === ids.length;
}

const peopleStatements = (db, quoteId, ids) => [
  db.prepare('DELETE FROM quote_people WHERE quote_id = ?').bind(quoteId),
  ...ids.map((pid) => db.prepare('INSERT OR IGNORE INTO quote_people (quote_id, person_id) VALUES (?, ?)').bind(quoteId, pid)),
];

/**
 * Sets what's attached to exactly `ids`, in that order. Items attached before but now in the Trash are kept
 * (they come back with the item if it's restored), so only ones taken off on purpose go.
 */
async function itemStatements(db, quoteId, ids) {
  const keep = (await db.prepare('SELECT qi.photo_id FROM quote_items qi WHERE qi.quote_id = ? AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.id = qi.photo_id)').bind(quoteId).all()).results.map((r) => r.photo_id);
  const list = [...ids, ...keep.filter((x) => !ids.includes(x))];
  return [
    db.prepare('DELETE FROM quote_items WHERE quote_id = ?').bind(quoteId),
    ...list.map((pid, i) => db.prepare('INSERT OR IGNORE INTO quote_items (quote_id, photo_id, position) VALUES (?, ?, ?)').bind(quoteId, pid, i)),
  ];
}

/** Adds a quote. Returns { quote } or { error, status }. */
export async function addQuote(db, input) {
  const { fields, error } = cleanQuote(input);
  if (error) return { error, status: 400 };
  if (!(await peopleExist(db, fields.personIds))) return { error: 'Someone picked isn’t on the site any more', status: 400 };
  const items = await onSite(db, fields.photoIds);
  const row = await db.prepare(`INSERT INTO quotes (kind, body, note, said_on, precision, added_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(fields.kind, fields.body, fields.note, fields.said_on, fields.precision, oneLine(input.name, 40) || null).first();
  await db.batch([...peopleStatements(db, row.id, fields.personIds), ...(await itemStatements(db, row.id, items))]);
  return { quote: await oneQuote(db, row.id) };
}

/** Changes a quote. Returns { quote } or { error, status }. */
export async function editQuote(db, id, input) {
  const { fields, error } = cleanQuote(input, { partial: true });
  if (error) return { error, status: 400 };
  const have = await db.prepare('SELECT kind FROM quotes WHERE id = ? AND deleted_at IS NULL').bind(id).first();
  if (!have) return { error: 'That one was deleted', status: 404 };
  if (fields.personIds && !(await peopleExist(db, fields.personIds))) return { error: 'Someone picked isn’t on the site any more', status: 400 };
  const cols = ['kind', 'body', 'note', 'said_on', 'precision'].filter((c) => c in fields);
  const statements = [
    db.prepare(`UPDATE quotes SET ${[...cols.map((c) => `${c} = ?`), `updated_at = ${NOW}`].join(', ')} WHERE id = ?`).bind(...cols.map((c) => fields[c]), id),
    ...(fields.personIds ? peopleStatements(db, id, fields.personIds) : []),
    ...(fields.photoIds ? await itemStatements(db, id, await onSite(db, fields.photoIds)) : []),
  ];
  await db.batch(statements);
  return { quote: await oneQuote(db, id) };
}

/** Attaches photos to quote `id` (after the ones it has) or takes them off. Returns { quote, added, removed }. */
export async function changeItems(db, id, { add = [], remove = [] } = {}) {
  const clean = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((x) => /^[\w-]{1,80}$/.test(x)))];
  add = await onSite(db, clean(add)); remove = clean(remove);
  if (!(await db.prepare('SELECT 1 FROM quotes WHERE id = ? AND deleted_at IS NULL').bind(id).first())) return { error: 'That one was deleted', status: 404 };
  const have = new Set((await db.prepare('SELECT photo_id FROM quote_items WHERE quote_id = ?').bind(id).all()).results.map((r) => r.photo_id));
  const adding = add.filter((x) => !have.has(x));
  const removing = remove.filter((x) => have.has(x));
  if (have.size - removing.length + adding.length > ITEMS_MAX) return { error: `At most ${ITEMS_MAX} attached to one`, status: 400 };
  const start = (await db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM quote_items WHERE quote_id = ?').bind(id).first()).n;
  const statements = [
    ...removing.map((x) => db.prepare('DELETE FROM quote_items WHERE quote_id = ? AND photo_id = ?').bind(id, x)),
    ...adding.map((x, i) => db.prepare('INSERT OR IGNORE INTO quote_items (quote_id, photo_id, position) VALUES (?, ?, ?)').bind(id, x, start + i)),
  ];
  if (statements.length) await db.batch([...statements, db.prepare(`UPDATE quotes SET updated_at = ${NOW} WHERE id = ?`).bind(id)]);
  return { quote: await oneQuote(db, id), added: adding.length, removed: removing.length };
}

/** Deletes a quote, keeping it a day for Undo; ones deleted longer ago go for good, recordings and all. */
export async function deleteQuote(db, bucket, id, now = new Date()) {
  await db.prepare(`UPDATE quotes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`).bind(now.toISOString().replace(/\.\d+Z$/, 'Z'), id).run();
  await purgeDeleted(db, bucket, now);
  return { ok: true };
}

export async function restoreQuote(db, id) {
  await db.prepare('UPDATE quotes SET deleted_at = NULL WHERE id = ?').bind(id).run();
  const quote = await oneQuote(db, id);
  return quote ? { quote } : { error: 'That one is gone for good', status: 404 };
}

export async function purgeDeleted(db, bucket, now = new Date()) {
  const cutoff = new Date(now.getTime() - UNDO_HOURS * 3600000).toISOString().replace(/\.\d+Z$/, 'Z');
  const { results } = await db.prepare('SELECT id FROM quotes WHERE deleted_at IS NOT NULL AND deleted_at < ? LIMIT 50').bind(cutoff).all();
  if (!results.length) return 0;
  const ids = results.map((r) => r.id);
  const marks = ids.map(() => '?').join(',');
  const keys = (await db.prepare(`SELECT r2_key FROM quote_recordings WHERE quote_id IN (${marks})`).bind(...ids).all()).results.map((r) => r.r2_key);
  if (keys.length && bucket) await bucket.delete(keys); // Dropbox copies (if made) stay, like photos
  await db.batch(['quote_recordings', 'quote_people', 'quote_items'].map((t) => db.prepare(`DELETE FROM ${t} WHERE quote_id IN (${marks})`).bind(...ids))
    .concat(db.prepare(`DELETE FROM quotes WHERE id IN (${marks})`).bind(...ids)));
  return ids.length;
}

/** Saves a voice recording on quote `id`. `headers`: Content-Type, Content-Length, X-Story-Name, X-Story-Seconds. */
export async function addRecording(env, id, headers, bytes) {
  const who = oneLine(decodeURIComponent(headers.get('X-Story-Name') || ''), 40);
  if (!who) return { error: 'Please type your name first', status: 400 };
  const t = audioType(headers.get('Content-Type'));
  if (!t) return { error: 'That isn’t a recording the site can keep', status: 400 };
  if (!(await env.DB.prepare('SELECT 1 FROM quotes WHERE id = ? AND deleted_at IS NULL').bind(id).first())) return { error: 'That one was deleted', status: 404 };
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM quote_recordings WHERE quote_id = ?').bind(id).first()).n;
  if (n >= RECORDINGS_MAX) return { error: `At most ${RECORDINGS_MAX} recordings on one`, status: 400 };
  if (!bytes.byteLength) return { error: 'The recording was empty', status: 400 };
  if (bytes.byteLength > MAX_STORY_BYTES) return { error: 'That recording is too long', status: 413 };
  const secs = Number(headers.get('X-Story-Seconds'));
  const key = `stories/quotes/${id}/${crypto.randomUUID()}.${t.ext}`;
  await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: t.type } });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO quote_recordings (quote_id, name, r2_key, content_type, seconds) VALUES (?, ?, ?, ?, ?)')
      .bind(id, who, key, t.type, Number.isFinite(secs) && secs > 0 ? Math.min(secs, MAX_STORY_SECONDS * 2) : null),
    env.DB.prepare(`UPDATE quotes SET updated_at = ${NOW} WHERE id = ?`).bind(id),
  ]);
  return { quote: await oneQuote(env.DB, id) };
}

export async function deleteRecording(env, id, recordingId) {
  const r = await env.DB.prepare('SELECT r2_key FROM quote_recordings WHERE id = ? AND quote_id = ?').bind(recordingId, id).first();
  if (!r) return { error: 'Not found', status: 404 };
  await env.DB.prepare('DELETE FROM quote_recordings WHERE id = ?').bind(recordingId).run();
  await env.PHOTOS.delete(r.r2_key);
  return { quote: await oneQuote(env.DB, id) };
}

async function oneQuote(db, id) {
  return (await listQuotes(db, { id }))[0] || null;
}

/** /api/quotes routes. Returns a Response, or null when the path isn't one of them. */
export async function quoteRoutes(request, url, env) {
  const path = url.pathname, method = request.method;
  if (path === '/api/quotes') {
    if (method === 'GET') {
      // ?photo=<id>: just the ones with that photo attached, for the photo screen.
      const photoId = url.searchParams.get('photo');
      if (photoId) return json({ quotes: await listQuotes(env.DB, { photoId }) });
      // ?brief=1: without the voice stories on photos, for the form and the picker on other pages.
      if (url.searchParams.get('brief') === '1') {
        const [quotes, people] = await Promise.all([listQuotes(env.DB), quotePeople(env.DB)]);
        return json({ quotes, people });
      }
      const [quotes, people, voices] = await Promise.all([listQuotes(env.DB), quotePeople(env.DB), listVoiceStories(env.DB)]);
      return json({ quotes, people, voices });
    }
    if (method === 'POST') {
      const r = await addQuote(env.DB, await request.json().catch(() => ({})));
      return r.error ? json({ error: r.error }, r.status) : json(r);
    }
  }
  const m = path.match(/^\/api\/quotes\/(\d+)$/);
  if (m && method === 'PUT') {
    const r = await editQuote(env.DB, Number(m[1]), await request.json().catch(() => ({})));
    return r.error ? json({ error: r.error }, r.status) : json(r);
  }
  if (m && method === 'DELETE') return json(await deleteQuote(env.DB, env.PHOTOS, Number(m[1])));
  const it = path.match(/^\/api\/quotes\/(\d+)\/items$/);
  if (it && method === 'POST') {
    const r = await changeItems(env.DB, Number(it[1]), await request.json().catch(() => ({})));
    return r.error ? json({ error: r.error }, r.status) : json(r);
  }
  const back = path.match(/^\/api\/quotes\/(\d+)\/restore$/);
  if (back && method === 'POST') {
    const r = await restoreQuote(env.DB, Number(back[1]));
    return r.error ? json({ error: r.error }, r.status) : json(r);
  }
  const rec = path.match(/^\/api\/quotes\/(\d+)\/recordings(?:\/(\d+))?$/);
  if (rec && !rec[2] && method === 'POST') {
    if (Number(request.headers.get('Content-Length') || 0) > MAX_STORY_BYTES) return json({ error: 'That recording is too long' }, 413);
    const r = await addRecording(env, Number(rec[1]), request.headers, await request.arrayBuffer());
    return r.error ? json({ error: r.error }, r.status) : json(r);
  }
  if (rec && rec[2] && method === 'DELETE') {
    const r = await deleteRecording(env, Number(rec[1]), Number(rec[2]));
    return r.error ? json({ error: r.error }, r.status) : json(r);
  }
  return null;
}
