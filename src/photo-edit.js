// Editing one photo from the photo screen (admins): caption, date, tags and who is in it.
import { cleanTag } from './ingest.js';
import { parseDateInput } from '../public/date-input.js';
import { dateStatements } from './dates.js';
import { LABELS_JSON } from './labels.js';
import { unmarkGoneStatements } from './photo-faces.js';

const cleanPersonIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

/** One photo in the same shape the timeline gives the photo screen, or null. */
export async function viewerPhoto(db, id) {
  const r = await db.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.taken_at_source, p.date_precision, p.lat, p.lon, p.place_label, p.caption, p.batch_id,
      (SELECT json_group_array(tag) FROM tags WHERE photo_id = p.id) AS tags, ${LABELS_JSON},
      (SELECT json_group_array(json_object('id', pe.id, 'name', pe.name, 'birthday', pe.birthday)) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS people
    FROM photos p WHERE p.id = ?`).bind(id).first();
  return r && { ...r, tags: JSON.parse(r.tags || '[]'), labels: JSON.parse(r.labels || '[]'), people: JSON.parse(r.people || '[]') };
}

/**
 * body: { caption?, takenAt? ("6/15/2024", "June 2024", "2024"), tags?: [...], personIds?: [...] }
 * tags and personIds replace what the photo had. Returns { error } or { ok: true }.
 */
export async function editPhoto(db, id, body = {}) {
  if (!(await db.prepare('SELECT 1 FROM photos WHERE id = ?').bind(id).first())) return { error: 'Not found', status: 404 };
  const stmts = [];
  if ('caption' in body) stmts.push(db.prepare('UPDATE photos SET caption = ? WHERE id = ?').bind(String(body.caption || '').trim().slice(0, 300) || null, id));
  if ('takenAt' in body) {
    const parsed = parseDateInput(body.takenAt);
    if (!parsed) return { error: 'Type a date like 6/15/2024, June 2024, or 2024' };
    stmts.push(...dateStatements(db, [id], parsed));
  }
  if (Array.isArray(body.tags)) {
    const tags = [...new Set(body.tags.map(cleanTag).filter(Boolean))].slice(0, 30);
    stmts.push(db.prepare('DELETE FROM tags WHERE photo_id = ?').bind(id));
    tags.forEach((t) => stmts.push(db.prepare('INSERT INTO tags (photo_id, tag) VALUES (?, ?)').bind(id, t)));
  }
  if (Array.isArray(body.personIds)) {
    const ids = cleanPersonIds(body.personIds);
    const keep = ids.length ? `AND person_id NOT IN (${ids.join(',')})` : '';
    stmts.push(db.prepare(`DELETE FROM photo_people WHERE photo_id = ? ${keep}`).bind(id));
    // A face (or pet) marked as someone who was just taken off this photo goes back to unmarked,
    // and stops being one of their face samples.
    stmts.push(...(await unmarkGoneStatements(db, id, ids)));
    ids.forEach((pid) => stmts.push(db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM people WHERE id = ?2)').bind(id, pid)));
  }
  if (stmts.length) await db.batch(stmts);
  return { ok: true };
}
