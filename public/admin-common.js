// Shared by the Admin pages (admin.js and the admin-*.js page scripts): asking the server, and whether
// this is the demo (tester login), which can't set up or change the real site.

export const $ = (id) => document.getElementById(id);

export async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401 || res.status === 403) { location.href = '/login?admin=1'; throw new Error('not admin'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
export const post = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

/** True in the demo, where Getting started, passwords and updates are turned off. */
export const isDemo = fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).then((me) => !!me.demo).catch(() => true);
