import { describe, it, expect } from 'vitest';
import { roleForPassword, makeSessionCookie, sessionRole } from '../src/auth.js';

const env = { FAMILY_PASSWORD: 'sunny-porch', ADMIN_PASSWORD: 'admin-pass', SESSION_SECRET: 'test-secret-123' };
const req = (cookie) => new Request('https://x.test/', { headers: cookie ? { Cookie: cookie } : {} });

describe('auth', () => {
  it('maps passwords to roles', () => {
    expect(roleForPassword(env, 'sunny-porch')).toBe('family');
    expect(roleForPassword(env, 'admin-pass')).toBe('admin');
    expect(roleForPassword(env, 'nope')).toBeNull();
    expect(roleForPassword({}, '')).toBeNull();
  });

  it('round-trips a signed cookie', async () => {
    const set = await makeSessionCookie(env, 'family');
    const value = set.split(';')[0];
    expect(await sessionRole(req(value), env)).toBe('family');
  });

  it('rejects tampered, expired and foreign cookies', async () => {
    const value = (await makeSessionCookie(env, 'family')).split(';')[0];
    expect(await sessionRole(req(value.replace('family', 'admin')), env)).toBeNull();
    expect(await sessionRole(req(value), { ...env, SESSION_SECRET: 'other' })).toBeNull();
    expect(await sessionRole(req(value), env, Date.now() + 400 * 86400e3)).toBeNull();
    expect(await sessionRole(req(), env)).toBeNull();
  });
});
