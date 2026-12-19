// Admin › "Things to look for" (src/look-for.js, public/look-for.js) and tag ideas learned from the
// family's own tagging (src/tag-looks.js, public/tag-looks.js).
import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { addLookFor, removeLookFor, applyLookFor, lookForRoutes, taggedWith, spottedAs, lookForList, refreshExamples } from '../src/look-for.js';
import { computeTagLooks } from '../src/tag-looks.js';
import { prepareLookFor, lookChance, lookForLabels, unpackUnit, LOOK_MIN, averageOf, lookScore, untaughtScenes } from '../public/look-for.js';
import { tagsThatFit } from '../public/tag-looks.js';
import { packVector } from '../public/scenes.js';
import { saveLabels } from '../src/labels.js';
import { LABELS_VERSION } from '../public/labels.js';

const unit = (i, j = null, w = 0.3) => { const v = new Float32Array(512); v[i] = 1; if (j !== null) v[j] = w; return v; };

describe('saving things to look for', () => {
  let env;
  beforeEach(() => {
    env = { DB: memoryD1() };
    const add = env.DB.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at) VALUES (?, ?, 'image/jpeg', '2024-06-01T10:00:00', 'exif', '2024-01-01')");
    add.run('a', 'o/a'); add.run('b', 'o/b'); add.run('c', 'o/c');
    env.DB.raw.prepare("INSERT INTO tags (photo_id, tag) VALUES ('b', 'fishing')").run();
  });
  const labels = () => env.DB.raw.prepare("SELECT photo_id, label, kind, hidden FROM photo_labels ORDER BY photo_id").all();
  const tagged = (tag) => env.DB.raw.prepare('SELECT photo_id FROM tags WHERE tag = ? ORDER BY photo_id').all(tag).map((r) => r.photo_id);

  it('adds one, tags the ticked photos with it, and takes it off again (the tags stay)', async () => {
    expect((await addLookFor(env, { label: 'Fishing', vec: 'x' })).status).toBe(400);
    const { item } = await addLookFor(env, { label: 'Fishing', vec: packVector(unit(3)) });
    expect(item).toMatchObject({ label: 'fishing', phrase: 'fishing' });
    await saveLabels(env.DB, 'a', { labels: [{ label: 'fishing', kind: 'look', score: 0.7 }], version: LABELS_VERSION });
    await applyLookFor(env, item.id, [['a', 0.9], ['b', 0.8], ['gone', 0.9], ['c; DROP', 1]]);
    expect(tagged('fishing')).toEqual(['a', 'b']);
    expect(labels()).toEqual([]); // the tag replaces the spotted label
    const listed = await (await lookForRoutes(new Request('https://x/api/look-for'), new URL('https://x/api/look-for'), env, 'family')).json();
    expect(listed.items.map((i) => i.label)).toEqual(['fishing']);
    await saveLabels(env.DB, 'c', { labels: [{ label: 'fishing', kind: 'look', score: 0.7 }], version: LABELS_VERSION });
    await removeLookFor(env, item.id);
    expect(labels()).toEqual([]);
    expect(tagged('fishing')).toEqual(['a', 'b']);
    expect((await lookForRoutes(new Request('https://x/api/look-for'), new URL('https://x/api/look-for'), env, 'family')).status).toBe(200);
  });

  it('keeps one someone took off, when the description changes', async () => {
    await addLookFor(env, { label: 'lake house', vec: packVector(unit(3)) });
    await saveLabels(env.DB, 'a', { labels: [{ label: 'lake house', kind: 'look', score: 0.7 }], version: LABELS_VERSION });
    await saveLabels(env.DB, 'c', { labels: [{ label: 'lake house', kind: 'look', score: 0.7 }], version: LABELS_VERSION });
    env.DB.raw.prepare("UPDATE photo_labels SET hidden = 1 WHERE photo_id = 'c'").run();
    await addLookFor(env, { label: 'lake house', phrase: 'a cabin by a lake', vec: packVector(unit(4)) });
    expect(labels()).toEqual([{ photo_id: 'c', label: 'lake house', kind: 'look', hidden: 1 }]);
  });

  it('tags only the ticked photos, keeps the unticked ones off, and remembers the examples', async () => {
    const { item } = await addLookFor(env, { label: 'splash pad', vec: packVector(unit(3)), examples: packVector(unit(9)) });
    await applyLookFor(env, item.id, [['a', 1]], ['c', 'gone']);
    expect(tagged('splash pad')).toEqual(['a']);
    expect(labels()).toEqual([{ photo_id: 'c', label: 'splash pad', kind: 'look', hidden: 1 }]);
    // a later scan of c can't bring it back
    await saveLabels(env.DB, 'c', { labels: [{ label: 'splash pad', kind: 'look', score: 0.9 }], version: LABELS_VERSION });
    expect(labels()[0].hidden).toBe(1);
    expect((await lookForList(env))[0].examples).toBe(packVector(unit(9)));
    expect(await taggedWith(env, 'Fishing')).toEqual(['b']);
    expect(await taggedWith(env, 'splash pad')).toEqual(['a']);
  });

  it('learns from every photo tagged with it later, without anyone coming back', async () => {
    const vec = env.DB.raw.prepare('INSERT INTO photo_vectors (photo_id, vec, updated_at) VALUES (?, ?, 1)');
    vec.run('a', packVector(unit(5))); vec.run('b', packVector(unit(5, 7, 0.5))); vec.run('c', packVector(unit(5, 8, 0.5)));
    const { item } = await addLookFor(env, { label: 'fishing', vec: packVector(unit(3)), examples: packVector(unit(9)) });
    expect(await refreshExamples(env)).toBe(1); // b is tagged #fishing already
    const first = (await lookForList(env))[0].examples;
    expect(averageOf([unpackUnit(first)])[5]).toBeGreaterThan(0.8);
    expect(await refreshExamples(env)).toBe(0); // nothing changed: only counted
    env.DB.raw.prepare("INSERT INTO tags (photo_id, tag) VALUES ('c', 'fishing')").run(); // tagged in Review, say
    expect(await refreshExamples(env)).toBe(1);
    const after = unpackUnit((await lookForList(env))[0].examples);
    expect(after[8]).toBeGreaterThan(0.1);
    expect(item.label).toBe('fishing');
  });

  it('keeps a built-in label off a photo when it is unticked (playground)', async () => {
    await saveLabels(env.DB, 'a', { labels: [{ label: 'playground', score: 0.9 }], version: LABELS_VERSION });
    const { item } = await addLookFor(env, { label: 'playground', vec: packVector(unit(3)) });
    await applyLookFor(env, item.id, [], ['a']);
    expect(labels()).toEqual([{ photo_id: 'a', label: 'playground', kind: 'thing', hidden: 1 }]);
  });

  it('is admin only for changes', async () => {
    const url = new URL('https://x/api/admin/look-for');
    const res = await lookForRoutes(new Request(url, { method: 'POST', body: '{}' }), url, env, 'family');
    expect(res.status).toBe(403);
  });

  it('saves a look label from a scan', async () => {
    await saveLabels(env.DB, 'a', { labels: [{ label: 'fishing', kind: 'look', score: 0.7 }], version: LABELS_VERSION });
    expect(labels()).toEqual([{ photo_id: 'a', label: 'fishing', kind: 'look', hidden: 0 }]);
  });
});

