// Links pasted on the Upload page are brought in by the server, not the page (migration 0038).
// Pressing "Add" puts the link in a queue (link_jobs) with every photo and video still to fetch
// (link_job_items). People can then leave the page, close the browser, or paste more links:
// links are worked through oldest first, a few items at a time.
//
// Who does the work: whatever runs next of
//   - the request that queued the link (it carries on for ~25 s after answering),
//   - a site page that is open somewhere (public/link-queue.js asks /api/upload/link/work),
//   - the every-minute timer (LINK_CRON in wrangler.jsonc), so it finishes with no page open at all.
// Several of these can run at once: each item is claimed by one of them before it is fetched.
//
// D1 reads stay small: finding the next item reads one row by index, and progress is kept as
// counts on the link_jobs row, so the timer reads one index row a minute when nothing is queued.
import { lookLink, fetchLinkItem } from './link-import.js';

export const LINK_CRON = '* * * * *';
const LANES = 3;              // items fetched at the same time by one runner
const ITEMS_PER_RUN = 12;     // ~3 outside fetches each: stays under the free plan's 50 per run
const TRIES = 3;
const STUCK_MS = 10 * 60 * 1000; // a runner that stopped part way (closed, timed out) left this item; try it again
const LIST_LIMIT = 20;

const nowIso = (d = new Date()) => d.toISOString().replace(/\.\d+Z$/, 'Z');

/** The local date and time ("YYYY-MM-DDTHH:MM:SS") of a UTC moment in a time zone, or undefined. */
export function localIn(iso, timeZone) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return undefined;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(d).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  } catch {
    return undefined;
  }
}

/**
 * Puts a link in the queue. meta is the usual upload details (from readUploadMeta).
 * Answers { job } (the new job, or the one already queued for this link), { nothing, total, title }
 * when everything behind the link is already on the site, or { error }.
 */
