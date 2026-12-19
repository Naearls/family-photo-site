// Admin › Dropbox folder links: the Dropbox app key and secret that let the site open shared Dropbox
// folders (src/link-services/dropbox.js). Kept in backup_settings, which is never copied anywhere.
// The secret is never sent back to the page; the page only learns whether one is saved.
import { getSettings, setSettings } from '../backup.js';
import { appToken, appCredentials } from './dropbox.js';
import { LinkError } from './common.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function dropboxLinksAdmin(request, url, env, fetchImpl = fetch) {
  const path = url.pathname.slice('/api/admin/dropbox-links'.length);
  if (path === '' && request.method === 'GET') return json(await status(env));

  if (path === '' && request.method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    const key = String(body.appKey || '').trim().slice(0, 100);
    const secret = String(body.appSecret || '').trim().slice(0, 200);
    if (!key || !secret) return json({ error: 'Paste both the App key and the App secret.' }, 400);
    try {
      await appToken(key, secret, fetchImpl); // checks Dropbox takes them before saving
    } catch (err) {
      if (err instanceof LinkError) return json({ error: err.message }, 400);
      throw err;
    }
    await setSettings(env, { links_app_key: key, links_app_secret: secret });
    return json({ ...(await status(env)), saved: true });
  }

  if (path === '' && request.method === 'DELETE') {
    await setSettings(env, { links_app_key: null, links_app_secret: null });
    return json(await status(env));
  }
  return json({ error: 'Not found' }, 404);
}

async function status(env) {
  const s = await getSettings(env);
  const { key, secret } = await appCredentials(env);
  return { appKey: key, ready: Boolean(key && secret), backupAppKey: s.app_key || '' };
}
