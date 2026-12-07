import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { weeklyRoutes, unsubscribe, sendWeekly, weekSummary, subjectFor, names } from '../src/weekly.js';

const NOW = new Date('2026-11-22T14:00:00Z');
let env, sent;

beforeEach(() => {
  sent = [];
  const files = { 'thumbs/2026/a.jpg': new Uint8Array([1, 2, 3]), 'thumbs/2023/old.jpg': new Uint8Array([4]) };
  env = {
    DB: memoryD1(), SITE_URL: 'https://photos.test', SITE_NAME: 'Smith Photos',
    PHOTOS: { get: async (k) => (files[k] ? { arrayBuffer: async () => files[k].buffer } : null) },
    WEEKLY: { send: async (m) => { if (String(m.to.email || m.to).startsWith('bad')) throw Object.assign(new Error('nope'), { code: 'E_RECIPIENT_NOT_ALLOWED' }); sent.push(m); } },
  };
  const db = env.DB.raw;
  db.exec(`INSERT INTO senders (email, name) VALUES ('g@x', 'Grandma'), ('d@x', 'Dad');
    INSERT INTO people (id, name) VALUES (1, 'Emma');`);
  const add = (id, taken, created, extra = {}) => db.prepare(`INSERT INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source, sender, created_at, caption)
    VALUES (?, ?, ?, ?, ?, 'exif', ?, ?, ?)`).run(id, `originals/x/${id}`, extra.thumb ?? null, extra.type || 'image/jpeg', taken, extra.sender || 'g@x', created, extra.caption || null);
  add('a', '2026-11-20T10:00:00', '2026-11-20T12:00:00Z', { thumb: 'thumbs/2026/a.jpg', caption: 'Pumpkins' });
  add('b', '2026-11-19T10:00:00', '2026-11-21T12:00:00Z', { sender: 'd@x', type: 'image/heic' });
  add('v', '2026-11-18T10:00:00', '2026-11-21T13:00:00Z', { type: 'video/mp4' });
  add('old', '2023-11-21T10:00:00', '2023-11-22T00:00:00Z', { thumb: 'thumbs/2023/old.jpg' });
  add('older', '2026-10-01T10:00:00', '2026-10-01T12:00:00Z');
  db.prepare("INSERT INTO photo_people (photo_id, person_id) VALUES ('a', 1)").run();
});

const call = (method, path, body, role = 'family') => {
  const url = new URL(`https://photos.test${path}`);
  return weeklyRoutes(new Request(url, { method, body: body && JSON.stringify(body) }), url, env, role);
};

describe('weekly email list', () => {
  it('lets anyone add and remove addresses', async () => {
    expect((await call('POST', '/api/weekly', { email: 'not an email' })).status).toBe(400);
    await call('POST', '/api/weekly', { email: ' Grandma <Nana@Example.com>', name: 'Nana', addedBy: 'Dad' });
    const { subscribers } = await (await call('GET', '/api/weekly')).json();
    expect(subscribers).toMatchObject([{ email: 'nana@example.com', name: 'Nana', added_by: 'Dad' }]);
    await call('DELETE', '/api/weekly?email=nana@example.com');
    expect((await (await call('GET', '/api/weekly')).json()).subscribers).toEqual([]);
  });

  it('only lets the admin send a test', async () => {
    expect((await call('POST', '/api/weekly/test', { email: 'x@y.z' })).status).toBe(403);
  });

  it('unsubscribes only when the button is pressed', async () => {
    await call('POST', '/api/weekly', { email: 'nana@example.com' });
    const { token } = env.DB.raw.prepare('SELECT token FROM weekly_subscribers').get();
    const u = new URL(`https://photos.test/unsubscribe?t=${token}`);
    expect(await (await unsubscribe(new Request(u), u, env)).text()).toContain('Stop the weekly email?');
    expect(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM weekly_subscribers').get().n).toBe(1);
    await unsubscribe(new Request(u, { method: 'POST' }), u, env);
    expect(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM weekly_subscribers').get().n).toBe(0);
  });
});

describe('weekly email', () => {
  it('sums up the week', async () => {
    const w = await weekSummary(env, NOW);
    expect(w).toMatchObject({ count: 3, videos: 1, senders: ['Grandma', 'Dad'] });
    expect(w.picks.map((p) => p.id)).toEqual(['a']); // the iPhone photo and video have no picture to put in an email yet
    expect(w.past.id).toBe('old');
    expect(subjectFor(w)).toBe('This week: 3 new photos and videos from Grandma and Dad');
    expect(names(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 others');
  });

  it('sends each person their own email with the pictures inside and records problems', async () => {
    await call('POST', '/api/weekly', { email: 'nana@example.com', name: 'Nana' });
    await call('POST', '/api/weekly', { email: 'bad@example.com' });
    const r = await sendWeekly(env, { now: NOW });
    expect(r).toMatchObject({ sent: 1, count: 3, failed: [{ email: 'bad@example.com', error: 'E_RECIPIENT_NOT_ALLOWED' }] });
    const m = sent[0];
    expect(m.to).toEqual({ email: 'nana@example.com', name: 'Nana' });
    expect(m.from).toEqual({ email: 'photos@photos.test', name: 'Smith Photos' });
    expect(m.attachments.map((a) => a.contentId)).toEqual(['p0', 'past']);
    expect(m.html).toContain('cid:p0');
    expect(m.html).toContain('This week, 3 years ago');
    expect(m.html).toContain('Emma · Pumpkins');
    expect(m.headers['List-Unsubscribe']).toMatch(/^<https:\/\/photos\.test\/unsubscribe\?t=[0-9a-f]{36}>$/);
    expect(env.DB.raw.prepare("SELECT last_error FROM weekly_subscribers WHERE email = 'bad@example.com'").get().last_error).toBe('E_RECIPIENT_NOT_ALLOWED');
  });

  it('sends nothing in a quiet week', async () => {
    await call('POST', '/api/weekly', { email: 'nana@example.com' });
    expect(await sendWeekly(env, { now: new Date('2027-03-01T14:00:00Z') })).toMatchObject({ sent: 0, skipped: 'no new photos' });
    expect(sent).toEqual([]);
  });
});
