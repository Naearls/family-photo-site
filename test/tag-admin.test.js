import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { renameTag, removeTag, renamePerson, listTagsAndPeople } from '../src/tag-admin.js';

let db;
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);
const tagsOf = (id) => rows('SELECT tag FROM tags WHERE photo_id = ? ORDER BY tag', id).map((r) => r.tag);
const peopleOf = (id) => rows('SELECT person_id FROM photo_people WHERE photo_id = ? ORDER BY person_id', id).map((r) => r.person_id);
const words = (w) => rows("SELECT photo_id FROM search_words WHERE word = ? AND src = 't' ORDER BY photo_id", w).map((r) => r.photo_id);

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name, birthday) VALUES (1, 'Emma', NULL), (2, 'Jak', '2020-03-04'), (3, 'Jack', NULL), (4, 'Rex', NULL);
    UPDATE people SET pet = 1 WHERE id = 4;
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES
      ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-01T10:00:00', 'exif'),
      ('b', 'originals/b.jpg', 'image/jpeg', '2024-06-02T10:00:00', 'exif'),
      ('c', 'originals/c.jpg', 'image/jpeg', '2024-06-03T10:00:00', 'exif');
    INSERT INTO tags VALUES ('a', 'pool'), ('b', 'pool'), ('b', 'swimming pool'), ('c', 'beech');
    INSERT INTO photo_people VALUES ('a', 2), ('b', 2), ('b', 3), ('c', 1);
    INSERT INTO photo_faces (photo_id, idx, box, descriptor, person_id, suggested_id) VALUES
      ('a', 0, '{}', '[0.1]', 2, NULL), ('c', 0, '{}', '[0.2]', NULL, 2);
    INSERT INTO face_sample_photos (person_id, photo_id) VALUES (2, 'a');
    INSERT INTO growing_picks (person_id, period, photo_id) VALUES (2, '2024', 'a'), (3, '2024', 'b'), (2, '2025', 'a');`);
});

describe('tags', () => {
  it('lists tags and people with photo counts', async () => {
    const r = await listTagsAndPeople(db);
    expect(r.tags).toEqual([{ tag: 'beech', count: 1 }, { tag: 'pool', count: 2 }, { tag: 'swimming pool', count: 1 }]);
    expect(r.people.find((p) => p.id === 2)).toMatchObject({ name: 'Jak', count: 2, pet: false });
  });

  it('renames a tag on every photo and keeps search in step', async () => {
    expect(await renameTag(db, 'beech', '#Beach')).toEqual({ ok: true, count: 1, merged: false });
    expect(tagsOf('c')).toEqual(['beach']);
    expect(words('beach')).toEqual(['c']);
    expect(words('beech')).toEqual([]);
  });

  it('merges onto an existing tag without doubling up', async () => {
    expect(await renameTag(db, 'pool', 'swimming pool')).toMatchObject({ ok: true, count: 2, merged: true });
    expect(tagsOf('a')).toEqual(['swimming pool']);
    expect(tagsOf('b')).toEqual(['swimming pool']);
  });

  it('refuses tags that cannot be tags', async () => {
    expect((await renameTag(db, 'pool', '2024')).status).toBe(400);
    expect((await renameTag(db, 'nope', 'x')).status).toBe(404);
  });

  it('removes a tag from every photo', async () => {
    expect(await removeTag(db, 'pool')).toEqual({ ok: true, count: 2 });
    expect(rows("SELECT * FROM tags WHERE tag = 'pool'")).toEqual([]);
    expect(words('pool')).toEqual(['b']); // still in "swimming pool"
  });
});

describe('people', () => {
  it('renames a person in one place', async () => {
    expect(await renamePerson(db, 2, '  Jake ')).toEqual({ ok: true, merged: false });
    expect(rows('SELECT name FROM people WHERE id = 2')[0].name).toBe('Jake');
    expect(peopleOf('a')).toEqual([2]);
  });

  it('allows changing only the capitals', async () => {
    expect(await renamePerson(db, 1, 'EMMA')).toEqual({ ok: true, merged: false });
  });

  it('asks before merging onto someone already on the list', async () => {
    const r = await renamePerson(db, 2, 'jack');
    expect(r).toEqual({ conflict: { id: 3, name: 'Jack', count: 1 }, status: 409 });
    expect(rows('SELECT COUNT(*) AS n FROM people')[0].n).toBe(4);
  });

  it('merges photos, faces, samples, picks and birthday into the other person', async () => {
    expect(await renamePerson(db, 2, 'Jack', { merge: true })).toEqual({ ok: true, merged: true, into: { id: 3, name: 'Jack' } });
    expect(rows('SELECT id FROM people WHERE id = 2')).toEqual([]);
    expect(peopleOf('a')).toEqual([3]);
    expect(peopleOf('b')).toEqual([3]);
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a'")[0].person_id).toBe(3);
    expect(rows("SELECT suggested_id FROM photo_faces WHERE photo_id = 'c'")[0].suggested_id).toBe(3);
    expect(rows('SELECT person_id, photo_id FROM face_sample_photos')).toEqual([{ person_id: 3, photo_id: 'a' }]);
    // Jack's own 2024 pick stays; Jak's 2025 one moves over.
    expect(rows('SELECT person_id, period, photo_id FROM growing_picks ORDER BY period')).toEqual([
      { person_id: 3, period: '2024', photo_id: 'b' }, { person_id: 3, period: '2025', photo_id: 'a' }]);
    expect(rows('SELECT birthday, samples_stale FROM people WHERE id = 3')[0]).toEqual({ birthday: '2020-03-04', samples_stale: 1 });
  });

  it('unmarks faces instead of moving them onto a pet', async () => {
    db.raw.exec("UPDATE people SET name = 'Rexx' WHERE id = 4; INSERT INTO people (id, name, pet) VALUES (5, 'Rex', 1);");
    await renamePerson(db, 2, 'Rex', { merge: true });
    expect(peopleOf('a')).toEqual([5]);
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a'")[0].person_id).toBe(null);
    expect(rows('SELECT * FROM face_sample_photos')).toEqual([]);
  });
});
