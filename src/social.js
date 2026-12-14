// Hearts, comments and "suggest a fix", plus the admin's daily summary of suggestions.
import { cleanTag } from './ingest.js';
import { noteTags } from './read-cache.js';
import { moveToTrash } from './trash.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);
const RECENT_LIMIT = 60;

/** Family-facing routes. Returns null when the path isn't one of these. */
export async function socialRoutes(request, url, env) {
  const path = url.pathname, method = request.method;
  let m;

  if ((m = path.match(/^\/api\/photos\/([\w-]+)\/hearts$/)) && method === 'POST') {
    const { name, on } = await request.json();
    const who = cleanName(name);
    if (!who) return json({ error: 'Please type your name first' }, 400);
    if (!(await photoExists(env, m[1]))) return json({ error: 'Not found' }, 404);
    if (on === false) await env.DB.prepare('DELETE FROM hearts WHERE photo_id = ? AND name = ?').bind(m[1], who).run();
    else await env.DB.prepare('INSERT OR IGNORE INTO hearts (photo_id, name) VALUES (?, ?)').bind(m[1], who).run();
    const { results } = await env.DB.prepare('SELECT name FROM hearts WHERE photo_id = ? ORDER BY created_at').bind(m[1]).all();
    return json({ hearts: results.map((r) => r.name) });
  }

  if ((m = path.match(/^\/api\/photos\/([\w-]+)\/comments$/))) {
    if (method === 'GET') {
      const { results } = await env.DB.prepare('SELECT id, name, body, created_at FROM comments WHERE photo_id = ? ORDER BY created_at, id').bind(m[1]).all();
      return json({ comments: results });
    }
    if (method === 'POST') {
      const { name, body } = await request.json();
      const who = cleanName(name);
      const text = String(body || '').trim().slice(0, 1000);
      if (!who) return json({ error: 'Please type your name first' }, 400);
      if (!text) return json({ error: 'Type a comment first' }, 400);
      if (!(await photoExists(env, m[1]))) return json({ error: 'Not found' }, 404);
      await env.DB.prepare('INSERT INTO comments (photo_id, name, body) VALUES (?, ?, ?)').bind(m[1], who, text).run();
      const { results } = await env.DB.prepare('SELECT id, name, body, created_at FROM comments WHERE photo_id = ? ORDER BY created_at, id').bind(m[1]).all();
      return json({ comments: results });
    }
  }

  // Newest comments across all photos, for the "New comments" page.
  if (path === '/api/comments' && method === 'GET') {
    const since = url.searchParams.get('since');
    if (since && url.searchParams.get('count') === '1') {
      const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE created_at > ?').bind(since).first();
      return json({ count: r.n });
    }
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.name, c.body, c.created_at, c.photo_id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption
       FROM comments c JOIN photos p ON p.id = c.photo_id ORDER BY c.created_at DESC, c.id DESC LIMIT ?`).bind(RECENT_LIMIT).all();
    return json({ comments: results });
  }

  if ((m = path.match(/^\/api\/photos\/([\w-]+)\/suggest$/)) && method === 'POST') {
    const body = await request.json();
    const who = cleanName(body.name);
    if (!who) return json({ error: 'Please type your name first' }, 400);
    if (!(await photoExists(env, m[1]))) return json({ error: 'Not found' }, 404);
    const people = (await env.DB.prepare('SELECT id FROM people').all()).results.map((r) => r.id);
    const changes = cleanChanges(body.changes || {}, new Set(people));
    const note = String(body.note || '').trim().slice(0, 500) || null;
    if (!Object.keys(changes).length && !note) return json({ error: 'Nothing was changed' }, 400);
    await env.DB.prepare('INSERT INTO suggestions (photo_id, name, changes, note) VALUES (?, ?, ?, ?)')
      .bind(m[1], who, JSON.stringify(changes), note).run();
    return json({ ok: true });
  }

  return null;
}

/** Admin routes under /api/admin. Returns null when the path isn't one of these. */
export async function socialAdminRoutes(request, path, env) {
  const method = request.method;
  let m;
  if (path === '/suggestions' && method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT s.id, s.photo_id, s.name, s.changes, s.note, s.created_at,
         p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption,
         (SELECT json_group_array(tag) FROM tags WHERE photo_id = p.id) AS tags,
         (SELECT json_group_array(person_id) FROM photo_people WHERE photo_id = p.id) AS person_ids
       FROM suggestions s JOIN photos p ON p.id = s.photo_id
       WHERE s.status = 'pending' ORDER BY s.created_at`).all();
    const people = (await env.DB.prepare('SELECT id, name FROM people ORDER BY name').all()).results;
    return json({
      people,
      suggestions: results.map((r) => ({ ...r, changes: JSON.parse(r.changes), tags: JSON.parse(r.tags || '[]'), person_ids: JSON.parse(r.person_ids || '[]') })),
    });
  }
  if ((m = path.match(/^\/suggestions\/(\d+)\/(approve|decline)$/)) && method === 'POST') {
    const s = await env.DB.prepare("SELECT photo_id, name, changes FROM suggestions WHERE id = ? AND status = 'pending'").bind(Number(m[1])).first();
    if (!s) return json({ error: 'Already handled' }, 404);
    if (m[2] === 'approve' && JSON.parse(s.changes).remove === true) {
      // Marked approved first: the photo's other suggestions go into the Trash with it.
      await env.DB.prepare("UPDATE suggestions SET status = 'approved', decided_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").bind(Number(m[1])).run();
      await moveToTrash(env.DB, { photoIds: [s.photo_id] }, { deletedBy: s.name });
      return json({ ok: true });
    }
    if (m[2] === 'approve') {
      const people = (await env.DB.prepare('SELECT id FROM people').all()).results.map((r) => r.id);
      const changes = cleanChanges(JSON.parse(s.changes), new Set(people));
      const stmts = changeStatements(env, s.photo_id, changes);
      if (stmts.length) await env.DB.batch(stmts);
      await noteTags(env, changes.addTags);
    }
    await env.DB.prepare("UPDATE suggestions SET status = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
      .bind(m[2] === 'approve' ? 'approved' : 'declined', Number(m[1])).run();
    return json({ ok: true });
  }
  if ((m = path.match(/^\/comments\/(\d+)$/)) && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(Number(m[1])).run();
    return json({ ok: true });
  }
  if (path === '/suggestions/count' && method === 'GET') {
    const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE status = 'pending'").first();
    return json({ count: r.n });
  }
  return null;
}

