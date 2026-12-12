import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { videoFaceTimes, peopleInFrames, VIDEO_FACE_FRAMES } from '../public/faces.js';
import { saveCheck, getCheck, PENDING_COLUMNS, pendingRow } from '../src/photo-checks.js';
import { dropGuessesStatements } from '../src/photo-faces.js';

// Face data: one number moved along its own direction, so distances are easy to work out.
const at = (k, n) => Array.from({ length: 128 }, (_, i) => (i === k ? n : 0));
const face = (descriptor, size = 120) => ({ box: { x: 0, y: 0, width: size, height: size }, descriptor });

describe('which frames of a video are looked at', () => {
  it('about ten, spread evenly through the video', () => {
    const t = videoFaceTimes(100);
    expect(t).toHaveLength(VIDEO_FACE_FRAMES);
    expect(t[0]).toBe(5);
    expect(t.at(-1)).toBe(95);
  });
  it('fewer for very short clips, and the start when the length is unknown', () => {
    expect(videoFaceTimes(3)).toEqual([0.5, 1.5, 2.5]);
    expect(videoFaceTimes(NaN)).toEqual([0]);
    expect(videoFaceTimes(Infinity)).toEqual([0]);
  });
});

describe('who is in a video', () => {
  const emma = { id: 1, name: 'Emma', descriptors: [at(0, 1)] };
  const ian = { id: 2, name: 'Ian', descriptors: [at(1, 1)] };
  const people = [emma, ian];

  it('counts someone seen in two or more frames', () => {
    const frames = [[face(at(0, 1.45))], [face(at(0, 1.44))], []];
    expect(peopleInFrames(people, frames).map((m) => [m.person.name, m.frames])).toEqual([['Emma', 2]]);
  });

  it('a single frame counts only when the face is very clear', () => {
    expect(peopleInFrames(people, [[face(at(0, 1.45))]])).toEqual([]); // 0.45 away: maybe
    expect(peopleInFrames(people, [[face(at(0, 1.3))]]).map((m) => m.person.name)).toEqual(['Emma']);
  });

  it('skips tiny faces and close calls between two people', () => {
    expect(peopleInFrames(people, [[face(at(0, 1.1), 30)], [face(at(0, 1.1), 30)]])).toEqual([]);
    // About as close to Emma as to Ian: left for a person to tick.
    const between = at(0, 0.8).map((v, i) => (i === 1 ? 0.79 : v));
    expect(peopleInFrames(people, [[face(between)], [face(between)]])).toEqual([]);
  });

  it('lists people seen most first', () => {
    const frames = [[face(at(0, 1.1)), face(at(1, 1.1))], [face(at(1, 1.1))], [face(at(1, 1.2))]];
    expect(peopleInFrames(people, frames).map((m) => m.person.name)).toEqual(['Ian', 'Emma']);
  });
});

describe('saving who was recognized in a video', () => {
  let db;
  beforeEach(() => {
    db = memoryD1();
    db.raw.exec(`INSERT INTO people (id, name, pet, no_faces) VALUES (1, 'Emma', 0, 0), (2, 'Ian', 0, 0), (3, 'Rex', 1, 0), (4, 'Sam', 0, 1);
      INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, faces_processed) VALUES
        ('v', 'originals/v.mp4', 'video/mp4', '2024-06-05T10:00:00', 'exif', 0),
        ('p', 'originals/p.jpg', 'image/jpeg', '2024-06-05T10:00:00', 'exif', 0);`);
  });
  const pending = async (id) => pendingRow(await db.prepare(`SELECT ${PENDING_COLUMNS} FROM photos WHERE id = ?`).bind(id).first());

  it('ticks them on the Review list, family faces only', async () => {
    expect(await saveCheck(db, 'v', { tags: [], people: [2, 1, 3, 4, 2, 'x', 99] })).toEqual({ ok: true });
    expect((await pending('v')).match_ids).toEqual([2, 1]);
    expect((await getCheck(db, 'v')).people).toEqual([2, 1]);
  });

  it('ignores people sent for a photo (photos use face boxes)', async () => {
    await saveCheck(db, 'p', { width: 10, height: 10, tags: [], people: [1] });
    expect((await pending('p')).match_ids).toEqual([]);
  });

  it('forgets someone unticked on Save, so they are not ticked again', async () => {
    await saveCheck(db, 'v', { tags: [], people: [1, 2] });
    db.raw.exec(`INSERT INTO photo_people (photo_id, person_id) VALUES ('v', 2)`);
    await db.batch(dropGuessesStatements(db, 'v'));
    expect((await pending('v')).match_ids).toEqual([2]);
  });
});
