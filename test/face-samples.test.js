import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { saveFaces, assignFace, unmarkFace, confirmSuggestedStatements, setNoFacesStatements } from '../src/photo-faces.js';
import { refreshSamples, refreshStaleSamples, SAMPLE_LIMITS } from '../src/face-samples.js';
import { dateStatements } from '../src/dates.js';
import { parseDateInput } from '../public/date-input.js';
import { samplesNear, photoYear } from '../public/face-years.js';

let db;
const d = (n) => Array.from({ length: 128 }, (_, i) => (i === 0 ? n : i === 1 ? 0.5 : 0));
const face = (x, n, suggestedId, width = 100) => ({ box: { x, y: 10, width, height: width }, descriptor: d(n), suggestedId });
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);
const person = (id) => {
  const p = rows('SELECT descriptors, sample_years, samples_stale FROM people WHERE id = ?', id)[0];
  return { list: JSON.parse(p.descriptors).map((x) => x[0]), years: JSON.parse(p.sample_years), stale: p.samples_stale };
};
const addPhoto = (id, takenAt, source = 'exif') => db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source)
  VALUES (?, ?, 'image/jpeg', ?, ?)`).run(id, `originals/${id}.jpg`, takenAt, source);
const approve = (photoId) => db.batch(confirmSuggestedStatements(db, photoId));

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack');
    INSERT INTO people (id, name, no_faces) VALUES (3, 'Friend', 1);`);
});

describe('face samples rebuilt from marked faces', () => {
  it('keeps marked faces with the year each photo was taken; unknown dates have no year', async () => {
    addPhoto('a', '2019-03-01T10:00:00');
    addPhoto('b', '2024-06-01T10:00:00');
    addPhoto('c', '2025-01-02T10:00:00', 'received');
    for (const [id, n] of [['a', 1], ['b', 2], ['c', 3]]) {
      await saveFaces(db, id, { width: 800, height: 600, faces: [face(0, n)] });
      await assignFace(db, id, 0, 1);
    }
    expect(person(1).stale).toBe(1);
    expect(await refreshStaleSamples(db)).toBeGreaterThan(0);
    expect(person(1)).toEqual({ list: [2, 1, 3], years: [2024, 2019, null], stale: 0 });
  });

  it('keeps at most 8 faces a year, spread through the year', async () => {
    for (let m = 1; m <= 12; m++) {
      const id = `m${m}`;
      addPhoto(id, `2023-${String(m).padStart(2, '0')}-15T10:00:00`);
      await saveFaces(db, id, { width: 800, height: 600, faces: [face(0, m)] });
      await assignFace(db, id, 0, 1);
    }
    addPhoto('old', '2020-05-01T10:00:00');
    await saveFaces(db, 'old', { width: 800, height: 600, faces: [face(0, 99)] });
    await assignFace(db, 'old', 0, 1);
    expect(await refreshSamples(db, { id: 1, pet: 0, no_faces: 0 })).toBe(SAMPLE_LIMITS.face.perYear + 1);
    const p = person(1);
    expect(p.years.filter((y) => y === 2023)).toHaveLength(8);
    expect(p.list).toContain(1); // January and December both kept: spread, not just the newest
    expect(p.list).toContain(11);
    expect(p.list.at(-1)).toBe(99); // the 2020 face is still there
  });

  it('a moved or unmarked face stops being a sample', async () => {
    addPhoto('a', '2024-06-01T10:00:00');
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1), face(100, 2)] });
    await assignFace(db, 'a', 0, 1);
    await assignFace(db, 'a', 1, 1); // one face per person in a photo: Emma moves from face 0 to face 1
    await refreshStaleSamples(db);
    expect(person(1).list).toEqual([2]);
    await assignFace(db, 'a', 1, 2); // wrong person: moved to Jack
    await refreshStaleSamples(db);
    expect(person(1).list).toEqual([]);
    expect(person(2).list).toEqual([2]);
    await unmarkFace(db, 'a', 1);
    await refreshStaleSamples(db);
    expect(person(2).list).toEqual([]);
  });

  it('keeps samples added from files, without doubling up ones that are also marked faces', async () => {
    addPhoto('a', '2024-06-01T10:00:00');
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1)] });
    await assignFace(db, 'a', 0, 1);
    db.raw.exec(`INSERT INTO face_extra_samples (person_id, kind, descriptor) VALUES (1, 'face', '${JSON.stringify(d(7))}'), (1, 'face', '${JSON.stringify(d(1))}');
      INSERT INTO face_extra_samples (person_id, kind, descriptor, photo_id) VALUES (1, 'face', '${JSON.stringify(d(8))}', 'a');`);
    await refreshSamples(db, { id: 1, pet: 0, no_faces: 0 });
    expect(person(1)).toEqual({ list: [1, 8, 7], years: [2024, 2024, null], stale: 0 });
  });

  it('people without face recognition never get samples', async () => {
    addPhoto('a', '2024-06-01T10:00:00');
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1)] });
    await assignFace(db, 'a', 0, 3);
    await refreshStaleSamples(db);
    expect(person(3).list).toEqual([]);
    await assignFace(db, 'a', 0, 1);
    await db.batch(setNoFacesStatements(db, 1, true));
    await refreshSamples(db, { id: 1, pet: 0, no_faces: 1 });
    expect(person(1).list).toEqual([]);
  });

  it('a new date sorts the photo’s faces into the new year', async () => {
    addPhoto('a', '2024-06-01T10:00:00');
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1)] });
    await assignFace(db, 'a', 0, 1);
    await refreshStaleSamples(db);
    await db.batch(dateStatements(db, ['a'], parseDateInput('2016')));
    expect(person(1).stale).toBe(1);
    await refreshStaleSamples(db);
    expect(person(1).years).toEqual([2016]);
  });
});