async function photoExists(env, id) {
  return !!(await env.DB.prepare('SELECT 1 FROM photos WHERE id = ?').bind(id).first());
}

/** Keeps only valid changes. `personIds` is the set of existing people. */
export function cleanChanges(c, personIds) {
  const out = {};
  if (typeof c.caption === 'string') out.caption = c.caption.trim().slice(0, 300);
  if (typeof c.takenAt === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(c.takenAt)) out.takenAt = c.takenAt;
  for (const k of ['addTags', 'removeTags']) {
    const list = [...new Set((Array.isArray(c[k]) ? c[k] : []).map(cleanTag).filter(Boolean))].slice(0, 30);
    if (list.length) out[k] = list;
  }
  for (const k of ['addPeople', 'removePeople']) {
    const list = [...new Set((Array.isArray(c[k]) ? c[k] : []).map(Number).filter((id) => personIds.has(id)))];
    if (list.length) out[k] = list;
  }
  // Someone who isn't in the family list yet: the admin adds them by approving.
  const newPeople = [];
  for (const raw of Array.isArray(c.newPeople) ? c.newPeople : []) {
    const n = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (n && !newPeople.some((x) => x.toLowerCase() === n.toLowerCase()) && newPeople.length < 10) newPeople.push(n);
  }
  if (newPeople.length) out.newPeople = newPeople;
  // "Please remove this photo": approving moves it to the Trash, where the admin can still put it back.
  if (c.remove === true) out.remove = true;
  return out;
}

function changeStatements(env, id, c) {
  const db = env.DB, s = [];
  if ('caption' in c) s.push(db.prepare('UPDATE photos SET caption = ? WHERE id = ?').bind(c.caption || null, id));
  if (c.takenAt) {
    const d = c.takenAt;
    const t = d.length === 10 ? `${d}T12:00:00` : d.length === 16 ? `${d}:00` : d;
    s.push(db.prepare("UPDATE photos SET taken_at = ?, taken_at_source = 'manual' WHERE id = ?").bind(t, id));
  }
  for (const t of c.addTags || []) s.push(db.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) VALUES (?, ?)').bind(id, t));
  for (const t of c.removeTags || []) s.push(db.prepare('DELETE FROM tags WHERE photo_id = ? AND tag = ?').bind(id, t));
  for (const p of c.addPeople || []) s.push(db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(id, p));
  for (const p of c.removePeople || []) s.push(db.prepare('DELETE FROM photo_people WHERE photo_id = ? AND person_id = ?').bind(id, p));
  for (const name of c.newPeople || []) {
    // Adds them to the family list unless someone by that name is already there, then tags them. People added
    // this way are usually friends' kids, so they start with face recognition off (the admin can turn it on).
    s.push(db.prepare('INSERT INTO people (name, no_faces) SELECT ?1, 1 WHERE NOT EXISTS (SELECT 1 FROM people WHERE name = ?1 COLLATE NOCASE)').bind(name));
    s.push(db.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) SELECT ?1, id FROM people WHERE name = ?2 COLLATE NOCASE LIMIT 1').bind(id, name));
  }
  return s;
}

