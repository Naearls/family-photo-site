// What a family (non-admin) login can do: review, tag, caption, date and delete, but not
// face recognition setup, the Trash, senders, backup or merges.
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import worker from '../src/index.js';
import { familyMayUse } from '../src/family-access.js';
import { makeSessionCookie } from '../src/auth.js';
import { moveToTrash, restoreFromTrash } from '../src/trash.js';

let db, env;
const rows = (sql, ...a) => db.raw.prepare(sql).all(...a);

beforeEach(() => {
  db = memoryD1();
  db.raw.exec(`INSERT INTO people (id, name) VALUES (1, 'Emma');
    INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, batch_id, faces_processed) VALUES
      ('a', 'originals/2024/a.jpg', 'image/jpeg', '2024-06-01T10:00:00', 'exif', 'batch-one-1234', 0),
      ('b', 'originals/2024/b.jpg', 'image/jpeg', '2024-06-02T10:00:00', 'exif', 'batch-one-1234', 1),
      ('c', 'originals/2024/c.jpg', 'image/jpeg', '2024-06-03T10:00:00', 'exif', 'batch-two-1234', 0);`);
  env = {
    DB: db, SESSION_SECRET: 's3cret', FAMILY_PASSWORD: 'f', ADMIN_PASSWORD: 'a',
    ASSETS: { fetch: async (req) => new Response(`asset ${new URL(req.url).pathname}`) },
  };
});

