// Admin > Tags & names (/admin/tags): fix a misspelled tag or name everywhere at once, fold two into one,
// or take one off every photo. Admin only (not in src/family-access.js).
//
// Tags are stored as text on each photo (tags table), so renaming one rewrites those rows; the search index
// follows by itself (triggers in migration 0033). People are stored once (people table) and photos point at
// them by id, so renaming a person is one row, and every photo, face, album and search shows the new name.
// Renaming onto a name that's already used merges the two: every photo, marked face, face sample and
// "Growing up" pick of the old one moves to the other, and the old one is removed.
import { cleanTag } from './ingest.js';
import { forgetPersonFacesStatements } from './photo-faces.js';
import { staleStatement } from './face-samples.js';
import { forgetCached, TAG_LIST_KEY } from './read-cache.js';
import { ALBUMS_CACHE_KEY } from './albums.js';

/** The kept answers that show tags or names (tag list, filter counts, albums), dropped after a change. */
const forgetTagCaches = (env) => Promise.all(['all-tags', 'filter-counts', TAG_LIST_KEY, ALBUMS_CACHE_KEY].map((k) => forgetCached(env, k)));

export const cleanName = (raw) => String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Every tag with how many photos have it, and everyone who can be tagged with how many photos they're on. */
export async function listTagsAndPeople(db) {
  const [tags, people] = await Promise.all([
    db.prepare('SELECT tag, COUNT(*) AS count FROM tags GROUP BY tag ORDER BY tag').all(),
    db.prepare(`SELECT pe.id, pe.name, pe.pet, pe.no_faces, (SELECT COUNT(*) FROM photo_people pp WHERE pp.person_id = pe.id) AS count
      FROM people pe ORDER BY pe.name COLLATE NOCASE`).all(),
  ]);
  return { tags: tags.results, people: people.results.map((p) => ({ ...p, pet: !!p.pet, no_faces: !!p.no_faces })) };
}

/**
 * Renames a tag on every photo. If the new name is already a tag, the two become one (a photo with both
 * keeps one). Returns { ok, count, merged } or { error, status }.
 */
export async function renameTag(db, from, to) {
  const old = String(from || '');
  const next = cleanTag(to);
  if (!old) return { error: 'Which tag?', status: 400 };
  if (!next) return { error: 'That can’t be a tag (letters and numbers, up to 40, not just a number)', status: 400 };
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM tags WHERE tag = ?').bind(old).first();
  if (!n) return { error: 'No photos have that tag any more', status: 404 };
  if (next === old) return { ok: true, count: n, merged: false };
  const merged = !!(await db.prepare('SELECT 1 FROM tags WHERE tag = ? LIMIT 1').bind(next).first());
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) SELECT photo_id, ? FROM tags WHERE tag = ?').bind(next, old),
    db.prepare('DELETE FROM tags WHERE tag = ?').bind(old),
  ]);
  return { ok: true, count: n, merged };
}

/** Takes a tag off every photo. Returns { ok, count }. */
export async function removeTag(db, tag) {
  const t = String(tag || '');
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM tags WHERE tag = ?').bind(t).first();
  if (n) await db.prepare('DELETE FROM tags WHERE tag = ?').bind(t).run();
  return { ok: true, count: n };
}

/**
 * Renames a person. If someone else already has the new name (whatever the capitals), nothing changes
 * unless `merge` is set: the answer says who, so the page can ask first. Returns { ok, merged } or
 * { conflict: { id, name, count }, status: 409 } or { error, status }.
 */
export async function renamePerson(db, id, name, { merge = false } = {}) {
  const clean = cleanName(name);
  if (!clean) return { error: 'Name required', status: 400 };
  const person = await db.prepare('SELECT id, name FROM people WHERE id = ?').bind(id).first();
  if (!person) return { error: 'Not found', status: 404 };
  const other = await db.prepare(`SELECT id, name, (SELECT COUNT(*) FROM photo_people WHERE person_id = people.id) AS count
    FROM people WHERE name = ? COLLATE NOCASE AND id <> ?`).bind(clean, id).first();
  if (!other) {
    await db.prepare('UPDATE people SET name = ? WHERE id = ?').bind(clean, id).run();
    return { ok: true, merged: false };
  }
  if (!merge) return { conflict: other, status: 409 };
  await mergePeople(db, id, other.id);
  return { ok: true, merged: true, into: { id: other.id, name: other.name } };
}

