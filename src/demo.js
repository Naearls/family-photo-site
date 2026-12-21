// The demo site: a made-up family (src/demo-seed.js) with stock photos, for showing people what
// the site can do. Logging in with the tester password (DEMO_PASSWORD) opens it.
//
// Kept apart from the family's photos by giving demo logins a different database and storage
// bucket: every request from a demo login runs with `demoEnv(env)`, in which env.DB is the demo
// database (DEMO_DB) and env.PHOTOS the demo bucket (DEMO_PHOTOS). The family's database, bucket,
// passwords, email sending and Dropbox backup are simply not in it, so no page or API, whatever it
// does, can read or change the family's photos from a demo login. Demo visitors get every tool,
// including the admin ones, inside the demo.
//
// The demo starts over every night (and whenever someone presses "Start the demo over"): its
// database is emptied and rebuilt from the migrations (src/demo-schema.js), and anything uploaded
// is deleted. The stock photos are downloaded from Pexels into the demo bucket the first time and
// kept after that.
import { hasPassword } from './passwords.js';
import { SCHEMA_SQL } from './demo-schema.js';
import { PEOPLE, SENDERS, SOCIAL, QUOTES, DEMO_SITE_NAME, demoPhotos, pexelsUrls } from './demo-seed.js';
import { tileKey } from './tiles.js';

// Hourly cron (src/backup.js HOURLY_CRON) at this UTC hour starts the demo over: 3 AM Eastern in winter.
export const DEMO_RESET_HOUR_UTC = 8;
// The demo bucket holds this file so the demo can tell its bucket apart from the family's.
export const MARKER_KEY = 'DEMO-BUCKET-ONLY.txt';
// Stock photos downloaded per setup step (two files each), under the Workers limit of 50 fetches.
const DOWNLOADS_PER_STEP = 8;
const FAMILY_TABLE_HINTS = ['d1_migrations'];

/** True when the demo is set up: a tester password plus its own database and bucket. */
export const demoAvailable = (env) => !!(env && hasPassword(env, 'demo') && env.DEMO_DB && env.DEMO_PHOTOS);

/**
 * What the site runs with for a demo login. Built from a short list of what the demo needs,
 * so anything not named here (the family's DB and PHOTOS, passwords, email and backup settings)
 * isn't there at all.
 */
export function demoEnv(env) {
  return {
    DEMO: true,
    DB: env.DEMO_DB,
    PHOTOS: env.DEMO_PHOTOS,
    ASSETS: env.ASSETS,
    SESSION_SECRET: env.SESSION_SECRET,
    SESSION_STAMPS: env.SESSION_STAMPS, // salts only, so a changed demo password signs testers out
    SITE_NAME: `${DEMO_SITE_NAME} (demo)`,
    SITE_URL: env.SITE_URL,
    ADMIN_NAME: 'Megan',
    SHARE_TOKEN_PREFIX: 'demo.',
    // "Get your own" in the demo banner: the public copy other families set up from (SETUP.md).
    GET_YOUR_OWN_URL: /^[\w.-]+\/[\w.-]+$/.test(env.TEMPLATE_REPO || '') ? `https://github.com/${env.TEMPLATE_REPO}#set-it-up` : null,
  };
}

// Which tables the demo was built with. When a new migration changes them, the demo starts over
// on the next visit instead of waiting for the nightly reset (its old tables would break pages).
export const SCHEMA_STAMP = (() => {
  let h = 5381;
  for (let i = 0; i < SCHEMA_SQL.length; i++) h = ((h * 33) ^ SCHEMA_SQL.charCodeAt(i)) >>> 0;
  return h.toString(36);
})();

const q = (v) => (v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

/**
 * Refuses to touch a database or bucket that might be the family's: the demo database must be
 * empty or already marked as the demo's, and the bucket likewise.
 */
export async function checkDemoStores(db, bucket) {
  if (!db || !bucket) throw new Error('The demo database or bucket isn’t set up.');
  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()).results.map((r) => r.name);
  if (tables.length && (!tables.includes('demo_meta') || tables.some((t) => FAMILY_TABLE_HINTS.includes(t)))) {
    throw new Error('DEMO_DB isn’t the demo’s own database (it has tables but no demo marker). Nothing was changed.');
  }
  if (!(await bucket.head(MARKER_KEY))) {
    const listed = await bucket.list({ limit: 1 });
    if (listed.objects.length) throw new Error('DEMO_PHOTOS isn’t the demo’s own bucket (it has files but no demo marker). Nothing was changed.');
    await bucket.put(MARKER_KEY, 'This bucket belongs to the demo site. Everything in it may be deleted when the demo starts over.\n');
  }
}

