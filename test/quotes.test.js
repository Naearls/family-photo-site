import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { quoteRoutes, cleanQuote, addQuote, editQuote, listQuotes, quotePeople, addRecording, deleteQuote, purgeDeleted, listVoiceStories, changeItems } from '../src/quotes.js';
import { mergePeople } from '../src/tag-admin.js';

let db, env;
beforeEach(() => {
  db = memoryD1();
  env = { DB: db };
  db.raw.exec(`INSERT INTO people (id, name, birthday, growing_up) VALUES (1, 'Maya', '2020-03-10', 1), (2, 'Theo', '2022-01-05', 1), (3, 'Papa', NULL, 0);
    INSERT INTO people (id, name, pet) VALUES (4, 'Rex', 1);
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('p1', 'originals/p1.jpg', 'image/jpeg', '2024-06-03T10:00:00', 'exif'),
      ('v1', 'originals/v1.mp4', 'video/mp4', '2024-06-04T10:00:00', 'exif'), ('d1', 'originals/d1.pdf', 'application/pdf', '2024-06-05T10:00:00', 'file');`);
});

const call = async (method, path, body) => {
  const url = new URL(`https://x${path}`);
  const req = new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) });
  const res = await quoteRoutes(req, url, env);
  return { status: res.status, data: await res.json() };
};

