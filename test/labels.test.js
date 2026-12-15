import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { thingLabels, textLabels, singular, videoTimes, LABELS_VERSION } from '../public/labels.js';
import { IMAGENET_NAMES } from '../public/label-names.js';
import { saveLabels, changeLabel, labelsPending, shownLabels, cleanLabel } from '../src/labels.js';
import { parseQuery, buildWhere } from '../src/search.js';

const chancesWith = (pairs) => { const c = new Float32Array(1001); for (const [i, p] of pairs) c[i + 1] = p; return c; };

describe('thingLabels', () => {
  it('names one sure thing, and adds up breeds into "dog"', () => {
    const golden = IMAGENET_NAMES.indexOf('golden retriever'), lab = IMAGENET_NAMES.indexOf('labrador retriever');
    const labels = thingLabels([{ chances: chancesWith([[golden, 0.62], [lab, 0.3]]) }]).map((l) => l.label);
    expect(labels).toContain('golden retriever');
    expect(labels).toContain('dog');
    expect(labels).not.toContain('labrador retriever'); // not sure enough on its own
  });
  it('leaves out unsure guesses and names that are never shown', () => {
    expect(thingLabels([{ chances: chancesWith([[IMAGENET_NAMES.indexOf('pizza'), 0.38]]) }])).toEqual([]);
    expect(thingLabels([{ chances: chancesWith([[459, 0.9]]) }])).toEqual([]); // blocked class
  });
  it('uses the object detector, but never "person"', () => {
    const labels = thingLabels([{ objects: [{ cls: 17, score: 0.9 }, { cls: 0, score: 0.99 }, { cls: 60, score: 0.4 }] }]);
    expect(labels.map((l) => l.label)).toEqual(['dog']);
  });
  it('keeps the best score across video frames, but only for things seen in 2 or more frames', () => {
    const labels = thingLabels([{ objects: [{ cls: 17, score: 0.88 }, { cls: 3, score: 0.8 }] }, { objects: [{ cls: 17, score: 0.95 }] }, { objects: [] }]);
    expect(labels).toEqual([{ label: 'dog', kind: 'thing', score: 0.95 }]);
  });
  it('needs much more certainty for food and animals (bright bibs and puzzles look like pizza or cake)', () => {
    const pizza = IMAGENET_NAMES.indexOf('pizza');
    expect(thingLabels([{ chances: chancesWith([[pizza, 0.7]]) }])).toEqual([]);
    expect(thingLabels([{ objects: [{ cls: 60, score: 0.8 }, { cls: 53, score: 0.75 }, { cls: 17, score: 0.72 }] }])).toEqual([]);
    expect(thingLabels([{ objects: [{ cls: 60, score: 0.9 }] }]).map((l) => l.label)).toEqual(['cake']);
    expect(thingLabels([{ objects: [{ cls: 3, score: 0.75 }] }]).map((l) => l.label)).toEqual(['motorcycle']);
  });
  it('adds playgrounds and artwork from the phrase model when it is sure (scenes.js)', () => {
    expect(thingLabels([{ scenes: { playground: 0.93, artwork: 0.02 } }])).toEqual([{ label: 'playground', kind: 'thing', score: 0.93 }]);
    expect(thingLabels([{ scenes: { playground: 0.5, artwork: 0.59 } }])).toEqual([]);
    // In a video, a playground seen in only one frame doesn't count.
    expect(thingLabels([{ scenes: { playground: 0.9 } }, { scenes: { playground: 0.1 } }])).toEqual([]);
    expect(thingLabels([{ scenes: { artwork: 0.8 } }, { scenes: { artwork: 0.7 } }]).map((l) => l.label)).toEqual(['artwork']);
  });
});

describe('textLabels', () => {
  it('keeps real-looking words and sure numbers', () => {
    const words = [
      { text: 'HAPPY', confidence: 91 }, { text: 'Birthday!', confidence: 88 }, { text: 'Emma’s', confidence: 85 },
      { text: 'ii', confidence: 95 }, { text: 'rrrt', confidence: 90 }, { text: 'Bkfl', confidence: 90 },
      { text: 'blurry', confidence: 40 }, { text: '23', confidence: 93 }, { text: '7', confidence: 99 },
    ];
    expect(textLabels(words).map((l) => l.label)).toEqual(['happy', 'birthday', 'emma', '23']);
    expect(textLabels(words)[0].kind).toBe('text');
  });
});

