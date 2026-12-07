import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { applyBirthdayTags } from '../src/birthday-tags.js';

let db;
const tagged = () => db.raw.prepare("SELECT photo_id FROM tags WHERE tag = 'birthday' ORDER BY photo_id").all().map((r) => r.photo_id);

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name, birthday) VALUES (1, 'Emma', '2020-06-15'), (2, 'Jack', NULL), (3, 'Max', '2018-01-02');
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, date_precision) VALUES
      ('bday', 'k1', 'image/jpeg', '2024-06-15T14:00:00', 'exif', NULL),
      ('other-day', 'k2', 'image/jpeg', '2024-06-16T14:00:00', 'exif', NULL),
      ('not-in-it', 'k3', 'image/jpeg', '2024-06-15T09:00:00', 'exif', NULL),
      ('guessed', 'k4', 'image/jpeg', '2024-06-15T09:00:00', 'received', NULL),
      ('month-only', 'k5', 'image/jpeg', '2024-06-15T12:00:00', 'manual', 'month'),
      ('typed', 'k6', 'image/jpeg', '2023-01-02T12:00:00', 'manual', NULL);
    INSERT INTO photo_people VALUES ('bday', 1), ('other-day', 1), ('not-in-it', 2), ('guessed', 1), ('month-only', 1), ('typed', 3);`);
});

describe('birthday tags', () => {
  it('tags photos taken on the birthday of someone in them, with a real date', async () => {
    expect(await applyBirthdayTags(db)).toBe(2);
    expect(tagged()).toEqual(['bday', 'typed']);
    expect(await applyBirthdayTags(db)).toBe(0);
  });

  it('catches photos once the person is tagged later', async () => {
    await applyBirthdayTags(db);
    db.raw.exec("INSERT INTO photo_people VALUES ('not-in-it', 1)");
    expect(await applyBirthdayTags(db)).toBe(1);
    expect(tagged()).toEqual(['bday', 'not-in-it', 'typed']);
  });

  it("doesn't put the tag back after someone takes it off", async () => {
    await applyBirthdayTags(db);
    db.raw.exec("DELETE FROM tags WHERE photo_id = 'bday'");
    expect(await applyBirthdayTags(db)).toBe(0);
    expect(tagged()).toEqual(['typed']);
  });
});
