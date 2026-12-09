// Changes many photos at once from the admin review page: add or take off people and tags,
// or approve (mark reviewed). Deleting moves photos to the Trash (src/trash.js).
import { cleanTag } from './ingest.js';
import { confirmSuggestedStatements } from './photo-faces.js';

export const BULK_LIMIT = 500;
/** SQL for "now" when a photo is approved (photos.reviewed_at, migration 0027); milliseconds keep the order of quick approvals. */
export const REVIEWED_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const CHUNK = 200; // statements per D1 batch

const cleanPhotoIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => /^[\w-]{1,80}$/.test(id)))];
const cleanPersonIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
const cleanTags = (list) => [...new Set((Array.isArray(list) ? list : []).map(cleanTag).filter(Boolean))].slice(0, 30);

async function runChunked(db, stmts) {
  for (let i = 0; i < stmts.length; i += CHUNK) await db.batch(stmts.slice(i, i + CHUNK));
}

/**
 * body: {
 *   photoIds: [...],
 *   addPersonIds, removePersonIds, addTags, removeTags,
 *   approve: true to mark the photos reviewed,
 *   matches: { photoId: [personId, ...] }  face-match suggestions, saved only when approving
 * }
 */
export async function bulkEdit(db, body = {}) {
  const photoIds = cleanPhotoIds(body.photoIds);
  if (!photoIds.length) return { error: 'No photos chosen' };
  if (photoIds.length > BULK_LIMIT) return { error: `Please choose ${BULK_LIMIT} photos or fewer at a time` };
  const removePeople = cleanPersonIds(body.removePersonIds);
  const addPeople = cleanPersonIds(body.addPersonIds).filter((id) => !removePeople.includes(id));
  const removeTags = cleanTags(body.removeTags);
  const addTags = cleanTags(body.addTags).filter((t) => !removeTags.includes(t));
  const approve = body.approve === true;
  const matches = body.matches && typeof body.matches === 'object' ? body.matches : {};

  const stmts = [];
  for (const id of photoIds) {
    for (const pid of removePeople) stmts.push(db.prepare('DELETE FROM photo_people WHERE photo_id = ? AND person_id = ?').bind(id, pid));
    for (const t of removeTags) stmts.push(db.prepare('DELETE FROM tags WHERE photo_id = ? AND tag = ?').bind(id, t));
    const people = new Set(addPeople);
    if (approve) for (const pid of cleanPersonIds(matches[id])) if (!removePeople.includes(pid)) people.add(pid);
    for (const pid of people) {
      stmts.push(db.prepare(`INSERT OR IGNORE INTO photo_people (photo_id, person_id)
        SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM photos WHERE id = ?1) AND EXISTS (SELECT 1 FROM people WHERE id = ?2)`).bind(id, pid));
    }
    for (const t of addTags) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM photos WHERE id = ?1)').bind(id, t));
    }
    if (approve) stmts.push(db.prepare(`UPDATE photos SET faces_processed = 1, reviewed_at = ${REVIEWED_NOW} WHERE id = ?`).bind(id), ...confirmSuggestedStatements(db, id));
  }
  await runChunked(db, stmts);
  return { ok: true, count: photoIds.length };
}
