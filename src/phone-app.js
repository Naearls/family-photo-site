// The site as a phone app, without the app stores:
//  - /manifest.webmanifest lets Android and iPhone put the site on the home screen as its own app, and
//    on Android puts it in the Share menu (share_target). Shared files go to the service worker
//    (public/sw.js), which hands them to the Upload page.
//  - iPhones don't let a website join the Share menu, so an Apple Shortcut ("Add to Family Photos")
//    does it: it sends each shared photo to the person's own upload link, /api/phone-upload/<key>, made
//    on the Phone app page (public/phone.html). The link works without the password, like a share link
//    the other way round: it can only add photos, never see any.

export const THEME_COLOR = '#c2603a';
export const BACKGROUND_COLOR = '#fff8f0';
// Photos shared within this many minutes of the last one go in the same Review batch.
export const BATCH_MINUTES = 30;
const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function manifest(env) {
  const name = String(env.SITE_NAME || 'Family Photos').slice(0, 60);
  return {
    name,
    // The name under the home-screen icon. Plain "Photos" was mixed up with the phone's own Photos app.
    short_name: name.length > 14 ? 'Family Photos' : name,
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: BACKGROUND_COLOR,
    theme_color: THEME_COLOR,
    icons: [
      { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/app-icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Android: the app shows up when sharing photos, videos or PDFs from any other app.
    share_target: {
      action: '/share-target',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: { files: [{ name: 'media', accept: ['image/*', 'video/*', 'application/pdf', '.heic', '.heif', '.mov', '.pdf'] }] },
    },
  };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Makes a new upload link for `name`. The full link is only ever shown this once. */
export async function makePhoneKey(db, name, origin) {
  name = cleanName(name);
  if (!name) return { error: 'Please type your name first.' };
  const key = newKey();
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO phone_keys (id, key_hash, name) VALUES (?, ?, ?)').bind(id, await sha256Hex(key), name).run();
  return { id, name, link: `${origin}/api/phone-upload/${key}` };
}

export async function listPhoneKeys(db) {
  const { results } = await db.prepare(`SELECT id, name, created_at, last_used_at, uploads FROM phone_keys
    WHERE stopped_at IS NULL ORDER BY created_at DESC LIMIT 200`).all();
  return results;
}

export async function stopPhoneKey(db, id) {
  await db.prepare("UPDATE phone_keys SET stopped_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND stopped_at IS NULL").bind(String(id || '')).run();
}

/** The upload link's owner, or null when the link is wrong or was turned off. */
export async function findPhoneKey(db, key) {
  if (!KEY_RE.test(key || '')) return null;
  return db.prepare('SELECT id, name, last_used_at, last_batch FROM phone_keys WHERE key_hash = ? AND stopped_at IS NULL')
    .bind(await sha256Hex(key)).first();
}

/** Same batch as the last photo when it came within BATCH_MINUTES, so a share of 20 photos is one Review batch. */
export function batchFor(row, now = new Date()) {
  const last = row?.last_used_at ? Date.parse(row.last_used_at) : NaN;
  if (row?.last_batch && Number.isFinite(last) && now - last < BATCH_MINUTES * 60_000) return row.last_batch;
  return `phone-${crypto.randomUUID()}`;
}

export async function notePhoneUpload(db, row, batchId, added) {
  await db.prepare(`UPDATE phone_keys SET last_used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), last_batch = ?,
    uploads = uploads + ? WHERE id = ?`).bind(batchId, added ? 1 : 0, row.id).run();
}

/** Reads the file the Shortcut sent: a form with a "file" field (any name works), or the file as the whole body. */
export async function readSentFile(request) {
  const type = request.headers.get('Content-Type') || '';
  if (type.startsWith('multipart/form-data')) {
    const form = await request.formData();
    const file = [...form.values()].find((v) => typeof v === 'object' && v && 'arrayBuffer' in v);
    if (!file) return null;
    return { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type || '', filename: file.name || '', lastModified: file.lastModified };
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  const url = new URL(request.url);
  return { bytes, type: type.split(';')[0].trim(), filename: url.searchParams.get('name') || '' };
}
