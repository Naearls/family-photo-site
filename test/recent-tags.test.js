import { describe, it, expect, beforeEach } from 'vitest';
import { recentTags, rememberTags, recentNotIn } from '../public/recent-tags.js';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

describe('Recent tags on Review', () => {
  beforeEach(() => store.clear());

  it('starts empty', () => expect(recentTags()).toEqual([]));

  it('keeps the last three, newest first, without repeats (any case)', () => {
    rememberTags(['beach']);
    rememberTags(['cousins', 'Lake Michigan']);
    expect(recentTags()).toEqual(['Lake Michigan', 'cousins', 'beach']);
    rememberTags(['#Beach']);
    expect(recentTags()).toEqual(['Beach', 'Lake Michigan', 'cousins']);
    rememberTags(['birthday', 'cake']);
    expect(recentTags()).toEqual(['cake', 'birthday', 'Beach']);
    rememberTags([]);
    expect(recentTags()).toEqual(['cake', 'birthday', 'Beach']);
  });

  it('leaves out tags already on the photo', () => {
    rememberTags(['beach', 'cousins', 'Kid Strong']);
    expect(recentNotIn(['kid strong', '#Beach'])).toEqual(['cousins']);
    expect(recentNotIn([])).toEqual(['Kid Strong', 'cousins', 'beach']);
  });

  it('copes with a broken saved value', () => {
    store.set('fp_recent_tags', '{oops');
    expect(recentTags()).toEqual([]);
    store.set('fp_recent_tags', '"x"');
    expect(rememberTags(['beach'])).toEqual(['beach']);
  });
});