/**
 * Folds person `fromId` into person `intoId`: every photo tagged with the first is tagged with the second,
 * faces marked or guessed as the first become the second's, as do face samples and "Growing up" picks;
 * a birthday or "passed away" the second hasn't got is taken from the first. Then the first is removed.
 * The second keeps how they're recognized (face, none or pet). If that differs from the first's, the first's
 * marked faces go back to unmarked instead of moving, since they're the wrong kind of sample.
 */
export async function mergePeople(db, fromId, intoId) {
  if (fromId === intoId) return;
  const [a, b] = await Promise.all([fromId, intoId].map((pid) => db.prepare('SELECT id, pet, no_faces FROM people WHERE id = ?').bind(pid).first()));
  if (!a || !b) throw new Error('Not found');
  const facesMove = !!a.pet === !!b.pet && !b.no_faces;
  const move = (table, cols = 'photo_id') => [
    db.prepare(`INSERT OR IGNORE INTO ${table} (person_id, ${cols}) SELECT ?, ${cols} FROM ${table} WHERE person_id = ?`).bind(intoId, fromId),
    db.prepare(`DELETE FROM ${table} WHERE person_id = ?`).bind(fromId),
  ];
  await db.batch([
    ...move('photo_people'),
    ...(facesMove ? [
      ...move('face_sample_photos'),
      ...['photo_faces', 'photo_pets'].flatMap((t) => [
        db.prepare(`UPDATE ${t} SET person_id = ? WHERE person_id = ?`).bind(intoId, fromId),
        db.prepare(`UPDATE ${t} SET suggested_id = ? WHERE suggested_id = ?`).bind(intoId, fromId),
      ]),
      db.prepare('UPDATE face_extra_samples SET person_id = ? WHERE person_id = ?').bind(intoId, fromId),
    ] : [
      db.prepare('DELETE FROM face_sample_photos WHERE person_id = ?').bind(fromId),
      ...forgetPersonFacesStatements(db, fromId),
    ]),
    ...move('growing_picks', 'period, photo_id'),
    ...move('quote_people', 'quote_id'), // Quotes & stories (src/quotes.js)
    // People found in videos waiting for Review (JSON lists of ids).
    db.prepare(`UPDATE photo_checks SET people = (SELECT json_group_array(DISTINCT CASE WHEN value = ?1 THEN ?2 ELSE value END) FROM json_each(photo_checks.people))
      WHERE people IS NOT NULL AND json_valid(people) AND EXISTS (SELECT 1 FROM json_each(photo_checks.people) WHERE value = ?1)`).bind(fromId, intoId),
    db.prepare(`UPDATE people SET birthday = COALESCE(birthday, (SELECT birthday FROM people WHERE id = ?1)),
        deceased = MAX(deceased, (SELECT deceased FROM people WHERE id = ?1)),
        passed_on = COALESCE(passed_on, (SELECT passed_on FROM people WHERE id = ?1))
      WHERE id = ?2`).bind(fromId, intoId),
    staleStatement(db, intoId),
    db.prepare('DELETE FROM people WHERE id = ?').bind(fromId),
  ]);
}

/** /api/admin/tags routes (path without /api/admin). Returns a Response, or null if it isn't one of them. */
export async function tagAdminRoutes(request, path, env, json) {
  const db = env.DB;
  if (path === '/tags' && request.method === 'GET') return json(await listTagsAndPeople(db));
  const answer = async (r) => {
    if (r.ok) await forgetTagCaches(env);
    const { status, ...body } = r;
    return json(body, status || 200);
  };
  if (path === '/tags/rename' && request.method === 'POST') {
    const { from, to } = await request.json();
    return answer(await renameTag(db, from, to));
  }
  if (path === '/tags/remove' && request.method === 'POST') {
    const { tag } = await request.json();
    return answer(await removeTag(db, tag));
  }
  const m = path.match(/^\/tags\/people\/(\d+)\/rename$/);
  if (m && request.method === 'POST') {
    const { name, merge } = await request.json();
    return answer(await renamePerson(db, Number(m[1]), name, { merge: !!merge }));
  }
  return null;
}
