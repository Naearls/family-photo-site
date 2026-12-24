// Links pasted on the Upload page are brought in by the server, not the page (migration 0038).
// Pressing "Add" puts the link in a queue (link_jobs) with every photo and video still to fetch
// (link_job_items). People can then leave the page, close the browser, or paste more links:
// links come in one at a time, in line order (link_jobs.line, migration 0051), a few items of that one
// link at a time. The next link starts once the one ahead is done, paused or cancelled, or when the
// only items it has left stopped part way (usually big videos): those are "held", shown with a note,
// and tried again first after STUCK_MS, or straight away with Retry (retryJob).
// Pause keeps a link's items for later; Resume puts it just behind the link coming in now.
// Cancel drops what's left, and can also delete the photos it already brought in, for good
// (for a link pasted by mistake).
//
// Shared albums and folders can list only some of their photos while the rest are still uploading
// (every service but WeTransfer; `grows` in src/link-services/index.js), so those links are looked at again
// as soon as everything found so far has come in (recheckDue, from the every-minute timer); one with nothing
// new to bring in, 5 minutes after pasting. Nothing more: that was the last look. More: they join the same group, and the next look is 5 minutes after they have come in
// too, then 10 minutes each time, until a look finds nothing. Pasting the link again in that time, or
// "Check now", looks straight away (checkNow).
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
import { moveToTrash, purgeTrash, TRASH_LIMIT } from './trash.js';

export const LINK_CRON = '* * * * *';
const LANES = 3;              // items fetched at the same time by one runner
const ITEMS_PER_RUN = 12;     // ~3 outside fetches each: stays under the free plan's 50 per run
const TRIES = 3;
const STUCK_MS = 10 * 60 * 1000; // a runner that stopped part way (closed, timed out) left this item; try it again
const LIST_LIMIT = 20;
const EMPTY_CHECK_MS = 5 * 60 * 1000; // a link with nothing new when it's pasted is looked at again after this
const WAIT_MIN = [5, 10];             // minutes to the next look after one that found more: the first time, then every time
const RETRY_MS = 10 * 60 * 1000;      // a look that didn't work is tried again after this
const NOTE_MAX = 200;
const HELD_MS = 90 * 1000;      // an item on its way longer than this is shown as held up

const isOpenStatus = (status) => status === 'waiting' || status === 'running' || status === 'paused';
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
 * Puts a link in the queue. meta is the usual upload details (from readUploadMeta); note is its label, if any.
 * Answers { job } (the new job, or the one already queued for this link), { nothing, total, title }
 * when everything behind the link is already on the site, or { error }. An album or folder with nothing
 * new also gets a job (next to `nothing`), so the site keeps checking it.
 */
