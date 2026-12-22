// The search box on the Albums page: which albums and tags have the typed words in their name.

/** "Emma’s Family-Photos!" → "emmas family photos" */
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Every typed word starts a word of `text` ("fam pho" finds "Family photos"), or it's the same words run together ("familyphotos"). */
export function nameMatches(text, typed) {
  const q = plain(typed);
  if (!q) return true;
  const name = plain(text);
  const words = name.split(' ');
  return q.split(' ').every((w) => words.some((x) => x.startsWith(w))) || name.replaceAll(' ', '').startsWith(q.replaceAll(' ', ''));
}

/** What an album is searched by: its name, and its dates or note, but not its "12 photos" (or "photos" would find them all). */
export const albumText = (a) => `${a.title} ${String(a.subtitle || '').replace(/(^| · )\d+ photos?$/, '')}`;

/** The albums that match, and the matching tags ({ tag, count }) that don't have an album card of their own. */
export function searchAlbums(albums, tags, typed) {
  const shown = new Set(albums.map((a) => a.key));
  return {
    albums: albums.filter((a) => nameMatches(albumText(a), typed)),
    tags: plain(typed) ? tags.filter((t) => !shown.has(`tag:${t.tag}`) && nameMatches(t.tag, typed)) : [],
  };
}
