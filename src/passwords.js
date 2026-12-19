// The demo password can be changed from the admin page; the main family and admin passwords only in
// Cloudflare (older copies could change them here too, and a password saved that way keeps working
// until its Worker secret is set again). A password saved here is kept as a salted PBKDF2 hash in site_settings and replaces
// the Worker secret of the same name (FAMILY_PASSWORD, ADMIN_PASSWORD, DEMO_PASSWORD), which then
// only matters until the first change. Changing a password signs out everyone using the old one
// (src/auth.js signs each role's cookies with that role's current salt), and nobody else.
import { saveSetting } from './settings.js';
import { safeEqual } from './auth.js';

export const PASSWORD_ROLES = ['family', 'admin', 'demo'];
export const MAIN_ROLES = ['family', 'admin']; // changed in Cloudflare only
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
  // The main family and admin passwords are changed only in Cloudflare (FAMILY_PASSWORD, ADMIN_PASSWORD),
  // so no admin login can lock the others out. Admins manage the extra named logins below instead.
  if (MAIN_ROLES.includes(role)) return json({ error: `The main ${role} password can only be changed in Cloudflare.` }, 403);

  const password = String(body.password ?? '');
  if (password.trim().length < MIN_LENGTH) return json({ error: `Use at least ${MIN_LENGTH} characters` }, 400);
  if (password !== password.trim()) return json({ error: 'Take the spaces off the start and end' }, 400);
  const taken = await passwordTaken(env, password, { role });
  if (taken) return json({ error: taken }, 400);
  await saveSetting(env.DB, `${role}_password`, `${await hashPassword(password)}:${await fingerprint(env[ENV_NAME[role]])}`);
  return json({ ok: true });
}

// ---- More logins (Admin › Passwords › More logins) ----
// Besides the one family password and the one admin password, an admin can add named logins, each
// with its own password and level: "family" (everything but the admin pages, like the family password)
// or "admin". So a second parent can have their own admin login, and grandparents or cousins can get
// a family password of their own that can be changed or removed without bothering anyone else.
//
// They're kept as one JSON list in site_settings ('logins'), so they arrive with the settings every
// request already loads (no extra database reads). Each password is a PBKDF2 hash with one salt for the
// whole site ('login_salt'), so logging in takes one hash however many logins there are; each login
// also has its own random stamp that signs its cookies, so a new password or removing the login signs
// out only that login. Changing the level takes effect on the next page load, without signing out.
export const LOGINS_KEY = 'logins';
const LOGIN_SALT_KEY = 'login_salt';
export const LOGIN_ROLES = ['family', 'admin'];
const MAX_LOGINS = 100;
const NAME_MAX = 40;

/** The saved list, for withSettings() to put on env as LOGINS. */
export function savedLogins(saved) {
  try {
    const list = JSON.parse(saved[LOGINS_KEY] || '[]');
    return Array.isArray(list) ? list.filter((l) => l && Number.isInteger(l.id) && LOGIN_ROLES.includes(l.role) && l.hash && l.stamp) : [];
  } catch { return []; }
}

const newStamp = () => b64(crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, '');

async function loginSalt(env) {
  if (env.LOGIN_SALT) return env.LOGIN_SALT;
  const fresh = b64(crypto.getRandomValues(new Uint8Array(16)));
  await env.DB.prepare('INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)').bind(LOGIN_SALT_KEY, fresh).run();
  return (await env.DB.prepare('SELECT value FROM site_settings WHERE key = ?').bind(LOGIN_SALT_KEY).first())?.value ?? fresh;
}

/** The named login this password opens, or null. */
export async function loginForPassword(env, password) {
  const logins = env.LOGINS || [];
  if (!password || !logins.length || !env.LOGIN_SALT) return null;
  const hash = await pbkdf2(password, env.LOGIN_SALT);
  return logins.find((l) => safeEqual(l.hash, hash)) || null;
}

/** Who a password signs in as: { role, login } (login is null for the main passwords), or null. */
export async function whoForPassword(env, password) {
  const role = await roleForPassword(env, password);
  if (role) return { role, login: null };
  const login = await loginForPassword(env, password);
  return login ? { role: login.role, login } : null;
}

