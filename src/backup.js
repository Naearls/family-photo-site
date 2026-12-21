// Second copy of every original photo and video in the family's Dropbox.
//
// A Dropbox "App folder" app can only see its own folder (Apps/<app name>), so the site
// never has access to the rest of the Dropbox. The admin connects it once from the admin
// page (OAuth with PKCE, so no app secret is needed); the long-lived refresh token is kept
// in the backup_settings table, which is never copied anywhere.
//
// A scheduled job copies photos that haven't been copied yet, a few dozen per run, and once
// a day saves a copy of the database (names, tags, captions, dates) next to them. Photos
// deleted on the site are kept in Dropbox on purpose.

import { EmailMessage } from 'cloudflare:email';

const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
const AUTHORIZE_URL = 'https://www.dropbox.com/oauth2/authorize';
const CONTENT_URL = 'https://content.dropboxapi.com/2/files';
const SINGLE_UPLOAD_MAX = 140 * 1024 * 1024; // Dropbox takes up to 150 MB in one request
const CHUNK = 128 * 1024 * 1024;
// Free Workers plans allow 50 outside requests per run; stay well under that.
export const FETCH_BUDGET = 40;
export const CALLBACK_PATH = '/api/admin/backup/callback';
export const HOURLY_CRON = '23 * * * *';
const STALE_MS = 2 * 86400_000; // no successful run for 2 days = something is wrong
const ALERT_EVERY_MS = 7 * 86400_000;

// ---------- settings ----------

export async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM backup_settings').all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

export async function setSettings(env, values) {
  const stmts = Object.entries(values).map(([k, v]) => v == null
    ? env.DB.prepare('DELETE FROM backup_settings WHERE key = ?').bind(k)
    : env.DB.prepare('INSERT INTO backup_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(v)));
  if (stmts.length) await env.DB.batch(stmts);
}

// ---------- connecting Dropbox (OAuth 2 with PKCE) ----------

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

/** The Dropbox page to send the admin to, plus the values to check when they come back. */
export async function startConnect(appKey, redirectUri) {
  const verifier = randomString(48);
  const state = randomString(16);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: appKey, response_type: 'code', token_access_type: 'offline',
    code_challenge: challenge, code_challenge_method: 'S256', redirect_uri: redirectUri, state,
  }).toString();
  return { url: url.toString(), state, verifier };
}

/** Trades the code Dropbox sent back for a refresh token. */
export async function finishConnect({ appKey, code, verifier, redirectUri }, fetchFn = fetch) {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ code, grant_type: 'authorization_code', client_id: appKey, code_verifier: verifier, redirect_uri: redirectUri }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.refresh_token) throw new Error(`Dropbox did not connect: ${data.error_description || data.error || res.status}`);
  let account = '';
  try {
    const who = await fetchFn('https://api.dropboxapi.com/2/users/get_current_account', {
      method: 'POST', headers: { Authorization: `Bearer ${data.access_token}` },
    });
    const info = await who.json();
    account = [info.name?.display_name, info.email && `(${info.email})`].filter(Boolean).join(' ');
  } catch { /* the name is only for display */ }
  return { refreshToken: data.refresh_token, account };
}

async function accessToken(settings, fetchFn) {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: settings.refresh_token, client_id: settings.app_key }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.access_token) return data.access_token;
  if (data.error === 'invalid_grant') throw new Error('Dropbox access was removed. Connect Dropbox again on the admin page.');
  throw new Error(`Dropbox sign-in failed (${data.error_description || data.error || res.status})`);
}

// ---------- uploading ----------

/** Where a photo goes in the Dropbox app folder, e.g. /Photos/2024/2024-06/2024-06-15 abc123.jpg */
export function dropboxPath(photo) {
  const ext = photo.r2_key.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || 'bin';
  const t = photo.taken_at;
  return `/Photos/${t.slice(0, 4)}/${t.slice(0, 7)}/${t.slice(0, 10)} ${photo.id}.${ext}`;
}

// Dropbox wants this header as JSON with anything outside plain ASCII escaped.
const apiArg = (obj) => JSON.stringify(obj).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

