// The background helper: while any page of the site is open, this browser checks new photos one at a
// time (thumbnail, JPEG copy of iPhone photos, faces and pets, tag ideas, "what's in it" for search) so
// nobody has to keep the Review page open for that. The Review page then shows those photos ready.
//
// Who helps:
//  - a browser that has uploaded photos or opened Review ("becomeHelper"): on every page, even while the
//    tab is in the background, with a small badge saying how many are left;
//  - any other computer (a mouse and at least 4 GB): quietly, only while the page is on screen and idle,
//    like the "what's in it" catch-up on the timeline. Phones only help after they've uploaded or reviewed.
//
// The site hands each photo to one browser at a time (src/photo-checks.js), so computers don't repeat each
// other. In one browser the "photo-helper" lock keeps a single tab working (the Review page takes it too).
// iPhone photos without a JPEG copy are all converted first (quick), then new photos are checked. After that,
// computers redo old dog and cat data (pet-recrop.js) and look at older photos not yet scanned for "what's
// in it" (search), one at a time, handed out by the site like new photos (src/labels.js claimLabels).
// Phones leave that catch-up to computers.

export const HELPER_LOCK = 'photo-helper';
const FLAG = 'fp_photo_helper';
const IDLE_POLL_MS = 90_000;      // a helper looks for new photos this often when there's nothing to do
const PEOPLE_REFRESH_MS = 15 * 60_000; // face samples added meanwhile are picked up after this long
const LEFT_CAP = 100;             // the site counts photos left up to this many (src/photo-checks.js)
const EXACT_REFRESH_MS = 10 * 60_000; // past LEFT_CAP, the exact count is asked for this often (counted down in between)
const LOOK_EVERY_MS = 60_000;     // while scanning older photos, new ones are looked for this often
const SCAN_EXACT_MS = 30 * 60_000; // the exact number of older photos left to scan is counted this often
const SCAN_LOCK = 'photo-helper-scan'; // one tab per browser does the "what's in it" catch-up (label-scan.js SCAN_LOCK)

/** A new channel to the other tabs (each tab's messages reach every other channel object, this one included). */
export const helperChannel = () => (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('photo-helper'));

const flagged = () => { try { return localStorage.getItem(FLAG) === '1'; } catch { return false; } };

/** This browser helps on every page from now on (it uploads or reviews photos). */
export function becomeHelper() {
  try { localStorage.setItem(FLAG, '1'); } catch { /* private mode: helps on this page only */ }
  wakeHelpers();
}

/** New photos arrived: a helper waiting for work (in any tab) looks again now. */
export function wakeHelpers() {
  const ch = helperChannel();
  ch?.postMessage({ type: 'wake' });
  ch?.close();
  woken = true;
  wake?.();
}

let started = false;
let woken = false;      // new photos were sent from this browser: look for them now
let wake = null;        // resolves the idle wait early
let current = null;     // id of the photo being checked right now, to hand back if the page closes
let badge = null;
let computer = false;

const sleep = (ms) => new Promise((r) => {
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); wake = null; r(); }
  wake = done;
});

async function getJson(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Not signed in'), { stop: true });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

/** Waits until the page is on screen and the browser has a quiet moment (for computers that didn't ask to help). */
const visibleAndIdle = () => new Promise((r) => {
  const go = () => (window.requestIdleCallback || setTimeout)(r, { timeout: 3000 });
  if (document.visibilityState === 'visible') return go();
  document.addEventListener('visibilitychange', function once() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', once); go();
  });
});

function showBadge(text) {
  if (!flagged()) return;
  if (!badge) {
    badge = document.createElement('a');
    badge.className = 'helper-badge';
    badge.href = '/review';
    badge.setAttribute('role', 'status');
    badge.title = 'This browser is getting new photos ready for Review: making copies of iPhone photos every browser can show, finding faces and pets, suggesting tags, and noting what’s in each photo for search. You can keep using the site.';
    document.body.append(badge);
  }
  badge.hidden = !text;
  badge.textContent = text || '';
}


/** Starts the helper on this page, if this browser helps. Safe to call more than once. */
export function startHelper({ delay = 4000 } = {}) {
  if (started || typeof window === 'undefined' || typeof fetch === 'undefined') return;
  computer = !!window.matchMedia?.('(pointer: fine)').matches && (navigator.deviceMemory || 8) >= 4;
  if (!flagged() && !computer) return;
  started = true;
  const ch = helperChannel();
  ch?.addEventListener('message', (e) => { if (e.data?.type === 'wake') { woken = true; wake?.(); } });
  // Closing or leaving the page mid-photo: hand it back so another browser can take it at once.
  window.addEventListener('pagehide', () => {
    if (current && navigator.sendBeacon) {
      navigator.sendBeacon('/api/admin/checks/release', new Blob([JSON.stringify({ ids: [current] })], { type: 'text/plain' }));
    }
  });
  setTimeout(() => run(computer).catch((err) => { if (!err.stop) console.warn('Background photo helper stopped', err); showBadge(''); }), delay);
}