/** Empties the demo database and bucket (stock photos kept) and builds the tables again. */
export async function resetDemo(db, bucket, now = Date.now()) {
  await checkDemoStores(db, bucket);
  // Newest first, so tables that point at others (tags -> photos) go before the ones they point at.
  const objects = (await db.prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'view', 'trigger') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid DESC").all()).results;
  const order = { trigger: 0, view: 1, table: 2 };
  const drops = objects.sort((a, b) => order[a.type] - order[b.type])
    .map((o) => db.prepare(`DROP ${o.type.toUpperCase()} IF EXISTS "${o.name.replace(/"/g, '""')}"`));
  if (drops.length) await db.batch([db.prepare('PRAGMA defer_foreign_keys = on'), ...drops]);

  await db.exec(SCHEMA_SQL + [
    'CREATE TABLE demo_meta (k TEXT PRIMARY KEY, v TEXT);',
    'CREATE TABLE demo_seeded (pexels_id TEXT PRIMARY KEY, ok INTEGER NOT NULL);',
    `INSERT INTO demo_meta (k, v) VALUES ('reset_at', ${q(new Date(now).toISOString())}), ('schema', ${q(SCHEMA_STAMP)});`,
    `INSERT INTO people (name, birthday, pet) VALUES ${PEOPLE.map((p) => `(${q(p.name)}, ${q(p.birthday)}, ${p.pet ? 1 : 0})`).join(', ')};`,
    `INSERT INTO senders (email, name) VALUES ${SENDERS.map((s) => `(${q(s.email)}, ${q(s.name)})`).join(', ')};`,
    ...quotesSql(),
  ].join('\n'));

  // Anything uploaded during the demo goes; the stock photos stay so they needn't be downloaded again.
  const keep = new Set([MARKER_KEY, ...demoPhotos().flatMap((p) => [p.r2_key, p.thumb_key, tileKey(p.thumb_key)])]);
  let cursor;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    const gone = page.objects.map((o) => o.key).filter((k) => !keep.has(k));
    if (gone.length) await bucket.delete(gone);
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  return { ok: true };
}

/** The made-up family's quotes and stories (src/quotes.js), numbered in order so their people can follow. */
// D1's exec() runs one statement per line, so a line break in the words is written as char(10).
function quotesSql() {
  const text = (v) => q(v).replace(/\n/g, "' || char(10) || '");
  // Attached photos show once the stock photos are in (the list only shows what's on the site).
  return QUOTES.flatMap(([kind, names, saidOn, precision, body, note, by, items = []], i) => [
    `INSERT INTO quotes (id, kind, body, note, said_on, precision, added_by) VALUES (${i + 1}, ${[kind, body, note, saidOn, precision, by].map(text).join(', ')});`,
    `INSERT INTO quote_people (quote_id, person_id) SELECT ${i + 1}, id FROM people WHERE name IN (${names.map(q).join(', ')});`,
    ...items.map((pid, n) => `INSERT INTO quote_items (quote_id, photo_id, position) VALUES (${i + 1}, ${q(`demo-${pid}`)}, ${n});`),
  ]);
}

/** The SQL that adds one stock photo, its tags and who is in it. */
function photoSql(p) {
  return [
    `INSERT OR IGNORE INTO photos (id, r2_key, thumb_key, content_type, taken_at, taken_at_source, lat, lon, place_label, place_names, place_at, caption, sender, faces_processed, batch_id, created_at)
      VALUES (${[p.id, p.r2_key, p.thumb_key, 'image/jpeg', p.taken_at, 'exif', p.lat, p.lon, p.place_label, p.place_names, `${p.taken_at}Z`, p.caption, p.sender, 1, p.batch_id, `${p.taken_at}Z`].map(q).join(', ')});`,
    `INSERT OR IGNORE INTO tags (photo_id, tag) VALUES ${p.tags.map((t) => `(${q(p.id)}, ${q(t)})`).join(', ')};`,
    ...(p.people.length ? [`INSERT OR IGNORE INTO photo_people (photo_id, person_id) SELECT ${q(p.id)}, id FROM people WHERE name IN (${p.people.map(q).join(', ')});`] : []),
    `INSERT OR REPLACE INTO demo_seeded (pexels_id, ok) VALUES (${q(p.pexelsId)}, 1);`,
  ].map((s) => s.replace(/\s+/g, ' ')).join('\n');
}

/** Hearts and comments, added once every photo is in. */
function socialSql(ids) {
  const lines = [];
  for (const s of SOCIAL) {
    const id = `demo-${s.photo}`;
    if (!ids.has(id)) continue;
    for (const name of s.hearts) lines.push(`INSERT OR IGNORE INTO hearts (photo_id, name) VALUES (${q(id)}, ${q(name)});`);
    s.comments.forEach(([name, body], i) => {
      lines.push(`INSERT INTO comments (photo_id, name, body, created_at) SELECT ${q(id)}, ${q(name)}, ${q(body)}, strftime('%Y-%m-%dT%H:%M:%SZ', taken_at, '+${2 + i * 3} hours') FROM photos WHERE id = ${q(id)};`);
    });
  }
  return lines.join('\n');
}

async function fetchJpeg(url, fetchFn) {
  const res = await fetchFn(url, { headers: { 'User-Agent': 'FamilyPhotosDemo/1.0', Accept: 'image/jpeg' } });
  if (!res.ok) throw new Error(`${res.status}`);
  const type = res.headers.get('Content-Type') || '';
  if (!type.startsWith('image/')) throw new Error(`not an image (${type})`);
  return res.arrayBuffer();
}

