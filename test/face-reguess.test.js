import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { reguessBatch, saveReguess, PENDING_COLUMNS, pendingRow } from '../src/photo-checks.js';
import { guessesFor } from '../public/face-reguess.js';
import { familyMayUse } from '../src/family-access.js';

const d = (n) => Array.from({ length: 128 }, (_, i) => (i === 0 ? n : i === 1 ? 0.5 : 0));

describe('matching stored faces again with a stricter rule', () => {
  let db;
  beforeEach(() => {
    db = memoryD1();
    db.raw.exec(`INSERT INTO people (id, name, pet, no_faces) VALUES (1, 'Emma', 0, 0), (2, 'Jack', 0, 0), (3, 'Sam', 0, 1);
      INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed, reguess) VALUES
        ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:00:00', 'exif', 0, 1),
        ('b', 'originals/b.jpg', 'image/jpeg', '2024-06-05T10:00:00', 'exif', 0, 0);
      INSERT INTO face_scans (photo_id, width, height, face_count) VALUES ('a', 100, 100, 3), ('b', 100, 100, 1);
      INSERT INTO photo_faces (photo_id, idx, box, descriptor, person_id, suggested_id) VALUES
        ('a', 0, '{}', '${JSON.stringify(d(0.3))}', NULL, 2),
        ('a', 1, '{}', '${JSON.stringify(d(0.9))}', 2, NULL),
        ('a', 2, '{}', '${JSON.stringify(d(0.05))}', NULL, 1),
        ('b', 0, '{}', '${JSON.stringify(d(1))}', NULL, 2);
      INSERT INTO photo_checks (photo_id, status) VALUES ('a', 'done'), ('b', 'done');`);
  });
  const pending = async (id) => pendingRow(await db.prepare(`SELECT ${PENDING_COLUMNS} FROM photos WHERE id = ?`).bind(id).first());

  it('hands out marked photos with their stored faces', async () => {
    const { photos } = await reguessBatch(db);
    expect(photos.map((p) => p.id)).toEqual(['a']);
    expect(photos[0].faces.map((f) => [f.idx, f.person_id, f.descriptor.length])).toEqual([[0, null, 128], [1, 2, 128], [2, null, 128]]);
  });

  it('works out new guesses, leaving marked faces and unsure faces alone', async () => {
    const people = [{ id: 1, name: 'Emma', descriptors: [d(0), d(0.1)] }, { id: 2, name: 'Jack', descriptors: [d(1), d(1.1)] }];
    const { photos } = await reguessBatch(db);
    // Face 0 is between Emma (0.3 / 0.2) and Jack, who is marked on face 1 already: left blank. Face 2 is Emma.
    expect(guessesFor(people, photos[0])).toEqual([{ idx: 0, suggestedId: null }, { idx: 2, suggestedId: 1 }]);
  });

  it('saves them, clears the mark, and only changes faces nobody marked', async () => {
    const r = await saveReguess(db, { photos: [{ id: 'a', guesses: [{ idx: 0, suggestedId: null }, { idx: 1, suggestedId: 1 }, { idx: 2, suggestedId: 3 }] }] });
    expect(r.matches.a).toEqual([2]); // Jack is marked; Sam has face recognition off, so isn't guessed
    const rows = db.raw.prepare("SELECT idx, person_id, suggested_id FROM photo_faces WHERE photo_id = 'a' ORDER BY idx").all();
    expect(rows.map((x) => [x.person_id, x.suggested_id])).toEqual([[null, null], [2, null], [null, null]]);
    expect((await pending('a')).match_ids).toEqual([2]);
    expect((await reguessBatch(db)).photos).toEqual([]);
    expect((await pending('b')).match_ids).toEqual([2]); // not marked: untouched
  });

  it('anyone who reviews can do it', () => {
    expect(familyMayUse('GET', '/checks/reguess')).toBe(true);
    expect(familyMayUse('POST', '/checks/reguess')).toBe(true);
  });
});
