// Password login with signed cookies. No user accounts: one family password, one admin password, and
// any named logins the admin added (src/passwords.js), whose cookies say which login they are (L<id>).
const COOKIE = 'fp_session';
const FAMILY_DAYS = 365; // grandparents shouldn't have to log in often
const ADMIN_DAYS = 30;
const DEMO_DAYS = 7; // tester password for the demo site (src/demo.js)
const DAYS = { admin: ADMIN_DAYS, family: FAMILY_DAYS, demo: DEMO_DAYS };
const ROLES = new Set(Object.keys(DAYS));

const enc = new TextEncoder();

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Constant-time string comparison. */
export function safeEqual(a, b) {
  a = String(a ?? ''); b = String(b ?? '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * Returns 'admin', 'family', 'demo' (the demo site's tester password), or null, from the Worker secrets
 * only. Logging in uses passwords.js, where a password changed on the site replaces its secret.
 */
export function roleForPassword(env, password) {
  if (env.ADMIN_PASSWORD && safeEqual(password, env.ADMIN_PASSWORD)) return 'admin';
  if (env.FAMILY_PASSWORD && safeEqual(password, env.FAMILY_PASSWORD)) return 'family';
  if (env.DEMO_PASSWORD && safeEqual(password, env.DEMO_PASSWORD)) return 'demo';
  return null;
}

/**
 * The key a role's cookies are signed with. Once a password has been changed on the site
 * (src/passwords.js), its salt is part of the key, so changing it signs out that role's old logins.
 */
const keyFor = (env, role) => (env.SESSION_STAMPS?.[role] ? `${env.SESSION_SECRET}.${env.SESSION_STAMPS[role]}` : env.SESSION_SECRET);

const loginKey = (env, login) => `${env.SESSION_SECRET}.login.${login.stamp}`;

/** A login cookie for a role, or for a named login ({ id, role, stamp }) when one is given. */
export async function makeSessionCookie(env, role, now = Date.now(), login = null) {
  const days = DAYS[role] || FAMILY_DAYS;
  const exp = Math.floor(now / 1000) + days * 86400;
  const payload = `${login ? `L${login.id}` : role}.${exp}`;
  const sig = await hmac(login ? loginKey(env, login) : keyFor(env, role), payload);
  return `${COOKIE}=${payload}.${sig}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

/**
 * A cookie the pages can read (the session cookie can't be), saying the demo site is open, so
 * things a browser keeps for later, like paused uploads, are kept apart from the family's.
 */
export function modeCookie(role) {
  return role === 'demo'
    ? `fp_mode=demo; Path=/; Max-Age=${DEMO_DAYS * 86400}; Secure; SameSite=Lax`
    : 'fp_mode=; Path=/; Max-Age=0; Secure; SameSite=Lax';
}

/**
 * Reads the session cookie: { role, login } with role 'admin', 'family' or 'demo' and, for a named
 * login, that login (its level as it is now, so making someone an admin works without signing out),
 * or null. A removed login, or one whose password was changed, no longer counts.
 */
export async function sessionLogin(request, env, now = Date.now()) {
  if (!env.SESSION_SECRET) return null;
  const cookies = request.headers.get('Cookie') || '';
  const m = cookies.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [who, exp, sig] = m[1].split('.');
  if (!who || !exp || !sig) return null;
  if (Number(exp) * 1000 < now) return null;
  const named = who.match(/^L(\d+)$/);
  if (named) {
    const login = (env.LOGINS || []).find((l) => l.id === Number(named[1]));
    if (!login) return null;
    return safeEqual(sig, await hmac(loginKey(env, login), `${who}.${exp}`)) ? { role: login.role, login } : null;
  }
  if (!ROLES.has(who)) return null;
  return safeEqual(sig, await hmac(keyFor(env, who), `${who}.${exp}`)) ? { role: who, login: null } : null;
}

/** Reads the session cookie and returns 'admin', 'family', 'demo', or null. */
export async function sessionRole(request, env, now = Date.now()) {
  return (await sessionLogin(request, env, now))?.role ?? null;
}