/** How far the demo is: { ready, done, total, failed, needsReset }. */
export async function demoStatus(db) {
  const meta = await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'demo_meta'").first();
  const total = demoPhotos().length;
  if (!meta) return { ready: false, needsReset: true, done: 0, total, failed: 0 };
  const stamp = await db.prepare("SELECT v FROM demo_meta WHERE k = 'schema'").first();
  if (stamp?.v !== SCHEMA_STAMP) return { ready: false, needsReset: true, done: 0, total, failed: 0 };
  const r = await db.prepare('SELECT COUNT(*) AS done, SUM(ok = 0) AS failed FROM demo_seeded').first();
  const ready = !!(await db.prepare("SELECT v FROM demo_meta WHERE k = 'ready'").first());
  return { ready, needsReset: false, done: r.done, total, failed: r.failed || 0 };
}

/**
 * One step of filling the demo: adds every stock photo already in the bucket, and downloads
 * a few more from Pexels. Call again until it says ready.
 */
export async function demoStep(db, bucket, { fetchFn = fetch, downloads = DOWNLOADS_PER_STEP } = {}) {
  let status = await demoStatus(db);
  if (status.needsReset) { await resetDemo(db, bucket); status = await demoStatus(db); }
  if (status.ready) return status;
  await checkDemoStores(db, bucket);

  const seeded = new Set((await db.prepare('SELECT pexels_id FROM demo_seeded').all()).results.map((r) => r.pexels_id));
  const todo = demoPhotos().filter((p) => !seeded.has(p.pexelsId));
  const stored = new Set();
  let cursor;
  do {
    const page = await bucket.list({ prefix: 'originals/', cursor, limit: 1000 });
    page.objects.forEach((o) => stored.add(o.key));
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);

  const sql = [];
  let fetched = 0;
  for (const p of todo) {
    if (stored.has(p.r2_key)) { sql.push(photoSql(p)); continue; }
    if (fetched >= downloads) continue;
    fetched++;
    try {
      const urls = pexelsUrls(p.pexelsId);
      const [full, small] = await Promise.all([fetchJpeg(urls.full, fetchFn), fetchJpeg(urls.thumb, fetchFn)]);
      await bucket.put(p.thumb_key, small, { httpMetadata: { contentType: 'image/jpeg' } });
      await bucket.put(p.r2_key, full, { httpMetadata: { contentType: 'image/jpeg' } });
      sql.push(photoSql(p));
    } catch (err) {
      console.error(`Demo photo ${p.pexelsId} could not be downloaded: ${err.message}`);
      sql.push(`INSERT OR REPLACE INTO demo_seeded (pexels_id, ok) VALUES (${q(p.pexelsId)}, 0);`);
    }
  }
  if (sql.length) await db.exec(sql.join('\n'));

  status = await demoStatus(db);
  if (status.done >= status.total) {
    const ids = new Set((await db.prepare("SELECT id FROM photos WHERE id LIKE 'demo-%'").all()).results.map((r) => r.id));
    const social = socialSql(ids);
    await db.exec([social, "INSERT OR REPLACE INTO demo_meta (k, v) VALUES ('ready', '1');"].filter(Boolean).join('\n'));
    status = await demoStatus(db);
  }
  return status;
}

/** Starts the demo over and fills it as far as the photos already downloaded allow (nightly). */
export async function nightlyDemoReset(env) {
  if (!demoAvailable(env)) return null;
  await resetDemo(env.DEMO_DB, env.DEMO_PHOTOS);
  // Stock photos are normally all in the bucket by now, so one step adds them all.
  let s = await demoStep(env.DEMO_DB, env.DEMO_PHOTOS);
  for (let i = 0; i < 3 && !s.ready; i++) s = await demoStep(env.DEMO_DB, env.DEMO_PHOTOS);
  return s;
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** /api/demo/* for demo logins (env is the demo's, from demoEnv). */
export async function demoRoutes(request, url, env) {
  if (!env.DEMO) return json({ error: 'Not found' }, 404);
  const path = url.pathname;
  try {
    if (path === '/api/demo/status' && request.method === 'GET') return json({ ...(await demoStatus(env.DB)), getYourOwnUrl: env.GET_YOUR_OWN_URL || null });
    if (path === '/api/demo/step' && request.method === 'POST') return json(await demoStep(env.DB, env.PHOTOS));
    if (path === '/api/demo/reset' && request.method === 'POST') {
      await resetDemo(env.DB, env.PHOTOS);
      return json(await demoStatus(env.DB));
    }
  } catch (err) {
    console.error('Demo setup failed', err);
    return json({ error: err.message }, 500);
  }
  return json({ error: 'Not found' }, 404);
}

/** Small script added to every page of the demo: a banner, and the setup progress the first time. */
export const DEMO_PAGE_SCRIPT = '<script type="module" src="/demo-banner.js"></script>';
