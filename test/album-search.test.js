import { describe, it, expect } from 'vitest';
import { nameMatches, searchAlbums } from '../public/album-search.js';

const albums = [
  { key: 'family:1', kind: 'family', title: 'Family Photos 2024', subtitle: '12 photos' },
  { key: 'family:2', kind: 'family', title: 'Family reunion', subtitle: 'At the lake · 30 photos' },
  { key: 'trip:a', kind: 'trip', title: 'Disney trip', subtitle: 'July 10–11, 2024 · 3 photos' },
  { key: 'birthday:1', kind: 'birthday', title: 'Emma’s birthdays', subtitle: '3 photos' },
  { key: 'tag:family photos', kind: 'tag', title: '#family photos', subtitle: '9 photos' },
];
const tags = [{ tag: 'family photos', count: 9 }, { tag: 'fall family-photos', count: 2 }, { tag: 'family', count: 4 }, { tag: 'party', count: 1 }];
const keys = (q) => searchAlbums(albums, tags, q).albums.map((a) => a.key);

describe('Albums page search', () => {
  it('finds albums and tags with the words in their name, not in the photo count', () => {
    expect(keys('family photos')).toEqual(['family:1', 'tag:family photos']);
    expect(searchAlbums(albums, tags, ' Family Photos ').tags.map((t) => t.tag)).toEqual(['fall family-photos']);
  });
  it('finds albums by their dates and notes', () => {
    expect(keys('july 2024')).toEqual(['trip:a']);
    expect(keys('lake')).toEqual(['family:2']);
  });
  it('matches the starts of words, whatever the punctuation', () => {
    expect(keys('emmas')).toEqual(['birthday:1']);
    expect(keys("emma's")).toEqual(['birthday:1']);
    expect(nameMatches('familyphotos', 'family photos')).toBe(true);
    expect(nameMatches('party', 'art')).toBe(false);
  });
  it('shows every album and no extra tags when nothing is typed', () => {
    expect(searchAlbums(albums, tags, '  ')).toEqual({ albums, tags: [] });
  });
});
