// Admin > People "In Growing up" tick: saved by the admin, sent to the timeline with the people list.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { makeSessionCookie } from '../src/auth.js';

let env, db;
beforeEach(() => {
  db = memoryD1();
  db.raw.exec("INSERT INTO people (id, name, birthday) VALUES (1, 'Sam', '2020-05-01'), (2, 'Grandpa', NULL)");
  env = { DB: db, PHOTOS: { get: async () => null }, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a' };
});

async function call(role, method, path, body) {
  const cookie = (await makeSessionCookie(env, role)).split(';')[0];
  const res = await worker.fetch(new Request(`https://x.test${path}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body) }), env, {});
  return { status: res.status, data: await res.json().catch(() => null) };
}

describe('who shows in Growing up', () => {
  it('is ticked by the admin and listed with the timeline filters', async () => {
    expect((await call('family', 'GET', '/api/filters')).data.people.map((p) => p.growing_up)).toEqual([false, false]);
    expect((await call('admin', 'PATCH', '/api/admin/people/1', { growingUp: true })).status).toBe(200);
    const people = (await call('family', 'GET', '/api/filters')).data.people;
    expect(people.find((p) => p.id === 1).growing_up).toBe(true);
    expect(people.find((p) => p.id === 2).growing_up).toBe(false);
    expect((await call('admin', 'GET', '/api/admin/people')).data.people.find((p) => p.id === 1).growing_up).toBe(true);
  });

  it('cannot be changed with the family password', async () => {
    expect((await call('family', 'PATCH', '/api/admin/people/1', { growingUp: true })).status).toBe(403);
    expect(db.raw.prepare('SELECT growing_up FROM people WHERE id = 1').get().growing_up).toBe(0);
  });
});

describe('side by side choices', () => {
  it('saves a chosen photo for a month of age', async () => {
    db.raw.exec("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('p1', 'k', 'image/jpeg', '2020-09-01T10:00:00', 'exif'); INSERT INTO photo_people (photo_id, person_id) VALUES ('p1', 1)");
    expect((await call('family', 'PUT', '/api/growing/pick', { personId: 1, period: 'agem-4', photoId: 'p1' })).status).toBe(200);
    expect(db.raw.prepare('SELECT period, photo_id FROM growing_picks').all().map((r) => ({ ...r }))).toEqual([{ period: 'agem-4', photo_id: 'p1' }]);
    expect((await call('family', 'PUT', '/api/growing/pick', { personId: 1, period: 'agem-x', photoId: 'p1' })).status).toBe(400);
  });
});
