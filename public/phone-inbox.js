// Photos shared to the phone app from another Android app, kept by the service worker (public/sw.js)
// until the Upload page takes them.
const INBOX = 'fp-inbox';

/** The shared files waiting, removed from the inbox as they're handed over. Empty when there are none. */
export function takeShared() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') { resolve([]); return; }
    const req = indexedDB.open(INBOX, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { autoIncrement: true });
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction('files', 'readwrite');
      const all = t.objectStore('files').getAll();
      all.onsuccess = () => t.objectStore('files').clear();
      t.oncomplete = () => { db.close(); resolve((all.result || []).filter(Boolean)); };
      t.onerror = () => { db.close(); resolve([]); };
    };
  });
}
