// Password login with signed cookies. No user accounts: one family password, one admin password.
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

export async function makeSessionCookie(env, role, now = Date.now()) {
  const days = DAYS[role] || FAMILY_DAYS;
  const exp = Math.floor(now / 1000) + days * 86400;
  const payload = `${role}.${exp}`;
  const sig = await hmac(keyFor(env, role), payload);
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

/** Reads the session cookie and returns 'admin', 'family', 'demo', or null. */
export async function sessionRole(request, env, now = Date.now()) {
  if (!env.SESSION_SECRET) return null;
  const cookies = request.headers.get('Cookie') || '';
  const m = cookies.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [role, exp, sig] = m[1].split('.');
  if (!role || !exp || !sig) return null;
  if (!ROLES.has(role)) return null;
  if (Number(exp) * 1000 < now) return null;
  const expected = await hmac(keyFor(env, role), `${role}.${exp}`);
  return safeEqual(sig, expected) ? role : null;
}