describe('spotting a thing to look for', () => {
  it('scores a photo against the "anything else" phrases', () => {
    const [item] = prepareLookFor([{ id: 1, label: 'thing', phrase: 'thing', vec: packVector(unit(7)) }]);
    expect(item.against.length).toBeGreaterThan(10);
    expect(lookChance(unit(7), item)).toBeGreaterThan(0.99);
    expect(lookChance(unit(8), item)).toBeLessThan(LOOK_MIN);
    expect(lookForLabels(unit(7), [item])).toEqual([{ label: 'thing', kind: 'look', score: 1 }]);
    expect(lookForLabels(null, [item])).toEqual([]);
  });
  it('matches by the example photos when there are some', () => {
    const ex = averageOf([unit(20, 21, 0.2), unit(20, 22, 0.2)]);
    const [item] = prepareLookFor([{ id: 1, label: 'splash pad', phrase: 'splash pad', vec: packVector(unit(7)), examples: packVector(ex) }]);
    expect(lookScore(unit(20), item).spotted).toBe(true);
    expect(lookScore(unit(7), item).spotted).toBe(false); // the words alone don't count any more
    expect(averageOf([])).toBe(null);
    expect(untaughtScenes({ playground: 0.9, artwork: 0.8 }, [item, { label: 'playground', ex: unit(1) }])).toEqual({ artwork: 0.8 });
  });
  it('leaves out phrases that share its words', () => {
    const [plain] = prepareLookFor([{ id: 1, label: 'zzz', phrase: 'zzz', vec: packVector(unit(1)) }]);
    const [pool] = prepareLookFor([{ id: 2, label: 'pool', phrase: 'swimming pool', vec: packVector(unit(1)) }]);
    expect(pool.against.length).toBeLessThanOrEqual(plain.against.length);
  });
});

describe('tag ideas from the family\'s tagging', () => {
  it('averages each tag\'s photos (5 or more) and suggests the closest', async () => {
    const db = memoryD1();
    const add = db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at) VALUES (?, ?, 'image/jpeg', '2024-06-01T10:00:00', 'exif', '2024-01-01')");
    for (let i = 0; i < 7; i++) {
      add.run(`p${i}`, `o/${i}`);
      db.raw.prepare('INSERT INTO photo_vectors (photo_id, vec, updated_at) VALUES (?, ?, 1)').run(`p${i}`, packVector(unit(5, 6 + i, 0.2)));
      db.raw.prepare("INSERT INTO tags (photo_id, tag) VALUES (?, 'cabin')").run(`p${i}`);
      if (i < 2) db.raw.prepare("INSERT INTO tags (photo_id, tag) VALUES (?, 'rare')").run(`p${i}`);
    }
    const looks = await computeTagLooks(db);
    expect(looks.map((t) => t[0])).toEqual(['cabin']);
    expect(looks[0][2]).toBe(7);
    const unpacked = looks.map(([t, v]) => [t, unpackUnit(v)]);
    expect(tagsThatFit(unit(5), unpacked)).toEqual(['cabin']);
    expect(tagsThatFit(unit(40), unpacked)).toEqual([]);
  });
});
