// The search index (src/search-index.js, migrations/0033_search_index.sql): kept right by the database on every
// change, split into words the same way as the search box, and searches read it by word, never every row.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { memoryD1 } from './d1.js';
import { words, wordsJsonSql, wordsFrom } from '../src/search-index.js';
import { parseQuery, buildWhere } from '../src/search.js';
import { moveToTrash, restoreFromTrash } from '../src/trash.js';

let db;
const index = (id) => db.raw.prepare('SELECT src, origin, word FROM search_words WHERE photo_id = ? ORDER BY src, origin, word').all(id)
  .map((r) => `${r.src}:${r.origin}:${r.word}`);
const addPhoto = (id, caption = null, taken = '2024-06-01T10:00:00') => db.raw.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, caption)
  VALUES (?, ?, 'image/jpeg', ?, 'exif', ?)`).run(id, `originals/${id}.jpg`, taken, caption);

beforeEach(() => { db = memoryD1(); });

describe('splitting text into words', () => {
  const samples = ['Emma’s first day at the BEACH!', 'mom & dad—"sunset" (2024)', 'tab\there, new\nline', 'C:\\path/to#thing',
    'trick-or-treat… with café crème', '  lots   of   spaces  ', 'x'.repeat(60), 'émile ÉTÉ', '', 'it\'s "quoted"'];

  it('gives the same words in the database as in the search box', () => {
    for (const s of samples) {
      const sql = db.raw.prepare(`SELECT value FROM json_each(${wordsJsonSql('?1')})`).all(s).map((r) => r.value).filter(Boolean).map((w) => w.slice(0, 40));
      expect(sql, s).toEqual(words(s));
    }
    expect(words('Emma’s first day at the BEACH!')).toEqual(['emma', 's', 'first', 'day', 'at', 'the', 'beach']);
  });

  it('gives no words, rather than an error, for text with odd control characters', () => {
    addPhoto('p1', 'bell\u0007 here');
    expect(index('p1')).toEqual([]);
  });

  it('the migration uses the same splitting as src/search-index.js', () => {
    const migration = readFileSync(new URL('../migrations/0033_search_index.sql', import.meta.url), 'utf8');
    for (const expr of ['NEW.tag', 'NEW.label', 'NEW.caption']) expect(migration).toContain(wordsFrom(expr).replace(/^SELECT DISTINCT (substr\(w\.value, 1, \d+\))/, 'SELECT DISTINCT $1 AS w'));
  });
});

describe('keeping the index up to date', () => {
  it('follows tags, captions and labels as they change', () => {
    addPhoto('p1', 'At the lake');
    db.raw.exec(`INSERT INTO tags (photo_id, tag) VALUES ('p1', 'beach'), ('p1', 'beach day');
      INSERT INTO photo_labels (photo_id, label, kind, score) VALUES ('p1', 'golden retriever', 'thing', 0.9), ('p1', 'frisbee', 'thing', 0.9);`);
    expect(index('p1')).toEqual(['c::at', 'c::lake', 'c::the', 'l:frisbee:frisbee', 'l:golden retriever:golden', 'l:golden retriever:retriever',
      't:beach:beach', 't:beach day:beach', 't:beach day:day']);

    // Taking one tag off leaves the other's words.
    db.raw.exec("DELETE FROM tags WHERE photo_id = 'p1' AND tag = 'beach'");
    expect(index('p1').filter((w) => w.startsWith('t:'))).toEqual(['t:beach day:beach', 't:beach day:day']);

    // "Not in this photo" takes a label out; it comes back if shown again.
    db.raw.exec("UPDATE photo_labels SET hidden = 1 WHERE photo_id = 'p1' AND label = 'frisbee'");
    expect(index('p1')).not.toContain('l:frisbee:frisbee');
    db.raw.exec("UPDATE photo_labels SET hidden = 0 WHERE photo_id = 'p1' AND label = 'frisbee'");
    expect(index('p1')).toContain('l:frisbee:frisbee');
    // Taken off before it was ever saved (src/labels.js changeLabel): no words.
    db.raw.exec("INSERT INTO photo_labels (photo_id, label, hidden) VALUES ('p1', 'kite', 1)");
    expect(index('p1').some((w) => w.includes('kite'))).toBe(false);

    // A new caption replaces the old words; no caption, no words.
    db.raw.exec("UPDATE photos SET caption = 'Sandcastles!' WHERE id = 'p1'");
    expect(index('p1').filter((w) => w.startsWith('c:'))).toEqual(['c::sandcastles']);
    db.raw.exec("UPDATE photos SET caption = NULL WHERE id = 'p1'");
    expect(index('p1').filter((w) => w.startsWith('c:'))).toEqual([]);

    // A photo deleted for good takes its words with it.
    db.raw.exec("DELETE FROM photos WHERE id = 'p1'");
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM search_words').get().n).toBe(0);
  });

  it('a re-scan that saves the same labels again keeps them searchable', () => {
    addPhoto('p1');
    const save = () => db.raw.exec(`DELETE FROM photo_labels WHERE photo_id = 'p1' AND hidden = 0;
      INSERT OR IGNORE INTO photo_labels (photo_id, label, kind, score) VALUES ('p1', 'dog', 'thing', 0.9);`);
    save(); save();
    expect(index('p1')).toEqual(['l:dog:dog']);
  });

  it('the Trash takes words away and putting a photo back brings them back', async () => {
    addPhoto('p1', 'Pool party');
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p1', 'swimming')");
    const before = index('p1');
    await moveToTrash(db, { photoIds: ['p1'] });
    expect(index('p1')).toEqual([]);
    await restoreFromTrash(db, { photoIds: ['p1'] });
    expect(index('p1')).toEqual(before);
  });

  it('fills in everything already on the site when the migration runs', () => {
    // memoryD1 applies the migrations to an empty database, so run the fill-in part again on fresh rows.
    addPhoto('p1', 'Old caption');
    db.raw.exec("INSERT INTO tags (photo_id, tag) VALUES ('p1', 'old tag')");
    const expected = index('p1');
    db.raw.exec('DELETE FROM search_words');
    const migration = readFileSync(new URL('../migrations/0033_search_index.sql', import.meta.url), 'utf8');
    db.raw.exec(migration.slice(migration.indexOf('-- Everything already on the site.')));
    expect(index('p1')).toEqual(expected);
  });
});

describe('searching with the index', () => {
  const people = [{ id: 1, name: 'Emma' }, { id: 2, name: 'Biscuit', pet: 1 }];
  const search = async (q, o = {}) => {
    const tags = db.raw.prepare('SELECT DISTINCT tag FROM tags').all().map((r) => r.tag);
    const { where, args } = buildWhere(parseQuery(q, { people, tags }), { knownTags: tags, ...o });
    const sql = `SELECT p.id FROM photos p WHERE ${where.join(' AND ')} ORDER BY p.taken_at DESC, p.id`;
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail);
    // Never every photo, tag, label or index row: only lookups by word, tag or person.
    expect(plan.filter((d) => /^SCAN /.test(d) && !/^SCAN (pe|named_places)\b/.test(d)), `${q}\n${plan.join('\n')}`).toEqual([]);
    return (await db.prepare(sql).bind(...args).all()).results.map((r) => r.id).sort();
  };

  beforeEach(() => {
    db.raw.exec("INSERT INTO people (id, name, pet) VALUES (1, 'Emma', 0), (2, 'Biscuit', 1)");
    addPhoto('cap', 'Emma hugging the dog at the beaches');
    addPhoto('tag');
    addPhoto('lab');
    addPhoto('pet');
    addPhoto('cat', 'Catamaran ride');
    db.raw.exec(`INSERT INTO tags (photo_id, tag) VALUES ('tag', 'swimming'), ('tag', 'beach day');
      INSERT INTO photo_labels (photo_id, label, kind, score) VALUES ('lab', 'golden retriever', 'thing', 0.9), ('lab', 'cats', 'thing', 0.9);
      INSERT INTO photo_people (photo_id, person_id) VALUES ('pet', 2), ('cap', 1);`);
  });

  it('finds words in captions, tags and spotted labels, with similar words', async () => {
    expect(await search('beach')).toEqual(['cap', 'tag']);      // "beaches" in a caption, the "beach day" tag
    expect(await search('pool')).toEqual(['tag']);              // similar: swimming
    expect(await search('hugs')).toEqual(['cap']);              // word forms: hugging
    expect(await search('retriever')).toEqual(['lab']);         // one word of a label
    expect(await search('golden retriever')).toEqual(['lab']);  // a phrase within one label
    expect(await search('pets')).toEqual(['cap', 'lab', 'pet']); // dog, retriever, cats, and Biscuit's photo
    expect(await search('cat')).toEqual(['lab']);               // the "cats" label, not the start of "Catamaran"
    expect(await search('catam')).toEqual(['cat']);             // the start of a longer word still counts
  });

  it('keeps "Exact match only" and "Manual tags only"', async () => {
    expect(await search('hugs', { exact: true })).toEqual([]);
    expect(await search('hugging', { exact: true })).toEqual(['cap']);
    expect(await search('cat', { exact: true })).toEqual([]);   // whole words only, labels as written
    expect(await search('retriever', { manualOnly: true })).toEqual([]);
    expect(await search('beach day', { manualOnly: true })).toEqual(['tag']);
  });

  it('combines with people and dates', async () => {
    expect(await search('Emma beach')).toEqual(['cap']);
    expect(await search('beach 2023')).toEqual([]);
  });

  it('ignores a word that is only punctuation', async () => {
    expect(await search('beach --')).toEqual(['cap', 'tag']);
  });
});
