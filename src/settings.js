// Settings for this copy of the site, kept in the database (site_settings, migration 0022) so a new
// family can set up their site from its own Getting started page (/setup) instead of editing files.
//
// Each value comes from, in order: what was saved on /setup, a Worker variable of the same name
// (older sites set SITE_NAME, SITE_URL and ADMIN_NAME that way), then a plain default. The site also
// learns two things by itself: its web address (from the first visit on the family's own domain) and
// its photo email address (from the first email that arrives). The secret that signs login cookies is
// made the first time it's needed, unless SESSION_SECRET is set as a Worker secret.

export const EDITABLE = { site_name: 60, admin_name: 60 };
import { savedHashes, savedLogins } from './passwords.js';

const ENV_NAMES = { site_name: 'SITE_NAME', site_url: 'SITE_URL', admin_name: 'ADMIN_NAME', session_secret: 'SESSION_SECRET' };
const DEFAULTS = { site_name: 'Family Photos', admin_name: 'Admin' };
const CACHE_MS = 30_000;

let cache = null; // { db, at, values }

/** Every saved setting, read at most every 30 seconds per running copy of the Worker. */
export async function loadSettings(db, { fresh = false } = {}) {
  if (!fresh && cache && cache.db === db && Date.now() - cache.at < CACHE_MS) return cache.values;
  let values = {};
  try {
    const { results } = await db.prepare('SELECT key, value FROM site_settings').all();
    values = Object.fromEntries(results.map((r) => [r.key, r.value]));
  } catch (err) {
    // The table arrives with migration 0022; until it's applied the site runs on its variables.
    if (!/no such table/i.test(String(err?.message || err))) throw err;
    return values;
  }
  cache = { db, at: Date.now(), values };
  return values;
}

export async function saveSetting(db, key, value) {
  await db.prepare(`INSERT INTO site_settings (key, value) VALUES (?1, ?2)
    ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(key, String(value)).run();
  cache = null;
}

/** Saves only if nothing is saved yet; returns whatever is saved afterwards. */
async function saveOnce(db, key, value) {
  await db.prepare('INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)').bind(key, String(value)).run();
  cache = null;
  return (await db.prepare('SELECT value FROM site_settings WHERE key = ?').bind(key).first())?.value ?? value;
}

const randomSecret = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes));
};

/**
 * The Worker's env with SITE_NAME, SITE_URL, ADMIN_NAME and SESSION_SECRET filled in from the saved
 * settings, so the rest of the code can keep reading env.SITE_URL and friends.
 */
export async function withSettings(env) {
  if (!env?.DB) return env;
  let saved;
  try { saved = await loadSettings(env.DB); } catch (err) { console.error('Settings unavailable', err); return env; }
  const out = { ...env };
  for (const [key, name] of Object.entries(ENV_NAMES)) {
    // A SITE_URL variable beats the learned address; everything else saved on /setup beats its variable.
    const v = (key === 'site_url' ? env[name] || saved[key] : saved[key] || env[name]) || DEFAULTS[key];
    if (v) out[name] = v;
  }
  // Passwords changed on the admin page (src/passwords.js), and the salts that sign each role's cookies.
  out.PASSWORD_HASHES = await savedHashes(saved, env);
  out.SESSION_STAMPS = Object.fromEntries(Object.entries(out.PASSWORD_HASHES).map(([r, h]) => [r, h.split(':')[0]]));
  // The admin's extra named logins (Admin › Passwords › More logins), each with its own password.
  out.LOGINS = savedLogins(saved);
  if (saved.login_salt) out.LOGIN_SALT = saved.login_salt;
  // Emails the site sends come from its photo email domain once it has seen one.
  const mailDomain = String(saved.photo_address || '').split('@')[1];
  if (!out.MAIL_DOMAIN && mailDomain) out.MAIL_DOMAIN = mailDomain;
  if (!out.SITE_URL && mailDomain) out.SITE_URL = `https://${mailDomain}`;
  if (!out.SESSION_SECRET) {
    try { out.SESSION_SECRET = await saveOnce(env.DB, 'session_secret', randomSecret()); } catch { /* no table yet */ }
  }
  return out;
}

const isOwnDomain = (host) => host && !/(^|\.)workers\.dev$/i.test(host) && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);

/**
 * Remembers the site's address the first time it's visited on its own domain (and moves on from a
 * workers.dev address once a real domain is used), so emails sent on a schedule can link back to it.
 * A SITE_URL variable, if set, always wins.
 */
export async function learnSiteUrl(rawEnv, url) {
  if (rawEnv.SITE_URL || !rawEnv.DB || url.protocol !== 'https:') return;
  const saved = await loadSettings(rawEnv.DB).catch(() => null);
  if (!saved || saved.site_url === url.origin) return;
  const current = saved.site_url;
  if (!current || (!isOwnDomain(new URL(current).host) && isOwnDomain(url.host))) {
    await saveSetting(rawEnv.DB, 'site_url', url.origin);
  }
}

/** Remembers the photo email address from the first email that arrives, and who sent mail that was turned away. */
export async function noteEmail(db, { to, from, allowed }) {
  try {
    const saved = await loadSettings(db);
    const address = String(to || '').trim().toLowerCase();
    if (address && saved.photo_address !== address) await saveSetting(db, 'photo_address', address);
    if (!allowed && from) await saveSetting(db, 'last_turned_away', JSON.stringify({ from, at: new Date().toISOString() }));
  } catch (err) {
    console.error('Could not note email', err);
  }
}

export const isOwnDomainHost = isOwnDomain;