/** True while this browser is uploading (upload-engine.js holds this lock while it works). */
async function uploading() {
  try { return !!(await navigator.locks?.query())?.held?.some((l) => l.name === 'fp-upload-runner'); } catch { return false; }
}

// iPhone photos this browser couldn't convert, remembered for a day so every page opened doesn't download
// and try them again.
const HEIC_SKIP = 'fp_heic_skip';
const DAY_MS = 24 * 3600_000;
function readHeicSkips() {
  try {
    const saved = JSON.parse(localStorage.getItem(HEIC_SKIP) || '{}');
    return new Map(Object.entries(saved).filter(([, at]) => Date.now() - at < DAY_MS));
  } catch { return new Map(); }
}
function saveHeicSkip(skips, id) {
  skips.set(id, Date.now());
  try { localStorage.setItem(HEIC_SKIP, JSON.stringify(Object.fromEntries([...skips].slice(-200)))); } catch { /* private mode */ }
}

// One missing grid tile (tiles.js), in one tab of this browser at a time.
const TILE_LOCK = 'photo-helper-tiles';
let tiles = null;
async function tileTurnOnce() {
  if (!navigator.locks) return false;
  return navigator.locks.request(TILE_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    tiles ||= await import('./tiles.js');
    return tiles.tileTurn();
  });
}

// Dog and cat data from before the tighter crop (pet-recrop.js, migration 0055), a few boxes per turn.
let recrop = null, recropOff = false;
async function recropTurnOnce() {
  recrop ||= await import('./pet-recrop.js');
  return recrop.recropTurn();
}