export async function queueLink(env, url, meta, { timeZone = 'UTC', note = '', fetchImpl = fetch, now = new Date() } = {}) {
  const open = await env.DB.prepare(`SELECT id FROM link_jobs INDEXED BY link_jobs_open
    WHERE status IN ('waiting', 'running') AND url = ? LIMIT 1`).bind(url).first()
    || await env.DB.prepare(`SELECT id FROM link_jobs INDEXED BY link_jobs_paused
      WHERE status = 'paused' AND url = ? LIMIT 1`).bind(url).first();
  if (open) return { job: await jobById(env.DB, open.id), already: true };

  // Still being checked for late photos: this is one more check, and what's found joins that group.
  const watched = await env.DB.prepare(`SELECT id FROM link_jobs INDEXED BY link_jobs_recheck
    WHERE recheck_at IS NOT NULL AND url = ? AND status = 'done' LIMIT 1`).bind(url).first();
  if (watched) {
    const r = await checkNow(env, watched.id, { fetchImpl, now });
    if (r.error) return { error: r.error };
    return { job: r.job, again: true, found: r.found, ...(r.found ? {} : { nothing: true, total: r.total, title: r.job.title, kind: r.job.kind }) };
  }

  const found = await lookLink(env, url, fetchImpl);
  if (found.error) return { error: found.error };
  const watch = !!found.grows;
  const empty = !found.items.length;
  if (empty && !watch) return { nothing: true, total: found.total, title: found.title, kind: found.kind };

  const id = crypto.randomUUID();
  const at = nowIso(now);
  const items = withLocalDates(found, timeZone);
  const stmts = [env.DB.prepare(`INSERT INTO link_jobs (id, url, kind, title, status, finished_at, recheck_at, total, meta, batch_id, created_by, created_at, updated_at, line, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, url, found.kind, found.title || null,
    empty ? 'done' : 'waiting', empty ? at : null, watch ? (empty ? nowIso(new Date(now.getTime() + EMPTY_CHECK_MS)) : at) : null, items.length,
    JSON.stringify({ ...meta, batchId: meta.batchId, timeZone }), meta.batchId, meta.sender || null, at, at, now.getTime(), cleanNote(note))];
  stmts.push(...addItems(env.DB, id, items, 0));
  await env.DB.batch(stmts);
  const job = await jobById(env.DB, id);
  return empty ? { job, nothing: true, total: found.total, title: found.title, kind: found.kind } : { job };
}

/** Old-style iCloud albums (and some services) only know the moment in UTC: works out the local time. */
const withLocalDates = (found, timeZone) => found.items.map((item) => (
  found.utcDates && item.date ? { ...item, localDate: localIn(item.date, timeZone) } : item));

/** Statements that put items in a link's list, numbered from `from`. D1 takes at most 100 values each: 30 items (3 each) at a time. */
function addItems(db, id, items, from) {
  const stmts = [];
  for (let i = 0; i < items.length; i += 30) {
    const part = items.slice(i, i + 30);
    stmts.push(db.prepare(`INSERT INTO link_job_items (job_id, n, item) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`)
      .bind(...part.flatMap((it, k) => [id, from + i + k, JSON.stringify(it)])));
  }
  return stmts;
}

/** Looks again at one link that is all in and whose time has come (one index row when there is none). Answers whether it did. */
export async function recheckDue(env, { fetchImpl = fetch, now = new Date() } = {}) {
  const due = await env.DB.prepare(`SELECT id FROM link_jobs INDEXED BY link_jobs_recheck
    WHERE recheck_at IS NOT NULL AND recheck_at <= ? AND status = 'done' ORDER BY recheck_at LIMIT 1`).bind(nowIso(now)).first();
  if (!due) return false;
  const r = await checkNow(env, due.id, { fetchImpl, now });
  console.log('Link checked again', JSON.stringify({ found: r?.found, error: r?.error }));
  return true;
}

/**
 * Looks at a link again now and queues what turned up since, in the same group. Ones that
 * didn't come through before are tried again too. Answers { job, found, total } or { error }, or null if there's no such link.
 */
export async function checkNow(env, id, { fetchImpl = fetch, now = new Date() } = {}) {
  const db = env.DB;
  const row = await db.prepare('SELECT url, meta, status, failed, recheck_at, recheck_wait, checked_at FROM link_jobs WHERE id = ?').bind(id).first();
  if (!row) return null;
  if (!row.recheck_at) return { job: await jobById(db, id), found: 0, total: 0 };
  // The next time is set first, so two runners don't both do this one, and one that stops part way is tried again.
  const next = nowIso(new Date(now.getTime() + RETRY_MS));
  const mine = await db.prepare('UPDATE link_jobs SET recheck_at = ?, checked_at = ? WHERE id = ? AND recheck_at = ? RETURNING id')
    .bind(next, nowIso(now), id, row.recheck_at).first();
  if (!mine) return { job: await jobById(db, id), found: 0, total: 0 };
  // Asked for ahead of the planned look (still coming in, or not time yet): that one still happens.
  const early = row.status !== 'done' || row.recheck_at > nowIso(now);
  // Nothing more: that was the last look.
  const settle = () => db.prepare('UPDATE link_jobs SET recheck_at = ? WHERE id = ? AND recheck_at = ?')
    .bind(early ? row.recheck_at : null, id, next).run();
  // Read before looking: an item that finishes meanwhile is then either in this list or known as brought in.
  const { results: listed } = await db.prepare('SELECT item FROM link_job_items WHERE job_id = ?').bind(id).all();
  const coming = new Set(listed.map((r) => JSON.parse(r.item).source));
  const look = await lookLink(env, row.url, fetchImpl).catch((err) => {
    console.error('Looking at a link again failed', err);
    return { error: 'That link couldn’t be read just now. Please try again later.' };
  });
  if (look.error) {
    if (row.checked_at || early) await settle(); // the first look gets one more try
    return { error: look.error };
  }
  const items = withLocalDates(look, JSON.parse(row.meta).timeZone || 'UTC').filter((i) => !coming.has(i.source));
  if (items.length) {
    const { from } = await db.prepare(`SELECT MAX(total, COALESCE((SELECT MAX(n) + 1 FROM link_job_items WHERE job_id = ?), 0)) AS "from"
      FROM link_jobs WHERE id = ?`).bind(id, id).first();
    await db.batch([
      ...addItems(db, id, items, from),
      db.prepare(`UPDATE link_jobs SET total = total - failed + ?, late = late + MAX(0, ? - failed), failed = 0, title = COALESCE(?, title),
        line = CASE WHEN status = 'done' THEN ? ELSE line END, finished_at = NULL, updated_at = ?,
        status = CASE WHEN status = 'done' THEN 'waiting' ELSE status END WHERE id = ? AND status != 'stopped'`)
        .bind(items.length, items.length, look.title || null, now.getTime(), nowIso(now), id),
    ]);
  }
  // Ones that failed before and are tried again don't count as more turning up.
  if (items.length <= row.failed || row.status !== 'done') await settle();
  else {
    const wait = row.recheck_wait ? WAIT_MIN[1] : WAIT_MIN[0]; // counted again from when they're all in (claimNext)
    await db.prepare('UPDATE link_jobs SET recheck_at = ?, recheck_wait = ? WHERE id = ? AND recheck_at IS NOT NULL')
      .bind(nowIso(new Date(now.getTime() + wait * 60000)), wait, id).run();
  }
  return { job: await jobById(db, id), found: items.length, total: look.total };
}

/** Stops checking a link for late photos. */
export async function stopChecking(db, id) {
  await db.prepare('UPDATE link_jobs SET recheck_at = NULL WHERE id = ?').bind(id).run();
  return jobById(db, id);
}

/**
 * Links in line (in line order, the one coming in first), paused ones, then ones finished in the
 * last two days, newest first. Each in line has `place`: 1 for the one coming in, 2 for next, ...
 */
export async function listJobs(db, { now = new Date() } = {}) {
  const since = nowIso(new Date(now.getTime() - 2 * 86400000));
  const [{ results: inLine }, { results: paused }, { results: recent }] = await Promise.all([
    db.prepare(`SELECT ${JOB_COLS} FROM link_jobs INDEXED BY link_jobs_line
      WHERE status IN ('waiting', 'running') ORDER BY line LIMIT ?`).bind(LIST_LIMIT).all(),
    db.prepare(`SELECT ${JOB_COLS} FROM link_jobs INDEXED BY link_jobs_paused
      WHERE status = 'paused' ORDER BY line LIMIT ?`).bind(LIST_LIMIT).all(),
    db.prepare(`SELECT ${JOB_COLS} FROM link_jobs INDEXED BY link_jobs_recent
      WHERE created_at > ? ORDER BY created_at DESC LIMIT ?`).bind(since, LIST_LIMIT).all(),
  ]);
  const seen = new Set();
  const out = [];
  for (const r of [...inLine, ...paused, ...recent]) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(shape(r));
  }
  inLine.forEach((r, i) => { out[i].place = i + 1; });
  // Finished links: how many of their photos are still waiting in Review (one index read per waiting
  // photo, migration 0052), so a finished link stays listed (with "Add names and captions") only while some are left.
  const done = out.filter((j) => !isOpenStatus(j.status) && j.added && !j.removed);
  if (done.length) {
    const batches = [...new Set(done.map((j) => j.batchId))];
    const { results } = await db.prepare(`SELECT batch_id, COUNT(*) AS n FROM photos INDEXED BY photos_batch_pending
      WHERE faces_processed = 0 AND batch_id IN (${batches.map(() => '?').join(',')}) GROUP BY batch_id`).bind(...batches).all();
    const left = Object.fromEntries(results.map((r) => [r.batch_id, r.n]));
    for (const j of done) j.toReview = left[j.batchId] || 0;
  }
  // The links at the front with nothing left but items that stopped part way (or are taking long).
  await Promise.all(out.slice(0, Math.min(3, inLine.length)).map(async (job) => {
    const { results } = await db.prepare(`SELECT status, COUNT(*) AS n, MIN(claimed_at) AS since FROM link_job_items
      WHERE job_id = ? GROUP BY status`).bind(job.id).all();
    const by = Object.fromEntries(results.map((r) => [r.status, r]));
    if (by.waiting || !by.working) return;
    const since = Date.parse(by.working.since);
    if (since > now.getTime() - HELD_MS) return;
    job.held = { count: by.working.n, retryAt: nowIso(new Date(Math.max(now.getTime(), since + STUCK_MS))) };
  }));
  return out;
}

const cleanNote = (note) => String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) || null;

/** Sets a link's note (empty clears it), whatever the link is doing. Shown on the Upload page and in Review. */
export async function setNote(db, id, note) {
  await db.prepare('UPDATE link_jobs SET note = ? WHERE id = ?').bind(cleanNote(note), id).run();
  return jobById(db, id);
}

/** Tries a link's held items again now (ahead of the next link), each with one more chance. */
export async function retryJob(db, id, { now = new Date() } = {}) {
  await db.prepare(`UPDATE link_job_items SET claimed_at = ?, tries = MIN(tries, ${TRIES - 1})
    WHERE job_id = ? AND status = 'working'`).bind(nowIso(new Date(now.getTime() - STUCK_MS - 1000)), id).run();
  return jobById(db, id);
}

/** Pauses a link: what's on its way finishes, the rest waits (kept) while the next link comes in. */
export async function pauseJob(db, id, { now = new Date() } = {}) {
  await db.prepare(`UPDATE link_jobs SET status = 'paused', updated_at = ? WHERE id = ? AND status IN ('waiting', 'running')`)
    .bind(nowIso(now), id).run();
  return jobById(db, id);
}

/** Resumes a paused link, just behind the link coming in now (it doesn't interrupt it). */
export async function resumeJob(db, id, { now = new Date() } = {}) {
  const { results: ahead } = await db.prepare(`SELECT id, line FROM link_jobs INDEXED BY link_jobs_line
    WHERE status IN ('waiting', 'running') ORDER BY line LIMIT 2`).all();
  const others = ahead.filter((r) => r.id !== id);
  const line = !others.length ? now.getTime()
    : others.length === 1 ? others[0].line + 1
    : (others[0].line + others[1].line) / 2;
  await db.prepare(`UPDATE link_jobs SET status = 'waiting', line = ?, updated_at = ? WHERE id = ? AND status = 'paused'`)
    .bind(line, nowIso(now), id).run();
  return jobById(db, id);
}

/**
 * Cancels a link (waiting, coming in or paused): the rest isn't fetched, and pasting it again later
 * picks up the rest. With `remove` (and the photo `bucket`), the photos it already brought onto the
 * site are deleted for good, named or not; ones that were on the site before stay.
 * Answers the job and `removed` (how many).
 */
export async function cancelJob(db, id, { remove = false, bucket = null, now = new Date() } = {}) {
  const at = nowIso(now);
  await db.batch([
    db.prepare(`UPDATE link_jobs SET status = 'stopped', recheck_at = NULL, removed = ?, updated_at = ?, finished_at = ?
      WHERE id = ? AND status IN ('waiting', 'running', 'paused')`).bind(remove ? 1 : 0, at, at, id),
    db.prepare(`DELETE FROM link_job_items WHERE job_id = ? AND (status = 'waiting' OR claimed_at < ?)`)
      .bind(id, nowIso(new Date(now.getTime() - STUCK_MS))),
  ]);
  let removed = 0;
  if (remove) removed = await deleteAdded(db, bucket, id);
  return { job: await jobById(db, id), removed };
}

/** Kept for older pages still showing Stop: the same as Cancel without removing anything. */
export async function stopJob(db, id, opts) {
  return (await cancelJob(db, id, opts)).job;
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

const JOB_COLS = 'id, url, kind, title, status, total, added, dup, failed, last_error, batch_id, created_by, created_at, finished_at, removed, note, recheck_at, checked_at, late';

function shape(r) {
  return { id: r.id, url: r.url, kind: r.kind, title: r.title, status: r.status, total: r.total, added: r.added,
    dup: r.dup, failed: r.failed, left: Math.max(0, r.total - r.added - r.dup - r.failed), error: r.last_error,
    batchId: r.batch_id, by: r.created_by, createdAt: r.created_at, finishedAt: r.finished_at, removed: !!r.removed, note: r.note || '',
    recheckAt: r.recheck_at, checkedAt: r.checked_at, late: r.late };
}

async function jobById(db, id) {
  const r = await db.prepare(`SELECT ${JOB_COLS} FROM link_jobs WHERE id = ?`).bind(id).first();
  return r && shape(r);
}

const nextOpenJob = (db) => db.prepare(`SELECT id, meta FROM link_jobs INDEXED BY link_jobs_line
  WHERE status IN ('waiting', 'running') ORDER BY line LIMIT 1`).first();

/**
 * Deletes the photos a link brought in, for good (TRASH_LIMIT at a time): through the Trash, so
 * every table and file goes the usual way, then straight out of it. Pasting the link again brings
 * them back. Answers how many went.
 */
async function deleteAdded(db, bucket, jobId) {
  let count = 0;
  for (;;) {
    const { results } = await db.prepare(`SELECT p.id FROM link_job_photos l JOIN photos p ON p.id = l.photo_id
      WHERE l.job_id = ? LIMIT ?`).bind(jobId, TRASH_LIMIT).all();
    if (!results.length) return count;
    const ids = await deleteForGood(db, bucket, results.map((x) => x.id));
    if (!ids) return count;
    count += ids;
  }
}

async function deleteForGood(db, bucket, photoIds) {
  const r = await moveToTrash(db, { photoIds });
  if (!r.count) return 0;
  if (bucket) await purgeTrash(db, bucket, { photoIds });
  await db.prepare(`DELETE FROM link_imports WHERE photo_id IN (${photoIds.map(() => '?').join(',')})`).bind(...photoIds).run();
  return r.count;
}

/**
 * Claims the next item of the link at the front of the line. Links never overlap: while the front
 * link's last items are still on their way, nothing is claimed (the next link waits its turn).
 * A link with nothing left in it is marked finished, and the next one in line moves up.
 */
async function claimNext(db, now) {
  const at = nowIso(now);
  const { results: jobs } = await db.prepare(`SELECT id, meta FROM link_jobs INDEXED BY link_jobs_line
    WHERE status IN ('waiting', 'running') ORDER BY line LIMIT 5`).all();
  for (const job of jobs) {
    const take = (r) => ({ jobId: job.id, meta: JSON.parse(job.meta), n: r.n, item: JSON.parse(r.item), tries: r.tries });
    const claimed = await db.prepare(`UPDATE link_job_items SET status = 'working', tries = tries + 1, claimed_at = ?
      WHERE job_id = ? AND n = (SELECT n FROM link_job_items WHERE job_id = ? AND status = 'waiting' ORDER BY n LIMIT 1)
      AND status = 'waiting' RETURNING n, item, tries`).bind(at, job.id, job.id).first();
    if (claimed) {
      await db.prepare(`UPDATE link_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'waiting'`).bind(at, job.id).run();
      return take(claimed);
    }
    // Nothing waiting. Items still on their way elsewhere keep the link open (and the next link waiting),
    // unless one was left behind by a runner that stopped part way; then it's tried again, a few times at most.
    const { results: working } = await db.prepare(`SELECT n, tries, claimed_at FROM link_job_items
      WHERE job_id = ? AND status = 'working' ORDER BY claimed_at LIMIT 10`).bind(job.id).all();
    // Items still on their way don't hold up the next link: it starts (as before PR 122), and these
    // come first again once they're due for another try.
    let onTheirWay = 0;
    for (const w of working) {
      if (Date.parse(w.claimed_at) > now.getTime() - STUCK_MS) { onTheirWay++; continue; }
      if (w.tries >= TRIES) {
        await finishItem(db, job.id, w.n, { error: 'It kept stopping part way through.' }, now);
        continue;
      }
      const again = await db.prepare(`UPDATE link_job_items SET tries = tries + 1, claimed_at = ?
        WHERE job_id = ? AND n = ? AND claimed_at = ? RETURNING n, item, tries`).bind(at, job.id, w.n, w.claimed_at).first();
      if (again) return take(again);
      onTheirWay++; // another runner took it first
    }
    if (onTheirWay || working.length === 10) continue;
    await db.prepare(`UPDATE link_jobs SET status = 'done', updated_at = ?, finished_at = ?,
      recheck_at = CASE WHEN recheck_at IS NOT NULL AND recheck_wait IS NOT NULL
        THEN strftime('%Y-%m-%dT%H:%M:%SZ', ?, '+' || recheck_wait || ' minutes') ELSE recheck_at END WHERE id = ? AND status IN ('waiting', 'running')
      AND NOT EXISTS (SELECT 1 FROM link_job_items WHERE job_id = ?)`) // a check for late photos may have just added some
      .bind(at, at, at, job.id, job.id).run();
  }
  return null;
}

async function bringIn(env, store, claim, { fetchImpl, pause }) {
  const job = await env.DB.prepare('SELECT url, status FROM link_jobs WHERE id = ?').bind(claim.jobId).first();
  if (!job || job.status === 'stopped') {
    await env.DB.prepare('DELETE FROM link_job_items WHERE job_id = ? AND n = ?').bind(claim.jobId, claim.n).run();
    return;
  }
  if (job.status === 'paused') {
    // Paused between the claim and now: leave it for when the link is resumed.
    await env.DB.prepare(`UPDATE link_job_items SET status = 'waiting', tries = tries - 1, claimed_at = NULL WHERE job_id = ? AND n = ?`)
      .bind(claim.jobId, claim.n).run();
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
  // Cancelled with "remove what came in" while this one was on its way: it's deleted too.
  if (r.id && !r.duplicate) {
    const now = await env.DB.prepare('SELECT status, removed FROM link_jobs WHERE id = ?').bind(claim.jobId).first();
    if (now?.status === 'stopped' && now.removed) await deleteForGood(env.DB, env.PHOTOS, [r.id]);
  }
}

async function finishItem(db, jobId, n, r, now) {
  const col = r.error ? 'failed' : r.duplicate && !r.mine ? 'dup' : 'added';
  await db.batch([
    ...(r.id && !r.error && !r.duplicate ? [db.prepare('INSERT OR IGNORE INTO link_job_photos (job_id, photo_id) VALUES (?, ?)').bind(jobId, r.id)] : []),
    db.prepare(`UPDATE link_jobs SET ${col} = ${col} + 1, updated_at = ?${r.error ? ', last_error = ?' : ''} WHERE id = ?`)
      .bind(...[nowIso(now), ...(r.error ? [String(r.error).slice(0, 300)] : []), jobId]),
    db.prepare('DELETE FROM link_job_items WHERE job_id = ? AND n = ?').bind(jobId, n),
  ]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
