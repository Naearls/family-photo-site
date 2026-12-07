import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { storyRoutes, audioType } from '../src/stories.js';
import { moveToTrash, purgeTrash, restoreFromTrash } from '../src/trash.js';
import { storyPath } from '../src/backup.js';
import { pickMime, clock } from '../public/stories.js';

function memoryR2() {
  const files = new Map();
  return {
    files,
    put: async (k, bytes) => { files.set(k, bytes); },
    delete: async (list) => { for (const k of [].concat(list)) files.delete(k); },
    head: async (k) => (files.has(k) ? { size: files.get(k).byteLength } : null),
  };
}

let env;
beforeEach(() => {
  env = { DB: memoryD1(), PHOTOS: memoryR2() };
  env.DB.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('a', 'originals/2024/a.jpg', 'image/jpeg', '2024-06-15T10:00:00', 'exif')").run();
});

const call = (method, path, { body, headers = {}, role = 'family' } = {}) => {
  const url = new URL(`https://x${path}`);
  return storyRoutes(new Request(url, { method, body, headers }), url, env, role);
};
const record = (name = 'Grandma', type = 'audio/webm;codecs=opus') => call('POST', '/api/photos/a/stories', {
  body: new Uint8Array([1, 2, 3]), headers: { 'Content-Type': type, 'X-Story-Name': encodeURIComponent(name), 'X-Story-Seconds': '75' },
});

describe('voice stories', () => {
  it('keeps a recording with the photo and lists it', async () => {
    const res = await record();
    expect(res.status).toBe(200);
    const { stories } = await res.json();
    expect(stories).toHaveLength(1);
    expect(stories[0]).toMatchObject({ name: 'Grandma', content_type: 'audio/webm', seconds: 75 });
    expect(stories[0].r2_key).toMatch(/^stories\/a\/[\w-]+\.webm$/);
    expect(env.PHOTOS.files.has(stories[0].r2_key)).toBe(true);
    const listed = await (await call('GET', '/api/photos/a/stories')).json();
    expect(listed.stories).toHaveLength(1);
  });

  it('turns away things that aren’t recordings, nameless ones and unknown photos', async () => {
    expect((await record('Grandma', 'text/html')).status).toBe(400);
    expect((await record('  ')).status).toBe(400);
    const res = await call('POST', '/api/photos/nope/stories', { body: new Uint8Array([1]), headers: { 'Content-Type': 'audio/mp4', 'X-Story-Name': 'G' } });
    expect(res.status).toBe(404);
    expect(audioType('audio/mp4')).toEqual({ type: 'audio/mp4', ext: 'm4a' });
  });

  it('lets the teller take it back for a few minutes, then only the admin', async () => {
    const { stories: [s] } = await (await record()).json();
    expect((await call('DELETE', `/api/photos/a/stories/${s.id}?name=Dad`)).status).toBe(403);
    env.DB.raw.prepare("UPDATE photo_stories SET created_at = '2020-01-01T00:00:00Z'").run();
    expect((await call('DELETE', `/api/photos/a/stories/${s.id}?name=Grandma`)).status).toBe(403);
    const ok = await call('DELETE', `/api/photos/a/stories/${s.id}`, { role: 'admin' });
    expect((await ok.json()).stories).toEqual([]);
    expect(env.PHOTOS.files.size).toBe(0);
  });

  it('goes to the Trash with its photo, comes back, and is removed for good with it', async () => {
    const { stories: [s] } = await (await record()).json();
    await moveToTrash(env.DB, { photoIds: ['a'] });
    expect(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM photo_stories').get().n).toBe(0);
    await restoreFromTrash(env.DB, { photoIds: ['a'] });
    expect(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM photo_stories').get().n).toBe(1);
    await moveToTrash(env.DB, { photoIds: ['a'] });
    env.PHOTOS.files.set('originals/2024/a.jpg', new Uint8Array([9]));
    await purgeTrash(env.DB, env.PHOTOS, { all: true });
    expect(env.PHOTOS.files.has(s.r2_key)).toBe(false);
  });

  it('names the Dropbox copy by the photo date and teller', () => {
    expect(storyPath({ id: 7, photo_id: 'a', name: 'Grandma / Nana', r2_key: 'stories/a/x.m4a', taken_at: '2024-06-15T10:00:00' }))
      .toBe('/Stories/2024/2024-06-15 a Grandma  Nana 7.m4a');
  });

  it('records in a format the browser has', () => {
    expect(pickMime((t) => t.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(pickMime((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(pickMime(() => false)).toBe('');
    expect(clock(75)).toBe('1:15');
  });
});
