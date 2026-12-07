// Upload page helpers: retry timing, progress totals, file pieces, and saving the list
// in the browser (IndexedDB) so a refresh or a dropped connection doesn't lose it.

/** Seconds to wait before automatic try number `attempt` (2, 3, ...). */
const BACKOFF = [2, 5, 10, 20, 40];
export const MAX_TRIES = BACKOFF.length + 1;
export function backoffSeconds(attempt) {
  return BACKOFF[Math.min(Math.max(attempt - 2, 0), BACKOFF.length - 1)];
}

/** A dropped connection, a timeout or a server hiccup is worth another try; "not a photo" is not. */
export function isRetryable(err) {
  if (!err || err.fatal) return false;
  if (err.network) return true;
  const s = err.status;
  return s === 408 || s === 425 || s === 429 || (s >= 500 && s <= 599);
}

/** Phones get one file at a time, in small pieces, so a weak signal only loses a little. */
export function uploadSettings(isPhone) {
  return isPhone
    ? { concurrency: 1, chunkOver: 20 * 1024 * 1024, partSize: 10 * 1024 * 1024, hashLimit: 100 * 1024 * 1024 }
    : { concurrency: 3, chunkOver: 90 * 1024 * 1024, partSize: 50 * 1024 * 1024, hashLimit: 200 * 1024 * 1024 };
}

/** Byte ranges for the pieces of a big file. Every piece but the last is the same size (storage requires it). */
export function partPlan(size, partSize) {
  const parts = [];
  for (let n = 1, start = 0; start < size; n++, start += partSize) parts.push({ n, start, end: Math.min(start + partSize, size) });
  return parts;
}

export const FINISHED = new Set(['done', 'dup']);
export const ACTIVE = new Set(['queued', 'working']);

/** Totals for the progress bar at the bottom of the page. */
export function summarize(items) {
  const count = (s) => items.filter((i) => i.state === s).length;
  const c = {
    total: items.length, done: count('done'), dup: count('dup'), failed: count('failed'), needsFile: count('needs-file'),
    ready: count('ready'), queued: count('queued'), working: count('working'),
  };
  // Overall % covers the files that are finished, uploading or waiting in line.
  const inRun = items.filter((i) => FINISHED.has(i.state) || ACTIVE.has(i.state) || i.state === 'failed');
  const bytes = inRun.reduce((n, i) => n + (i.size || 0), 0);
  const sent = inRun.reduce((n, i) => n + (FINISHED.has(i.state) ? (i.size || 0) : Math.min(i.sent || 0, i.size || 0)), 0);
  c.percent = bytes ? Math.floor((sent / bytes) * 100) : 0;
  c.finished = c.done + c.dup;
  c.inRun = inRun.length;
  return c;
}

/** One line a non-technical person can read at a glance. */
export function summaryText(c) {
  const parts = [];
  if (c.done) parts.push(`${c.done} added`);
  if (c.dup) parts.push(`${c.dup} already on the site`);
  if (c.working + c.queued) parts.push(`${c.working + c.queued} to go`);
  if (c.failed) parts.push(`${c.failed} didn’t upload`);
  if (c.needsFile) parts.push(`${c.needsFile} need choosing again`);
  if (c.ready) parts.push(`${c.ready} not started`);
  return parts.join(' · ');
}

/** True when a picked file is the same one saved from before a refresh. */
export const sameFile = (rec, file) => rec.name === file.name && rec.size === file.size && rec.lastModified === file.lastModified;

// ---- Saved list (IndexedDB) ---------------------------------------------------

// The demo site (tester password) keeps its own list, so files picked there can never be sent
// to the family's site after logging back in, or the other way round.
const IN_DEMO = typeof document !== 'undefined' && /(?:^|;\s*)fp_mode=demo(?:;|$)/.test(document.cookie);
const DB_NAME = IN_DEMO ? 'fp-upload-demo' : 'fp-upload', DB_VERSION = 1;
// items: the list and how far each file got. blobs: the files themselves, kept apart so
// saving a caption doesn't rewrite a whole video. settings: shared caption, tags, people, batch.
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('items', { keyPath: 'id' });
        req.result.createObjectStore('blobs');
        req.result.createObjectStore('settings');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((err) => { dbPromise = null; throw err; });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => resolve(out?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}

/** Everything is best-effort: private browsing or a full phone just means no resume after refresh. */
export const saved = {
  async loadItems() { try { return (await tx('items', 'readonly', (s) => s.getAll())) || []; } catch { return []; } },
  async getItem(id) { try { return (await tx('items', 'readonly', (s) => s.get(id))) || null; } catch { return null; } },
  async putItem(rec) { try { await tx('items', 'readwrite', (s) => s.put(rec)); return true; } catch { return false; } },
  async deleteItem(id) {
    try { await tx('items', 'readwrite', (s) => s.delete(id)); await tx('blobs', 'readwrite', (s) => s.delete(id)); } catch { /* ignore */ }
  },
  async clearItems() {
    try { await tx('items', 'readwrite', (s) => s.clear()); await tx('blobs', 'readwrite', (s) => s.clear()); } catch { /* ignore */ }
  },
  async putBlob(id, blob) { try { await tx('blobs', 'readwrite', (s) => s.put(blob, id)); return true; } catch { return false; } },
  async getBlob(id) { try { return (await tx('blobs', 'readonly', (s) => s.get(id))) || null; } catch { return null; } },
  async blobIds() { try { return new Set(await tx('blobs', 'readonly', (s) => s.getAllKeys())); } catch { return new Set(); } },
  async deleteBlob(id) { try { await tx('blobs', 'readwrite', (s) => s.delete(id)); } catch { /* ignore */ } },
  async getSetting(k) { try { return await tx('settings', 'readonly', (s) => s.get(k)); } catch { return undefined; } },
  async setSetting(k, v) { try { await tx('settings', 'readwrite', (s) => s.put(v, k)); } catch { /* ignore */ } },
};
