// Splits search words into the word pieces the picture model's words half knows (CLIP's byte-pair
// splitter), for "describe it" search (describe-search.js). The piece list comes with the model
// (/vendor/words/pieces.json, from scripts/word-model.mjs).
export const START = 49406, END = 49407, PAD = 0, LENGTH = 77;

// Every byte gets a printable character standing for it (the same table as GPT-2 and CLIP).
const BYTE_CHAR = (() => {
  const keep = [];
  for (let b = 33; b <= 126; b++) keep.push(b);
  for (let b = 161; b <= 172; b++) keep.push(b);
  for (let b = 174; b <= 255; b++) keep.push(b);
  const map = new Array(256);
  let extra = 0;
  for (let b = 0; b < 256; b++) map[b] = String.fromCodePoint(keep.includes(b) ? b : 256 + extra++);
  return map;
})();
const PIECE_RE = /'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;

/** Makes a splitter from the piece list: (text) => 77 piece numbers (start, pieces, end, then padding). */
export function wordSplitter({ vocab, merges }) {
  const rank = new Map(merges.map((m, i) => [typeof m === 'string' ? m : m.join(' '), i]));
  const cache = new Map();
  const bpe = (word) => {
    if (cache.has(word)) return cache.get(word);
    let parts = [...word];
    parts[parts.length - 1] += '</w>';
    for (;;) {
      let best = -1, bestRank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const r = rank.get(`${parts[i]} ${parts[i + 1]}`);
        if (r !== undefined && r < bestRank) { bestRank = r; best = i; }
      }
      if (best < 0) break;
      const a = parts[best], b = parts[best + 1];
      const next = [];
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1 && parts[i] === a && parts[i + 1] === b) { next.push(a + b); i++; } else next.push(parts[i]);
      }
      parts = next;
    }
    const ids = parts.map((p) => vocab[p]).filter((id) => id !== undefined);
    cache.set(word, ids);
    return ids;
  };
  const enc = new TextEncoder();
  return (text) => {
    const clean = String(text || '').normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
    const ids = [START];
    for (const m of clean.matchAll(PIECE_RE)) {
      const word = Array.from(enc.encode(m[0]), (b) => BYTE_CHAR[b]).join('');
      ids.push(...bpe(word));
    }
    const out = ids.slice(0, LENGTH - 1);
    out.push(END);
    while (out.length < LENGTH) out.push(PAD);
    return out;
  };
}
