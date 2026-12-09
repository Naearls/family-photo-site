import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { claimChecks, checksLeft, releaseChecks, saveCheck, getCheck, CLAIM_MINUTES, MAX_TRIES, HEIC_GRACE_MINUTES, PENDING_COLUMNS, pendingRow } from '../src/photo-checks.js';
import { saveFaces } from '../src/photo-faces.js';
import { familyMayUse } from '../src/family-access.js';

let db;
const NOW = new Date('2026-12-09T12:00:00Z');
const later = (min) => new Date(NOW.getTime() + min * 60_000);
const d = (n) => Array.from({ length: 128 }, (_, i) => (i === 0 ? n : 0));
const ids = (r) => r.photos.map((p) => p.id);

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma'), (2, 'Jack');
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at, faces_processed) VALUES
      ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:00:00', 'exif', '2026-12-09T10:00:00Z', 0),
      ('b', 'originals/b.jpg', 'image/jpeg', '2024-06-04T10:00:00', 'exif', '2026-12-09T10:01:00Z', 0),
      ('c', 'originals/c.jpg', 'image/jpeg', '2024-06-03T10:00:00', 'exif', '2026-12-09T10:02:00Z', 1),
      ('h', 'originals/h.heic', 'image/heic', '2024-06-02T10:00:00', 'exif', '2026-12-09T11:55:00Z', 0);`);
});

describe('background photo checks', () => {
  it('hands each new photo to one browser at a time, oldest first', async () => {
    const one = await claimChecks(db, { now: NOW });
    expect(ids(one)).toEqual(['a']);
    expect(one.left).toBe(3); // a, b and the new iPhone photo (reviewed c doesn't count)
    const two = await claimChecks(db, { now: NOW });
    expect(ids(two)).toEqual(['b']); // a is taken
    // The iPhone photo is left to the Upload page for a while, then anyone may take it.
    expect(ids(await claimChecks(db, { now: NOW }))).toEqual([]);
    // Later on, a and b count as abandoned (nobody finished them) and the iPhone photo is free too.
    expect(ids(await claimChecks(db, { limit: 5, now: later(HEIC_GRACE_MINUTES) }))).toEqual(['a', 'b', 'h']);
  });

  it('a claim from a closed browser can be taken over, but only a few times', async () => {
    await claimChecks(db, { now: NOW });
    let t = 0;
    for (let i = 1; i < MAX_TRIES; i++) {
      t += CLAIM_MINUTES + 1;
      const r = await claimChecks(db, { limit: 5, now: later(t) });
      expect(ids(r)).toContain('a');
    }
    t += CLAIM_MINUTES + 1;
    expect(ids(await claimChecks(db, { limit: 5, now: later(t) }))).not.toContain('a');
    expect(await checksLeft(db)).toBe(1); // a and b (also claimed each time) are given up on: Review does them the old way
  });

  it('released photos can be claimed again straight away', async () => {
    await claimChecks(db, { now: NOW });
    expect(await releaseChecks(db, ['a', 'bad id!'])).toEqual({ released: 1 });
    expect(ids(await claimChecks(db, { now: NOW }))).toEqual(['a']);
  });

  it('saves a finished check and shows it on the Review list with the face guesses', async () => {
    await claimChecks(db, { now: NOW });
    await saveFaces(db, 'a', { width: 800, height: 600, faces: [
      { box: { x: 0, y: 0, width: 50, height: 50 }, descriptor: d(1), suggestedId: 1 },
      { box: { x: 100, y: 0, width: 50, height: 50 }, descriptor: d(2), suggestedId: null }] });
    expect(await saveCheck(db, 'a', { width: 800, height: 600, tags: ['beach', ' beach ', 'sunset', ''] }, NOW)).toEqual({ ok: true });
    expect((await saveCheck(db, 'nope', {})).status).toBe(404);
    expect(await checksLeft(db)).toBe(2);
    expect(ids(await claimChecks(db, { limit: 5, now: later(60) }))).not.toContain('a');

    const { results } = await db.prepare(`SELECT ${PENDING_COLUMNS} FROM photos WHERE faces_processed = 0 ORDER BY created_at`).all();
    const [a, b] = results.map(pendingRow);
    expect(a.checked).toEqual({ w: 800, h: 600, tags: ['beach', 'sunset'] });
    expect(a.match_ids).toEqual([1]);
    expect(b.checked).toBe(null);

    const c = await getCheck(db, 'a');
    expect(c).toMatchObject({ width: 800, height: 600, tags: ['beach', 'sunset'], facesSaved: true, petsSaved: false });
    expect(c.faces.map((f) => [f.idx, f.suggested_id, f.descriptor.length])).toEqual([[0, 1, 128], [1, null, 128]]);
    expect((await getCheck(db, 'b')).status).toBe(404);
  });

  it('family logins can help', () => {
    expect(familyMayUse('POST', '/checks/claim')).toBe(true);
    expect(familyMayUse('PUT', '/photos/abc/check')).toBe(true);
    expect(familyMayUse('GET', '/photos/abc/check')).toBe(true);
    expect(familyMayUse('GET', '/checks')).toBe(true);
  });
});