async function call(role, method, path, body) {
  const cookie = (await makeSessionCookie(env, role)).split(';')[0];
  const res = await worker.fetch(new Request(`https://x.test${path}`, {
    method, headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, text: await res.text(), location: res.headers.get('Location') };
}

describe('family access', () => {
  it('opens reviewing, tagging, dates and deleting, and keeps setup admin only', () => {
    for (const [m, p] of [['GET', '/pending'], ['GET', '/undated'], ['GET', '/reviewed'], ['POST', '/dates'], ['POST', '/bulk'], ['POST', '/bulk-delete'],
      ['PATCH', '/photos/abc-1'], ['DELETE', '/photos/abc-1'], ['POST', '/photos/abc-1/people'], ['PUT', '/photos/abc-1/thumb'],
      ['POST', '/photos/abc-1/faces'], ['GET', '/people'], ['POST', '/people'], ['POST', '/trash/restore'], ['POST', '/redate']]) {
      expect(familyMayUse(m, p), `${m} ${p}`).toBe(true);
    }
    for (const [m, p] of [['POST', '/people/1/descriptors'], ['PATCH', '/people/1'], ['DELETE', '/people/1'],
      ['POST', '/photos/abc-1/faces/0/assign'], ['POST', '/photos/abc-1/faces/more'], ['GET', '/face-candidates'],
      ['GET', '/trash'], ['POST', '/trash/purge'], ['GET', '/senders'], ['POST', '/senders'], ['GET', '/backup'],
      ['GET', '/merges'], ['POST', '/merges/1/split'], ['GET', '/suggestions'], ['DELETE', '/comments/1']]) {
      expect(familyMayUse(m, p), `${m} ${p}`).toBe(false);
    }
  });

  it('lets family open the Review screen but not the admin pages', async () => {
    expect((await call('family', 'GET', '/review?batch=x')).text).toBe('asset /review');
    expect((await call('family', 'GET', '/admin')).status).toBe(303);
    expect((await call('family', 'GET', '/trash')).status).toBe(303);
    for (const page of ['senders', 'passwords', 'photo-search', 'backup', 'dropbox-links', 'updates']) {
      expect((await call('family', 'GET', `/admin/${page}`)).status, page).toBe(303);
      expect((await call('family', 'GET', `/admin-${page}.html`)).status, page).toBe(303);
      expect((await call('admin', 'GET', `/admin/${page}`)).text, page).toBe(`asset /admin-${page}`);
    }
    // The two pages that became "Search by what's in photos".
    for (const old of ['/admin/photo-scan', '/admin/look-for']) {
      const res = await call('admin', 'GET', old);
      expect(res.status, old).toBe(301);
      expect(new URL(res.location).pathname).toBe('/admin/photo-search');
    }
    expect((await call('family', 'GET', '/api/admin/senders')).status).toBe(403);
  });

  it('shows one upload, reviewed or not, on the Review screen', async () => {
    const r = JSON.parse((await call('family', 'GET', '/api/admin/pending?batch=batch-one-1234')).text);
    expect(r.photos.map((p) => p.id)).toEqual(['a', 'b']);
    const all = JSON.parse((await call('family', 'GET', '/api/admin/pending')).text);
    expect(all.photos.map((p) => p.id)).toEqual(['a', 'c']);
  });

  it('adds new people for family without face recognition', async () => {
    await call('family', 'POST', '/api/admin/people', { name: 'Sam', pet: true, noFaces: false });
    await call('admin', 'POST', '/api/admin/people', { name: 'Rex', pet: true });
    expect(rows("SELECT name, pet, no_faces FROM people WHERE id > 1 ORDER BY name")).toEqual([
      { name: 'Rex', pet: 1, no_faces: 0 }, { name: 'Sam', pet: 0, no_faces: 1 },
    ]);
  });

  it('returns the person added, and finds someone already on the list whatever the capitals', async () => {
    const added = JSON.parse((await call('admin', 'POST', '/api/admin/people', { name: '  Aunt   Sue ', noFaces: false })).text);
    expect(added.person).toMatchObject({ name: 'Aunt Sue', pet: false, no_faces: false, descriptors: [] });
    const again = JSON.parse((await call('family', 'POST', '/api/admin/people', { name: 'emma' })).text);
    expect(again.person).toMatchObject({ id: 1, name: 'Emma' });
    expect(rows('SELECT COUNT(*) AS n FROM people')[0].n).toBe(2);
  });

  it('saves who is in a photo without approving it, and forgets unticked face matches', async () => {
    db.raw.exec(`INSERT INTO people (id, name) VALUES (2, 'Jack'), (3, 'Grandma');
      INSERT INTO photo_faces (photo_id, idx, box, descriptor, person_id, suggested_id) VALUES
        ('a', 0, '{}', '[]', NULL, 1), ('a', 1, '{}', '[]', NULL, 2), ('a', 2, '{}', '[]', 3, NULL);`);
    expect((await call('family', 'POST', '/api/admin/photos/a/people', { personIds: [1, 3], approve: false })).status).toBe(200);
    expect(rows("SELECT faces_processed FROM photos WHERE id = 'a'")[0].faces_processed).toBe(0);
    expect(rows("SELECT idx, person_id, suggested_id FROM photo_faces WHERE photo_id = 'a' ORDER BY idx")).toEqual([
      { idx: 0, person_id: null, suggested_id: 1 }, { idx: 1, person_id: null, suggested_id: null }, { idx: 2, person_id: 3, suggested_id: null },
    ]);
    // Still on Needs review, with only the guesses left that weren't unticked.
    const pending = JSON.parse((await call('family', 'GET', '/api/admin/pending')).text).photos.find((p) => p.id === 'a');
    expect(pending.person_ids.sort()).toEqual([1, 3]);
    // Save and approve: reviewed, and the remaining guess counts as marked.
    await call('family', 'POST', '/api/admin/photos/a/people', { personIds: [1, 3] });
    expect(rows("SELECT faces_processed FROM photos WHERE id = 'a'")[0].faces_processed).toBe(1);
    expect(rows("SELECT person_id FROM photo_faces WHERE photo_id = 'a' AND idx = 0")[0].person_id).toBe(1);
  });

  it('lets family undo a delete only for a short while', async () => {
    await moveToTrash(db, { photoIds: ['a', 'c'] });
    db.raw.exec("UPDATE trash SET deleted_at = '2020-01-01T00:00:00Z' WHERE photo_id = 'c'");
    expect(await restoreFromTrash(db, { photoIds: ['a', 'c'] }, { withinMinutes: 15 })).toMatchObject({ count: 1 });
    expect(rows('SELECT id FROM photos ORDER BY id').map((r) => r.id)).toEqual(['a', 'b']);
    const late = await call('family', 'POST', '/api/admin/trash/restore', { photoIds: ['c'] });
    expect(late.status).toBe(400);
    expect((await call('admin', 'POST', '/api/admin/trash/restore', { photoIds: ['c'] })).status).toBe(200);
  });
});

describe('who an upload is from', () => {
  async function uploadAs(role, uploader) {
    env.PHOTOS = { put: async () => {} };
    const cookie = (await makeSessionCookie(env, role)).split(';')[0];
    const meta = encodeURIComponent(JSON.stringify({ filename: `${role}-${uploader}.mp4`, type: 'video/mp4', uploader, batchId: 'batch-who-12345' }));
    const res = await worker.fetch(new Request('https://x.test/api/upload', {
      method: 'PUT', headers: { Cookie: cookie, 'X-Upload-Meta': meta }, body: new Uint8Array([role.length, uploader.length, 1, 2, 3]),
    }), env, {});
    const { id } = await res.json();
    return rows('SELECT sender FROM photos WHERE id = ?', id)[0].sender;
  }

  it('is the admin when the admin leaves the name blank, and whatever was typed otherwise', async () => {
    expect(await uploadAs('admin', '')).toBe('Admin');
    expect(await uploadAs('admin', 'Grandma')).toBe('Grandma');
    expect(await uploadAs('family', '')).toBe('Upload');
    expect(await uploadAs('family', 'Aunt Sue')).toBe('Aunt Sue');
  });

  it('tells the Upload page the admin name only when signed in as admin', async () => {
    expect(JSON.parse((await call('admin', 'GET', '/api/me')).text).adminName).toBe('Admin');
    expect(JSON.parse((await call('family', 'GET', '/api/me')).text).adminName).toBeUndefined();
  });
});
