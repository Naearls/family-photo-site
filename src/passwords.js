// Changing the family, admin and demo passwords from the admin page, instead of the Cloudflare
// dashboard. A password saved here is kept as a salted PBKDF2 hash in site_settings and replaces
// the Worker secret of the same name (FAMILY_PASSWORD, ADMIN_PASSWORD, DEMO_PASSWORD), which then
// only matters until the first change. Changing a password signs out everyone using the old one
// (src/auth.js signs each role's cookies with that role's current salt), and nobody else.
import { saveSetting } from './settings.js';
import { safeEqual } from './auth.js';

export const PASSWORD_ROLES = ['family', 'admin', 'demo'];
const ENV_NAME = { family: 'FAMILY_PASSWORD', admin: 'ADMIN_PASSWORD', demo: 'DEMO_PASSWORD' };
const ITERATIONS = 100_000; // the most Workers allow
const MIN_LENGTH = 6;
const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ITERATIONS }, key, 256));
}

/** "salt:hash" for a new password. */
export async function hashPassword(password) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  return `${salt}:${await pbkdf2(password, salt)}`;
}

export async function checkHash(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const got = await pbkdf2(password, salt);
  let diff = got.length ^ hash.length;
  for (let i = 0; i < Math.max(got.length, hash.length); i++) diff |= (got.charCodeAt(i) || 0) ^ (hash.charCodeAt(i) || 0);
  return diff === 0;
}

/** A short fingerprint of a Worker secret, so the site can tell when it was changed in Cloudflare. */
async function fingerprint(value) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(`fp-password:${value ?? ''}`));
  return b64(d).slice(0, 16);
}

/**
 * Saved password hashes by role, for withSettings() to put on env as PASSWORD_HASHES. A saved one
 * stands only while the role's Worker secret is the same as when it was saved: setting the secret
 * again in Cloudflare (say, after forgetting the admin password) makes the secret the password again.
 */
export async function savedHashes(saved, env) {
  const out = {};
  for (const r of PASSWORD_ROLES) {
    const v = saved[`${r}_password`];
    if (!v) continue;
    const [salt, hash, fp] = v.split(':');
    if (fp !== undefined && fp !== (await fingerprint(env[ENV_NAME[r]]))) continue;
    out[r] = `${salt}:${hash}`;
  }
  return out;
}

/** Where each password comes from now: 'site', 'cloudflare', or null when there isn't one. */
export function passwordSources(env) {
  const hashes = env.PASSWORD_HASHES || {};
  return Object.fromEntries(PASSWORD_ROLES.map((r) => [r, hashes[r] ? (isOff(hashes[r]) ? null : 'site') : env[ENV_NAME[r]] ? 'cloudflare' : null]));
}

const OFF = 'off:off'; // a saved "no password": never matches, and hides the role's Worker secret
const isOff = (h) => h === OFF;
export const hasPassword = (env, role) => (env.PASSWORD_HASHES?.[role] ? !isOff(env.PASSWORD_HASHES[role]) : !!env[ENV_NAME[role]]);

/** 'admin', 'family', 'demo' or null. A password saved on the site replaces that role's secret. */
export async function roleForPassword(env, password) {
  if (!password) return null;
  const hashes = env.PASSWORD_HASHES || {};
  for (const role of ['admin', 'family', 'demo']) {
    if (hashes[role]) { if (await checkHash(password, hashes[role])) return role; }
    else if (env[ENV_NAME[role]] && safeEqual(password, env[ENV_NAME[role]])) return role;
  }
  return null;
}

/** GET/PUT/DELETE /api/admin/passwords (admin only, never in the demo). */
export async function passwordRoutes(request, env) {
  if (request.method === 'GET') return json({ sources: passwordSources(env) });
  const body = await request.json().catch(() => ({}));
  const role = PASSWORD_ROLES.includes(body.role) ? body.role : null;
  if (!role) return json({ error: 'Which password?' }, 400);

  if (request.method === 'DELETE') {
    // Only the demo can be switched off; the family and admin always need a password.
    if (role !== 'demo') return json({ error: 'That password can be changed but not removed' }, 400);
    await saveSetting(env.DB, 'demo_password', `${OFF}:${await fingerprint(env.DEMO_PASSWORD)}`);
    return json({ ok: true });
  }
  if (request.method !== 'PUT') return json({ error: 'Not found' }, 404);

  const password = String(body.password ?? '');
  if (password.trim().length < MIN_LENGTH) return json({ error: `Use at least ${MIN_LENGTH} characters` }, 400);
  if (password !== password.trim()) return json({ error: 'Take the spaces off the start and end' }, 400);
  const other = await roleForPassword(env, password);
  if (other && other !== role) return json({ error: `That’s already the ${other} password. Pick a different one.` }, 400);
  await saveSetting(env.DB, `${role}_password`, `${await hashPassword(password)}:${await fingerprint(env[ENV_NAME[role]])}`);
  return json({ ok: true });
}
