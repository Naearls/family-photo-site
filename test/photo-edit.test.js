import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { editPhoto, viewerPhoto } from '../src/photo-edit.js';
import { saveFaces, assignFace } from '../src/photo-faces.js';
import { editBody } from '../public/viewer.js';

let db;
const d = (n) => Array.from({ length: 128 }, (_, i) => (i === 0 ? n : 0));

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name, birthday) VALUES (1, 'Emma', '2020-01-01'), (2, 'Jack', NULL);
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES
      ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:30:00', 'exif'),
      ('u', 'originals/u.jpg', 'image/jpeg', '2025-01-02T08:00:00', 'email');
    INSERT INTO photo_people VALUES ('a', 1);
    INSERT INTO tags VALUES ('a', 'beach');`);
});

describe('editing a photo from the photo screen', () => {
  it('tags and untags people and gives back the photo for the screen', async () => {
    expect(await editPhoto(db, 'a', { personIds: [2, 99] })).toEqual({ ok: true });
    const p = await viewerPhoto(db, 'a');
    expect(p.people).toEqual([{ id: 2, name: 'Jack', birthday: null }]);
    expect(p.tags).toEqual(['beach']);
  });

  it('sets a date, a month or a year', async () => {
    await editPhoto(db, 'u', { takenAt: '6/15/2019' });
    expect(await viewerPhoto(db, 'u')).toMatchObject({ taken_at: '2019-06-15T12:00:00', taken_at_source: 'manual', date_precision: null });
    await editPhoto(db, 'u', { takenAt: 'June 2018' });
    expect(await viewerPhoto(db, 'u')).toMatchObject({ taken_at: '2018-06-15T12:00:00', date_precision: 'month' });
    await editPhoto(db, 'a', { takenAt: '2024-06-07' });
    expect((await viewerPhoto(db, 'a')).taken_at).toBe('2024-06-07T10:30:00'); // keeps the camera's time of day
  });

  it('turns down a date it cannot read and a photo that does not exist', async () => {
    expect((await editPhoto(db, 'a', { takenAt: 'yesterday' })).error).toMatch(/Type a date/);
    expect((await editPhoto(db, 'nope', { caption: 'x' })).status).toBe(404);
  });

  it('replaces caption and tags', async () => {
    await editPhoto(db, 'a', { caption: '  At the lake ', tags: ['Lake', '#Summer 2024'] });
    const p = await viewerPhoto(db, 'a');
    expect(p.caption).toBe('At the lake');
    expect(p.tags.sort()).toEqual(['lake', 'summer 2024']);
  });

  it('frees a marked face when that person is taken off the photo', async () => {
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [{ box: { x: 0, y: 0, width: 50, height: 50 }, descriptor: d(1) }] });
    await assignFace(db, 'a', 0, 1);
    await editPhoto(db, 'a', { personIds: [] });
    expect(db.raw.prepare("SELECT person_id FROM photo_faces WHERE photo_id = 'a'").get().person_id).toBe(null);
  });
});

describe('what the edit form sends', () => {
  const form = { caption: 'Hi', tags: 'beach, lake ,', people: new Set([1, 2]), when: '' };
  it('leaves the date alone unless it was changed', () => {
    expect(editBody({ ...form, when: '2024-06-05' }, '2024-06-05').body).toEqual({ caption: 'Hi', tags: ['beach', 'lake'], personIds: [1, 2] });
    expect(editBody({ ...form, when: 'June 2024' }, '2024-06-05').body.takenAt).toBe('June 2024');
  });
  it('catches a date it cannot read', () => {
    expect(editBody({ ...form, when: 'last summer' }, '').error).toMatch(/Type a date/);
  });
});

describe('family changes', () => {
  it('saves people and tags now and sends caption and date to the admin', async () => {
    const { splitFix } = await import('../public/viewer.js');
    expect(splitFix({ addPeople: [1], removeTags: ['x'], caption: 'Hi', takenAt: '2024-01-01' })).toEqual({
      now: { addPeople: [1], removeTags: ['x'] }, suggest: { caption: 'Hi', takenAt: '2024-01-01' },
    });
  });
});
