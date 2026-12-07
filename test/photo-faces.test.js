import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { saveFaces, addFaces, getFaces, assignFace, faceCandidates, unscanned, confirmSuggestedStatements, setPetStatements, setNoFacesStatements } from '../src/photo-faces.js';
import { bulkEdit } from '../src/bulk.js';

let db;
const d = (n) => Array.from({ length: 128 }, (_, i) => (i === 0 ? n : 0));
const face = (x, n, suggestedId) => ({ box: { x, y: 10, width: 50, height: 50 }, descriptor: d(n), suggestedId });
const ids = (r) => r.photos.map((p) => p.id);
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack'), (3, 'Grandma');
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES
      ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:00:00', 'exif'),
      ('b', 'originals/b.jpg', 'image/jpeg', '2024-06-04T10:00:00', 'exif'),
      ('c', 'originals/c.jpg', 'image/jpeg', '2024-06-03T10:00:00', 'exif'),
      ('d', 'originals/d.jpg', 'image/jpeg', '2024-06-02T10:00:00', 'exif'),
      ('v', 'originals/v.mp4', 'video/mp4', '2024-06-01T10:00:00', 'exif');
    INSERT INTO photo_people VALUES ('a', 1), ('b', 1), ('v', 1);`);
});

describe('stored face scans', () => {
  it('saves a scan once and keeps the first one', async () => {
    const r = await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1, 1), face(100, 2)] });
    expect(r.scanned).toBe(true);
    expect(r.faces.map((f) => f.idx)).toEqual([0, 1]);
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [] });
    expect((await getFaces(db, 'a')).faces).toHaveLength(2);
    expect((await saveFaces(db, 'a', { width: 0, height: 1, faces: [] })).error).toBeTruthy();
    expect((await saveFaces(db, 'nope', { width: 1, height: 1, faces: [] })).error).toBe('Not found');
    expect((await saveFaces(db, 'b', { width: 1, height: 1, faces: [{ box: {}, descriptor: [] }] })).error).toBeTruthy();
  });

  it('marking a face makes it a sample, tags the photo, and can only happen once', async () => {
    await saveFaces(db, 'c', { width: 800, height: 600, faces: [face(0, 1), face(100, 2)] });
    expect(await assignFace(db, 'c', 1, 2)).toEqual({ ok: true, count: 1 });
    expect((await assignFace(db, 'c', 1, 3)).error).toMatch(/already/);
    expect(rows("SELECT person_id FROM photo_people WHERE photo_id = 'c'")).toEqual([{ person_id: 2 }]);
    expect(rows('SELECT person_id, photo_id FROM face_sample_photos')).toEqual([{ person_id: 2, photo_id: 'c' }]);
    expect(JSON.parse(rows('SELECT descriptors FROM people WHERE id = 2')[0].descriptors)[0][0]).toBe(2);
    expect((await getFaces(db, 'c')).faces[1].person_name).toBe('Jack');
  });
});

describe('which photos the face picker offers', () => {
  it('tagged: every tagged photo until a face in it is marked as them', async () => {
    // a: tagged, not scanned. b: tagged, its only face found is someone else's (theirs was missed). v: video -> hidden.
    await saveFaces(db, 'b', { width: 8, height: 6, faces: [face(0, 1)] });
    await assignFace(db, 'b', 0, 3);
    await saveFaces(db, 'c', { width: 8, height: 6, faces: [] });
    db.raw.exec("INSERT INTO photo_people VALUES ('c', 1)"); // tagged, but no face was found at first
    expect(ids(await faceCandidates(db, 1, 'tagged'))).toEqual(['a', 'b', 'c']);
    await assignFace(db, 'b', 0, 1).catch(() => {});
    // Once a face in "a" is marked as Emma, "a" is done for Emma.
    await saveFaces(db, 'a', { width: 8, height: 6, faces: [face(0, 1), face(50, 2)] });
    await assignFace(db, 'a', 0, 1);
    expect(ids(await faceCandidates(db, 1, 'tagged'))).not.toContain('a');
  });

  it('adds faces found by a closer look, scaled to the stored scan, skipping ones already there', async () => {
    await saveFaces(db, 'c', { width: 800, height: 600, faces: [face(0, 1)] });
    // Found in the full-size image (twice as big): one repeat of the stored face, one new one.
    const r = await addFaces(db, 'c', { width: 1600, height: 1200, faces: [face(0, 1), face(400, 2)] });
    expect(r.faces.map((f) => [f.idx, f.box.x])).toEqual([[0, 0], [1, 200]]);
    expect(db.raw.prepare("SELECT face_count FROM face_scans WHERE photo_id = 'c'").get().face_count).toBe(2);
  });

  it('others: only scanned photos that still have an unmarked face', async () => {
    await saveFaces(db, 'c', { width: 8, height: 6, faces: [face(0, 1), face(50, 2)] });
    await saveFaces(db, 'd', { width: 8, height: 6, faces: [] }); // no faces -> never offered
    expect(ids(await faceCandidates(db, 2, 'others'))).toEqual(['c']);
    await assignFace(db, 'c', 0, 3);
    expect(ids(await faceCandidates(db, 2, 'others'))).toEqual(['c']); // one face still open
    await assignFace(db, 'c', 1, 1);
    expect(ids(await faceCandidates(db, 2, 'others'))).toEqual([]); // every face marked
    // Unscanned photos are listed for the browser to check.
    expect((await unscanned(db, 10)).photos.map((p) => p.id)).toEqual(['a', 'b']);
    expect((await unscanned(db, 10, ['a'])).photos.map((p) => p.id)).toEqual(['b']);
  });

  it('approving a photo confirms the matcher’s guesses for people on it', async () => {
    await saveFaces(db, 'c', { width: 8, height: 6, faces: [face(0, 1, 1), face(50, 2, 2)] });
    await bulkEdit(db, { photoIds: ['c'], approve: true, matches: { c: [1] } });
    expect(rows("SELECT idx, person_id FROM photo_faces WHERE photo_id = 'c' ORDER BY idx")).toEqual([
      { idx: 0, person_id: 1 }, { idx: 1, person_id: null },
    ]);
    await db.batch(confirmSuggestedStatements(db, 'c')); // harmless to repeat
  });
});

describe('pets', () => {
  const pd = (n) => Array.from({ length: 1280 }, (_, i) => (i === 0 ? n : 0));
  const animal = (x, n, suggestedId) => ({ box: { x, y: 10, width: 80, height: 60 }, descriptor: pd(n), suggestedId });
  beforeEach(() => db.raw.exec("INSERT INTO people (id, name, pet) VALUES (4, 'Rex', 1), (5, 'Biscuit', 1)"));

  it('stores animals apart from faces, and only pets can be marked on them', async () => {
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1)] });
    const r = await saveFaces(db, 'a', { width: 800, height: 600, faces: [animal(0, 1, 4), animal(200, 2, 1)] }, 'pet');
    expect(r.faces).toHaveLength(2);
    expect((await getFaces(db, 'a')).faces).toHaveLength(1);
    // A person can't be the matcher's guess for an animal.
    expect(rows("SELECT idx, suggested_id FROM photo_pets WHERE photo_id = 'a' ORDER BY idx")).toEqual([{ idx: 0, suggested_id: 4 }, { idx: 1, suggested_id: null }]);
    expect((await saveFaces(db, 'b', { width: 8, height: 6, faces: [face(0, 1)] }, 'pet')).error).toBeTruthy(); // face-sized data
    expect((await assignFace(db, 'a', 1, 1, 'pet')).error).toMatch(/Only pets/);
    expect((await assignFace(db, 'a', 0, 4)).error).toMatch(/Pets can’t/);
    expect(await assignFace(db, 'a', 1, 5, 'pet')).toEqual({ ok: true, count: 1 });
    expect((await getFaces(db, 'a', 'pet')).faces[1].person_name).toBe('Biscuit');
    expect(rows("SELECT person_id FROM photo_people WHERE photo_id = 'a' ORDER BY person_id")).toEqual([{ person_id: 1 }, { person_id: 5 }]);
  });

  it('offers tagged photos and photos with unmarked animals, and finds photos not checked for pets', async () => {
    db.raw.exec("INSERT INTO photo_people VALUES ('c', 4)");
    await saveFaces(db, 'b', { width: 8, height: 6, faces: [animal(0, 1)] }, 'pet');
    await saveFaces(db, 'd', { width: 8, height: 6, faces: [] }, 'pet');
    expect(ids(await faceCandidates(db, 4, 'tagged', 0, 'pet'))).toEqual(['c']);
    expect(ids(await faceCandidates(db, 4, 'others', 0, 'pet'))).toEqual(['b']);
    expect(ids(await unscanned(db, 20, [], 'pet'))).toEqual(['a', 'c']);
    await assignFace(db, 'b', 0, 4, 'pet');
    expect(ids(await faceCandidates(db, 4, 'others', 0, 'pet'))).toEqual([]);
  });

  it('approving a photo with a pet confirms the matcher’s guess', async () => {
    await saveFaces(db, 'c', { width: 8, height: 6, faces: [animal(0, 1, 4)] }, 'pet');
    db.raw.exec("INSERT INTO photo_people VALUES ('c', 4)");
    await db.batch(confirmSuggestedStatements(db, 'c'));
    expect(rows("SELECT person_id FROM photo_pets WHERE photo_id = 'c'")).toEqual([{ person_id: 4 }]);
  });

  it('turning a person into a pet starts their samples over but keeps their photos', async () => {
    await saveFaces(db, 'c', { width: 8, height: 6, faces: [face(0, 1)] });
    await assignFace(db, 'c', 0, 3);
    await db.batch(setPetStatements(db, 3, true));
    expect(rows('SELECT pet, descriptors FROM people WHERE id = 3')).toEqual([{ pet: 1, descriptors: '[]' }]);
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'c'")).toEqual([{ person_id: null }]);
    expect(rows('SELECT * FROM face_sample_photos WHERE person_id = 3')).toEqual([]);
    expect(rows("SELECT person_id FROM photo_people WHERE photo_id = 'c'")).toEqual([{ person_id: 3 }]);
    expect(ids(await faceCandidates(db, 3, 'tagged', 0, 'pet'))).toEqual(['c']);
  });
});

describe('people without face recognition', () => {
  beforeEach(() => db.raw.exec("UPDATE people SET no_faces = 1 WHERE id = 2"));

  it('marking their face tags the photo but keeps no face data and no sample', async () => {
    await saveFaces(db, 'c', { width: 800, height: 600, faces: [face(0, 1), face(100, 2)] });
    expect(await assignFace(db, 'c', 1, 2)).toEqual({ ok: true, count: 0 });
    expect(rows("SELECT person_id, descriptor FROM photo_faces WHERE photo_id = 'c' AND idx = 1")).toEqual([{ person_id: 2, descriptor: '[]' }]);
    expect(rows('SELECT descriptors FROM people WHERE id = 2')).toEqual([{ descriptors: '[]' }]);
    expect(rows('SELECT * FROM face_sample_photos WHERE person_id = 2')).toEqual([]);
    expect(rows("SELECT person_id FROM photo_people WHERE photo_id = 'c'")).toEqual([{ person_id: 2 }]);
    expect((await assignFace(db, 'c', 1, 1)).error).toMatch(/already/);
  });

  it('is never stored or confirmed as a matcher guess, and the face picker offers nothing for them', async () => {
    db.raw.exec("INSERT INTO photo_people VALUES ('c', 2)");
    await saveFaces(db, 'c', { width: 800, height: 600, faces: [face(0, 1, 2)] });
    await addFaces(db, 'c', { width: 800, height: 600, faces: [face(400, 1, 2)] });
    expect(rows("SELECT suggested_id FROM photo_faces WHERE photo_id = 'c'")).toEqual([{ suggested_id: null }, { suggested_id: null }]);
    db.raw.exec("UPDATE photo_faces SET suggested_id = 2 WHERE photo_id = 'c'");
    await db.batch(confirmSuggestedStatements(db, 'c'));
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'c'")).toEqual([{ person_id: null }, { person_id: null }]);
    expect(await faceCandidates(db, 2, 'tagged')).toEqual({ photos: [], nextOffset: null });
    expect(await faceCandidates(db, 2, 'others')).toEqual({ photos: [], nextOffset: null });
  });

  it('turning it off forgets their face data but keeps their tags and marked faces; turning it on starts over', async () => {
    db.raw.exec('UPDATE people SET no_faces = 0 WHERE id = 2');
    await saveFaces(db, 'c', { width: 800, height: 600, faces: [face(0, 1), face(100, 2, 2)] });
    await saveFaces(db, 'd', { width: 800, height: 600, faces: [face(0, 3, 2)] });
    await assignFace(db, 'c', 0, 2);
    await db.batch(setNoFacesStatements(db, 2, true));
    expect(rows('SELECT no_faces, descriptors FROM people WHERE id = 2')).toEqual([{ no_faces: 1, descriptors: '[]' }]);
    expect(rows('SELECT * FROM face_sample_photos WHERE person_id = 2')).toEqual([]);
    expect(rows("SELECT photo_id, idx, person_id, descriptor, suggested_id FROM photo_faces WHERE person_id = 2 OR suggested_id = 2")).toEqual([
      { photo_id: 'c', idx: 0, person_id: 2, descriptor: '[]', suggested_id: null },
    ]);
    expect(rows("SELECT person_id FROM photo_people WHERE photo_id = 'c'")).toEqual([{ person_id: 2 }]);
    await db.batch(setNoFacesStatements(db, 2, false));
    expect(rows('SELECT no_faces, descriptors FROM people WHERE id = 2')).toEqual([{ no_faces: 0, descriptors: '[]' }]);
  });

  it('a wiped face that ends up unmarked tags whoever it is marked as next, without becoming a sample', async () => {
    await saveFaces(db, 'c', { width: 800, height: 600, faces: [face(0, 1)] });
    await assignFace(db, 'c', 0, 2);
    db.raw.exec('UPDATE photo_faces SET person_id = NULL');
    expect(await assignFace(db, 'c', 0, 1)).toEqual({ ok: true, count: 0 });
    expect(rows('SELECT descriptors FROM people WHERE id = 1')).toEqual([{ descriptors: '[]' }]);
  });

  it('becoming a pet turns it off', async () => {
    await db.batch(setPetStatements(db, 2, true));
    expect(rows('SELECT pet, no_faces FROM people WHERE id = 2')).toEqual([{ pet: 1, no_faces: 0 }]);
  });
});