async function dropboxCall(fetchFn, token, endpoint, arg, body) {
  const res = await fetchFn(`${CONTENT_URL}/${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': apiArg(arg) },
    body,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 429) throw new Error('Dropbox asked us to slow down; the next run will continue.');
    if (/insufficient_space/.test(text)) throw new Error('Dropbox is full. Free up space or upgrade the Dropbox plan.');
    throw new Error(`Dropbox upload failed (${res.status}) ${text.slice(0, 200)}`);
  }
  return res.json().catch(() => ({}));
}

/** How many outside requests a file of this size takes. */
export const requestsFor = (size) => (size <= SINGLE_UPLOAD_MAX ? 1 : Math.ceil(size / CHUNK) + 1);

/** Copies one object from R2 to Dropbox, streaming it (big videos go up in pieces). */
async function uploadObject(env, fetchFn, token, key, size, path) {
  const commit = { path, mode: 'overwrite', autorename: false, mute: true };
  if (size <= SINGLE_UPLOAD_MAX) {
    const obj = await env.PHOTOS.get(key);
    if (!obj) throw new Error(`Missing from storage: ${key}`);
    return dropboxCall(fetchFn, token, 'upload', commit, obj.body);
  }
  const part = async (offset) => {
    const obj = await env.PHOTOS.get(key, { range: { offset, length: Math.min(CHUNK, size - offset) } });
    if (!obj) throw new Error(`Missing from storage: ${key}`);
    return obj.body;
  };
  const { session_id } = await dropboxCall(fetchFn, token, 'upload_session/start', { close: false }, await part(0));
  let offset = CHUNK;
  for (; offset + CHUNK < size; offset += CHUNK) {
    await dropboxCall(fetchFn, token, 'upload_session/append_v2', { cursor: { session_id, offset }, close: false }, await part(offset));
  }
  return dropboxCall(fetchFn, token, 'upload_session/finish', { cursor: { session_id, offset }, commit }, await part(offset));
}

/** Everything in the database except the Dropbox connection itself, as JSON. */
export async function databaseSnapshot(env, now) {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('backup_settings', 'site_settings', 'd1_migrations') ORDER BY name").all();
  const tables = {};
  for (const { name } of results) {
    if (!/^\w+$/.test(name)) continue;
    tables[name] = (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results;
  }
  return JSON.stringify({ exported_at: now.toISOString(), note: 'Photo details from the family photo site. Each photo is in Photos/ named "<date> <id>.<ext>".', tables });
}

/**
 * Photos not yet copied, oldest first. For iPhone (HEIC) photos the site shows a JPEG copy
 * and keeps the untouched HEIC in original_key; the backup copies that original.
 * (Falls back to r2_key alone on databases that don't have original_key yet.)
 */
async function waitingPhotos(env) {
  const sql = (key) => `SELECT id, ${key} AS r2_key, taken_at FROM photos WHERE backed_up_at IS NULL ORDER BY created_at, id LIMIT 200`;
  try {
    return (await env.DB.prepare(sql('COALESCE(original_key, r2_key)')).all()).results;
  } catch (err) {
    if (!/no such column/i.test(String(err.message || err))) throw err;
    return (await env.DB.prepare(sql('r2_key')).all()).results;
  }
}

/** Voice stories not yet in Dropbox. Empty on databases without the stories table yet. */
async function waitingStories(env) {
  try {
    return (await env.DB.prepare(`SELECT s.id, s.photo_id, s.name, s.r2_key, COALESCE(p.taken_at, s.created_at) AS taken_at
      FROM photo_stories s LEFT JOIN photos p ON p.id = s.photo_id WHERE s.backed_up_at IS NULL ORDER BY s.created_at, s.id LIMIT 100`).all()).results
      .concat(await waitingQuoteRecordings(env));
  } catch (err) {
    if (/no such table/i.test(String(err.message || err))) return [];
    throw err;
  }
}

/** Voice recordings on quotes and stories (src/quotes.js), dated by when it was said. */
async function waitingQuoteRecordings(env) {
  try {
    return (await env.DB.prepare(`SELECT r.id, r.quote_id, r.name, r.r2_key, q.said_on AS taken_at, 'quote_recordings' AS tbl
      FROM quote_recordings r JOIN quotes q ON q.id = r.quote_id WHERE r.backed_up_at IS NULL ORDER BY r.created_at, r.id LIMIT 100`).all()).results;
  } catch (err) {
    if (/no such table/i.test(String(err.message || err))) return [];
    throw err;
  }
}

/** Where a voice story goes in the Dropbox app folder. */
export function storyPath(st) {
  const ext = st.r2_key.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || 'bin';
  const who = String(st.name || '').replace(/[^\p{L}\p{N} '-]/gu, '').trim().slice(0, 40) || 'story';
  if (st.quote_id) return `/Stories/${st.taken_at.slice(0, 4)}/${st.taken_at.slice(0, 10)} quote ${st.quote_id} ${who} ${st.id}.${ext}`;
  return `/Stories/${st.taken_at.slice(0, 4)}/${st.taken_at.slice(0, 10)} ${st.photo_id} ${who} ${st.id}.${ext}`;
}

/**
 * One backup run: copies photos not yet in Dropbox (oldest first) until the request budget
 * is used, and saves the database once a day. Records the outcome for the admin page and
 * the monthly summary. Never throws.
 */
export async function runBackup(env, { fetchFn = fetch, now = new Date(), budget = FETCH_BUDGET } = {}) {
  const settings = await getSettings(env);
  const result = { copied: 0, bytes: 0, missing: 0, waiting: 0, error: null, snapshot: false };
  if (!settings.refresh_token || !settings.app_key) {
    result.error = 'Dropbox is not connected yet.';
    await setSettings(env, { last_check_at: now.toISOString(), last_error: result.error });
    return result;
  }
  const iso = now.toISOString();
  const today = iso.slice(0, 10);
  const needSnapshot = settings.snapshot_date !== today;
  const pending = await waitingPhotos(env);

  if (pending.length || needSnapshot) {
    try {
      let left = budget;
      const token = await accessToken(settings, fetchFn);
      left -= 1;
      for (const photo of pending) {
        const head = await env.PHOTOS.head(photo.r2_key);
        if (!head) {
          await env.DB.prepare("UPDATE photos SET backed_up_at = 'missing' WHERE id = ?").bind(photo.id).run();
          result.missing++;
          continue;
        }
        const cost = requestsFor(head.size);
        // Keep two requests for the database copy; a huge video may need a run of its own.
        if (cost > left - 2 && !(result.copied === 0 && cost <= left)) break;
        await uploadObject(env, fetchFn, token, photo.r2_key, head.size, dropboxPath(photo));
        left -= cost;
        await env.DB.prepare('UPDATE photos SET backed_up_at = ? WHERE id = ?').bind(iso, photo.id).run();
        result.copied++;
        result.bytes += head.size;
      }
      // Voice stories (src/stories.js), next to the photos: /Stories/2024/2024-06-15 <photo> Grandma 12.m4a
      if (result.copied + result.missing === pending.length) { // photos first
        for (const st of await waitingStories(env)) {
          const head = await env.PHOTOS.head(st.r2_key);
          if (!head) { await env.DB.prepare(`UPDATE ${st.tbl || 'photo_stories'} SET backed_up_at = 'missing' WHERE id = ?`).bind(st.id).run(); continue; }
          const cost = requestsFor(head.size);
          if (cost > left - 2) break;
          await uploadObject(env, fetchFn, token, st.r2_key, head.size, storyPath(st));
          left -= cost;
          await env.DB.prepare(`UPDATE ${st.tbl || 'photo_stories'} SET backed_up_at = ? WHERE id = ?`).bind(iso, st.id).run();
          result.stories = (result.stories || 0) + 1;
        }
      }
      if (needSnapshot && left >= 2) {
        const json = await databaseSnapshot(env, now);
        await dropboxCall(fetchFn, token, 'upload', { path: '/Database/family-photos-latest.json', mode: 'overwrite', mute: true }, json);
        await dropboxCall(fetchFn, token, 'upload', { path: `/Database/monthly/${iso.slice(0, 7)}.json`, mode: 'overwrite', mute: true }, json);
        result.snapshot = true;
      }
    } catch (err) {
      result.error = String(err.message || err);
    }
  }

  result.waiting = (await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE backed_up_at IS NULL').first()).n;
  const update = { last_check_at: iso, last_error: result.error };
  if (!result.error) update.last_ok_at = iso;
  if (result.snapshot) update.snapshot_date = today;
  await setSettings(env, update);
  if (result.copied || result.error) {
    await env.DB.prepare('INSERT INTO backup_runs (run_at, copied, bytes, error) VALUES (?, ?, ?, ?)')
      .bind(iso, result.copied, result.bytes, result.error).run();
  }
  if (result.error) await maybeAlert(env, { ...settings, ...update }, now).catch((e) => console.error('Backup alert failed', e));
  return result;
}

// ---------- status, reports and alerts ----------

const fmtBytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} KB`);
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export async function backupStatus(env, now = new Date()) {
  const s = await getSettings(env);
  const counts = await env.DB.prepare(`SELECT
      SUM(CASE WHEN backed_up_at IS NULL THEN 1 ELSE 0 END) AS waiting,
      SUM(CASE WHEN backed_up_at IS NOT NULL AND backed_up_at != 'missing' THEN 1 ELSE 0 END) AS copied,
      SUM(CASE WHEN backed_up_at = 'missing' THEN 1 ELSE 0 END) AS missing
    FROM photos`).first();
  const lastOk = s.last_ok_at ? Date.parse(s.last_ok_at) : 0;
  const connected = Boolean(s.refresh_token && s.app_key);
  return {
    appKey: s.app_key || '', connected, account: s.account || '', reportTo: s.report_to || env.ADMIN_EMAIL || '',
    lastOkAt: s.last_ok_at || null, lastCheckAt: s.last_check_at || null, lastError: s.last_error || null,
    snapshotDate: s.snapshot_date || null,
    copied: counts.copied || 0, waiting: counts.waiting || 0, missing: counts.missing || 0,
    healthy: connected && now - lastOk < STALE_MS,
  };
}

/** The monthly "all good" (or "needs a look") email text for the month before `now`. */
export async function monthlyReport(env, now = new Date()) {
  const st = await backupStatus(env, now);
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const month = start.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const runs = await env.DB.prepare(
    'SELECT COALESCE(SUM(copied), 0) AS copied, COALESCE(SUM(bytes), 0) AS bytes, SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) AS problems FROM backup_runs WHERE run_at >= ? AND run_at < ?')
    .bind(start.toISOString(), end.toISOString()).first();
  const ok = st.healthy && !st.lastError;
  const lines = [
    ok ? `All good. The Dropbox backup is working.` : `The Dropbox backup needs a look.`, '',
    `In ${month}: ${plural(runs.copied, 'photo or video', 'photos and videos')} copied (${fmtBytes(runs.bytes)}).`,
    `In Dropbox now: ${plural(st.copied, 'photo or video', 'photos and videos')}, plus a daily copy of names, tags and captions.`,
  ];
  if (st.waiting) lines.push(`Waiting to be copied: ${plural(st.waiting, 'item')}.`);
  if (st.missing) lines.push(`${plural(st.missing, 'item was', 'items were')} missing from the site's storage and could not be copied.`);
  if (!st.connected) lines.push('', 'Dropbox is not connected. Open the admin page and press "Connect Dropbox".');
  else if (!ok) lines.push('', `Last problem: ${st.lastError || 'no successful backup in the last 2 days'}`,
    `Last successful backup: ${st.lastOkAt ? st.lastOkAt.slice(0, 16).replace('T', ' ') + ' UTC' : 'never'}`);
  if (runs.problems && ok) lines.push(`(${plural(runs.problems, 'run')} hit a temporary problem this month and the next run caught up.)`);
  lines.push('', 'The copies are in your Dropbox under Apps, in this app\'s folder.', `Admin page: ${siteUrl(env)}/admin`);
  return { subject: `${ok ? 'Backup all good' : 'Backup needs a look'}: ${month}`, text: lines.join('\n'), ok };
}

const siteUrl = (env) => (env.SITE_URL || 'https://example.com').replace(/\/$/, '');

/** A plain-text email, ready for the send_email binding. */
export function buildMime({ from, to, subject, text, now = new Date(), id = crypto.randomUUID() }) {
  const enc = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`);
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/.{76}/g, '$&\r\n');
  return [
    `From: Family Photos <${from}>`, `To: ${to}`, `Subject: ${enc(subject)}`, `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}@${from.split('@')[1]}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64', 'Auto-Submitted: auto-generated', '', b64, '',
  ].join('\r\n');
}