describe('quotes and stories', () => {
  it('adds a quote with who said it, when, and what\'s attached', async () => {
    const r = await call('POST', '/api/quotes', { kind: 'quote', body: '  My tummy   is making thunder ', note: 'before dinner', saidOn: '2024-06-03', personIds: [1, 1], photoIds: ['v1', 'p1', 'gone', 'p1'], name: 'Grandma' });
    expect(r.status).toBe(200);
    expect(r.data.quote).toMatchObject({ kind: 'quote', body: 'My tummy is making thunder', note: 'before dinner', said_on: '2024-06-03', precision: 'day', added_by: 'Grandma' });
    expect(r.data.quote.people).toEqual([{ id: 1, name: 'Maya', birthday: '2020-03-10' }]);
    expect(r.data.quote.items.map((p) => p.id)).toEqual(['v1', 'p1']); // in the order attached; ones not on the site skipped
    expect(r.data.quote.items[1]).toMatchObject({ r2_key: 'originals/p1.jpg', content_type: 'image/jpeg' });
  });

  it('keeps only as much of the date as is known', async () => {
    const m = await addQuote(db, { kind: 'quote', body: 'pasghetti', note: 'her word for spaghetti', saidOn: '2023-08-19', precision: 'month', personIds: [2] });
    expect(m.quote.said_on).toBe('2023-08-01');
    const y = await addQuote(db, { kind: 'quote', body: 'lellow', saidOn: '2023-08-19', precision: 'year', personIds: [2] });
    expect(y.quote.said_on).toBe('2023-01-01');
  });

  it('turns away what can\'t be saved', async () => {
    expect(cleanQuote({ kind: 'phrase', body: 'x', saidOn: '2024-01-01', personIds: [1] }).error).toBeTruthy();
    expect(cleanQuote({ kind: 'joke', body: 'x', saidOn: '2024-01-01', personIds: [1] }).error).toBeTruthy();
    expect(cleanQuote({ kind: 'quote', body: '   ', saidOn: '2024-01-01', personIds: [1] }).error).toBeTruthy();
    expect(cleanQuote({ kind: 'quote', body: 'hi', saidOn: '2024-02-30', personIds: [1] }).error).toBeTruthy();
    expect(cleanQuote({ kind: 'quote', body: 'hi', saidOn: '2024-02-03', personIds: [] }).error).toBeTruthy();
    expect((await call('POST', '/api/quotes', { kind: 'quote', body: 'hi', saidOn: '2024-02-03', personIds: [99] })).status).toBe(400);
    expect((await call('POST', '/api/quotes', { kind: 'quote', body: 'hi', saidOn: '2024-02-03', personIds: [1], photoIds: ['bad id!'] })).status).toBe(400);
  });

  it('keeps a story\'s paragraphs', async () => {
    const r = await addQuote(db, { kind: 'story', body: 'First part.\r\n\r\n\r\n\r\nSecond   part.', saidOn: '2024-01-01', personIds: [1, 2] });
    expect(r.quote.body).toBe('First part.\n\nSecond part.');
    expect(r.quote.people.map((p) => p.name)).toEqual(['Maya', 'Theo']);
  });

  it('changes and deletes one, newest first in the list', async () => {
    const a = (await addQuote(db, { kind: 'quote', body: 'old one', saidOn: '2022-01-01', personIds: [1] })).quote;
    const b = (await addQuote(db, { kind: 'quote', body: 'new one', saidOn: '2025-01-01', personIds: [1] })).quote;
    expect((await call('GET', '/api/quotes')).data.quotes.map((q) => q.id)).toEqual([b.id, a.id]);
    const r = await call('PUT', `/api/quotes/${a.id}`, { body: 'changed', personIds: [2, 3], photoIds: ['d1', 'p1'] });
    expect(r.data.quote.items.map((p) => p.id)).toEqual(['d1', 'p1']);
    expect(r.data.quote).toMatchObject({ body: 'changed', kind: 'quote', said_on: '2022-01-01' });
    expect(r.data.quote.people.map((p) => p.id)).toEqual([3, 2]) // by name;
    expect((await call('PUT', '/api/quotes/999', { body: 'x' })).status).toBe(404);
    await call('DELETE', `/api/quotes/${a.id}`);
    expect((await listQuotes(db)).map((q) => q.id)).toEqual([b.id]);
    expect((await call('PUT', `/api/quotes/${a.id}`, { body: 'x' })).status).toBe(404);
    // Undo brings it back as it was
    expect((await call('POST', `/api/quotes/${a.id}/restore`)).data.quote).toMatchObject({ body: 'changed' });
    expect((await listQuotes(db)).map((q) => q.id)).toEqual([b.id, a.id]);
  });

  it('removes a deleted one for good after a day, recordings and all', async () => {
    const deleted = [];
    env.PHOTOS = { put: async () => {}, delete: async (k) => { deleted.push(...[].concat(k)); } };
    const a = (await addQuote(db, { kind: 'story', body: 'once', saidOn: '2022-01-01', personIds: [1], photoIds: ['p1'] })).quote;
    const headers = new Headers({ 'Content-Type': 'audio/webm;codecs=opus', 'X-Story-Name': 'Papa', 'X-Story-Seconds': '12' });
    const r = await addRecording(env, a.id, headers, new Uint8Array([1, 2, 3]).buffer);
    expect(r.quote.recordings).toMatchObject([{ name: 'Papa', seconds: 12, content_type: 'audio/webm' }]);
    expect(r.quote.recordings[0].r2_key).toMatch(new RegExp(`^stories/quotes/${a.id}/[\\w-]+\\.webm$`));
    await deleteQuote(db, env.PHOTOS, a.id, new Date('2026-01-01T00:00:00Z'));
    await purgeDeleted(db, env.PHOTOS, new Date('2026-01-01T12:00:00Z'));
    expect(deleted).toEqual([]); // still within Undo
    await purgeDeleted(db, env.PHOTOS, new Date('2026-01-02T01:00:00Z'));
    expect(deleted).toEqual([r.quote.recordings[0].r2_key]);
    for (const t of ['quotes', 'quote_people', 'quote_items', 'quote_recordings']) expect(db.raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n).toBe(0);
  });

  it('offers people but not pets, and follows a merge of two people', async () => {
    expect((await quotePeople(db)).map((p) => p.name)).toEqual(['Maya', 'Papa', 'Theo']);
    const q = (await addQuote(db, { kind: 'quote', body: 'hi', saidOn: '2024-01-01', personIds: [3] })).quote;
    db.raw.exec("INSERT INTO people (id, name) VALUES (5, 'Dad')");
    await editQuote(db, q.id, { personIds: [5] });
    await mergePeople(db, 5, 3);
    expect((await listQuotes(db))[0].people.map((p) => p.name)).toEqual(['Papa']);
  });

  it('hides an attached photo while it\'s in the Trash, and keeps it for when it comes back', async () => {
    const q = (await addQuote(db, { kind: 'quote', body: 'hi', saidOn: '2024-01-01', personIds: [1], photoIds: ['p1', 'v1'] })).quote;
    const row = db.raw.prepare("SELECT * FROM photos WHERE id = 'p1'").get();
    db.raw.exec("DELETE FROM photos WHERE id = 'p1'");
    expect((await listQuotes(db))[0].items.map((p) => p.id)).toEqual(['v1']);
    await editQuote(db, q.id, { photoIds: ['v1', 'd1'] }); // the page only knows what it can see
    db.raw.prepare('INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES (?, ?, ?, ?, ?)').run(row.id, row.r2_key, row.content_type, row.taken_at, row.taken_at_source);
    expect((await listQuotes(db))[0].items.map((p) => p.id)).toEqual(['v1', 'd1', 'p1']);
    await editQuote(db, q.id, { photoIds: ['d1'] }); // taken off on purpose while it's on the site
    expect((await listQuotes(db))[0].items.map((p) => p.id)).toEqual(['d1']);
  });

  it('lists the voice stories told on photos, with the photo and who is in it', async () => {
    db.raw.exec(`INSERT INTO photo_people (photo_id, person_id) VALUES ('p1', 1), ('p1', 4);
      INSERT INTO photo_stories (photo_id, name, r2_key, content_type, seconds) VALUES ('p1', 'Grandma', 'stories/p1/a.m4a', 'audio/mp4', 40);`);
    const [v] = await listVoiceStories(db);
    expect(v).toMatchObject({ name: 'Grandma', said_on: '2024-06-03', precision: 'day', seconds: 40, photo: { id: 'p1' } });
    expect(v.people.map((p) => p.name)).toEqual(['Maya']); // not the dog
    const { data } = await call('GET', '/api/quotes');
    expect(data.voices).toHaveLength(1);
  });

  it('gives the photo screen the ones with that photo attached', async () => {
    await addQuote(db, { kind: 'quote', body: 'with it', saidOn: '2024-01-01', personIds: [1], photoIds: ['p1'] });
    await addQuote(db, { kind: 'quote', body: 'without', saidOn: '2024-01-01', personIds: [1] });
    expect((await call('GET', '/api/quotes?photo=p1')).data.quotes.map((q) => q.body)).toEqual(['with it']);
  });

  it('attaches photos to one from the photo screen or Review, and takes them off', async () => {
    const q = (await addQuote(db, { kind: 'story', body: 'once', saidOn: '2024-01-01', personIds: [1], photoIds: ['p1'] })).quote;
    const r = await call('POST', `/api/quotes/${q.id}/items`, { add: ['v1', 'p1', 'gone', 'd1'] });
    expect(r.data).toMatchObject({ added: 2, removed: 0 });
    expect(r.data.quote.items.map((p) => p.id)).toEqual(['p1', 'v1', 'd1']);
    const r2 = await changeItems(db, q.id, { remove: ['p1', 'v1', 'x'] });
    expect(r2).toMatchObject({ added: 0, removed: 2 });
    expect(r2.quote.items.map((p) => p.id)).toEqual(['d1']);
    expect((await call('GET', '/api/quotes?brief=1')).data).toMatchObject({ quotes: [{ id: q.id }], people: expect.any(Array) });
  });
});
