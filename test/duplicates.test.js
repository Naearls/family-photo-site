import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { mergeDuplicate } from '../src/duplicates.js';

let db;
beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack');
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, caption) VALUES
      ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:30:00', 'exif', 40.1, -75.2, 'Beach day'),
      ('b', 'originals/b.jpg', 'image/jpeg', '2024-06-05T10:30:00', 'exif', NULL, NULL, NULL);
    INSERT INTO photo_people VALUES ('a', 1);
    INSERT INTO tags VALUES ('a', 'beach');`);
});

const tags = (id) => db.raw.prepare('SELECT tag FROM tags WHERE photo_id = ? ORDER BY tag').all(id).map((r) => r.tag);
const people = (id) => db.raw.prepare('SELECT person_id FROM photo_people WHERE photo_id = ? ORDER BY person_id').all(id).map((r) => r.person_id);
const photo = (id) => db.raw.prepare('SELECT taken_at, lat, lon, caption FROM photos WHERE id = ?').get(id);

describe('a duplicate photo', () => {
  it('adds its new tags and people without removing any', async () => {
    await mergeDuplicate(db, 'a', { tags: ['beach', 'cousins'], personIds: [2] });
    expect(tags('a')).toEqual(['beach', 'cousins']);
    expect(people('a')).toEqual([1, 2]);
  });
  it('fills in a missing caption but never replaces one', async () => {
    await mergeDuplicate(db, 'a', { caption: 'Other words' });
    await mergeDuplicate(db, 'b', { caption: '  Lake trip ' });
    expect(photo('a').caption).toBe('Beach day');
    expect(photo('b').caption).toBe('Lake trip');
  });
  it('leaves the date and place alone', async () => {
    await mergeDuplicate(db, 'a', { tags: ['x'], caption: 'y' });
    expect(photo('a')).toMatchObject({ taken_at: '2024-06-05T10:30:00', lat: 40.1, lon: -75.2 });
  });
  it('does nothing when it brings nothing new', async () => {
    await mergeDuplicate(db, 'a', {});
    expect(tags('a')).toEqual(['beach']);
  });
});