describe('learning when a photo is approved', () => {
  beforeEach(() => {
    addPhoto('a', '2024-06-01T10:00:00');
  });

  it('a confirmed guess becomes a sample', async () => {
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1, 1), face(100, 2)] });
    db.raw.exec("INSERT INTO photo_people VALUES ('a', 1)");
    await approve('a');
    await refreshStaleSamples(db);
    expect(person(1).list).toEqual([1]);
    expect(rows('SELECT person_id, photo_id FROM face_sample_photos')).toEqual([{ person_id: 1, photo_id: 'a' }]);
  });

  it('the only face on a photo of only one person is theirs', async () => {
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 5)] });
    db.raw.exec("INSERT INTO photo_people VALUES ('a', 2)");
    await approve('a');
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a'")).toEqual([{ person_id: 2 }]);
    await refreshStaleSamples(db);
    expect(person(2).list).toEqual([5]);
  });

  it('not when two people are tagged, the face count isn’t one, or the person has no face recognition', async () => {
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 5)] });
    db.raw.exec("INSERT INTO photo_people VALUES ('a', 1), ('a', 3)");
    await approve('a');
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a'")).toEqual([{ person_id: null }]);
    db.raw.exec("DELETE FROM photo_people WHERE person_id = 1");
    await approve('a');
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a'")).toEqual([{ person_id: null }]);
    addPhoto('b', '2024-06-01T10:00:00');
    await saveFaces(db, 'b', { width: 800, height: 600, faces: [face(0, 5), face(100, 6)] });
    db.raw.exec("INSERT INTO photo_people VALUES ('b', 1)");
    await approve('b');
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'b'")).toEqual([{ person_id: null }, { person_id: null }]);
  });
});

describe('one-time catch-up (migration 0026)', () => {
  const catchUp = () => {
    const sql = readFileSync(new URL('../migrations/0026_face_samples.sql', import.meta.url), 'utf8')
      .replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter((s) => /^(INSERT|UPDATE)/.test(s));
    for (const s of sql) db.raw.exec(s);
  };

  it('keeps old samples that aren’t marked faces, and learns from approved one-face photos', async () => {
    addPhoto('a', '2024-06-01T10:00:00');
    addPhoto('b', '2022-06-01T10:00:00');
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1)] });
    await assignFace(db, 'a', 0, 1);
    await saveFaces(db, 'b', { width: 800, height: 600, faces: [face(0, 4)] });
    db.raw.exec(`UPDATE people SET descriptors = '${JSON.stringify([d(9), d(1)])}' WHERE id = 1;
      INSERT INTO photo_people VALUES ('b', 1); UPDATE photos SET faces_processed = 1 WHERE id = 'b';`);
    catchUp();
    expect(rows('SELECT descriptor FROM face_extra_samples').map((r) => JSON.parse(r.descriptor)[0])).toEqual([9]);
    await refreshSamples(db, { id: 1, pet: 0, no_faces: 0 });
    expect(person(1)).toEqual({ list: [1, 4, 9], years: [2024, 2022, null], stale: 0 });
  });
});

