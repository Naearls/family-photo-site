import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { moveToTrash, restoreFromTrash, purgeTrash, listTrash } from '../src/trash.js';
import { socialAdminRoutes, cleanChanges, describeChanges } from '../src/social.js';

let db, bucket;
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);
const count = (t) => db.raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

function memoryBucket(keys) {
  const files = new Set(keys);
  return { files, delete: async (list) => { for (const k of [].concat(list)) files.delete(k); } };
}

// Everything that hangs off photo 'a', so we can check it all goes and comes back.
const ATTACHED = ['tags', 'photo_people', 'growing_picks', 'face_sample_photos', 'face_scans', 'photo_faces',
  'pet_scans', 'photo_pets', 'hearts', 'comments', 'suggestions', 'photo_hashes', 'photo_merges'];
const snapshotAll = () => Object.fromEntries(ATTACHED.map((t) => [t, rows(`SELECT * FROM ${t} ORDER BY 1, 2`)]));

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack');
    INSERT INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source, caption, hash, original_key, faces_processed) VALUES
      ('a', 'originals/2024/a.jpg', 'thumbs/2024/a.jpg', 'image/jpeg', '2024-06-01T10:00:00', 'exif', 'Beach day', 'h-a', 'originals/2024/a.heic', 1),
      ('b', 'originals/2024/b.jpg', NULL, 'image/jpeg', '2024-06-02T10:00:00', 'exif', NULL, 'h-b', NULL, 0);
    INSERT INTO tags VALUES ('a', 'beach'), ('b', 'park');
    INSERT INTO photo_people VALUES ('a', 1), ('a', 2), ('b', 1);
    INSERT INTO growing_picks VALUES (1, '2024', 'a');
    INSERT INTO face_sample_photos (person_id, photo_id) VALUES (2, 'a');
    INSERT INTO face_scans (photo_id, width, height, face_count) VALUES ('a', 100, 100, 1);
    INSERT INTO photo_faces (photo_id, idx, box, descriptor, person_id, suggested_id) VALUES ('a', 0, '{}', '[1]', 2, NULL);
    INSERT INTO hearts (photo_id, name) VALUES ('a', 'Grandma');
    INSERT INTO comments (photo_id, name, body) VALUES ('a', 'Grandma', 'Lovely'), ('b', 'Grandpa', 'Fun');
    INSERT INTO suggestions (photo_id, name, changes) VALUES ('a', 'Grandma', '{"caption":"Lake"}');
    INSERT INTO photo_hashes VALUES ('h-a2', 'a');
    INSERT INTO photo_merges (kept_id, dropped_id, snapshot, distance) VALUES
      ('a', 'a2', '{"photo":{"id":"a2","r2_key":"originals/2024/a2.jpg","thumb_key":"thumbs/2024/a2.jpg"}}', 3);`);
  bucket = memoryBucket(['originals/2024/a.jpg', 'thumbs/2024/a.jpg', 'originals/2024/a.heic', 'originals/2024/a2.jpg', 'thumbs/2024/a2.jpg', 'originals/2024/b.jpg']);
});

describe('the Trash', () => {
  it('takes a photo off the site but keeps its files and everything attached to it', async () => {
    expect(await moveToTrash(db, { photoIds: ['a', 'missing'] })).toEqual({ ok: true, count: 1 });
    expect(rows('SELECT id FROM photos')).toEqual([{ id: 'b' }]);
    expect(rows('SELECT photo_id FROM tags')).toEqual([{ photo_id: 'b' }]);
    expect(rows("SELECT * FROM comments WHERE photo_id = 'a'")).toEqual([]);
    expect(count('photo_merges')).toBe(0);
    expect(bucket.files.size).toBe(6);
    const t = await listTrash(db, { now: new Date() });
    expect(t.total).toBe(1);
    expect(t.photos[0]).toMatchObject({ id: 'a', thumb_key: 'thumbs/2024/a.jpg', caption: 'Beach day', deleted_by: null, days_left: 30 });
  });

  it('puts a photo back exactly as it was', async () => {
    const before = snapshotAll();
    const photoBefore = rows("SELECT * FROM photos WHERE id = 'a'");
    await moveToTrash(db, { photoIds: ['a'] });
    expect(await restoreFromTrash(db, { photoIds: ['a'] })).toEqual({ ok: true, count: 1, alreadyBack: [] });
    expect(snapshotAll()).toEqual(before);
    expect(rows("SELECT * FROM photos WHERE id = 'a'")).toEqual(photoBefore);
    expect(count('trash')).toBe(0);
  });

  it('leaves out people who were removed while the photo was in the Trash', async () => {
    await moveToTrash(db, { photoIds: ['a'] });
    db.raw.exec('DELETE FROM photo_people WHERE person_id = 2; DELETE FROM people WHERE id = 2');
    await restoreFromTrash(db, { photoIds: ['a'] });
    expect(rows("SELECT person_id FROM photo_people WHERE photo_id = 'a'")).toEqual([{ person_id: 1 }]);
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a'")).toEqual([{ person_id: null }]);
    expect(count('face_sample_photos')).toBe(0);
  });

  it("won't restore a photo that was sent in again meanwhile", async () => {
    await moveToTrash(db, { photoIds: ['a'] });
    db.raw.exec("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, hash) VALUES ('a-new', 'k', 'image/jpeg', '2024-06-01T10:00:00', 'exif', 'h-a')");
    expect(await restoreFromTrash(db, { photoIds: ['a'] })).toEqual({ ok: true, count: 0, alreadyBack: ['a'] });
    expect(count('trash')).toBe(1);
  });

  it("deletes for good: the files, merged copies' files and the saved row", async () => {
    await moveToTrash(db, { photoIds: ['a', 'b'] });
    expect(await purgeTrash(db, bucket, { photoIds: ['a'] })).toEqual({ ok: true, count: 1 });
    expect([...bucket.files]).toEqual(['originals/2024/b.jpg']);
    expect(rows('SELECT photo_id FROM trash')).toEqual([{ photo_id: 'b' }]);
    expect(await purgeTrash(db, bucket, { all: true })).toEqual({ ok: true, count: 1 });
    expect(bucket.files.size).toBe(0);
  });

  it('keeps the files of a merged copy that was split off again', async () => {
    db.raw.exec("UPDATE photo_merges SET split_at = '2024-07-01T00:00:00Z'");
    await moveToTrash(db, { photoIds: ['a'] });
    await purgeTrash(db, bucket, { photoIds: ['a'] });
    expect([...bucket.files].sort()).toEqual(['originals/2024/a2.jpg', 'originals/2024/b.jpg', 'thumbs/2024/a2.jpg']);
  });

  it('empties itself of photos older than 30 days', async () => {
    await moveToTrash(db, { photoIds: ['a', 'b'] });
    db.raw.exec("UPDATE trash SET deleted_at = '2026-01-01T00:00:00Z' WHERE photo_id = 'a'");
    db.raw.exec("UPDATE trash SET deleted_at = '2026-01-25T00:00:00Z' WHERE photo_id = 'b'");
    const now = new Date('2026-02-05T00:00:00Z');
    expect((await listTrash(db, { now })).photos.map((p) => [p.id, p.days_left])).toEqual([['b', 19], ['a', 0]]);
    expect(await purgeTrash(db, bucket, { olderThanDays: 30, now })).toEqual({ ok: true, count: 1 });
    expect(rows('SELECT photo_id FROM trash')).toEqual([{ photo_id: 'b' }]);
  });

  it('checks what it is given', async () => {
    expect((await moveToTrash(db, { photoIds: [] })).error).toBeTruthy();
    expect((await moveToTrash(db, { photoIds: ['../x'] })).error).toBeTruthy();
    expect((await purgeTrash(db, bucket, {})).error).toBeTruthy();
    expect(count('photos')).toBe(2);
  });
});

describe('asking to remove a photo', () => {
  it('is a suggestion; approving it moves the photo to the Trash, signed with who asked', async () => {
    expect(cleanChanges({ remove: true }, new Set())).toEqual({ remove: true });
    expect(cleanChanges({ remove: 'yes' }, new Set())).toEqual({});
    expect(describeChanges({ remove: true })).toBe('remove this photo from the site');
    db.raw.exec(`INSERT INTO suggestions (photo_id, name, changes, note) VALUES ('b', 'Aunt Sue', '{"remove":true}', 'Blurry')`);
    const id = db.raw.prepare("SELECT id FROM suggestions WHERE photo_id = 'b'").get().id;
    const res = await socialAdminRoutes(new Request(`https://x/api/admin/suggestions/${id}/approve`, { method: 'POST' }), `/suggestions/${id}/approve`, { DB: db });
    expect(res.status).toBe(200);
    expect(rows("SELECT id FROM photos WHERE id = 'b'")).toEqual([]);
    expect(rows('SELECT photo_id, deleted_by FROM trash')).toEqual([{ photo_id: 'b', deleted_by: 'Aunt Sue' }]);
    // Putting it back doesn't bring the request back as still waiting.
    await restoreFromTrash(db, { photoIds: ['b'] });
    expect(rows("SELECT status FROM suggestions WHERE photo_id = 'b'")).toEqual([{ status: 'approved' }]);
  });
});
