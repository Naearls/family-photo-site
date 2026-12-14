// Tag suggestions list every tag (not just the timeline's top 200), and a brand-new tag shows at once.
import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { tagList, noteTags } from '../src/read-cache.js';

async function setup(extraTags = 0) {
  const db = memoryD1();
  db.raw.exec("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('a', 'a', 'image/jpeg', '2026-01-01T00:00:00', 'exif')");
  for (let i = 0; i < extraTags; i++) db.raw.exec(`INSERT INTO tags (photo_id, tag) VALUES ('a', 'tag ${i}')`);
  return { DB: db };
}

describe('tag list', () => {
  it('lists every tag, past 200', async () => {
    const env = await setup(250);
    expect((await tagList(env)).length).toBe(250);
  });

  it('a new tag is listed right away; a known one keeps the kept list', async () => {
    const env = await setup(3);
    expect((await tagList(env)).map((t) => t.tag)).not.toContain('kid strong');
    env.DB.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('a', 'kid strong')");
    expect((await tagList(env)).map((t) => t.tag)).not.toContain('kid strong'); // still the kept answer
    await noteTags(env, ['Kid Strong']);
    expect((await tagList(env)).map((t) => t.tag)).toContain('kid strong');

    let reads = 0;
    const prepare = env.DB.prepare;
    env.DB.prepare = (sql) => { reads++; return prepare(sql); };
    await noteTags(env, ['kid strong', 'tag 1']);
    await tagList(env);
    expect(reads).toBe(0);
  });
});