describe('matching against faces from around the photo’s year', () => {
  const kid = { descriptors: [[1], [2], [3], [4], [5], [6], [7]], sample_years: [2016, 2016, 2016, 2023, 2024, 2024, null] };

  it('uses faces within a year when there are at least three, then within three years, else all', () => {
    expect(samplesNear(kid, 2024).map((x) => x[0])).toEqual([4, 5, 6]);
    expect(samplesNear(kid, 2016).map((x) => x[0])).toEqual([1, 2, 3]);
    expect(samplesNear(kid, 2021).map((x) => x[0])).toEqual([4, 5, 6]); // nothing within a year; three within three
    expect(samplesNear(kid, 2020)).toHaveLength(7);
    expect(samplesNear(kid, null)).toHaveLength(7);
    expect(samplesNear({ descriptors: [[1], [2]] }, 2024)).toHaveLength(2); // no years yet
  });

  it('a photo’s year is only used when its date is real', () => {
    expect(photoYear({ taken_at: '2021-04-02T10:00:00', taken_at_source: 'exif' })).toBe(2021);
    expect(photoYear({ taken_at: '2021-04-02T10:00:00', taken_at_source: 'received' })).toBe(null);
    expect(photoYear(null)).toBe(null);
  });
});

describe('telling close faces apart', () => {
  const kid = (id, name, n) => ({ id, name, descriptors: [d(n)], sample_years: [null] });
  it('leaves a face unnamed when it is about as close to two people', async () => {
    const { matchFaces } = await import('../public/faces.js');
    const people = [kid(1, 'Emma', 0), kid(2, 'Jack', 0.6)];
    // 0.29 from Emma, 0.31 from Jack: too close to call.
    expect(matchFaces(people, [d(0.29)])[0]).toBeNull();
    // 0.1 from Emma, 0.5 from Jack: Emma.
    expect(matchFaces(people, [d(0.1)])[0].person.name).toBe('Emma');
    // Jack is already marked on another face of the photo, so this one can't be him.
    expect(matchFaces(people, [d(0.29)], null, { taken: [2] })[0].person.name).toBe('Emma');
    // The same when the site named Jack itself on another face, whichever order the faces come in.
    expect(matchFaces(people, [d(0.29), d(0.6)]).map((m) => m?.person.name)).toEqual(['Emma', 'Jack']);
    // Still blank when a third person is as close.
    expect(matchFaces([...people, kid(3, 'Rose', 0.6)], [d(0.29)], null, { taken: [2] })[0]).toBeNull();
    // Still blank when the person left is too far away.
    expect(matchFaces([kid(1, 'Emma', 0), kid(2, 'Jack', 0.94)], [d(0.47)], null, { taken: [2] })[0]).toBeNull();
  });

  it('needs a clear lead over the next person', async () => {
    const { matchFaces, OLD_RULE } = await import('../public/faces.js');
    const people = [kid(1, 'Emma', 0), kid(2, 'Jack', 0.7)];
    // 0.33 from Emma, 0.37 from Jack: less than the 0.06 lead.
    expect(matchFaces(people, [d(0.33)])[0]).toBeNull();
    // 0.40 from Emma, 0.44 from Jack: the old rule (0.03 lead) named Emma, the new one leaves it blank.
    const far = [kid(1, 'Emma', 0), kid(2, 'Jack', 0.84)];
    expect(matchFaces(far, [d(0.4)], null, { rule: OLD_RULE })[0].person.name).toBe('Emma');
    expect(matchFaces(far, [d(0.4)])[0]).toBeNull();
    // The next person counts even when too far away to be guessed: 0.42 from Emma, 0.52 from Jack is fine,
    // 0.42 vs 0.46 isn't.
    expect(matchFaces([kid(1, 'Emma', 0), kid(2, 'Jack', 0.94)], [d(0.42)])[0].person.name).toBe('Emma');
    expect(matchFaces([kid(1, 'Emma', 0), kid(2, 'Jack', 0.88)], [d(0.42)])[0]).toBeNull();
  });

  it('one close sample isn’t enough when the person’s other samples are far off', async () => {
    const { matchFaces } = await import('../public/faces.js');
    const ian = { id: 1, name: 'Ian', descriptors: [d(0), d(0.9), d(1.2)], sample_years: [null, null, null] };
    // 0.05 from one of Ian's samples, but 0.85 from the next: averaged, too far.
    expect(matchFaces([ian], [d(0.05)])[0]).toBeNull();
    const emma = { id: 2, name: 'Emma', descriptors: [d(0), d(0.1)], sample_years: [null, null] };
    expect(matchFaces([emma], [d(0.05)])[0].person.name).toBe('Emma');
  });

  it('a face whose best guess went to a closer face is left blank, not given its second choice', async () => {
    const { matchFaces } = await import('../public/faces.js');
    const people = [kid(1, 'Emma', 0), kid(2, 'Jack', 1)];
    const r = matchFaces(people, [d(0.05), d(0.2)]);
    expect(r.map((m) => m?.person.name ?? null)).toEqual(['Emma', null]);
  });
});

