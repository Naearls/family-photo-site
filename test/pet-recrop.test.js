import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { saveFaces, getFaces, petsToRecrop, saveRecropped, petsToRecheck, saveRecheck } from '../src/photo-faces.js';
import { refreshStaleSamples } from '../src/face-samples.js';

let db;
const v = (n) => Array.from({ length: 1280 }, (_, i) => (i === n ? 1 : 0));
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);

beforeEach(async () => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name, pet) VALUES (8, 'Cilli', 1), (10, 'Macki', 1);
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES
      ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:00:00', 'exif'),
      ('b', 'originals/b.jpg', 'image/jpeg', '2024-06-04T10:00:00', 'exif');`);
  await saveFaces(db, 'a', { width: 800, height: 600, faces: [{ box: { x: 0, y: 0, width: 100, height: 200 }, descriptor: v(1) }] }, 'pet');
  await saveFaces(db, 'b', { width: 800, height: 600, faces: [{ box: { x: 0, y: 0, width: 100, height: 200 }, descriptor: v(2) }] }, 'pet');
  db.raw.exec(`UPDATE photo_pets SET person_id = 8;
    UPDATE photo_pets SET crop = 1 WHERE photo_id = 'a'; -- saved before the tighter crop
    INSERT INTO face_extra_samples (person_id, kind, descriptor, crop) VALUES (10, 'pet', '${JSON.stringify(v(3))}', 1);
    UPDATE people SET samples_stale = 1;`);
});

describe('redoing pet data with the tighter crop (migration 0055)', () => {
  it('new pet boxes are saved as the new crop', () => {
    expect(rows("SELECT crop FROM photo_pets WHERE photo_id = 'b'")).toEqual([{ crop: 2 }]);
  });

  it('old-crop data is not used as a sample until it is redone', async () => {
    await refreshStaleSamples(db);
    const samples = (id) => JSON.parse(rows('SELECT descriptors FROM people WHERE id = ?', id)[0].descriptors);
    expect(samples(8)).toEqual([v(2)]);
    expect(samples(10)).toEqual([]); // old pet sample from a file can't be redone

    const { pets, left } = await petsToRecrop(db, 5);
    expect(left).toBe(1);
    expect(pets).toEqual([expect.objectContaining({ photo_id: 'a', idx: 0, width: 800, height: 600, r2_key: 'originals/a.jpg', box: { x: 0, y: 0, width: 100, height: 200 } })]);

    expect(await saveRecropped(db, [{ photoId: 'a', idx: 0, descriptor: v(5) }])).toEqual({ saved: 1 });
    expect((await petsToRecrop(db)).left).toBe(0);
    await refreshStaleSamples(db);
    expect(samples(8)).toHaveLength(2);
    expect(samples(8)).toContainEqual(v(5));
  });

  it('a photo that can not be read is set aside, and bad data is ignored', async () => {
    expect(await saveRecropped(db, [{ photoId: 'a', idx: 0, descriptor: [1, 2] }, { idx: 0 }])).toEqual({ saved: 0 });
    expect(await saveRecropped(db, [{ photoId: 'a', idx: 0, descriptor: null }])).toEqual({ saved: 1 });
    expect(rows("SELECT crop FROM photo_pets WHERE photo_id = 'a'")).toEqual([{ crop: 0 }]);
    expect((await petsToRecrop(db)).left).toBe(0);
    // Already redone: a second answer changes nothing.
    expect(await saveRecropped(db, [{ photoId: 'b', idx: 0, descriptor: v(9) }])).toEqual({ saved: 1 });
    expect(JSON.parse(rows("SELECT descriptor FROM photo_pets WHERE photo_id = 'b'")[0].descriptor)).toEqual(v(2));
  });
});

describe('second look for dogs and cats (migration 0057)', () => {
  it('adds a dog the old finder missed, keeps the one already there, and is done once', async () => {
    db.raw.exec("UPDATE pet_scans SET recheck = 1");
    expect((await petsToRecheck(db, 5)).left).toBe(2);
    const { photos } = await petsToRecheck(db, 1);
    expect(photos).toEqual([expect.objectContaining({ id: 'a', width: 800, height: 600, r2_key: 'originals/a.jpg' })]);
    // Found again at double size: the dog already boxed (skipped) and the one next to it (added).
    const r = await saveRecheck(db, 'a', { width: 1600, height: 1200, faces: [
      { box: { x: 0, y: 0, width: 200, height: 400 }, descriptor: v(1) },
      { box: { x: 600, y: 0, width: 200, height: 400 }, descriptor: v(7) },
    ] });
    expect(r).toEqual({ ok: true, count: 2 });
    const boxes = (await getFaces(db, 'a', 'pet')).faces;
    expect(boxes.map((f) => [f.box.x, f.person_id])).toEqual([[0, 8], [300, null]]);
    expect(await saveRecheck(db, 'b', {})).toEqual({ ok: true, count: null }); // couldn't be read: just done
    expect((await petsToRecheck(db)).left).toBe(0);
  });
});

describe('only photos waiting in Review are rechecked (migrations 0058, 0059)', () => {
  it('leaves out approved photos', async () => {
    db.raw.exec("UPDATE pet_scans SET recheck = 1; UPDATE photos SET faces_processed = 1 WHERE id = 'a'");
    const r = await petsToRecheck(db, 5);
    expect(r.photos.map((p) => p.id)).toEqual(['b']);
    expect(r.left).toBe(1);
  });
});
