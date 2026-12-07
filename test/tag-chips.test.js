import { describe, it, expect } from 'vitest';
import { tagsIn, withoutTag } from '../public/tag-chips.js';
import { memoryD1 } from './d1.js';
import { editPhoto, viewerPhoto } from '../src/photo-edit.js';
import { familyMayUse } from '../src/family-access.js';

describe('taking a tag off with its button', () => {
  it('reads the tags in the box', () => {
    expect(tagsIn('beach, Birthday #cake;  ,')).toEqual(['beach', 'Birthday', 'cake']);
  });

  it('takes off just that tag, whatever its case', () => {
    expect(withoutTag('beach, Birthday, cake', 'birthday')).toBe('beach, cake');
    expect(withoutTag('first  day of school, beach', 'first day of school')).toBe('beach');
    expect(withoutTag('beach', 'beach')).toBe('');
  });

  it('family can save a photo with fewer or no tags', async () => {
    const db = memoryD1();
    db.raw.exec(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES ('a', 'originals/a.jpg', 'image/jpeg', '2024-06-05T10:30:00', 'exif');
      INSERT INTO tags VALUES ('a', 'beach'), ('a', 'cake');`);
    expect(familyMayUse('PATCH', '/photos/a')).toBe(true);
    await editPhoto(db, 'a', { tags: ['cake'] });
    expect((await viewerPhoto(db, 'a')).tags).toEqual(['cake']);
    await editPhoto(db, 'a', { tags: [] });
    expect((await viewerPhoto(db, 'a')).tags).toEqual([]);
  });
});