export async function queueLink(env, url, meta, { timeZone = 'UTC', fetchImpl = fetch, now = new Date() } = {}) {
  const open = await env.DB.prepare(`SELECT id FROM link_jobs INDEXED BY link_jobs_open
    WHERE status IN ('waiting', 'running') AND url = ? LIMIT 1`).bind(url).first();
  if (open) return { job: await jobById(env.DB, open.id), already: true };

  const found = await lookLink(env, url, fetchImpl);
  if (found.error) return { error: found.error };
  if (!found.items.length) return { nothing: true, total: found.total, title: found.title, kind: found.kind };

  const id = crypto.randomUUID();
  const at = nowIso(now);
  const items = found.items.map((item) => (found.utcDates && item.date ? { ...item, localDate: localIn(item.date, timeZone) } : item));
  const stmts = [env.DB.prepare(`INSERT INTO link_jobs (id, url, kind, title, total, meta, batch_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, url, found.kind, found.title || null, items.length,
    JSON.stringify({ ...meta, batchId: meta.batchId }), meta.batchId, meta.sender || null, at, at)];
  // D1 takes at most 100 values a statement: 30 items (3 each) at a time.
  for (let i = 0; i < items.length; i += 30) {
    const part = items.slice(i, i + 30);
    stmts.push(env.DB.prepare(`INSERT INTO link_job_items (job_id, n, item) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`)
      .bind(...part.flatMap((it, k) => [id, i + k, JSON.stringify(it)])));
  }
  await env.DB.batch(stmts);
  return { job: await jobById(env.DB, id) };
}

/** Links being brought in, and ones finished in the last two days, newest first. */
export async function listJobs(db, { now = new Date() } = {}) {
  const since = nowIso(new Date(now.getTime() - 2 * 86400000));
  const { results } = await db.prepare(`SELECT ${JOB_COLS} FROM link_jobs INDEXED BY link_jobs_recent
    WHERE created_at > ? ORDER BY created_at DESC LIMIT ?`).bind(since, LIST_LIMIT).all();
  return results.map(shape);
}

/** Stops a link: what's on its way finishes, the rest isn't fetched. Pasting it again later picks up the rest. */
export async function stopJob(db, id, { now = new Date() } = {}) {
  const at = nowIso(now);
  await db.batch([
    db.prepare(`UPDATE link_jobs SET status = 'stopped', updated_at = ?, finished_at = ? WHERE id = ? AND status IN ('waiting', 'running')`).bind(at, at, id),
    db.prepare(`DELETE FROM link_job_items WHERE job_id = ? AND (status = 'waiting' OR claimed_at < ?)`)
      .bind(id, nowIso(new Date(now.getTime() - STUCK_MS))),
  ]);
  return jobById(db, id);
}

/**
 * Brings in queued items until there are none left, `budgetMs` has passed or `maxItems` are done.
 * Answers { done: items handled, more: whether anything is still waiting }.
 */
export async function runLinkQueue(env, store, { budgetMs = 20000, maxItems = ITEMS_PER_RUN, fetchImpl = fetch, clock = () => Date.now(), pause = sleep } = {}) {
  const until = clock() + budgetMs;
  let done = 0, started = 0, more = false;
  const lane = async () => {
    while (started < maxItems && clock() < until) {
      started++; // counted before the claim, so lanes waiting on theirs don't go over maxItems together
      const claim = await claimNext(env.DB, new Date(clock()));
      if (!claim) { started--; return; }
      await bringIn(env, store, claim, { fetchImpl, pause });
      done++;
    }
    more = true;
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  if (more) more = !!(await nextOpenJob(env.DB));
  return { done, more };
}

/** True when a link is waiting (one index row): lets the timer do nothing, cheaply, most minutes. */
export async function anyQueued(db) {
  return !!(await nextOpenJob(db));
}

// ---- Inside ---------------------------------------------------------------------------

const JOB_COLS = 'id, url, kind, title, status, total, added, dup, failed, last_error, batch_id, created_by, created_at, finished_at';

function shape(r) {
  return { id: r.id, url: r.url, kind: r.kind, title: r.title, status: r.status, total: r.total, added: r.added,
    dup: r.dup, failed: r.failed, left: Math.max(0, r.total - r.added - r.dup - r.failed), error: r.last_error,
    batchId: r.batch_id, by: r.created_by, createdAt: r.created_at, finishedAt: r.finished_at };
}

async function jobById(db, id) {
  const r = await db.prepare(`SELECT ${JOB_COLS} FROM link_jobs WHERE id = ?`).bind(id).first();
  return r && shape(r);
}

const nextOpenJob = (db) => db.prepare(`SELECT id, meta FROM link_jobs INDEXED BY link_jobs_open
  WHERE status IN ('waiting', 'running') ORDER BY created_at LIMIT 1`).first();

/** Claims the next item, oldest link first; a link with nothing left in it is marked finished. */
async function claimNext(db, now) {
  const at = nowIso(now);
  const { results: jobs } = await db.prepare(`SELECT id, meta FROM link_jobs INDEXED BY link_jobs_open
    WHERE status IN ('waiting', 'running') ORDER BY created_at LIMIT 5`).all();
  for (const job of jobs) {
    const take = (r) => ({ jobId: job.id, meta: JSON.parse(job.meta), n: r.n, item: JSON.parse(r.item), tries: r.tries });
    const claimed = await db.prepare(`UPDATE link_job_items SET status = 'working', tries = tries + 1, claimed_at = ?
      WHERE job_id = ? AND n = (SELECT n FROM link_job_items WHERE job_id = ? AND status = 'waiting' ORDER BY n LIMIT 1)
      AND status = 'waiting' RETURNING n, item, tries`).bind(at, job.id, job.id).first();
    if (claimed) {
      await db.prepare(`UPDATE link_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'waiting'`).bind(at, job.id).run();
      return take(claimed);
    }
    // Nothing waiting. Items still on their way elsewhere keep the link open, unless one was left behind
    // by a runner that stopped part way; then it's tried again, a few times at most.
    const { results: working } = await db.prepare(`SELECT n, tries, claimed_at FROM link_job_items
      WHERE job_id = ? AND status = 'working' ORDER BY claimed_at LIMIT 10`).bind(job.id).all();
    for (const w of working) {
      if (Date.parse(w.claimed_at) > now.getTime() - STUCK_MS) continue;
      if (w.tries >= TRIES) {
        await finishItem(db, job.id, w.n, { error: 'It kept stopping part way through.' }, now);
        continue;
      }
      const again = await db.prepare(`UPDATE link_job_items SET tries = tries + 1, claimed_at = ?
        WHERE job_id = ? AND n = ? AND claimed_at = ? RETURNING n, item, tries`).bind(at, job.id, w.n, w.claimed_at).first();
      if (again) return take(again); // otherwise another runner took it first
    }
    if (working.length) continue;
    await db.prepare(`UPDATE link_jobs SET status = 'done', updated_at = ?, finished_at = ? WHERE id = ? AND status IN ('waiting', 'running')`)
      .bind(at, at, job.id).run();
  }
  return null;
}

async function bringIn(env, store, claim, { fetchImpl, pause }) {
  const job = await env.DB.prepare('SELECT url, status FROM link_jobs WHERE id = ?').bind(claim.jobId).first();
  if (!job || job.status === 'stopped') {
    await env.DB.prepare('DELETE FROM link_job_items WHERE job_id = ? AND n = ?').bind(claim.jobId, claim.n).run();
    return;
  }
  let r;
  for (let attempt = 1; ; attempt++) {
    try {
      r = await fetchLinkItem(env, store, { url: job.url, item: claim.item }, claim.meta, { fetchImpl });
    } catch (err) {
      console.warn('Link item failed', err);
      r = { error: 'It didn’t come through.' };
    }
    if (!r.error || attempt >= TRIES) break;
    await pause(1500 * attempt);
  }
  await finishItem(env.DB, claim.jobId, claim.n, r, new Date());
}

async function finishItem(db, jobId, n, r, now) {
  const col = r.error ? 'failed' : r.duplicate && !r.mine ? 'dup' : 'added';
  await db.batch([
    db.prepare(`UPDATE link_jobs SET ${col} = ${col} + 1, updated_at = ?${r.error ? ', last_error = ?' : ''} WHERE id = ?`)
      .bind(...[nowIso(now), ...(r.error ? [String(r.error).slice(0, 300)] : []), jobId]),
    db.prepare('DELETE FROM link_job_items WHERE job_id = ? AND n = ?').bind(jobId, n),
  ]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
