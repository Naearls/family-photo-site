import { describe, it, expect } from 'vitest';
import { memoryD1 } from './d1.js';
import { parseQuery, buildWhere, similarShown } from '../src/search.js';
import { stem, wordForms, similarTo } from '../src/similar.js';

describe('word forms', () => {
  it('brings plurals and -ing/-ed forms together', () => {
    expect(stem('hugs')).toBe('hug');
    expect(stem('hugging')).toBe('hug');
    expect(stem('puppies')).toBe('puppy');
    expect(stem('christmas')).toBe('christmas');
    expect(wordForms('hug')).toEqual(expect.arrayContaining(['hug', 'hugs', 'hugging', 'hugged']));
    expect(wordForms('hiking')).toEqual(expect.arrayContaining(['hike', 'hikes']));
    expect(wordForms('dog')).not.toContain('doge');
    expect(wordForms('hug')).not.toContain('huge');
  });
  it('finds related words and categories, one way for categories', () => {
    expect(similarTo('pool').words).toContain('swimming');
    expect(similarTo('swimming').words).toContain('pool');
    expect(similarTo('pets').words).toEqual(expect.arrayContaining(['dog', 'cat', 'puppy']));
    expect(similarTo('pets').pets).toBe(true);
    expect(similarTo('dog').words).not.toContain('cat');
    expect(similarTo('hugs', ['hugging', 'huge']).tags).toEqual(['hugging']);
    expect(similarTo('drawing').words).toContain('artwork');
    expect(similarTo('art').words).toContain('artwork');
    expect(similarTo('swings').words).toContain('playground');
    expect(similarTo('park').words).toContain('playground');
  });
});

async function setup() {
  const db = memoryD1();
  const photo = (id, caption = null) => db.raw.prepare("INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, caption) VALUES (?, ?, 'image/jpeg', '2025-06-01T10:00:00', 'exif', ?)").run(id, id, caption);
  const tag = (id, t) => db.raw.prepare('INSERT INTO tags (photo_id, tag) VALUES (?, ?)').run(id, t);
  photo('hug1'); tag('hug1', 'hug');
  photo('hug2'); tag('hug2', 'hugs');
  photo('hug3', 'Big hugging session!');
  photo('huge', 'A huge cake');
  photo('pool'); tag('pool', 'pool');
  photo('swim'); tag('swim', 'swimming');
  photo('dog1'); tag('dog1', 'dogs');
  photo('dog2'); db.raw.prepare("INSERT INTO photo_labels (photo_id, label) VALUES ('dog2', 'dog')").run();
  photo('cat'); tag('cat', 'cat');
  photo('pet'); tag('pet', 'pets');
  photo('biscuit');
  db.raw.prepare("INSERT INTO people (id, name, pet) VALUES (9, 'Biscuit', 1)").run();
  db.raw.prepare("INSERT INTO photo_people (photo_id, person_id) VALUES ('biscuit', 9)").run();
  const known = db.raw.prepare('SELECT DISTINCT tag FROM tags').all().map((r) => r.tag);
  const search = (q, opts = {}) => {
    const { where, args } = buildWhere(parseQuery(q, { tags: known }), { knownTags: known, ...opts });
    return db.raw.prepare(`SELECT p.id FROM photos p ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.id`).all(...args).map((r) => r.id);
  };
  return { search, known };
}

describe('search with similar words', () => {
  it('hug finds hugs and hugging but not huge', async () => {
    const { search } = await setup();
    expect(search('hug')).toEqual(['hug1', 'hug2', 'hug3']);
    expect(search('#hugs')).toEqual(['hug1', 'hug2', 'hug3']);
  });
  it('pool and swimming find each other', async () => {
    const { search } = await setup();
    expect(search('pool')).toEqual(['pool', 'swim']);
    expect(search('swimming')).toEqual(['pool', 'swim']);
  });
  it('dog finds dogs (tags and spotted labels); pets finds every pet', async () => {
    const { search } = await setup();
    expect(search('dog')).toEqual(['dog1', 'dog2']);
    expect(search('pets')).toEqual(['biscuit', 'cat', 'dog1', 'dog2', 'pet']);
  });
  it('manual tags only still uses similar words but skips spotted labels', async () => {
    const { search } = await setup();
    expect(search('dog', { manualOnly: true })).toEqual(['dog1']);
  });
  it('exact match only finds just the word typed', async () => {
    const { search } = await setup();
    expect(search('hug', { exact: true })).toEqual(['hug1']);
    expect(search('hugs', { exact: true })).toEqual(['hug2']);
    expect(search('pool', { exact: true })).toEqual(['pool']);
    expect(search('dogs', { exact: true })).toEqual(['dog1']);
    expect(search('dog', { exact: true })).toEqual(['dog2']);
  });
  it('tells the page what else it looked for', async () => {
    const { known } = await setup();
    expect(similarShown(parseQuery('pool', { tags: known }), known).pool).toContain('swimming');
  });
});