describe('helpers', () => {
  it('singular', () => {
    expect(['dogs', 'puppies', 'boxes', 'glass', 'bus', 'cats'].map(singular)).toEqual(['dog', 'puppy', 'box', 'glass', 'bus', 'cat']);
  });
  it('video frames every 5 seconds, spread out on long videos', () => {
    expect(videoTimes(12)).toEqual([0.5, 5.5, 10.5]);
    expect(videoTimes(3)).toEqual([0.5]);
    const long = videoTimes(600);
    expect(long).toHaveLength(24);
    expect(long.at(-1)).toBeGreaterThan(590);
  });
  it('cleanLabel allows numbers', () => {
    expect(cleanLabel('23')).toBe('23');
    expect(cleanLabel('Golden Retriever')).toBe('golden retriever');
    expect(cleanLabel('')).toBe('');
  });
});

describe('saving and searching labels', () => {
  let db;
  const search = async (q, opts = {}) => {
    const parsed = parseQuery(q, { people: [], tags: (await db.prepare('SELECT DISTINCT tag FROM tags').all()).results.map((r) => r.tag) });
    const { where, args } = buildWhere(parsed, opts);
    const { results } = await db.prepare(`SELECT p.id FROM photos p ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.id`).bind(...args).all();
    return results.map((r) => r.id);
  };
  beforeEach(() => {
    db = memoryD1();
    const add = db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, created_at) VALUES (?, ?, ?, '2024-06-01T10:00:00', 'exif', ?)");
    add.run('a', 'o/a', 'image/jpeg', '2024-01-01'); add.run('b', 'o/b', 'image/jpeg', '2024-01-02');
    add.run('v', 'o/v', 'video/mp4', '2024-01-03'); add.run('pdf', 'o/p', 'application/pdf', '2024-01-04');
    db.raw.prepare("INSERT INTO tags (photo_id, tag) VALUES ('b', 'beach')").run();
  });

  it('lists photos and videos not looked at yet, and refuses an old page', async () => {
    expect((await labelsPending(db)).photos.map((p) => p.id)).toEqual(['a', 'b', 'v']);
    expect((await saveLabels(db, 'a', { labels: [], version: LABELS_VERSION - 1 })).status).toBe(409);
    await saveLabels(db, 'a', { labels: [{ label: 'dog', score: 0.9 }], version: LABELS_VERSION });
    expect(await labelsPending(db)).toMatchObject({ left: 2, total: null }); // counting all photos only for the admin page
    expect(await labelsPending(db, { withTotal: true })).toMatchObject({ left: 2, total: 3 });
  });

  it('finds spotted labels by plain words and plurals, unless only manual tags are wanted', async () => {
    await saveLabels(db, 'a', { labels: [{ label: 'golden retriever' }, { label: 'dog' }, { label: 'beach' }], version: LABELS_VERSION });
    await saveLabels(db, 'v', { labels: [{ label: 'catamaran' }, { label: 'happy', kind: 'text' }], version: LABELS_VERSION });
    expect(await search('dogs')).toEqual(['a']);
    expect(await search('retriever')).toEqual(['a']);
    expect(await search('cat')).toEqual([]); // not "catamaran"
    expect(await search('happy')).toEqual(['v']);
    expect(await search('beach')).toEqual(['a', 'b']); // a real tag on b, spotted on a
    expect(await search('beach', { manualOnly: true })).toEqual(['b']);
    expect(await search('dogs', { manualOnly: true })).toEqual([]);
  });

  it('keeps a taken-off label off after a new scan, and can make one a tag', async () => {
    const v = LABELS_VERSION;
    await saveLabels(db, 'a', { labels: [{ label: 'dog' }, { label: 'cake' }, { label: 'pool' }], version: v });
    await changeLabel(db, 'a', { label: 'cake' });
    await changeLabel(db, 'a', { label: 'pool', keep: true });
    await saveLabels(db, 'a', { labels: [{ label: 'dog' }, { label: 'cake' }, { label: 'pool' }], version: v });
    expect((await shownLabels(db, 'a')).map((l) => l.label)).toEqual(['dog']);
    expect((await db.prepare("SELECT tag FROM tags WHERE photo_id = 'a'").all()).results).toEqual([{ tag: 'pool' }]);
    expect(await search('cake')).toEqual([]);
    expect(await search('pool', { manualOnly: true })).toEqual(['a']);
  });

  it('does not show a label the photo already has as a tag', async () => {
    await saveLabels(db, 'b', { labels: [{ label: 'beach' }, { label: 'sand' }], version: LABELS_VERSION });
    expect((await shownLabels(db, 'b')).map((l) => l.label)).toEqual(['sand']);
  });
});