/** Sends a report to the address saved on the admin page. Throws with a readable reason. */
export async function sendReport(env, subject, text, to) {
  to = to || (await getSettings(env)).report_to || env.ADMIN_EMAIL;
  if (!to) throw new Error('Add an email address for backup reports on the admin page first.');
  if (!env.BACKUP_MAIL) throw new Error('Email sending is not set up for this Worker.');
  const from = `backup@${env.MAIL_DOMAIN || new URL(siteUrl(env)).hostname}`;
  try {
    await env.BACKUP_MAIL.send(new EmailMessage(from, to, buildMime({ from, to, subject, text })));
  } catch (err) {
    const msg = String(err.message || err);
    if (/destination|verified/i.test(msg)) throw new Error(`${to} isn't a verified address yet. In Cloudflare, open Email Routing, Destination addresses, add it and click the link in the email Cloudflare sends.`);
    throw new Error(`Could not send the email: ${msg}`);
  }
}

export async function sendMonthlyReport(env, now = new Date()) {
  const { subject, text } = await monthlyReport(env, now);
  await sendReport(env, subject, text);
}

/** Emails a warning when backups have failed for 2 days, at most once a week. */
async function maybeAlert(env, s, now) {
  const lastOk = s.last_ok_at ? Date.parse(s.last_ok_at) : 0;
  const lastAlert = s.last_alert_at ? Date.parse(s.last_alert_at) : 0;
  const to = s.report_to || env.ADMIN_EMAIL;
  if (!s.refresh_token || !to || now - lastOk < STALE_MS || now - lastAlert < ALERT_EVERY_MS) return;
  await sendReport(env, 'Backup needs a look', [
    'The Dropbox backup of the family photos has not worked for 2 days.', '',
    `Problem: ${s.last_error}`, '',
    'New photos are still safe on the site; the backup will catch up once this is fixed.',
    `Admin page: ${siteUrl(env)}/admin`,
  ].join('\n'), to);
  await setSettings(env, { last_alert_at: now.toISOString() });
}

