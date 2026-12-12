// The search index: every word of every tag, caption and spotted label, in one table (search_words) that is
// looked up by word. Searching used to read every caption, tag and label on the site for each word typed
// (about 90,000 rows a word at 10,000 photos, against a free allowance of 5 million a day); a lookup here
// reads only the rows for that word.
//
// The table is kept up to date by the database itself (triggers in migrations/0033_search_index.sql), so
// every place that adds a tag, changes a caption or saves labels keeps it right without knowing it exists.
// The triggers split text into words with WORDS_SQL below; words() does exactly the same in JavaScript for
// what people type in the search box (test/search-index.test.js checks the two agree).

// Characters that separate words, besides spaces.
export const SPLIT_CHARS = ['.', ',', '!', '?', ';', ':', '"', "'", '(', ')', '[', ']', '{', '}', '#', '-', '/', '\\', '&', '*', '+',
  '=', '<', '>', '|', '~', '@', '’', '‘', '“', '”', '…', '–', '—', '\n', '\r', '\t'];
// Words of more than this many characters are cut (nobody searches for them, and it bounds the index).
export const MAX_WORD = 40;

const sqlChar = (c) => (c === '\n' ? 'char(10)' : c === '\r' ? 'char(13)' : c === '\t' ? 'char(9)' : `'${c.replace(/'/g, "''")}'`);

/**
 * SQL for the words of `expr` as a JSON list (for json_each): lower case (A-Z only, as SQLite's lower()),
 * every separator turned into a space, then split on spaces. Empty strings in the list are skipped by the
 * caller; text with other control characters (not valid JSON once quoted) gives no words rather than an error.
 */
export function wordsJsonSql(expr) {
  const clean = SPLIT_CHARS.reduce((e, c) => `replace(${e}, ${sqlChar(c)}, ' ')`, `lower(COALESCE(${expr}, ''))`);
  const list = `'["' || replace(${clean}, ' ', '","') || '"]'`;
  return `(CASE WHEN json_valid(${list}) THEN ${list} ELSE '[]' END)`;
}

/** Rows (word) for the words of `expr`, for INSERT … SELECT in the triggers. */
export const wordsFrom = (expr) =>
  `SELECT DISTINCT substr(w.value, 1, ${MAX_WORD}) FROM json_each(${wordsJsonSql(expr)}) w WHERE w.value <> ''`;

const SPLIT_RE = new RegExp(`[${SPLIT_CHARS.map((c) => c.replace(/[\\\]\[^-]/g, '\\$&')).join('')}]`, 'g');

/** The words of a piece of text, the same way the index splits them. */
export function words(text) {
  return String(text ?? '').replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(SPLIT_RE, ' ')
    .split(' ').filter(Boolean).map((w) => w.slice(0, MAX_WORD));
}

// One row per word, per photo, per place it came from: src is 't' (a tag), 'c' (the caption), 'l' (a spotted
// label that hasn't been taken off) or 'p' (a name of where it was taken, src/places.js), origin is that tag,
// label or place name ('' for the caption). Keeping the origin means
// taking one tag off removes only its own words, and a phrase ("golden retriever") can be matched within one tag.
export const SEARCH_SRC = { tag: 't', caption: 'c', label: 'l', place: 'p' };