describe('migration 0028 (stricter rules for labels already saved)', () => {
  it('drops weak food, animal and video labels and keeps the rest', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    const dir = new URL('../migrations/', import.meta.url);
    const files = readdirSync(dir).filter((n) => n.endsWith('.sql')).sort();
    for (const f of files.filter((n) => n < '0028')) db.exec(readFileSync(new URL(f, dir), 'utf8'));
    const add = db.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, labels_version) VALUES (?, ?, ?, '2024-01-01', 'exif', 1)");
    add.run('p', 'o/p', 'image/jpeg'); add.run('v', 'o/v', 'video/mp4');
    const label = db.prepare('INSERT INTO photo_labels (photo_id, label, kind, score) VALUES (?, ?, ?, ?)');
    for (const [id, l, k, sc] of [['p', 'pizza', 'thing', 0.6], ['p', 'cake', 'thing', 0.9], ['p', 'beach', 'thing', 0.45], ['p', 'chair', 'thing', 0.55],
      ['p', 'motorcycle', 'thing', 0.7], ['p', 'happy', 'text', 0.8], ['v', 'dog', 'thing', 0.7], ['v', 'swing', 'thing', 0.7], ['v', 'tent', 'thing', 0.9]]) label.run(id, l, k, sc);
    for (const f of files.filter((n) => n >= '0028')) db.exec(readFileSync(new URL(f, dir), 'utf8'));
    const left = db.prepare("SELECT photo_id || ':' || label AS x FROM photo_labels ORDER BY x").all().map((r) => r.x);
    expect(left).toEqual(['p:beach', 'p:cake', 'p:happy', 'p:motorcycle', 'v:tent']);
    expect(db.prepare('SELECT DISTINCT labels_version AS v FROM photos').all()).toEqual([{ v: 2 }]);
  });
});

describe('photo numbers for "describe it" search (migration 0044)', () => {
  it('saves them with the labels, replaces them on a new scan, and hands out only what changed', async () => {
    const { vectorsSince } = await import('../src/vectors.js');
    const db = memoryD1();
    for (const id of ['a', 'b']) db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES (?, ?, 'image/jpeg', '2025-06-01T10:00:00', 'exif')").run(id, id);
    const vec = (n) => Buffer.alloc(512, n).toString('base64');
    await saveLabels(db, 'a', { labels: [], version: LABELS_VERSION, vector: vec(1) });
    await saveLabels(db, 'b', { labels: [], version: LABELS_VERSION, vector: 'not numbers' });
    let page = await vectorsSince(db, '');
    expect(page.rows).toEqual([['a', vec(1)]]);
    expect(await vectorsSince(db, page.cursor)).toEqual({ rows: [], cursor: page.cursor, more: false });
    await new Promise((r) => setTimeout(r, 2));
    await saveLabels(db, 'b', { labels: [], version: LABELS_VERSION, vector: vec(2) });
    await saveLabels(db, 'a', { labels: [], version: LABELS_VERSION, vector: vec(3) });
    page = await vectorsSince(db, page.cursor);
    expect(page.rows.map((r) => r[0]).sort()).toEqual(['a', 'b']);
    expect(page.rows.find((r) => r[0] === 'a')[1]).toBe(vec(3));
    expect((await vectorsSince(db, '', 1)).more).toBe(true);
    db.raw.prepare("DELETE FROM photos WHERE id = 'a'").run();
    expect((await vectorsSince(db, '')).rows.map((r) => r[0])).toEqual(['b']);
  });
});