/** Why this password can't be used for a new or changed one, or null when it's free. */
async function passwordTaken(env, password, { role = null, loginId = null } = {}) {
  const main = await roleForPassword(env, password);
  if (main && !(role && main === role)) return `That’s already the ${main} password. Pick a different one.`;
  const login = await loginForPassword(env, password);
  if (login && login.id !== loginId) return `That’s already ${login.name}’s password. Pick a different one.`;
  return null;
}

function checkNewPassword(password) {
  if (password.trim().length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters`;
  if (password !== password.trim()) return 'Take the spaces off the start and end';
  return null;
}

const publicLogin = (l) => ({ id: l.id, name: l.name, role: l.role, created: l.created || null, changed: l.changed || null });

/** GET/POST /api/admin/logins, PATCH/DELETE /api/admin/logins/:id (admin only, never in the demo). */
export async function loginRoutes(request, env, path) {
  const logins = [...(env.LOGINS || [])];
  const save = async (list) => { await saveSetting(env.DB, LOGINS_KEY, JSON.stringify(list)); env.LOGINS = list; };
  if (path === '/api/admin/logins' && request.method === 'GET') return json({ logins: logins.map(publicLogin) });

  const body = await request.json().catch(() => ({}));
  const name = body.name === undefined ? undefined : String(body.name).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (body.role !== undefined && !LOGIN_ROLES.includes(body.role)) return json({ error: 'Pick Family or Admin' }, 400);
  if (name !== undefined && !name) return json({ error: 'Give the login a name, like Grandma and Grandpa' }, 400);
  const sameName = (n, id) => logins.find((l) => l.id !== id && l.name.toLowerCase() === n.toLowerCase());
  const now = new Date().toISOString();

  if (path === '/api/admin/logins' && request.method === 'POST') {
    if (name === undefined) return json({ error: 'Give the login a name, like Grandma and Grandpa' }, 400);
    if (logins.length >= MAX_LOGINS) return json({ error: `That’s the most logins the site keeps (${MAX_LOGINS}). Remove one first.` }, 400);
    if (sameName(name)) return json({ error: `There’s already a login called ${name}` }, 400);
    const password = String(body.password ?? '');
    const bad = checkNewPassword(password) || (await passwordTaken(env, password));
    if (bad) return json({ error: bad }, 400);
    env.LOGIN_SALT = await loginSalt(env);
    const login = { id: logins.reduce((m, l) => Math.max(m, l.id), 0) + 1, name, role: body.role || 'family',
      hash: await pbkdf2(password, env.LOGIN_SALT), stamp: newStamp(), created: now };
    await save([...logins, login]);
    return json({ login: publicLogin(login) });
  }

  const m = path.match(/^\/api\/admin\/logins\/(\d+)$/);
  const i = m ? logins.findIndex((l) => l.id === Number(m[1])) : -1;
  if (!m) return json({ error: 'Not found' }, 404);
  if (i < 0) return json({ error: 'That login was already removed' }, 404);
  if (request.method === 'DELETE') {
    await save(logins.filter((_, j) => j !== i));
    return json({ ok: true });
  }
  if (request.method !== 'PATCH') return json({ error: 'Not found' }, 404);
  const login = { ...logins[i] };
  if (name !== undefined) {
    if (sameName(name, login.id)) return json({ error: `There’s already a login called ${name}` }, 400);
    login.name = name;
  }
  if (body.role !== undefined) login.role = body.role;
  if (body.password !== undefined) {
    const password = String(body.password);
    const bad = checkNewPassword(password) || (await passwordTaken(env, password, { loginId: login.id }));
    if (bad) return json({ error: bad }, 400);
    env.LOGIN_SALT = await loginSalt(env);
    login.hash = await pbkdf2(password, env.LOGIN_SALT);
    login.stamp = newStamp(); // signs out whoever used the old password
  }
  login.changed = now;
  logins[i] = login;
  await save(logins);
  return json({ login: publicLogin(login) });
}
