// Links queued on the Upload page are brought in by the server (src/link-queue.js), with no page
// needed. While a site page is open in a browser that queued one, it lends a hand so they come in
// faster: it asks /api/upload/link/work (about 20 s of fetching each time) until the queue is empty.
// One tab per browser does that (Web Lock "link-queue"); other tabs only look at progress.
// localStorage fp_link_jobs marks a browser that queued a link, so other browsers and pages stay quiet.

const FLAG = 'fp_link_jobs';
const WATCH_MS = 10000;
const listeners = new Set();
let driving = false;
let watching = null;
let latest = null;

export const isOpen = (job) => job.status === 'waiting' || job.status === 'running';
export const marked = () => { try { return !!localStorage.getItem(FLAG); } catch { return false; } };
export function mark(on = true) {
  try {
    if (!on) localStorage.removeItem(FLAG);
    else if (!localStorage.getItem(FLAG)) localStorage.setItem(FLAG, String(Date.now())); // when this browser's first link went in
  } catch { /* private mode */ }
}

/** Calls fn(jobs) with every new look at the queue. */
export function onJobs(fn) {
  listeners.add(fn);
  if (latest) fn(latest);
  return () => listeners.delete(fn);
}

function tell(jobs) {
  latest = jobs;
  for (const fn of listeners) fn(jobs);
}

async function call(path, init) {
  const res = await fetch(`/api/upload/link/${path}`, { credentials: 'same-origin', ...init });
  if (res.status === 401) throw new Error('signed out');
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

export async function loadJobs() {
  const { jobs } = await call('jobs');
  tell(jobs);
  return jobs;
}

/** Starts helping with the queue, or watching it when another tab already helps. Safe to call often. */
export function keepGoing() {
  if (driving) return;
  driving = true;
  const work = async () => {
    let quiet = 0;
    for (;;) {
      let r;
      try {
        r = await call('work', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      } catch (err) {
        if (String(err.message) === 'signed out') return;
        await wait(15000);
        continue;
      }
      tell(r.jobs);
      if (r.jobs.some(isOpen)) {
        // Items on their way elsewhere (the timer, another browser): look again shortly rather than spin.
        if (!r.done) { quiet++; await wait(Math.min(5000 * quiet, 20000)); } else quiet = 0;
        continue;
      }
      return;
    }
  };
  const run = async () => {
    try {
      if (navigator.locks?.request) {
        const ran = await navigator.locks.request('link-queue', { ifAvailable: true }, async (lock) => {
          if (!lock) return false;
          await work();
          return true;
        });
        if (!ran) await watch();
      } else {
        await work();
      }
    } finally {
      driving = false;
    }
  };
  run().catch((err) => console.warn('Link queue', err));
}

/** Another tab is doing the work (or the server alone): just look at progress now and then. */
async function watch() {
  if (watching) return watching;
  watching = (async () => {
    for (;;) {
      await wait(WATCH_MS);
      let jobs;
      try { jobs = await loadJobs(); } catch { continue; }
      if (!jobs.some(isOpen)) return;
    }
  })().finally(() => { watching = null; });
  return watching;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