async function run(computer) {
  let tools = null, people = [], allTags = [], peopleAt = 0;
  const skipHeic = readHeicSkips(); // iPhone photos this browser couldn't convert
  let failed = 0;
  const post = helperChannel();
  // What's left to do. Asked for only when this browser runs out: while it works, each claim says how
  // many photos are left, and iPhone photos come 20 at a time (every request reads the site's database,
  // which has a daily limit).
  let left = 0, heicQueue = [], heicTotal = 0;
  // Exact number still to do when it's LEFT_CAP or more: fetched now and then, counted down in between.
  let total = 0, totalAt = 0;
  const refreshHeic = async () => {
    const heic = await getJson(`/api/admin/heic?limit=20&settled=1&skip=${encodeURIComponent([...skipHeic.keys()].slice(-50).join(','))}`);
    heicQueue = heic.photos.filter((p) => !skipHeic.has(p.id));
    heicTotal = heicQueue.length ? Math.max(heicQueue.length, heic.total - skipHeic.size) : 0;
  };
  const refreshTotal = async () => {
    const r = await getJson('/api/admin/checks?exact=1');
    left = r.left; total = r.total || 0; totalAt = Date.now();
  };

  // The "what's in it" catch-up of older photos (computers only). scan = label-scan.js once loaded; next = the
  // photo claimed after this one, already downloading; counter = how many are left, for the badge.
  let scan = null, next = null, counter = null;
  const scanText = () => `Scanning photos for search · ${counter.left.toLocaleString()} left`;
  const claimNext = async () => {
    const asked = counter.ask();
    const r = await scan.claim(1, { count: asked });
    counter.got(asked, r.left);
    const p = r.photos[0];
    next = p ? { p, img: scan.download(p) } : null;
    claimed.current = p ? [p.id] : [];
  };
  // Returns true when it looked at a photo (or there was one to look at), false when there's nothing to do.
  const scanTurn = async () => {
    if (!navigator.locks) return false; // without locks every tab would scan at once
    return navigator.locks.request(SCAN_LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) return false; // another tab of this browser is already at it
      if (!scan) {
        scan = await import('./label-scan.js');
        counter = scan.leftCounter(SCAN_EXACT_MS);
        window.addEventListener('pagehide', () => scan.releaseOnClose(claimed.current));
      }
      if (!next) await claimNext();
      if (!next) return false;
      // The Review page (another tab) is working: it comes first.
      if ((await navigator.locks.query())?.held?.some((l) => l.name === HELPER_LOCK)) { await sleep(5000); return true; }
      showBadge(scanText());
      const { p, img } = next;
      next = null;
      try {
        await scan.scanClaimed(p, img);
        counter.done();
      } catch (err) {
        console.warn('Background scan for search stopped', err);
        scanOff = true; // the models didn't load here; leave it to other computers
        return false;
      }
      // Claim the next one now, so its download runs while new photos are looked for.
      await claimNext().catch(() => { next = null; });
      return true;
    });
  };
  let scanOff = false, catchingUp = false, lookedAt = 0;
  const claimed = { current: [] }; // claimed by this page, handed back if it closes

  for (;;) {
    if (!flagged()) await visibleAndIdle();
    // On a phone, uploading comes first: wait while this browser is still sending photos.
    if (!computer && await uploading()) { await sleep(20_000); continue; }
    // While scanning older photos, new photos are looked for once a minute (or at once when this browser uploads),
    // not before every photo: each look reads the site's database.
    if (!left && !heicQueue.length && (!catchingUp || Date.now() - lookedAt > LOOK_EVERY_MS || woken)) {
      lookedAt = Date.now(); woken = false;
      await refreshTotal();
      await refreshHeic();
    }
    if (!heicQueue.length && heicTotal > 0) await refreshHeic(); // the next 20
    if (!left && !heicQueue.length) {
      // Nothing new: computers redo dog and cat data saved before the tighter crop (a few boxes; until then
      // those pets aren't guessed well), make small grid copies of older photos (quick), then look at older
      // photos for search (one photo per turn, then new photos come first again).
      catchingUp = computer && !recropOff && await recropTurnOnce().catch((err) => {
        console.warn('Redoing pet data stopped', err);
        recropOff = true;
        return false;
      });
      if (!catchingUp) catchingUp = computer && await tileTurnOnce();
      if (!catchingUp) catchingUp = computer && !scanOff && await scanTurn();
      if (catchingUp) { await new Promise((r) => setTimeout(r, 50)); continue; }
      showBadge('');
      if (!flagged()) return;
      await sleep(IDLE_POLL_MS);
      continue;
    }

    // iPhone photos first: converting is much quicker than the full check, and lets every browser show them.
    // One per turn of the lock, so a Review tab that opens meanwhile gets its turn quickly.
    if (heicQueue.length) {
      showBadge(`Converting iPhone photos · ${heicTotal.toLocaleString()} left`);
      const convert = async () => {
        const p = heicQueue.shift();
        const { convertPhoto } = await import('./heic.js');
        await convertPhoto(p).catch((err) => { console.warn('HEIC convert failed', err); saveHeicSkip(skipHeic, p.id); });
        heicTotal = Math.max(0, heicTotal - 1);
      };
      if (navigator.locks) await navigator.locks.request(HELPER_LOCK, convert);
      else await convert();
      await new Promise((r) => setTimeout(r, 50)); // let the page breathe between photos
      continue;
    }

    // Load the face and picture models the first time there's work.
    if (!tools) {
      showBadge('Getting ready to find faces…');
      const [check, faces, pets, tagsMod] = await Promise.all([
        import('./photo-check.js'), import('./faces.js'), import('./pets.js'), import('./tag-complete.js')]);
      await Promise.all([faces.loadModels(), pets.loadPetModels()]);
      tools = check;
      allTags = await tagsMod.loadTags().catch(() => []);
    }
    if (Date.now() - peopleAt > PEOPLE_REFRESH_MS) {
      ({ people } = await getJson('/api/admin/people?lite=1'));
      peopleAt = Date.now();
    }

    if (left >= LEFT_CAP && Date.now() - totalAt > EXACT_REFRESH_MS) await refreshTotal();
    // Each new photo gets everything at once: iPhone copy, faces and pets, tag ideas, and what's in it for search.
    const leftText = (n) => {
      const count = n >= LEFT_CAP ? Math.max(total, n) : n;
      return `Processing photos · ${count.toLocaleString()} left`;
    };
    showBadge(leftText(left));
    // One photo per turn of the lock, so a Review tab that opens meanwhile gets its turn quickly.
    let did = false;
    let scanning = null; // the photo's "what's in it" scan, waited for outside the lock
    const turn = async () => {
      const { photos, left: now } = await getJson('/api/admin/checks/claim', { method: 'POST', body: JSON.stringify({ limit: 1 }) });
      left = now;
      const p = photos[0];
      if (!p) return;
      did = true;
      showBadge(leftText(now));
      current = p.id;
      try {
        // The "what's in it" scan (slow for videos) finishes after the lock is let go, so a Review tab waiting for
        // its turn isn't held up by it; the helper still waits for it before taking the next photo.
        const r = await tools.checkPhoto(p, { people, allTags, personIds: p.person_ids, tags: p.tags });
        scanning = r.labelsDone;
        post?.postMessage({ type: 'checked', id: p.id, p: { r2_key: p.r2_key, content_type: p.content_type, thumb_key: p.thumb_key },
          matches: r.matches, suggested: r.suggested, merged: r.merged });
      } catch (err) {
        failed++;
        console.warn('Checking a photo failed', p.id, err);
      } finally { current = null; total = Math.max(0, total - 1); }
    };
    if (navigator.locks) await navigator.locks.request(HELPER_LOCK, turn);
    else await turn();
    await scanning;
    // Nothing could be claimed: another browser has the rest. Look again in a while.
    if (!did) { showBadge(''); await sleep(flagged() ? 60_000 : IDLE_POLL_MS); continue; }
    if (failed > 20) { showBadge(''); return; } // something is wrong in this browser; leave it to Review
    await new Promise((r) => setTimeout(r, 50)); // let the page breathe between photos
  }
}
