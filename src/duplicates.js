// When someone sends a photo that's already on the site, keep the one copy but add whatever
// the new copy brings: its tags and people, and its caption if the photo doesn't have one yet.
// Nothing already on the photo is ever replaced or removed.

/** Statements that merge a duplicate's tags, people and caption into photo `id`. */
export function mergeStatements(db, id, { tags = [], personIds = [], caption = null } = {}) {
  const stmts = [
    ...tags.map((t) => db.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) VALUES (?, ?)').bind(id, t)),
    ...personIds.map((pid) => db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(id, pid)),
  ];
  const text = String(caption || '').trim();
  if (text) stmts.push(db.prepare("UPDATE photos SET caption = ? WHERE id = ? AND (caption IS NULL OR caption = '')").bind(text, id));
  return stmts;
}

export async function mergeDuplicate(db, id, extra) {
  const stmts = mergeStatements(db, id, extra);
  if (stmts.length) await db.batch(stmts);
}
