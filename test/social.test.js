import { describe, it, expect } from 'vitest';
import { cleanChanges, describeChanges, digestText, sendDigest } from '../src/social.js';
import { diffFix } from '../public/viewer.js';

describe('suggested fixes', () => {
  it('keeps only valid changes', () => {
    const c = cleanChanges({ caption: '  Lake day ', takenAt: '2024-13-99x', addTags: ['#Beach Day', ''], removePeople: [1, 99, 'x'], extra: 1 }, new Set([1, 2]));
    expect(c).toEqual({ caption: 'Lake day', addTags: ['beach day'], removePeople: [1] });
  });

  it('works out what changed in the form', () => {
    const photo = { caption: 'Beach', taken_at: '2024-06-01T10:00:00', tags: ['beach', 'summer'], people: [{ id: 1 }, { id: 2 }] };
    expect(diffFix(photo, { caption: 'Beach', date: '2024-06-01', tags: 'beach, summer', people: new Set([1, 2]) })).toEqual({});
    expect(diffFix(photo, { caption: 'Lake', date: '2024-06-02', tags: 'Summer, lake trip', people: new Set([1, 3]) })).toEqual({
      caption: 'Lake', takenAt: '2024-06-02', addTags: ['lake trip'], removeTags: ['beach'], addPeople: [3], removePeople: [2],
    });
  });

  it('describes changes in plain words', () => {
    expect(describeChanges({ caption: 'Lake', addPeople: [1] }, { 1: 'Emma' })).toBe('caption → “Lake”; add people: Emma');
  });

  it('writes one summary email listing every new suggestion', () => {
    const text = digestText([
      { name: 'Grandma', changes: { addPeople: [1] }, note: null },
      { name: 'Dad', changes: {}, note: 'Wrong year' },
    ], 3, { 1: 'Emma' }, 'https://photos.example');
    expect(text).toContain('Family members suggested 2 new fixes:');
    expect(text).toContain('- Grandma: add people: Emma');
    expect(text).toContain('- Dad: a note (“Wrong year”)');
    expect(text).toContain('3 suggestions are waiting in all.');
    expect(text).toContain('https://photos.example/fixes');
  });

  it('skips the summary when nothing is new, and marks what it sent', async () => {
    const rows = [{ id: 7, name: 'Grandma', changes: '{"caption":"Hi"}', note: null }];
    const updates = [];
    const db = {
      prepare: (sql) => ({
        bind: (...a) => ({ sql, a }),
        all: async () => ({ results: sql.includes('FROM suggestions') ? rows : [] }),
        first: async () => ({ n: rows.length }),
      }),
      batch: async (stmts) => updates.push(...stmts),
    };
    const sent = [];
    const env = { DB: db, ADMIN_EMAIL: 'me@example.com', SITE_URL: 'https://photos.example' };
    const r = await sendDigest(env, { send: async (from, to, mime) => sent.push({ from, to, mime }) });
    expect(r).toEqual({ sent: true, count: 1 });
    expect(sent[0].from).toBe('digest@photos.example');
    expect(sent[0].mime).toContain('Subject: 1 new suggested fix for the family photos');
    expect(updates[0].a).toEqual([7]);
    rows.length = 0;
    expect(await sendDigest(env, { send: async () => sent.push(1) })).toEqual({ sent: false });
    expect(sent.length).toBe(1);
    expect(await sendDigest({ DB: db })).toEqual({ sent: false }); // not set up yet
  });
});

describe('suggesting someone new', async () => {
  const { memoryD1 } = await import('./d1.js');
  const { socialAdminRoutes } = await import('../src/social.js');
  it('keeps new names, and approving adds them to the family list and tags them', async () => {
    expect(cleanChanges({ newPeople: ['  Aunt   Sue ', 'aunt sue', '', 'Bob'] }, new Set()).newPeople).toEqual(['Aunt Sue', 'Bob']);
    expect(describeChanges({ newPeople: ['Aunt Sue'] })).toBe('new to the family list: Aunt Sue');
    const db = memoryD1();
    db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Bob');
      INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('a', 'k', 'image/jpeg', '2024-01-01T00:00:00', 'exif');
      INSERT INTO suggestions (photo_id, name, changes) VALUES ('a', 'Gran', '{"newPeople":["Aunt Sue","bob"]}');`);
    const res = await socialAdminRoutes(new Request('https://x/api/admin/suggestions/1/approve', { method: 'POST' }), '/suggestions/1/approve', { DB: db });
    expect(res.status).toBe(200);
    expect(db.raw.prepare('SELECT name, no_faces FROM people ORDER BY id').all()).toEqual([{ name: 'Bob', no_faces: 0 }, { name: 'Aunt Sue', no_faces: 1 }]);
    expect(db.raw.prepare("SELECT person_id FROM photo_people WHERE photo_id = 'a' ORDER BY person_id").all().map((r) => r.person_id)).toEqual([1, 2]);
  });
});
