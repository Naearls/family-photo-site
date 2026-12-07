// Voice stories: anyone signed in records the story behind a photo ("This was Grandpa's first boat…").
// The audio is stored in R2 at stories/<photo id>/<uuid>.<ext>; the list is in photo_stories.
// Whoever recorded a story can take it back for a little while (same window as deleting Undo);
// after that only the admin can delete it.
import { FAMILY_UNDO_MINUTES } from './family-access.js';

export const MAX_STORY_BYTES = 30 * 1024 * 1024; // ~an hour of phone audio; recordings stop at 10 minutes anyway
export const MAX_STORY_SECONDS = 10 * 60;
const TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);

/** "audio/webm;codecs=opus" → { type: 'audio/webm', ext: 'webm' }, or null for anything that isn't audio we know. */
export function audioType(header) {
  const type = String(header || '').split(';')[0].trim().toLowerCase();
  return TYPES[type] ? { type, ext: TYPES[type] } : null;
}

async function list(env, photoId) {
  const { results } = await env.DB.prepare('SELECT id, name, r2_key, content_type, seconds, created_at FROM photo_stories WHERE photo_id = ? ORDER BY created_at, id').bind(photoId).all();
  return results;
}

/** Routes under /api/photos/<id>/stories. Returns null when the path isn't one of these. */
export async function storyRoutes(request, url, env, role) {
  const m = url.pathname.match(/^\/api\/photos\/([\w-]+)\/stories(?:\/(\d+))?$/);
  if (!m) return null;
  const [, photoId, storyId] = m;
  const method = request.method;

  if (!storyId && method === 'GET') return json({ stories: await list(env, photoId) });

  if (!storyId && method === 'POST') {
    const who = cleanName(decodeURIComponent(request.headers.get('X-Story-Name') || ''));
    if (!who) return json({ error: 'Please type your name first' }, 400);
    const t = audioType(request.headers.get('Content-Type'));
    if (!t) return json({ error: 'That isn’t a recording the site can keep' }, 400);
    if (Number(request.headers.get('Content-Length') || 0) > MAX_STORY_BYTES) return json({ error: 'That recording is too long' }, 413);
    if (!(await env.DB.prepare('SELECT 1 FROM photos WHERE id = ?').bind(photoId).first())) return json({ error: 'Not found' }, 404);
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: 'The recording was empty' }, 400);
    if (bytes.byteLength > MAX_STORY_BYTES) return json({ error: 'That recording is too long' }, 413);
    const secs = Number(request.headers.get('X-Story-Seconds'));
    const key = `stories/${photoId}/${crypto.randomUUID()}.${t.ext}`;
    await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: t.type } });
    await env.DB.prepare('INSERT INTO photo_stories (photo_id, name, r2_key, content_type, seconds) VALUES (?, ?, ?, ?, ?)')
      .bind(photoId, who, key, t.type, Number.isFinite(secs) && secs > 0 ? Math.min(secs, MAX_STORY_SECONDS * 2) : null).run();
    return json({ stories: await list(env, photoId) });
  }

  if (storyId && method === 'DELETE') {
    const s = await env.DB.prepare('SELECT id, r2_key, name, created_at FROM photo_stories WHERE id = ? AND photo_id = ?').bind(Number(storyId), photoId).first();
    if (!s) return json({ error: 'Not found' }, 404);
    if (role !== 'admin') {
      const who = cleanName(url.searchParams.get('name'));
      const fresh = Date.now() - Date.parse(s.created_at) < FAMILY_UNDO_MINUTES * 60000;
      if (!fresh || who !== s.name) return json({ error: 'Only the admin can delete a story now' }, 403);
    }
    await env.DB.prepare('DELETE FROM photo_stories WHERE id = ?').bind(s.id).run();
    // The Dropbox copy (if made) stays, like photos.
    await env.PHOTOS.delete(s.r2_key);
    return json({ stories: await list(env, photoId) });
  }
  return json({ error: 'Not found' }, 404);
}
