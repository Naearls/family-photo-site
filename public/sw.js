// The phone app's service worker. Its one job: when someone shares photos or videos to the app from
// another Android app (the "share_target" in /manifest.webmanifest), keep the files in this phone's
// browser storage and open the Upload page, which picks them up (public/phone-inbox.js) and uploads them.
// Everything else goes to the site as usual; nothing is cached, so the site never shows old photos.
const INBOX = 'fp-inbox';

self.addEventListener('install', (event) => {
  // Every page, photo and script goes straight to the site without waking this worker first (it only ever
  // handles the shared files below), which saves a moment on each page on Android. Older browsers skip this.
  try { event.addRoutes?.({ condition: { requestMethod: 'GET' }, source: 'network' })?.catch?.(() => {}); } catch { /* not supported */ }
  self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    event.respondWith(receiveShare(event.request));
  }
});

async function receiveShare(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('media').filter((f) => f && typeof f === 'object' && 'size' in f && f.size > 0);
    if (files.length) await keep(files);
    return Response.redirect(files.length ? '/upload?shared=1' : '/upload?shared=empty', 303);
  } catch (err) {
    console.error('Share not saved', err);
    return Response.redirect('/upload?shared=none', 303);
  }
}

function keep(files) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(INBOX, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { autoIncrement: true });
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const t = req.result.transaction('files', 'readwrite');
      for (const f of files) t.objectStore('files').add(f);
      t.oncomplete = () => { req.result.close(); resolve(); };
      t.onerror = () => reject(t.error);
    };
  });
}
