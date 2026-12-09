import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { bulkEdit } from '../src/bulk.js';

let db;
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);
const peopleOf = (id) => rows('SELECT person_id FROM photo_people WHERE photo_id = ? ORDER BY person_id', id).map((r) => r.person_id);
const tagsOf = (id) => rows('SELECT tag FROM tags WHERE photo_id = ? ORDER BY tag', id).map((r) => r.tag);

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack'), (3, 'Grandma');
    INSERT INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source) VALUES
      ('a', 'originals/2024/a.jpg', 'thumbs/2024/a.jpg', 'image/jpeg', '2024-06-01T10:00:00', 'exif'),
      ('b', 'originals/2024/b.jpg', NULL, 'image/jpeg', '2024-06-02T10:00:00', 'exif'),
      ('c', 'originals/2024/c.mp4', NULL, 'video/mp4', '2024-06-03T10:00:00', 'exif');
    INSERT INTO photo_people VALUES ('a', 3);
    INSERT INTO tags VALUES ('a', 'beach');`);
});

describe('bulk edit', () => {
  it('adds people and tags to every chosen photo without touching what is already there', async () => {
    const r = await bulkEdit(db, { photoIds: ['a', 'b'], addPersonIds: [1, 2], addTags: ['Beach', 'Summer #2024'] });
    expect(r).toEqual({ ok: true, count: 2 });
    expect(peopleOf('a')).toEqual([1, 2, 3]);
    expect(peopleOf('b')).toEqual([1, 2]);
    expect(tagsOf('a')).toEqual(['beach', 'summer 2024']);
    expect(tagsOf('b')).toEqual(['beach', 'summer 2024']);
    expect(peopleOf('c')).toEqual([]);
    // Adding is not approving.
    expect(rows("SELECT id FROM photos WHERE faces_processed = 1")).toEqual([]);
  });

  it('approves with each photo’s own face matches plus anything added', async () => {
    await bulkEdit(db, { photoIds: ['a', 'b', 'c'], approve: true, addTags: ['lake'], matches: { a: [1], b: [2, 99], c: [] } });
    expect(peopleOf('a')).toEqual([1, 3]);
    expect(peopleOf('b')).toEqual([2]); // unknown person 99 ignored
    expect(rows('SELECT COUNT(*) AS n FROM photos WHERE faces_processed = 1')[0].n).toBe(3);
    expect(tagsOf('c')).toEqual(['lake']);
    // Stamped for Review's "Recently reviewed".
    expect(rows('SELECT COUNT(*) AS n FROM photos WHERE reviewed_at IS NOT NULL')[0].n).toBe(3);
  });

  it('only stamps reviewed_at when approving', async () => {
    await bulkEdit(db, { photoIds: ['a'], addTags: ['lake'] });
    expect(rows('SELECT reviewed_at FROM photos WHERE id = ?', 'a')[0].reviewed_at).toBeNull();
  });

  it('ignores face matches unless approving', async () => {
    await bulkEdit(db, { photoIds: ['b'], matches: { b: [1] }, addTags: ['x'] });
    expect(peopleOf('b')).toEqual([]);
  });

  it('takes people and tags off', async () => {
    await bulkEdit(db, { photoIds: ['a', 'b'], removePersonIds: [3], removeTags: ['beach'], approve: true, matches: { a: [3] } });
    expect(peopleOf('a')).toEqual([]);
    expect(tagsOf('a')).toEqual([]);
  });

  it('skips photos that no longer exist and refuses empty or bad requests', async () => {
    expect(await bulkEdit(db, { photoIds: ['gone', 'b'], addPersonIds: [1], addTags: ['t'] })).toEqual({ ok: true, count: 2 });
    expect(rows("SELECT * FROM photo_people WHERE photo_id = 'gone'")).toEqual([]);
    expect((await bulkEdit(db, { photoIds: [] })).error).toBeTruthy();
    expect((await bulkEdit(db, { photoIds: ['../x'] })).error).toBeTruthy();
    expect((await bulkEdit(db, { photoIds: Array.from({ length: 501 }, (_, i) => `p${i}`) })).error).toMatch(/500/);
  });
});