/** Plain-language description of one suggestion, for the summary email. */
export function describeChanges(c, names = {}) {
  const out = [];
  if ('caption' in c) out.push(c.caption ? `caption → “${c.caption}”` : 'remove the caption');
  if (c.takenAt) out.push(`date → ${c.takenAt.slice(0, 10)}`);
  if (c.addTags) out.push(`add tags: ${c.addTags.join(', ')}`);
  if (c.removeTags) out.push(`remove tags: ${c.removeTags.join(', ')}`);
  if (c.addPeople) out.push(`add people: ${c.addPeople.map((id) => names[id] || `#${id}`).join(', ')}`);
  if (c.removePeople) out.push(`remove people: ${c.removePeople.map((id) => names[id] || `#${id}`).join(', ')}`);
  if (c.newPeople) out.push(`new to the family list: ${c.newPeople.join(', ')}`);
  if (c.remove) out.push('remove this photo from the site');
  return out.join('; ');
}

/**
 * Runs once a day. If anyone suggested fixes since the last summary, emails the admin one message.
 * Needs the DIGEST send_email binding and an ADMIN_EMAIL variable (a verified Email Routing destination).
 */
export async function sendDigest(env, { send } = {}) {
  const to = env.ADMIN_EMAIL;
  if (!to || (!send && !env.DIGEST)) { console.log('Daily summary skipped: ADMIN_EMAIL or the DIGEST email binding is not set up'); return { sent: false }; }
  const { results } = await env.DB.prepare("SELECT id, name, changes, note FROM suggestions WHERE status = 'pending' AND emailed = 0 ORDER BY created_at").all();
  if (!results.length) return { sent: false };
  const total = (await env.DB.prepare("SELECT COUNT(*) AS n FROM suggestions WHERE status = 'pending'").first()).n;
  const names = Object.fromEntries((await env.DB.prepare('SELECT id, name FROM people').all()).results.map((p) => [p.id, p.name]));
  const site = env.SITE_URL || 'https://example.com';
  const text = digestText(results.map((r) => ({ ...r, changes: JSON.parse(r.changes) })), total, names, site);
  const from = `digest@${env.MAIL_DOMAIN || new URL(site).hostname}`;
  const subject = `${results.length} new suggested fix${results.length === 1 ? '' : 'es'} for the family photos`;
  const mime = buildMime({ from, to, subject, text });
  if (send) await send(from, to, mime);
  else {
    const { EmailMessage } = await import('cloudflare:email');
    await env.DIGEST.send(new EmailMessage(from, to, mime));
  }
  await env.DB.batch(results.map((r) => env.DB.prepare('UPDATE suggestions SET emailed = 1 WHERE id = ?').bind(r.id)));
  return { sent: true, count: results.length };
}

export function digestText(list, total, names, site) {
  const lines = [`Family members suggested ${list.length} new fix${list.length === 1 ? '' : 'es'}:`, ''];
  for (const s of list) {
    const what = describeChanges(s.changes, names);
    lines.push(`- ${s.name}: ${what || 'a note'}${s.note ? ` (“${s.note}”)` : ''}`);
  }
  lines.push('', total > list.length ? `${total} suggestions are waiting in all.` : '', `Approve or decline them with one tap: ${site}/fixes`);
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

function buildMime({ from, to, subject, text, now = new Date(), id = crypto.randomUUID() }) {
  const enc = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`);
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/.{76}/g, '$&\r\n');
  return [
    `From: Family Photos <${from}>`, `To: ${to}`, `Subject: ${enc(subject)}`, `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}@${from.split('@')[1]}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64', 'Auto-Submitted: auto-generated', '', b64, '',
  ].join('\r\n');
}