describe('faces that don’t teach the site someone’s face', () => {
  it('leaves out faces too small to compare well and faces set aside, but keeps them marked', async () => {
    const { markedFaces, setFaceAside } = await import('../src/photo-faces.js');
    addPhoto('a', '2024-06-01T10:00:00');
    addPhoto('b', '2024-07-01T10:00:00');
    addPhoto('c', '2024-08-01T10:00:00');
    await saveFaces(db, 'a', { width: 4000, height: 3000, faces: [face(0, 1, null, 60)] });
    await saveFaces(db, 'b', { width: 4000, height: 3000, faces: [face(0, 2)] });
    await saveFaces(db, 'c', { width: 4000, height: 3000, faces: [face(0, 3)] });
    for (const id of ['a', 'b', 'c']) await assignFace(db, id, 0, 1);
    expect((await setFaceAside(db, 'c', 0, true)).ok).toBe(true);
    await refreshStaleSamples(db);
    expect(person(1).list).toEqual([2]);
    const { faces } = await markedFaces(db, 1);
    expect(faces.map((f) => [f.photo_id, f.used, f.no_sample])).toEqual([['c', false, true], ['b', true, false], ['a', false, false]]);
    await setFaceAside(db, 'c', 0, false);
    await refreshStaleSamples(db);
    expect(person(1).list.sort()).toEqual([2, 3]);
  });
});

describe('turning face recognition back on', () => {
  it('unmarks their faces that lost their data, and a closer look gives the face its data back', async () => {
    const { addFaces, getFaces } = await import('../src/photo-faces.js');
    addPhoto('a', '2024-06-01T10:00:00');
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [face(0, 1), face(300, 2)] });
    await assignFace(db, 'a', 0, 1);
    await db.batch(setNoFacesStatements(db, 1, true));
    expect(rows("SELECT person_id, descriptor FROM photo_faces WHERE photo_id = 'a' AND idx = 0")).toEqual([{ person_id: 1, descriptor: '[]' }]);
    await db.batch(setNoFacesStatements(db, 1, false));
    let scan = await getFaces(db, 'a');
    expect(scan.faces.map((f) => [f.person_id, f.no_data])).toEqual([[null, true], [null, false]]);
    // The face picker looks again: the same face, found again, fills in the blank one rather than adding a box.
    scan = await addFaces(db, 'a', { width: 800, height: 600, faces: [face(2, 5)] });
    expect(scan.faces.map((f) => f.no_data)).toEqual([false, false]);
    expect(JSON.parse(rows("SELECT descriptor FROM photo_faces WHERE photo_id = 'a' AND idx = 0")[0].descriptor)[0]).toBe(5);
    await assignFace(db, 'a', 0, 1);
    await refreshStaleSamples(db);
    expect(person(1).list).toEqual([5]);
  });
});

describe('checking a matching rule on the saved faces', () => {
  it('counts right, wrong and blank, hiding each saved face from its owner in turn', async () => {
    const { faceRuleCheck, OLD_RULE } = await import('../public/faces.js');
    const person = (id, name, ns) => ({ id, name, descriptors: ns.map(d), sample_years: ns.map(() => null) });
    // One of Jack's saved faces (0.2) sits right among Emma's.
    const people = [person(1, 'Emma', [0, 0.4, 0.45]), person(2, 'Jack', [0.2, 1.2, 1.3]), { id: 3, name: 'Rex', pet: true, descriptors: [d(0)] }];
    // Before, that one odd face got Emma's faces called Jack; now they're named rightly or left blank.
    expect(faceRuleCheck(people, OLD_RULE)).toEqual({ right: 4, wrong: 2, blank: 0 });
    expect(faceRuleCheck(people)).toEqual({ right: 3, wrong: 1, blank: 2 });
  });
});
