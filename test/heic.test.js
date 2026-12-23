import { describe, it, expect, beforeEach } from 'vitest';
import { memoryD1 } from './d1.js';
import { saveJpegCopy, heicPending, jpegKey, isHeicType } from '../src/heic.js';
import { moveToTrash, purgeTrash } from '../src/trash.js';
import { isHeic } from '../public/heic.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
let db, bucket;

function memoryBucket() {
  const files = new Map();
  return {
    files,
    put: async (key, bytes, opts) => { files.set(key, { bytes, type: opts?.httpMetadata?.contentType }); },
    delete: async (keys) => { for (const k of [].concat(keys)) files.delete(k); },
  };
}

beforeEach(() => {
  db = memoryD1();
  bucket = memoryBucket();
  db.raw.exec(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source) VALUES
    ('h', 'originals/2024/h.heic', 'image/heic', '2024-06-01T10:00:00', 'exif'),
    ('f', 'originals/2024/f.HEIF', 'image/heif', '2024-06-02T10:00:00', 'exif'),
    ('j', 'originals/2024/j.jpg', 'image/jpeg', '2024-06-03T10:00:00', 'exif');`);
  bucket.files.set('originals/2024/h.heic', { bytes: new Uint8Array([1]) });
});

const photo = (id) => db.raw.prepare('SELECT r2_key, content_type, original_key FROM photos WHERE id = ?').get(id);

describe('JPEG copies of iPhone photos', () => {
  it('saves the copy, shows it from then on, and keeps the HEIC as the original', async () => {
    expect(await saveJpegCopy(db, bucket, 'h', JPEG)).toEqual({ r2_key: 'originals/2024/h.jpg' });
    expect(photo('h')).toEqual({ r2_key: 'originals/2024/h.jpg', content_type: 'image/jpeg', original_key: 'originals/2024/h.heic' });
    expect(bucket.files.get('originals/2024/h.jpg').type).toBe('image/jpeg');
    expect(bucket.files.has('originals/2024/h.heic')).toBe(true);
  });

  it('takes only the first copy, so nobody can swap a picture later', async () => {
    await saveJpegCopy(db, bucket, 'h', JPEG);
    const again = await saveJpegCopy(db, bucket, 'h', new Uint8Array([0xff, 0xd8, 0xff, 9]));
    expect(again).toEqual({ r2_key: 'originals/2024/h.jpg', already: true });
    expect(bucket.files.get('originals/2024/h.jpg').bytes).toEqual(JPEG);
  });

  it('refuses photos that are not HEIC, files that are not JPEGs, and unknown photos', async () => {
    expect(await saveJpegCopy(db, bucket, 'j', JPEG)).toEqual({ r2_key: 'originals/2024/j.jpg', already: true });
    expect(photo('j').original_key).toBe(null);
    expect((await saveJpegCopy(db, bucket, 'h', new Uint8Array([1, 2, 3]))).status).toBe(400);
    expect((await saveJpegCopy(db, bucket, 'h', new Uint8Array())).status).toBe(400);
    expect((await saveJpegCopy(db, bucket, 'nope', JPEG)).status).toBe(404);
    expect(photo('h').content_type).toBe('image/heic');
  });

  it('can leave out photos added just now, whose Upload page is still making the copies', async () => {
    db.raw.exec("UPDATE photos SET created_at = '2026-12-01T10:00:00Z'; UPDATE photos SET created_at = '2026-12-01T12:00:00Z' WHERE id = 'h'");
    const { total, photos } = await heicPending(db, 50, [], '2026-12-01T11:45:00Z');
    expect([total, photos.map((p) => p.id)]).toEqual([1, ['f']]);
  });

  it('lists HEIC photos still waiting for a copy', async () => {
    expect(await heicPending(db)).toEqual({ total: 2, photos: [
      { id: 'f', r2_key: 'originals/2024/f.HEIF', content_type: 'image/heif' },
      { id: 'h', r2_key: 'originals/2024/h.heic', content_type: 'image/heic' },
    ].sort((a, b) => a.id.localeCompare(b.id)) });
    await saveJpegCopy(db, bucket, 'h', JPEG);
    expect((await heicPending(db)).total).toBe(1);
  });

  it('deleting a photo for good removes both the copy and the original', async () => {
    await saveJpegCopy(db, bucket, 'h', JPEG);
    await moveToTrash(db, { photoIds: ['h'] });
    expect(bucket.files.size).toBeGreaterThan(0); // kept while it's in the Trash
    await purgeTrash(db, bucket, { photoIds: ['h'] });
    expect([...bucket.files.keys()]).toEqual([]);
  });

  it('names the copy next to the original', () => {
    expect(jpegKey('originals/2024/x.heic')).toBe('originals/2024/x.jpg');
    expect(jpegKey('originals/2024/x.jpg')).toBe('originals/2024/x-view.jpg');
    expect(isHeicType('image/heic')).toBe(true);
    expect(isHeicType('image/heif-sequence')).toBe(true);
    expect(isHeicType('image/jpeg')).toBe(false);
  });

  it('spots HEIC files and photo records in the browser', () => {
    expect(isHeic({ content_type: 'image/heic' })).toBe(true);
    expect(isHeic({ content_type: 'image/jpeg' })).toBe(false);
    expect(isHeic({ type: '', name: 'IMG_0001.HEIC' })).toBe(true);
    expect(isHeic({ type: 'image/heif', name: 'x' })).toBe(true);
    expect(isHeic({ type: 'image/jpeg', name: 'x.jpg' })).toBe(false);
  });
});
