// The Getting started page (/setup, admin only): a checklist that ticks itself off as a new family
// sets up their copy of the site. Each step is checked from what the site can see for itself, so
// nobody has to remember what they've done. See SETUP.md for the whole walk-through.
import { loadSettings, saveSetting, EDITABLE, isOwnDomainHost } from './settings.js';
import { cachedRead } from './read-cache.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const count = async (db, sql) => (await db.prepare(sql).first().catch(() => null))?.n || 0;

/** What's done and what isn't. `url` is the address the admin has open now. */
export async function setupStatus(env, url) {
  const db = env.DB;
  const saved = await loadSettings(db, { fresh: true });
  const siteUrl = env.SITE_URL || '';
  const siteHost = siteUrl ? new URL(siteUrl).host : '';
  const senders = await count(db, 'SELECT COUNT(*) AS n FROM senders');
  let turnedAway = null;
  try {
    const t = JSON.parse(saved.last_turned_away || 'null');
    // Only worth showing while that address still isn't allowed in.
    if (t?.from && !(await db.prepare('SELECT 1 FROM senders WHERE email = ?').bind(t.from).first())) turnedAway = t;
  } catch { /* ignore */ }
  // Counting the photos reads every one, and the Admin page asks each time it opens: counted once, kept 10 minutes.
  // Whether there are any is checked fresh, so a new site's first photo ticks its step off at once.
  const countPhotos = () => count(db, 'SELECT COUNT(*) AS n FROM photos');
  const anyPhotos = !!(await db.prepare('SELECT 1 FROM photos LIMIT 1').first().catch(() => null));
  let photoCount = anyPhotos ? await cachedRead(env, 'photo-count', 600, countPhotos) : 0;
  if (anyPhotos && !photoCount) photoCount = await countPhotos();
  const peopleCount = await count(db, 'SELECT COUNT(*) AS n FROM people');
  const backup = await db.prepare("SELECT value FROM backup_settings WHERE key = 'refresh_token'").first().catch(() => null);

  const steps = {
    names: { done: !!(saved.site_name && saved.admin_name), siteName: env.SITE_NAME, adminName: env.ADMIN_NAME },
    domain: { done: isOwnDomainHost(siteHost) || isOwnDomainHost(url.host), siteUrl, currentHost: url.host },
    email: { done: !!saved.photo_address, address: saved.photo_address || null, mailDomain: env.MAIL_DOMAIN || null },
    senders: { done: senders > 0, count: senders, turnedAway },
    people: {
      done: peopleCount > 0,
      count: peopleCount,
      withFaces: await count(db, "SELECT COUNT(*) AS n FROM people WHERE descriptors <> '[]'"),
    },
    photos: { done: photoCount > 0, count: photoCount },
    // Nice to have; the site works without them.
    adminEmail: { done: !!env.ADMIN_EMAIL, optional: true },
    weekly: { done: (await count(db, 'SELECT COUNT(*) AS n FROM weekly_subscribers')) > 0, optional: true },
    backup: { done: !!backup?.value, optional: true },
  };
  const required = Object.values(steps).filter((s) => !s.optional);
  return { steps, done: required.filter((s) => s.done).length, total: required.length };
}

export async function setupRoutes(request, url, env) {
  if (request.method === 'GET') return json(await setupStatus(env, url));
  if (request.method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    for (const [key, max] of Object.entries(EDITABLE)) {
      if (!(key in body)) continue;
      const value = String(body[key] ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
      if (!value) return json({ error: key === 'site_name' ? 'Give the site a name' : 'Type your name' }, 400);
      await saveSetting(env.DB, key, value);
    }
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}