// ---------- admin page API (/api/admin/backup...) — the caller has already checked the admin login ----------

const STATE_COOKIE = 'fp_dbx';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const backToAdmin = (url, message, cookie) => new Response(null, {
  status: 303,
  headers: {
    Location: `/admin/backup?backup=${encodeURIComponent(message)}`,
    ...(cookie ? { 'Set-Cookie': cookie } : {}),
  },
});
const looksLikeEmail = (v) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);

export async function backupAdmin(request, url, env, fetchFn = fetch) {
  const path = url.pathname.slice('/api/admin/backup'.length);
  const method = request.method;
  const redirectUri = `${url.origin}${CALLBACK_PATH}`;

  if (path === '' && method === 'GET') return json({ ...(await backupStatus(env)), redirectUri });

  if (path === '/settings' && method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    const update = {};
    if ('appKey' in body) {
      const key = String(body.appKey || '').trim();
      if (key && !/^[a-z0-9]{8,32}$/i.test(key)) return json({ error: 'That doesn’t look like a Dropbox App key (letters and numbers, from the app’s Settings tab).' }, 400);
      const s = await getSettings(env);
      // A different app can't use the old app's connection.
      Object.assign(update, { app_key: key || null }, key !== s.app_key ? { refresh_token: null, account: null } : {});
    }
    if ('reportTo' in body) {
      const to = String(body.reportTo || '').trim();
      if (to && !looksLikeEmail(to)) return json({ error: 'Please enter one email address.' }, 400);
      update.report_to = to || null;
    }
    await setSettings(env, update);
    return json({ ok: true });
  }

  if (path === '/connect' && method === 'GET') {
    const { app_key: appKey } = await getSettings(env);
    if (!appKey) return backToAdmin(url, 'Save the Dropbox App key first.');
    const { url: to, state, verifier } = await startConnect(appKey, redirectUri);
    return new Response(null, {
      status: 303,
      headers: { Location: to, 'Set-Cookie': `${STATE_COOKIE}=${state}.${verifier}; Path=/api/admin/backup; Max-Age=900; HttpOnly; Secure; SameSite=Lax` },
    });
  }

  if (path === '/callback' && method === 'GET') {
    const clear = `${STATE_COOKIE}=; Path=/api/admin/backup; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
    if (url.searchParams.get('error')) return backToAdmin(url, 'Dropbox wasn’t connected (you pressed Cancel, or Dropbox said no).', clear);
    const m = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([\\w-]+)\\.([\\w-]+)`));
    const code = url.searchParams.get('code');
    if (!m || !code || url.searchParams.get('state') !== m[1]) return backToAdmin(url, 'That Dropbox link expired. Press Connect Dropbox again.', clear);
    const { app_key: appKey } = await getSettings(env);
    try {
      const { refreshToken, account } = await finishConnect({ appKey, code, verifier: m[2], redirectUri }, fetchFn);
      await setSettings(env, { refresh_token: refreshToken, account, last_error: null });
    } catch (err) {
      return backToAdmin(url, String(err.message || err), clear);
    }
    return backToAdmin(url, 'connected', clear);
  }

  if (path === '/disconnect' && method === 'POST') {
    await setSettings(env, { refresh_token: null, account: null });
    return json({ ok: true });
  }

  if (path === '/run' && method === 'POST') return json(await runBackup(env, { fetchFn }));

  if (path === '/test-email' && method === 'POST') {
    try {
      const { subject, text } = await monthlyReport(env);
      await sendReport(env, `Test: ${subject}`, `This is a test of the monthly backup email. The real one comes on the 1st of each month.\n\n${text}`);
      return json({ ok: true });
    } catch (err) {
      return json({ error: String(err.message || err) }, 400);
    }
  }

  return json({ error: 'Not found' }, 404);
}
