import { mergeDuplicate } from './duplicates.js';
import { withSiteNav } from './site-nav.js';
import { saveFingerprint, listMerges, splitMerge } from './near-dupes.js';
import { parseQuery, buildWhere, similarShown } from './search.js';
import { ingestEmail, bareAddress, cleanTag, saveMedia, mediaType, originalKey, naive } from './ingest.js';
import { EmailMessage } from 'cloudflare:email';
import { confirmationText, buildReplyMime } from './reply.js';
import { bulkEdit, REVIEWED_NOW } from './bulk.js';
import { moveToTrash, purgeTrash, trashRoutes, TRASH_DAYS } from './trash.js';
import { refreshStaleSamples, staleStatement } from './face-samples.js';
import { saveFaces, addFaces, getFaces, assignFace, unmarkFace, unmarkGoneStatements, faceCandidates, unscanned, confirmSuggestedStatements, dropGuessesStatements, forgetPersonFacesStatements, setPetStatements, setNoFacesStatements, fixRepeatedFaces, markedFaces, blankMarkedFaces, fillMarkedFace, setFaceAside, petsToRecrop, saveRecropped, petsToRecheck, saveRecheck, KINDS } from './photo-faces.js';
import { editPhoto, viewerPhoto } from './photo-edit.js';
import { datesAdminRoutes, uploadDates } from './dates.js';
import { dateFromStored, redatePhotos } from './redate.js';
import { NEEDS_DATE_SOURCES } from '../public/date-input.js';
import { socialRoutes, socialAdminRoutes, sendDigest } from './social.js';
import { saveJpegCopy, heicPending, MAX_JPEG_BYTES } from './heic.js';
import { applyBirthdayTags } from './birthday-tags.js';
import { familyMayUse, FAMILY_UNDO_MINUTES } from './family-access.js';
import { whoForPassword, hasPassword, passwordRoutes, loginRoutes } from './passwords.js';
import { makeSessionCookie, clearSessionCookie, sessionRole, sessionLogin, modeCookie } from './auth.js';
import { demoAvailable, demoEnv, demoRoutes, nightlyDemoReset, DEMO_RESET_HOUR_UTC, DEMO_PAGE_SCRIPT } from './demo.js';
import { runBackup, sendMonthlyReport, backupAdmin, HOURLY_CRON } from './backup.js';
import { weeklyRoutes, unsubscribe, sendWeekly } from './weekly.js';
import { bookRoutes } from './book.js';
import { recapRoutes } from './recap.js';
import { storyRoutes } from './stories.js';
import { quoteRoutes } from './quotes.js';
import { slideshowPhotos } from './slideshow.js';
import { listAlbums, addAlbumFilter } from './albums.js';
import { familyAlbumRoutes, favoriteColumn } from './family-albums.js';
import { tagAdminRoutes } from './tag-admin.js';
import { sharedRoutes, shareApiRoutes, removeEndedFiles, removeStrayFiles } from './share.js';
import { withSettings, learnSiteUrl, noteEmail, loadSettings, saveSetting } from './settings.js';
import { setupRoutes } from './setup.js';
import { updateRoutes } from './updates.js';
import { labelRoutes, LABELS_JSON, NEEDS_LABELS } from './labels.js';
import { vectorRoutes } from './vectors.js';
import { lookForRoutes, refreshExamples } from './look-for.js';
import { tagLookRoutes } from './tag-looks.js';
import { recentlyTagged, peopleTogether, peopleNear } from './recent-people.js';
import { checkRoutes, minutesAgo, HEIC_GRACE_MINUTES, PENDING_COLUMNS, pendingRow } from './photo-checks.js';
import { nearSql, nearbyCount, photoPlace, NEARBY_METERS } from './nearby.js';
import { lookLink, fetchLinkItem } from './link-import.js';
import { dropboxLinksAdmin } from './link-services/dropbox-admin.js';
import { queueLink, listJobs, setNote, recheckDue, checkNow, stopChecking, stopJob, pauseJob, resumeJob, retryJob, cancelJob, runLinkQueue, anyQueued, LINK_CRON } from './link-queue.js';
import { cachedRead, allTags, tagList, noteTags } from './read-cache.js';
import { anyPlacesWaiting, nameWaitingPlaces } from './places.js';
import { namedPlaceRoutes } from './named-places.js';
import { mediaKindParam, mediaKindSql, mediaKindsPresent } from './media-kind.js';
import { tileKey, thumbForTile } from './tiles.js';
import { withDbTiming, timingHeader } from './db-timing.js';
import { versionedCode, withVersionedCode, freshPageRequest } from './code-files-serve.js';
import { reviewOrder, reviewListSql, placeGroupedList } from './review-order.js';
import { speedRoutes } from './speedtest.js';
import { manifest, makePhoneKey, listPhoneKeys, stopPhoneKey, findPhoneKey, batchFor, notePhoneUpload, readSentFile } from './phone-app.js';

// Sent on every response so nothing is indexed, archived, or shown in image search.
const NO_INDEX = 'noindex, nofollow, noarchive, nosnippet, noimageindex';
const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';
// Pages and files reachable without logging in.
// The app icons too: phones fetch them without the login cookie when adding the site to the home screen.
const PUBLIC_PATHS = new Set(['/login', '/login.html', '/style.css', '/robots.txt', '/favicon.svg',
  '/app-icon-192.png', '/app-icon-512.png', '/app-icon-maskable.png', '/apple-touch-icon.png']);
const MAX_THUMB_BYTES = 2_000_000;
const MAX_TILE_BYTES = 500_000;
// Admin-only pages and the asset each one is served from.
const ADMIN_PAGES = new Map([
  ['/admin', '/admin'], ['/admin.html', '/admin'],
  ['/fixes', '/fixes'], ['/fixes.html', '/fixes'],
  ['/trash', '/trash'], ['/trash.html', '/trash'],
  ['/admin/people', '/people'], ['/people.html', '/people'],
  ['/admin/tags', '/tags'], ['/tags.html', '/tags'],
  // One page each for what used to be sections of the long Admin page (public/admin-*.html).
  ...['senders', 'passwords', 'photo-search', 'backup', 'dropbox-links', 'updates']
    .flatMap((p) => [[`/admin/${p}`, `/admin-${p}`], [`/admin-${p}.html`, `/admin-${p}`]]),
  ['/setup', '/setup'], ['/setup.html', '/setup'],
]);
// Pages everyone signed in can use, and the asset each one is served from.
const FAMILY_PAGES = new Map([['/admin/review', '/review'], ['/review', '/review'], ['/review.html', '/review'],
  ['/speed', '/speed'], ['/speed.html', '/speed']]);
// When each request arrived, for the speed test page (src/speedtest.js) to tell start-up time apart.
const arrivedAt = new WeakMap();
const PENDING_LIMIT = 300;
// How many recently approved photos Review's "Recently approved" shows.
const RECENTLY_REVIEWED = 120;
// Once a day: email the admin a summary of new suggested fixes (if there are any). Must match wrangler.jsonc.
const DAILY_HOUR_UTC = 14; // the hourly run at 14:23 UTC (morning in the US) does the daily, weekly and monthly jobs

export default {
  async fetch(request, rawEnv, ctx) {
    request = freshPageRequest(request); // pages are rewritten below, so always send the page itself
    arrivedAt.set(request, Date.now());
    // Site name, address, admin's name and login secret, from the Getting started page (src/settings.js).
    const realEnv = await withSettings(rawEnv);
    const learn = learnSiteUrl(rawEnv, new URL(request.url)).catch((err) => console.error('Site address not saved', err));
    if (ctx?.waitUntil) ctx.waitUntil(learn); else await learn;
    // A demo login (tester password) runs everything against the demo's own database and bucket
    // (src/demo.js), so nothing below can reach the family's photos from it.
    // API answers say how long the database took (Server-Timing, src/db-timing.js).
    const isApi = new URL(request.url).pathname.startsWith('/api/');
    const dbTime = { queries: 0, ms: 0 };
    const baseEnv = await envFor(request, realEnv);
    const env = isApi ? withDbTiming(baseEnv, dbTime) : baseEnv;
    const res = await handle(request, env, ctx).catch((err) => {
      console.error(err);
      return json({ error: 'Something went wrong' }, 500);
    });
    // Something about photos or people changed: tag new birthday photos (cheap, one query when none).
    // A change to one photo looks at that photo only; the background helper's to-do list isn't a change.
    // Uploads are left to the hourly run: a few hundred files each looking through every birthday added up.
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET' && res.ok && /^\/api\/(admin\/|photos\/)/.test(pathname) && !pathname.startsWith('/api/admin/checks')) {
      const one = pathname.match(/^\/api\/(?:admin\/)?photos\/([\w-]+)(\/|$)/);
      const work = applyBirthdayTags(env.DB, one ? { photoIds: [one[1]] } : {}).catch((err) => console.error('Birthday tags failed', err));
      if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
    }
    let out = new Response(res.body, res);
    if (env.DEMO && (out.headers.get('Content-Type') || '').startsWith('text/html') && typeof HTMLRewriter !== 'undefined') {
      out = new HTMLRewriter().on('body', { element: (el) => el.append(DEMO_PAGE_SCRIPT, { html: true }) }).transform(out);
    }
    // The same header, section tabs and ☰ menu on every page (src/site-nav.js, public/nav.js).
    if (out.status === 200 && (out.headers.get('Content-Type') || '').startsWith('text/html')) out = withSiteNav(out, new URL(request.url));
    if (isApi && !out.headers.has('Server-Timing')) out.headers.set('Server-Timing', timingHeader(dbTime, Date.now() - arrivedAt.get(request)));
    // Scripts from /v/<version>/, kept by browsers for a year, and all loaded at once (src/code-files-serve.js).
    if (out.status === 200 && (out.headers.get('Content-Type') || '').startsWith('text/html')) out = withVersionedCode(out);
    out.headers.set('X-Robots-Tag', NO_INDEX);
    out.headers.set('Referrer-Policy', 'no-referrer');
    out.headers.set('X-Content-Type-Options', 'nosniff');
    out.headers.set('X-Frame-Options', 'DENY');
    return out;
  },

  // Runs for each email that Cloudflare Email Routing sends to this Worker.
  async email(message, rawEnv, ctx) {
    const env = await withSettings(rawEnv);
    const sender = bareAddress(message.from);
    const allowed = await env.DB.prepare('SELECT name FROM senders WHERE email = ?').bind(sender).first();
    // Shows the Getting started page that the photo address works, and who was turned away.
    await noteEmail(env.DB, { to: bareAddress(message.to), from: sender, allowed: !!allowed });
    if (!allowed) {
      await message.raw.cancel().catch(() => {}); // we never read it; release the stream
      message.setReject('This address only accepts photos from family members.');
      return;
    }
    const raw = await new Response(message.raw).arrayBuffer();
    const summary = await ingestEmail(raw, { sender, store: d1Store(env),
      // Shared Dropbox folders and iCloud albums in the email go into the link queue (src/link-queue.js).
      queueLink: (link, meta) => queueLink(env, link, meta) });
    if (summary.queued?.some((q) => !q.nothing)) keepLinksGoing(env, ctx, 25000);
    console.log(`Saved ${summary.saved.length}, duplicates ${summary.duplicates.length}, from ${sender}`);
    if (summary.saved.length) await applyBirthdayTags(env.DB).catch((err) => console.error('Birthday tags failed', err));

    // Never answer automated mail, so two robots can't reply to each other forever.
    const auto = message.headers.get('Auto-Submitted');
    if ((auto && auto !== 'no') || message.headers.get('List-Id')) return;
    try {
      const siteUrl = env.SITE_URL || `https://${message.to.split('@')[1]}`;
      const mime = buildReplyMime({
        from: message.to, to: message.from, subject: summary.subject,
        inReplyTo: message.headers.get('Message-ID') || summary.messageId,
        text: confirmationText(summary, siteUrl),
      });
      await message.reply(new EmailMessage(message.to, message.from, mime));
    } catch (err) {
      console.error('Confirmation reply failed', err); // photos are saved either way
    }
  },

  // Runs on the two schedules in wrangler.jsonc ("triggers"): every minute for queued links, and
  // hourly for everything else, which picks its daily, weekly and monthly jobs by the time (UTC).
  async scheduled(event, rawEnv, ctx) {
    const env = await withSettings(rawEnv);
    if (event.cron === LINK_CRON) {
      // Links queued on the Upload page carry on with no page open (src/link-queue.js). Most minutes: one index row.
      // Album and folder links are looked at again for late photos first; that takes some of the run's outside fetches.
      const checked = await recheckDue(env).catch((err) => { console.error('Link check failed', err); return true; });
      if (await anyQueued(env.DB)) {
        const r = await runLinkQueue(env, d1Store(env), { budgetMs: 50000, ...(checked ? { maxItems: 6 } : {}) }).catch((err) => ({ error: String(err) }));
        console.log('Link imports', JSON.stringify(r));
        return;
      }
      // Names where new photos were taken, for search ("Michigan", "Holiday World"; src/places.js). Most minutes: one index row.
      if (await anyPlacesWaiting(env.DB)) {
        const r = await nameWaitingPlaces(env.DB, { budgetMs: 20000 }).catch((err) => ({ error: String(err) }));
        console.log('Places', JSON.stringify(r));
      }
      return;
    }
    if (event.cron !== HOURLY_CRON) return;
    const at = new Date(event.scheduledTime || Date.now());
    const hour = at.getUTCHours();
    if (hour === DAILY_HOUR_UTC) {
      // Daily: email the admin a summary of new suggested fixes, if any.
      ctx.waitUntil(sendDigest(env).catch((err) => console.error('Daily summary failed', err)));
      // Photos in the Trash longer than TRASH_DAYS are removed for good, files and all.
      ctx.waitUntil(purgeTrash(env.DB, env.PHOTOS, { olderThanDays: TRASH_DAYS })
        .then((r) => r.count && console.log(`Trash: removed ${r.count} for good`))
        .catch((err) => console.error('Trash clean-up failed', err)));
      // Files shared from Upload without adding them to the site go once their link has ended.
      ctx.waitUntil(removeEndedFiles(env).then(() => removeStrayFiles(env))
        .catch((err) => console.error('Shared file clean-up failed', err)));
      // Sundays: the weekly "new photos" email to everyone on its list (src/weekly.js).
      if (at.getUTCDay() === 0) {
        const r = await sendWeekly(env).catch((err) => ({ error: String(err) }));
        console.log('Weekly email', JSON.stringify(r));
      }
      // 1st of the month: the monthly backup summary.
      if (at.getUTCDate() === 1) await sendMonthlyReport(env).catch((err) => console.error('Monthly report failed', err));
    }
    if (hour === DEMO_RESET_HOUR_UTC) {
      // The demo site starts over every night (src/demo.js). Touches only the demo's own database and bucket.
      ctx.waitUntil(nightlyDemoReset(env).then((r) => r && console.log('Demo reset', JSON.stringify(r)))
        .catch((err) => console.error('Demo reset failed', err)));
    }
    // Once: a person guessed or marked on more than one face of a photo keeps only the closest face.
    ctx.waitUntil(fixRepeatedFacesOnce(env.DB).catch((err) => console.error('Repeated faces clean-up failed', err)));
    // Photo scanning priorities learn from photos tagged with them since (src/look-for.js).
    ctx.waitUntil(refreshExamples(env).then((n) => n && console.log(`Priorities relearned: ${n}`))
      .catch((err) => console.error('Priority examples failed', err)));
    // Also catches photos that came in by email or were tagged with someone since.
    ctx.waitUntil(applyBirthdayTags(env.DB).then((n) => n && console.log(`Birthday tags: ${n}`))
      .catch((err) => console.error('Birthday tags failed', err)));
    const r = await runBackup(env);
    console.log(`Backup: copied ${r.copied}, waiting ${r.waiting}${r.error ? `, problem: ${r.error}` : ''}`);
  },
};

/** Carries on bringing in queued links after the answer has gone (Cloudflare allows ~30 s). */
function keepLinksGoing(env, ctx, budgetMs) {
  if (!ctx?.waitUntil) return;
  ctx.waitUntil(runLinkQueue(env, d1Store(env), { budgetMs }).catch((err) => console.error('Link imports failed', err)));
}

async function fixRepeatedFacesOnce(db) {
  if ((await loadSettings(db)).repeated_faces_fixed) return;
  const n = await fixRepeatedFaces(db);
  await saveSetting(db, 'repeated_faces_fixed', new Date().toISOString());
  console.log(`Repeated faces: ${n} changed`);
}

function d1Store(env) {
  const tagStmts = (id, tags) => tags.map((t) => env.DB.prepare('INSERT OR IGNORE INTO tags (photo_id, tag) VALUES (?, ?)').bind(id, t));
  const peopleStmts = (id, ids) => ids.map((pid) => env.DB.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(id, pid));
  return {
    putObject: (key, bytes, contentType) => env.PHOTOS.put(key, bytes, { httpMetadata: { contentType } }),
    listPeople: async () => (await env.DB.prepare('SELECT id, name FROM people').all()).results,
    // Also knows the files of copies that were merged into another photo (src/near-dupes.js).
    findByHash: async (hash) => (await env.DB.prepare(`SELECT id FROM photos WHERE hash = ?1
      UNION ALL SELECT photo_id FROM photo_hashes WHERE hash = ?1 LIMIT 1`).bind(hash).first())?.id || null,
    async insertPhoto(row, tags, personIds) {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO photos (id, r2_key, content_type, taken_at, taken_at_source, lat, lon, caption, sender, hash, batch_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(row.id, row.r2_key, row.content_type, row.taken_at, row.taken_at_source, row.lat, row.lon, row.caption, row.sender, row.hash, row.batch_id),
        ...tagStmts(row.id, tags),
        ...peopleStmts(row.id, personIds),
      ]);
      await noteTags(env, tags);
    },
    mergeInto: (id, tags, personIds, caption) => mergeDuplicate(env.DB, id, { tags, personIds, caption }),
  };
}

/**
 * Which stores a request may use: the family's, or for a demo login (and the demo's share links)
 * only the demo's. Logging in and out always use the real settings, where the passwords are.
 */
async function envFor(request, env) {
  if (!demoAvailable(env)) return env;
  const path = new URL(request.url).pathname;
  if (path.startsWith('/s/')) return path.startsWith('/s/demo.') ? demoEnv(env) : env;
  if (path === '/login' || path === '/logout' || path === '/unsubscribe') return env;
  return (await sessionRole(request, env)) === 'demo' ? demoEnv(env) : env;
}

async function handle(request, env, ctx = null) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/robots.txt') return new Response(ROBOTS_TXT, { headers: { 'Content-Type': 'text/plain' } });

  if (path === '/login' && request.method === 'POST') return login(request, env);
  // From the weekly email; works without the password (the link carries a secret token).
  if (path === '/unsubscribe') return unsubscribe(request, url, env);
  // Share links (src/share.js): one photo or album, without the password (the link carries a secret token).
  if (path.startsWith('/s/')) {
    const res = await sharedRoutes(request, url, env);
    if (res) return res;
  }
  if (path === '/logout') {
    const headers = new Headers({ Location: '/login' });
    headers.append('Set-Cookie', clearSessionCookie());
    headers.append('Set-Cookie', modeCookie(null));
    return new Response(null, { status: 303, headers });
  }
  if (PUBLIC_PATHS.has(path)) {
    return env.ASSETS.fetch(request);
  }
  // The site's own scripts under /v/<version>/ (public, like /app.js itself).
  const code = await versionedCode(path, url, env);
  if (code) return code;
  // The phone app (src/phone-app.js). The manifest names the site and its icons, nothing more, and
  // phones read it without the login cookie.
  if (path === '/manifest.webmanifest') {
    return new Response(JSON.stringify(manifest(env)), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' } });
  }
  // Android sharing normally never reaches here: the app's service worker (public/sw.js) takes the files.
  // When it hasn't started yet, say so on the Upload page instead of losing the share silently.
  if (path === '/share-target') return Response.redirect(new URL('/upload?shared=none', url).toString(), 303);
  // The iPhone share button (Apple Shortcut): adds one photo with a person's own upload link, no password.
  const phoneUp = path.match(/^\/api\/phone-upload\/([^/]+)$/);
  if (phoneUp) return phoneUpload(request, env, phoneUp[1]);

  const session = await sessionLogin(request, env);
  let role = session?.role ?? null;
  // A named admin login (Admin › Passwords › More logins) uploads under its own name, not the main admin's.
  if (session?.login && role === 'admin') env = { ...env, LOGIN_NAME: session.login.name };
  // Demo logins can use every tool, admin ones too, but only inside the demo. A demo cookie
  // never counts for anything on the family's own stores.
  if (role === 'demo') role = env.DEMO ? 'admin' : null;
  else if (env.DEMO) role = null;
  if (!role) {
    if (path.startsWith('/api/') || path.startsWith('/media/')) return json({ error: 'Please log in' }, 401);
    // Photos shared to the phone app before logging in wait on the Upload page; come back there after.
    return Response.redirect(new URL(path === '/upload' ? '/login?next=upload' : '/login', url).toString(), 303);
  }

  if (path.startsWith('/media/')) return media(path.slice('/media/'.length), env, request);
  if (path === '/api/me') {
    // The admin's pinned people come along (from the settings already loaded for this request), so
    // the same names are pinned on every computer the admin logs in on. Family pins stay per device.
    const pins = role === 'admin' ? await adminPins(env) : undefined;
    return json({ role, siteName: env.SITE_NAME || 'Family Photos', ...(role === 'admin' ? { adminName: adminName(env), pins } : {}), ...(env.DEMO ? { demo: true } : {}) });
  }
  if (path.startsWith('/api/demo/')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    return demoRoutes(request, url, env);
  }
  if (path === '/api/photos' && request.method === 'GET') return listPhotos(url, env);
  if (path === '/api/filters' && request.method === 'GET') return filters(env);
  // Every tag, most used first, for the suggestions under tag boxes (src/read-cache.js tagList).
  // The speed test page's timings (src/speedtest.js).
  if (path.startsWith('/api/speed/')) {
    const r = await speedRoutes(request, path, env, Date.now() - (arrivedAt.get(request) ?? Date.now()));
    if (r) return r;
  }
  // Who is often tagged together, for the order of names when tagging people (src/recent-people.js).
  if (path === '/api/people-together' && request.method === 'GET') return json({ together: await peopleTogether(env) });
  if (path === '/api/tags' && request.method === 'GET') return json({ tags: await tagList(env) });
  // Who is usually where this photo was taken, for the order of names when tagging it.
  const mw = request.method === 'GET' && path.match(/^\/api\/photos\/([\w-]+)\/people-near$/);
  if (mw) return json({ near: await peopleNear(env, mw[1]) });
  // How many other photos were taken near this one (for "See more photos from this location").
  const mn = request.method === 'GET' && path.match(/^\/api\/photos\/([\w-]+)\/nearby$/);
  if (mn) return json({ count: await nearbyCount(env.DB, mn[1]), meters: NEARBY_METERS });
  // A JPEG copy of an iPhone (HEIC) photo, made in whichever browser could open it. Only accepted
  // once per photo, and only for HEIC photos, so it can't replace a picture.
  const mj = request.method === 'PUT' && path.match(/^\/api\/photos\/([\w-]+)\/jpeg$/);
  if (mj) {
    if (!sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    if (Number(request.headers.get('Content-Length') || 0) > MAX_JPEG_BYTES) return json({ error: 'Photo too big' }, 413);
    const r = await saveJpegCopy(env.DB, env.PHOTOS, mj[1], await request.arrayBuffer());
    return json(r, r.error ? r.status : 200);
  }
  // A picture's fingerprint, made by whichever browser shows the photo first. May merge it with
  // another copy of the same picture.
  const mfp = request.method === 'PUT' && path.match(/^\/api\/photos\/([\w-]+)\/fingerprint$/);
  if (mfp) {
    if (!sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const { fp } = await request.json().catch(() => ({}));
    const r = await saveFingerprint(env, mfp[1], fp);
    return json(r, r.error ? r.status : 200);
  }
  // Spotted labels (src/labels.js): what a browser saw in a photo, for search. Anyone signed in.
  if (/^\/api\/labels\/(pending|claim|release)$/.test(path) || /^\/api\/photos\/[\w-]+\/labels(\/|$)/.test(path)) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await labelRoutes(request, url, env);
    if (res) return res;
  }
  // Each photo's numbers for "describe it" search (src/vectors.js). Anyone signed in.
  if (path === '/api/vectors') {
    const res = await vectorRoutes(request, url, env);
    if (res) return res;
  }
  // Tag ideas learned from photos already tagged (src/tag-looks.js). Anyone signed in.
  if (path === '/api/tag-looks') {
    const res = await tagLookRoutes(request, url, env);
    if (res) return res;
  }
  if (path.startsWith('/api/photos/') || path === '/api/comments') {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = (await socialRoutes(request, url, env)) || (await storyRoutes(request, url, env, role));
    if (res) return res;
  }
  if (path.startsWith('/api/weekly')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await weeklyRoutes(request, url, env, role);
    if (res) return res;
  }
  if (path === '/api/shares' || path.startsWith('/api/shares/')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await shareApiRoutes(request, url, env);
    if (res) return res;
  }
  if (path === '/api/book' && request.method === 'GET') return bookRoutes(url, env);
  if (path === '/api/recap' && request.method === 'GET') return recapRoutes(url, env);
  if (path === '/api/slideshow' && request.method === 'GET') return slideshowPhotos(url, env);
  if (path === '/api/albums' && request.method === 'GET') return listAlbums(env);
  // Albums the family makes by hand, and ☆ Favorite (src/family-albums.js). Anyone signed in.
  if (path === '/api/family-albums' || path.startsWith('/api/family-albums/') || path === '/api/favorites') {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await familyAlbumRoutes(request, url, env);
    if (res) return res;
  }
  // Places the family names ("Mamaw's house") around a photo's spot (src/named-places.js). Anyone signed in.
  if (path === '/api/named-places' || path.startsWith('/api/named-places/')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await namedPlaceRoutes(request, url, env, session?.login?.name || null);
    if (res) return res;
  }
  // Quotes & stories: funny things the kids said, at what age (src/quotes.js). Anyone signed in.
  if (path === '/api/quotes' || path.startsWith('/api/quotes/')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await quoteRoutes(request, url, env);
    if (res) return res;
  }
  if (path === '/api/calendar' && request.method === 'GET') return calendar(url, env);
  if (path === '/api/growing' && request.method === 'GET') return growing(url, env);
  if (path === '/api/growing/pick' && request.method === 'PUT') {
    if (!sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    return pickGrowing(request, env);
  }
  // Anyone signed in can tag people and add tags on the photo screen; it shows for everyone right away.
  const m0 = request.method === 'PUT' && path.match(/^\/api\/photos\/([\w-]+)\/people-tags$/);
  if (m0) {
    if (!sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const body = await request.json();
    const r = await editPhoto(env.DB, m0[1], { personIds: body.personIds, tags: body.tags });
    if (r.error) return json({ error: r.error }, r.status || 400);
    await noteTags(env, body.tags);
    return json({ ok: true, photo: await viewerPhoto(env.DB, m0[1]) });
  }
  if (path === '/api/phone-keys' || path.startsWith('/api/phone-keys/')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    return phoneKeyRoutes(request, url, env, path);
  }
  if (path.startsWith('/api/upload')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    return upload(request, url, env, role, ctx);
  }

  // Growing up is now a view on the timeline; old links and bookmarks land there.
  if (path === '/growing-up' || path === '/growing-up.html') {
    const to = new URL('/', url);
    to.search = url.search; to.searchParams.set('grow', '1');
    return Response.redirect(to.toString(), 302);
  }
  // "Spot things in photos" and "Things to look for" are now one Admin page.
  if (path === '/admin/photo-scan' || path === '/admin/look-for') return Response.redirect(new URL('/admin/photo-search', url).toString(), 301);
  if (FAMILY_PAGES.has(path)) return env.ASSETS.fetch(new Request(new URL(FAMILY_PAGES.get(path), url), request));

  // The family's "Things to look for" (src/look-for.js): the list for scanning, and the admin's changes.
  if (path === '/api/look-for' || path.startsWith('/api/admin/look-for')) {
    if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
    const res = await lookForRoutes(request, url, env, role);
    if (res) return res;
  }
  if (ADMIN_PAGES.has(path) || path.startsWith('/api/admin/')) {
    const familyOk = path.startsWith('/api/admin/') && familyMayUse(request.method, path.slice('/api/admin'.length));
    if (role !== 'admin' && !familyOk) {
      return path.startsWith('/api/') ? json({ error: 'Admin password required' }, 403) : Response.redirect(new URL('/login?admin=1', url).toString(), 303);
    }
    if (path.startsWith('/api/admin/')) {
      if (request.method !== 'GET' && !sameOrigin(request, url)) return json({ error: 'Bad origin' }, 403);
      if (path === '/api/admin/dropbox-links') {
        if (env.DEMO) return json({ error: 'Dropbox is turned off in the demo.' }, 403);
        return dropboxLinksAdmin(request, url, env);
      }
      if (path.startsWith('/api/admin/backup')) {
        // The demo never connects to anyone's Dropbox.
        if (env.DEMO) return json({ error: 'Dropbox backup is turned off in the demo.' }, 403);
        return backupAdmin(request, url, env);
      }
      if (path === '/api/admin/setup') {
        // Setting up the real site isn't something a tester can do.
        if (env.DEMO) return json({ error: 'Getting started is turned off in the demo.' }, 403);
        return setupRoutes(request, url, env);
      }
      if (path === '/api/admin/updates') {
        if (env.DEMO) return json({ error: 'Updates are turned off in the demo.' }, 403);
        return updateRoutes(request, url, env);
      }
      if (path === '/api/admin/pins' && request.method === 'PUT') {
        // Admin only (not in src/family-access.js): the admin's pinned people, kept for every computer.
        const { ids } = await request.json().catch(() => ({}));
        if (!Array.isArray(ids)) return json({ error: 'ids must be a list' }, 400);
        const clean = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
        await saveSetting(env.DB, ADMIN_PINS_KEY, JSON.stringify(clean));
        return json({ pins: clean });
      }
      if (path === '/api/admin/passwords') {
        // Testers are admins inside the demo, but must never change the real site's passwords.
        if (env.DEMO) return json({ error: 'Passwords can’t be changed from the demo.' }, 403);
        return passwordRoutes(request, env);
      }
      if (path === '/api/admin/logins' || path.startsWith('/api/admin/logins/')) {
        if (env.DEMO) return json({ error: 'Logins can’t be changed from the demo.' }, 403);
        return loginRoutes(request, env, path);
      }
      return admin(request, url, env, role, ctx);
    }
    // Getting started is for the real site only.
    if (env.DEMO && ADMIN_PAGES.get(path) === '/setup') return Response.redirect(new URL('/admin', url).toString(), 303);
    // Assets serve admin.html at /admin, review.html at /review, fixes.html at /fixes.
    return env.ASSETS.fetch(new Request(new URL(ADMIN_PAGES.get(path), url), request));
  }

  return env.ASSETS.fetch(request);
}

const ADMIN_PINS_KEY = 'admin_pinned_people';

/** The admin's saved pinned people ids, or null if none were ever saved (so the browser sends its own). */
async function adminPins(env) {
  let raw;
  try { raw = (await loadSettings(env.DB))[ADMIN_PINS_KEY]; } catch { return null; }
  if (raw == null) return null;
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list.map(Number).filter(Number.isFinite) : null; } catch { return null; }
}

function sameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

async function login(request, env) {
  // Make a missing setup step obvious instead of looking like a wrong password.
  if (!hasPassword(env, 'family') || !hasPassword(env, 'admin') || !env.SESSION_SECRET) {
    return Response.redirect(new URL('/login?setup=1', request.url).toString(), 303);
  }
  const form = await request.formData();
  let who = await whoForPassword(env, form.get('password'));
  if (who?.role === 'demo' && !demoAvailable(env)) who = null; // tester password set, but no demo database/bucket
  const role = who?.role;
  if (!role) {
    await new Promise((r) => setTimeout(r, 1000)); // slow down password guessing
    return Response.redirect(new URL('/login?wrong=1', request.url).toString(), 303);
  }
  const next = role === 'admin' && form.get('admin') ? '/admin' : form.get('next') === 'upload' ? '/upload' : '/';
  const headers = new Headers({ Location: next });
  headers.append('Set-Cookie', await makeSessionCookie(env, role, Date.now(), who.login));
  headers.append('Set-Cookie', modeCookie(role));
  return new Response(null, { status: 303, headers });
}

// Serves a stored file. Answers "Range" requests (part of a file) too, which browsers need to jump to a
// point in a video: Safari to play one at all, and the search scanner to look at a frame every few seconds.
export async function media(key, env, request = null) {
  key = decodeURIComponent(key);
  if (!/^(originals|thumbs|tiles|stories)\/[\w./-]+$/.test(key) || key.includes('..')) return json({ error: 'Not found' }, 404);
  // A grid tile that hasn't been made yet: hand out the 800 px thumbnail instead, kept only briefly so the
  // small copy is picked up once the background helper has made it (public/tiles.js).
  if (key.startsWith('tiles/')) {
    const obj = await env.PHOTOS.get(key) || await env.PHOTOS.get(thumbForTile(key));
    if (!obj) return json({ error: 'Not found' }, 404);
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set('Cache-Control', obj.key === key ? 'private, max-age=31536000, immutable' : 'private, max-age=600');
    headers.set('ETag', obj.httpEtag);
    return new Response(obj.body, { headers });
  }
  const m = (request?.headers.get('Range') || '').match(/^bytes=(\d*)-(\d*)$/);
  let range;
  if (m && m[1]) range = { offset: Number(m[1]), ...(m[2] ? { length: Number(m[2]) - Number(m[1]) + 1 } : {}) };
  else if (m && m[2]) range = { suffix: Number(m[2]) };
  if (range && !(range.length > 0 || range.suffix > 0 || 'offset' in range && !('length' in range))) range = undefined;
  let obj;
  try {
    obj = await env.PHOTOS.get(key, range ? { range } : undefined);
  } catch {
    // A range past the end of the file.
    const head = await env.PHOTOS.head(key);
    return head ? new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${head.size}` } }) : json({ error: 'Not found' }, 404);
  }
  if (!obj) return json({ error: 'Not found' }, 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  headers.set('ETag', obj.httpEtag);
  headers.set('Accept-Ranges', 'bytes');
  if (range) {
    const size = obj.size;
    const start = range.suffix ? Math.max(0, size - range.suffix) : range.offset;
    if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const end = range.length ? Math.min(size, start + range.length) - 1 : size - 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(obj.body, { status: 206, headers });
  }
  return new Response(obj.body, { headers });
}

const PAGE_SIZE = 60;
const MAP_LIMIT = 5000;
const MAP_DETAILS_LIMIT = 100;

const sha256 = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

async function listPhotos(url, env) {
  // The family list is only needed to read a search or name a person; a plain timeline page skips it (each
  // database question is a round trip from the Worker, tens of ms when the database is in another region).
  const needPeople = !!(url.searchParams.get('q') || url.searchParams.get('person'));
  const peopleRows = needPeople ? (await env.DB.prepare('SELECT id, name, birthday FROM people').all()).results : [];
  // Every tag, for reading the search words: only needed with a search, and kept ten minutes (src/read-cache.js).
  const tagRows = url.searchParams.get('q') || url.searchParams.get('tag') ? await allTags(env) : [];
  const today = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('today') || '') ? url.searchParams.get('today') : new Date().toISOString().slice(0, 10);
  const parsed = parseQuery(url.searchParams.get('q') || '', { people: peopleRows, tags: tagRows, today });
  // Links from tag chips and older bookmarks.
  if (url.searchParams.get('tag')) parsed.tags.push(url.searchParams.get('tag'));
  if (url.searchParams.get('person')) parsed.personIds.push(Number(url.searchParams.get('person')));
  const birthdays = Object.fromEntries(peopleRows.filter((p) => p.birthday).map((p) => [p.id, p.birthday]));
  const manualOnly = url.searchParams.get('manual') === '1'; // "Only tags people added"
  const exact = url.searchParams.get('exact') === '1'; // "Exact match only": no similar words (src/similar.js)
  const how = { mode: url.searchParams.get('mode') === 'any' ? 'any' : 'all', birthdays, manualOnly, exact, knownTags: tagRows };
  // looks=1: photos the picture model picked (ids=, public/looks-like.js). They must still fit the people and
  // dates in the search, and ones its words already find are left out, since the timeline shows those.
  const looks = url.searchParams.get('looks') === '1';
  const { where, args } = buildWhere(looks ? { ...parsed, tags: [], words: [] } : parsed, how);
  if (looks) {
    const byWords = buildWhere({ ...parsed, personIds: [], ranges: [], monthDays: [], months: [], ages: [] }, how);
    if (byWords.where.length) { where.push(`NOT (${byWords.where.join(' AND ')})`); args.push(...byWords.args); }
  }
  // The map asks for every photo with a location at once.
  const geo = url.searchParams.get('geo') === '1';
  if (geo) where.push('p.lat IS NOT NULL AND p.lon IS NOT NULL');
  // One themed album (src/albums.js).
  let albumStamp = null; // a hand-made album's last change: the kept list of its photos is redone after one
  if (url.searchParams.get('album')) {
    const w = await addAlbumFilter(env.DB, url.searchParams.get('album'), where, args, env);
    if (!w) return json({ error: 'Album not found' }, 404);
    albumStamp = w.stamp ?? null;
  }
  // "Show: Photos / Videos / PDFs" on the timeline (src/media-kind.js), read from its own index.
  const kind = mediaKindParam(url.searchParams.get('type'));
  if (kind) { where.push(`${mediaKindSql()} = ?`); args.push(kind); }
  // One photo by id (links from the comments page).
  if (url.searchParams.get('id')) { where.push('p.id = ?'); args.push(url.searchParams.get('id')); }
  // Several photos by id, in timeline order: the map fetches the photos behind the pins it opens.
  if (url.searchParams.get('ids')) {
    where.push('p.id IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify(url.searchParams.get('ids').split(',').filter(Boolean).slice(0, MAP_DETAILS_LIMIT)));
  }
  // Photos taken near one photo (src/nearby.js), that photo included.
  let near = null;
  if (url.searchParams.get('near')) {
    near = await photoPlace(env.DB, url.searchParams.get('near'));
    if (!near) where.push('0');
    else { const n = nearSql(near.lat, near.lon); where.push(n.sql); args.push(...n.args); }
  }
  // "Surprise me": one photo picked at random (from the search, if there is one).
  const random = url.searchParams.get('random') === '1';
  const pageSize = geo ? MAP_LIMIT : random ? 1 : url.searchParams.get('ids') ? MAP_DETAILS_LIMIT : PAGE_SIZE;

  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  let sqlOffset = offset;
  // The matching photos for a word search (looked up in the search index, src/search-index.js) or an album are
  // worked out once and kept two minutes, so scrolling down for more doesn't search again each time.
  const matchingIds = async () => cachedRead(env, `list:${await sha256(JSON.stringify([where, args, albumStamp]))}`, 120, async () => (await env.DB.prepare(`SELECT p.id FROM photos p
      WHERE ${where.join(' AND ')} ORDER BY p.taken_at DESC, p.id`).bind(...args).all()).results.map((r) => r.id));
  if (random && !geo) {
    // Sorting every photo at random read them all for each tap. Without a search, a random row number is
    // looked up instead; with one, a photo is picked from the matching ones (worked out once, kept two minutes).
    let pick;
    if (where.length) {
      const ids = await matchingIds();
      pick = ids[Math.floor(Math.random() * ids.length)];
    } else pick = await randomPhotoId(env.DB);
    where.length = 0; args.length = 0;
    where.push('p.id = ?'); args.push(pick ?? '');
  } else if (!url.searchParams.get('id') && !url.searchParams.get('ids') && (parsed.words.length || parsed.tags.length || url.searchParams.get('album'))) {
    const ids = await matchingIds();
    where.length = 0; args.length = 0;
    where.push('p.id IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify(ids.slice(offset, offset + pageSize + 1)));
    sqlOffset = 0;
  }
  // The map draws pins only: where each photo was taken and its small picture, read from one index
  // (migrations/0031_map_pins.sql). A tapped pin fetches the full photos with ids=.
  if (geo) {
    const { results } = await env.DB.prepare(`SELECT p.id, p.lat, p.lon, p.thumb_key, p.r2_key, p.content_type FROM photos p
      WHERE ${where.join(' AND ')} ORDER BY p.taken_at DESC, p.id LIMIT ? OFFSET ?`).bind(...args, pageSize + 1, sqlOffset).all();
    // The full file's name is only needed when there's no small picture to show.
    const pins = results.slice(0, pageSize).map((r) => (r.thumb_key ? { ...r, r2_key: undefined } : r));
    return json({ pins, nextOffset: results.length > pageSize ? offset + pageSize : null });
  }
  const sql = `SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.taken_at_source, p.date_precision, p.lat, p.lon, p.place_label, p.caption, p.batch_id,
      (p.fp IS NULL AND p.content_type LIKE 'image/%' AND p.content_type NOT LIKE 'image/hei%') AS needs_fp,
      ${NEEDS_LABELS}, ${LABELS_JSON},
      COALESCE(s.name, p.sender) AS sent_by,
      (SELECT json_group_array(tag) FROM tags WHERE photo_id = p.id) AS tags,
      (SELECT json_group_array(json_object('id', pe.id, 'name', pe.name, 'birthday', pe.birthday)) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS people,
      (SELECT json_group_array(name) FROM hearts WHERE photo_id = p.id) AS hearts,
      ${favoriteColumn('p.id')},
      (SELECT COUNT(*) FROM comments WHERE photo_id = p.id) AS comment_count,
      (SELECT COUNT(*) FROM photo_stories WHERE photo_id = p.id) AS story_count,
      (SELECT COUNT(*) FROM quote_items qi JOIN quotes q ON q.id = qi.quote_id WHERE qi.photo_id = p.id AND q.deleted_at IS NULL) AS quote_count
    FROM photos p LEFT JOIN senders s ON s.email = p.sender
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${random ? 'random()' : 'p.taken_at DESC, p.id'} LIMIT ? OFFSET ?`;
  const { results } = await env.DB.prepare(sql).bind(...args, pageSize + 1, sqlOffset).all();
  const photos = results.slice(0, pageSize).map((r) => ({
    ...r, tags: JSON.parse(r.tags || '[]'), labels: JSON.parse(r.labels || '[]'), people: JSON.parse(r.people || '[]'), hearts: JSON.parse(r.hearts || '[]'), favorite: !!r.favorite,
  }));
  // Tell the page what the search was understood as, so it can show it.
  const names = Object.fromEntries(peopleRows.map((p) => [p.id, p.name]));
  const understood = {
    people: parsed.personIds.map((id) => names[id]).filter(Boolean), tags: parsed.tags, words: parsed.words, manualOnly, exact,
    similar: exact ? {} : similarShown(parsed, tagRows),
    ranges: parsed.ranges, monthDays: parsed.monthDays, months: parsed.months,
    ages: parsed.ages.map((a) => ({ name: names[a.personId], age: a.age, missingBirthday: !birthdays[a.personId] })),
    ...(url.searchParams.get('near') ? { near: { found: !!near, meters: NEARBY_METERS } } : {}),
  };
  return json({ photos, nextOffset: !random && results.length > pageSize ? offset + pageSize : null, understood });
}

/**
 * The Review page's search (?q=): the same words as the timeline's search box, read from the search index,
 * except that a person also finds photos where a face is guessed or marked as them but not yet approved.
 * Returns an SQL condition on `photos` (unaliased) and its arguments, or null with no search.
 */
async function reviewSearch(url, env) {
  const text = (url.searchParams.get('q') || '').trim().slice(0, 200);
  if (!text) return null;
  const [peopleRows, tagRows] = await Promise.all([
    env.DB.prepare('SELECT id, name, birthday FROM people').all().then((r) => r.results), allTags(env)]);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('today') || '') ? url.searchParams.get('today') : new Date().toISOString().slice(0, 10);
  const parsed = parseQuery(text, { people: peopleRows, tags: tagRows, today });
  const birthdays = Object.fromEntries(peopleRows.filter((p) => p.birthday).map((p) => [p.id, p.birthday]));
  const { where, args } = buildWhere(parsed, { birthdays, knownTags: tagRows, guessesToo: true, exact: url.searchParams.get('exact') === '1' });
  if (!where.length) return null;
  return { sql: `photos.id IN (SELECT p.id FROM photos p WHERE ${where.join(' AND ')})`, args };
}

/**
 * A photo picked at random without reading every photo: a random row number, then the first photo at or
 * after it (or before it, past the end). Photos after a gap left by a deleted one come up a little more often.
 */
export async function randomPhotoId(db, random = Math.random) {
  const { top } = (await db.prepare('SELECT MAX(rowid) AS top FROM photos').first()) || {};
  if (!top) return null;
  const at = 1 + Math.floor(random() * top);
  return (await db.prepare('SELECT id FROM photos WHERE rowid >= ? ORDER BY rowid LIMIT 1').bind(at).first())?.id
    ?? (await db.prepare('SELECT id FROM photos WHERE rowid < ? ORDER BY rowid DESC LIMIT 1').bind(at).first())?.id ?? null;
}

// Calendar page: how many photos each day of one month has, with one photo to show for it,
// plus every month that has photos so the page can jump between them.
async function calendar(url, env) {
  const month = url.searchParams.get('month');
  // Counting every month reads every photo, and the page asks again for each month it shows, so it's kept an hour.
  const months = await cachedRead(env, 'calendar-months', 3600, async () =>
    (await env.DB.prepare('SELECT substr(taken_at, 1, 7) AS month, COUNT(*) AS count FROM photos GROUP BY month ORDER BY month').all()).results);
  if (!/^\d{4}-\d{2}$/.test(month || '')) return json({ months, days: [] });
  // For each day, up to 4 photos to show in its square: most people first (ties: earliest).
  const { results } = await env.DB.prepare(`
    SELECT day, count, n, id, r2_key, thumb_key, content_type FROM (
      SELECT substr(p.taken_at, 1, 10) AS day, p.id, p.r2_key, p.thumb_key, p.content_type,
        COUNT(*) OVER (PARTITION BY substr(p.taken_at, 1, 10)) AS count,
        ROW_NUMBER() OVER (PARTITION BY substr(p.taken_at, 1, 10)
          ORDER BY (p.content_type NOT LIKE 'image/%' AND p.thumb_key IS NULL), (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) DESC, p.taken_at) AS n
      FROM photos p WHERE p.taken_at >= ? AND p.taken_at < ?
    ) WHERE n <= 4 ORDER BY day, n`).bind(`${month}-01`, `${month}-99`).all();
  const days = [];
  for (const r of results) {
    if (days.at(-1)?.day !== r.day) days.push({ day: r.day, count: r.count, photos: [] });
    days.at(-1).photos.push({ id: r.id, r2_key: r.r2_key, thumb_key: r.thumb_key, content_type: r.content_type });
  }
  return json({ months, days });
}

// Growing-up page: every photo of one person (small rows), plus the photos the family chose per period.
async function growing(url, env) {
  const person = await env.DB.prepare('SELECT id, name, birthday FROM people WHERE id = ?').bind(Number(url.searchParams.get('person'))).first();
  if (!person) return json({ error: 'Not found' }, 404);
  const [photos, picks] = await env.DB.batch([
    env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at,
        (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) AS people_count
      FROM photos p JOIN photo_people pp ON pp.photo_id = p.id AND pp.person_id = ?
      ORDER BY p.taken_at`).bind(person.id),
    env.DB.prepare('SELECT period, photo_id FROM growing_picks WHERE person_id = ?').bind(person.id),
  ]);
  return json({ person, photos: photos.results, picks: Object.fromEntries(picks.results.map((r) => [r.period, r.photo_id])) });
}

async function pickGrowing(request, env) {
  const { personId, period, photoId } = await request.json();
  // Periods: "2024" (calendar year), "2024-06" (month), "age-3" (from one birthday to the next) or
  // "agem-4" (4 months old, from Side by side).
  if (!/^(\d{4}(-\d{2})?|age-\d{1,3}|agem-\d{1,3})$/.test(period || '')) return json({ error: 'Bad period' }, 400);
  if (photoId == null) {
    await env.DB.prepare('DELETE FROM growing_picks WHERE person_id = ? AND period = ?').bind(Number(personId), period).run();
    return json({ ok: true });
  }
  const ok = await env.DB.prepare('SELECT 1 FROM photo_people WHERE photo_id = ? AND person_id = ?').bind(String(photoId), Number(personId)).first();
  if (!ok) return json({ error: 'That photo isn’t tagged with this person' }, 400);
  await env.DB.prepare(`INSERT INTO growing_picks (person_id, period, photo_id) VALUES (?, ?, ?)
    ON CONFLICT(person_id, period) DO UPDATE SET photo_id = excluded.photo_id`).bind(Number(personId), period, String(photoId)).run();
  return json({ ok: true });
}

async function filters(env) {
  // Names come fresh (someone just added stays listed); the counts, top tags and years read every photo,
  // so they're kept up to three hours (src/read-cache.js).
  const [people, types, counts] = await Promise.all([
    env.DB.prepare('SELECT id, name, birthday, growing_up FROM people ORDER BY name').all(),
    // Which kinds of file there are (photos, videos, PDFs) for the timeline's Show filter: a few rows, fresh.
    mediaKindsPresent(env.DB),
    cachedRead(env, 'filter-counts', 3 * 3600, async () => {
      const [perPerson, tags, years] = await Promise.all([
        env.DB.prepare('SELECT person_id, COUNT(*) AS count FROM photo_people GROUP BY person_id').all(),
        env.DB.prepare('SELECT tag, COUNT(*) AS count FROM tags GROUP BY tag ORDER BY count DESC, tag LIMIT 200').all(),
        env.DB.prepare("SELECT substr(taken_at, 1, 4) AS year, COUNT(*) AS count FROM photos GROUP BY year ORDER BY year DESC").all(),
      ]);
      return { perPerson: Object.fromEntries(perPerson.results.map((r) => [r.person_id, r.count])), tags: tags.results, years: years.results };
    }),
  ]);
  return json({ people: people.results.map((p) => ({ ...p, growing_up: !!p.growing_up, count: counts.perPerson[p.id] || 0 })), tags: counts.tags, years: counts.years, types });
}

async function admin(request, url, env, role = 'admin', ctx = null) {
  const path = url.pathname.slice('/api/admin'.length);
  const method = request.method;
  let m;
  const social = await socialAdminRoutes(request, path, env);
  if (social) return social;
  const dates = await datesAdminRoutes(request, path, env);
  if (dates) return dates;
  // Look again inside photos marked "needs a date" for a date the site couldn't read before.
  if (path === '/redate' && method === 'POST') {
    const { after = '' } = await request.json().catch(() => ({}));
    return json(await redatePhotos(env, after));
  }

  // New photos checked in the background by whichever browser has the site open (src/photo-checks.js).
  const checks = await checkRoutes(request, path, env, json);
  if (checks) return checks;

  // Photos still waiting for face review and a thumbnail, oldest upload first unless ?sort= says otherwise. ?count=1 gives just the number.
  // ?batch=<id>: everything from one upload (the Upload page sends people here when it finishes),
  // whether or not it has been reviewed yet; with &pending=1 only the ones not yet approved.
  if (path === '/pending' && method === 'GET') {
    const batch = url.searchParams.get('batch');
    // &pending=1 with ?batch: only the ones from it still waiting (the Upload page's "Add names and captions").
    let where = batch ? `batch_id = ?${url.searchParams.get('pending') === '1' ? ' AND faces_processed = 0' : ''}` : 'faces_processed = 0';
    const args = batch ? [String(batch).slice(0, 64)] : [];
    // Review's "Show: Photos / Videos / PDFs": only that kind (indexed, migrations/0035_review_media_kind.sql).
    const kind = mediaKindParam(url.searchParams.get('type'));
    if (kind) { where += ` AND ${mediaKindSql('photos')} = ?`; args.push(kind); }
    // Review's search box: people (their faces guessed or marked too), tags, words and dates.
    const search = await reviewSearch(url, env);
    if (search) { where += ` AND ${search.sql}`; args.push(...search.args); }
    const { total } = await env.DB.prepare(`SELECT COUNT(*) AS total FROM photos WHERE ${where}`).bind(...args).first();
    if (url.searchParams.get('count')) return json({ total });
    // Review's "Sort by" and "Group by upload" (src/review-order.js).
    const order = reviewOrder(url.searchParams);
    const columns = `${PENDING_COLUMNS}, batch_id, created_at`;
    // Group by place: photos taken close together, worked out from their positions (src/review-order.js).
    const results = order.group === 'place'
      ? await placeGroupedList(env.DB, columns, where, args, { sort: order.sort, limit: PENDING_LIMIT })
      : (await env.DB.prepare(reviewListSql(columns, where, order)).bind(...args, PENDING_LIMIT).all()).results;
    return json({ total, photos: results.map(pendingRow) });
  }

  // Photos approved most recently (Review's "Recently approved"), newest first, so one can be reopened and fixed.
  if (path === '/reviewed' && method === 'GET') {
    const kind = mediaKindParam(url.searchParams.get('type'));
    const search = await reviewSearch(url, env);
    const { results } = await env.DB.prepare(
      `SELECT ${PENDING_COLUMNS}, reviewed_at FROM photos WHERE reviewed_at IS NOT NULL AND faces_processed = 1
        ${kind ? `AND ${mediaKindSql('photos')} = ?` : ''} ${search ? `AND ${search.sql}` : ''}
        ORDER BY reviewed_at DESC, id DESC LIMIT ?`).bind(...(kind ? [kind] : []), ...(search?.args || []), RECENTLY_REVIEWED).all();
    return json({ photos: results.map(pendingRow) });
  }

  // Copies of the same picture that were merged into one, and splitting a wrong merge apart.
  if (path === '/merges' && method === 'GET') return json({ merges: await listMerges(env.DB) });
  if ((m = path.match(/^\/merges\/(\d+)\/split$/)) && method === 'POST') {
    const r = await splitMerge(env.DB, Number(m[1]));
    return json(r, r.error ? r.status : 200);
  }

  // Many photos at once: add or take off people and tags, approve, or delete.
  if (path === '/bulk' && method === 'POST') {
    const body = await request.json();
    const result = await bulkEdit(env.DB, body);
    if (!result.error) await noteTags(env, body.addTags);
    return json(result, result.error ? 400 : 200);
  }
  if (path === '/bulk-delete' && method === 'POST') {
    // Moves them to the Trash; they can be put back for TRASH_DAYS days (src/trash.js).
    const result = await moveToTrash(env.DB, await request.json());
    return json(result, result.error ? 400 : 200);
  }

  if ((m = path.match(/^\/photos\/([\w-]+)\/thumb$/)) && method === 'PUT') {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_THUMB_BYTES) return json({ error: 'Bad thumbnail' }, 400);
    const photo = await env.DB.prepare('SELECT taken_at FROM photos WHERE id = ?').bind(m[1]).first();
    if (!photo) return json({ error: 'Not found' }, 404);
    const key = `thumbs/${photo.taken_at.slice(0, 4)}/${m[1]}.jpg`;
    await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
    // A new thumbnail means the grid tile (made from it) is out of date too.
    await env.DB.prepare('UPDATE photos SET thumb_key = ?, tile_done = 0 WHERE id = ?').bind(key, m[1]).run();
    return json({ ok: true, thumb_key: key });
  }
  // The small grid copy of a photo's thumbnail (public/tiles.js), stored at tiles/... beside thumbs/...
  if ((m = path.match(/^\/photos\/([\w-]+)\/tile$/)) && method === 'PUT') {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_TILE_BYTES) return json({ error: 'Bad tile' }, 400);
    const photo = await env.DB.prepare('SELECT thumb_key FROM photos WHERE id = ?').bind(m[1]).first();
    if (!photo) return json({ error: 'Not found' }, 404);
    const key = tileKey(photo.thumb_key);
    if (!key) return json({ error: 'No thumbnail yet' }, 409);
    await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
    await env.DB.prepare('UPDATE photos SET tile_done = 1 WHERE id = ?').bind(m[1]).run();
    return json({ ok: true });
  }
  // Photos whose grid tile is still to be made, newest first (the background helper works through them).
  if (path === '/tiles' && method === 'GET') {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    const { results } = await env.DB.prepare(`SELECT id, thumb_key, content_type FROM photos INDEXED BY photos_tile_todo
      WHERE tile_done = 0 AND thumb_key IS NOT NULL ORDER BY taken_at DESC, id LIMIT ?`).bind(limit).all();
    return json({ photos: results });
  }

  // Saves who is in a photo and marks it reviewed. With `approve: false` (Review page's plain Save) the photo
  // stays waiting for review; either way, face matches for people who were unticked are forgotten.
  if ((m = path.match(/^\/photos\/([\w-]+)\/people$/)) && method === 'POST') {
    const { personIds = [], approve = true } = await request.json();
    const ids = [...new Set(personIds.map(Number).filter(Number.isInteger))];
    await env.DB.batch([
      env.DB.prepare('DELETE FROM photo_people WHERE photo_id = ?').bind(m[1]),
      ...ids.map((pid) => env.DB.prepare('INSERT OR IGNORE INTO photo_people (photo_id, person_id) VALUES (?, ?)').bind(m[1], pid)),
      // A face marked as someone who was just unticked was a wrong mark: it goes back to unmarked.
      ...(await unmarkGoneStatements(env.DB, m[1], ids)),
      ...dropGuessesStatements(env.DB, m[1]),
      ...(approve === false ? [] : [
        env.DB.prepare(`UPDATE photos SET faces_processed = 1, reviewed_at = ${REVIEWED_NOW} WHERE id = ?`).bind(m[1]),
        ...confirmSuggestedStatements(env.DB, m[1]),
      ]),
    ]);
    return json({ ok: true });
  }

  // Faces (or, under /pets, dogs and cats) found in a photo by the admin's browser, and who each is marked as.
  const what = (w) => (w === 'pets' ? 'pet' : 'face');
  if ((m = path.match(/^\/photos\/([\w-]+)\/(faces|pets)$/)) && method === 'GET') return json(await getFaces(env.DB, m[1], what(m[2])));
  if ((m = path.match(/^\/photos\/([\w-]+)\/(faces|pets)$/)) && method === 'POST') {
    const result = await saveFaces(env.DB, m[1], await request.json(), what(m[2]));
    return json(result, result.error ? (result.error === 'Not found' ? 404 : 400) : 200);
  }
  if ((m = path.match(/^\/photos\/([\w-]+)\/(faces|pets)\/more$/)) && method === 'POST') {
    const r = await addFaces(env.DB, m[1], await request.json(), what(m[2]));
    return r.error ? json({ error: r.error }, 400) : json(r);
  }
  if ((m = path.match(/^\/photos\/([\w-]+)\/(faces|pets)\/(\d+)\/assign$/)) && method === 'POST') {
    const { personId } = await request.json();
    const result = await assignFace(env.DB, m[1], Number(m[3]), Number(personId), what(m[2]));
    return json(result, result.error ? (result.error === 'Not found' ? 404 : 409) : 200);
  }
  // A wrong mark taken off ("Not <name>" on a face that was already marked).
  if ((m = path.match(/^\/photos\/([\w-]+)\/(faces|pets)\/(\d+)\/assign$/)) && method === 'DELETE') {
    const result = await unmarkFace(env.DB, m[1], Number(m[3]), what(m[2]));
    return json(result, result.error ? 404 : 200);
  }
  // Set a marked face aside so it stops teaching the site that person's face (or use it again).
  if ((m = path.match(/^\/photos\/([\w-]+)\/(faces|pets)\/(\d+)\/aside$/)) && method === 'PUT') {
    const { aside } = await request.json();
    const result = await setFaceAside(env.DB, m[1], Number(m[3]), !!aside, what(m[2]));
    return json(result, result.error ? 404 : 200);
  }
  // Marked faces stored without face data: the People page looks at them again so they count.
  if (path === '/blank-faces' && method === 'GET') return json(await blankMarkedFaces(env.DB));
  if ((m = path.match(/^\/photos\/([\w-]+)\/faces\/(\d+)\/data$/)) && method === 'PUT') {
    const { descriptor } = await request.json();
    const result = await fillMarkedFace(env.DB, m[1], Number(m[2]), descriptor);
    return json(result, result.error ? 400 : 200);
  }
  // Every face marked as a person, to check which ones teach the site their face (People page).
  if ((m = path.match(/^\/people\/(\d+)\/(faces|pets)$/)) && method === 'GET') return json(await markedFaces(env.DB, Number(m[1]), what(m[2])));
  if ((m = path.match(/^\/(face|pet)-candidates$/)) && method === 'GET') {
    const kind = url.searchParams.get('kind') === 'others' ? 'others' : 'tagged';
    return json(await faceCandidates(env.DB, Number(url.searchParams.get('person')), kind, Math.max(0, Number(url.searchParams.get('offset')) || 0), m[1]));
  }
  // iPhone (HEIC) photos that still need a JPEG copy; the background helper makes them. ?settled=1 leaves out the
  // newest ones, which the Upload page they came from is probably still doing.
  if (path === '/heic' && method === 'GET') {
    return json(await heicPending(env.DB, Math.min(200, Number(url.searchParams.get('limit')) || 50), (url.searchParams.get('skip') || '').split(',').filter(Boolean),
      url.searchParams.get('settled') ? minutesAgo(new Date(), HEIC_GRACE_MINUTES) : undefined));
  }

  // Dog and cat data to redo with the tighter crop (migration 0055); the background helper does it.
  if (path === '/pets/recrop' && method === 'GET') {
    return json(await petsToRecrop(env.DB, Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 5))));
  }
  if (path === '/pets/recrop' && method === 'POST') {
    const { items } = await request.json();
    return json(await saveRecropped(env.DB, items));
  }

  // Photos to look for dogs and cats in once more with the newer finder (migration 0057).
  if (path === '/pets/recheck' && method === 'GET') {
    return json(await petsToRecheck(env.DB, Math.min(10, Math.max(1, Number(url.searchParams.get('limit')) || 3))));
  }
  if ((m = path.match(/^\/pets\/recheck\/([\w-]+)$/)) && method === 'POST') {
    const r = await saveRecheck(env.DB, m[1], await request.json());
    return json(r, r.error ? 400 : 200);
  }

  if (path === '/unscanned' && method === 'GET') {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    const kind = url.searchParams.get('for') === 'pets' ? 'pet' : 'face';
    return json(await unscanned(env.DB, limit, (url.searchParams.get('skip') || '').split(',').filter(Boolean), kind));
  }

  if ((m = path.match(/^\/photos\/([\w-]+)$/)) && method === 'PATCH') {
    const body = await request.json();
    const r = await editPhoto(env.DB, m[1], body);
    if (r.error) return json({ error: r.error }, r.status || 400);
    await noteTags(env, body.tags);
    return json({ ok: true, photo: await viewerPhoto(env.DB, m[1]) });
  }

  // One photo to the Trash (src/trash.js).
  if ((m = path.match(/^\/photos\/([\w-]+)$/)) && method === 'DELETE') {
    const r = await moveToTrash(env.DB, { photoIds: [m[1]] });
    if (!r.count) return json({ error: 'Not found' }, 404);
    return json({ ok: true });
  }

  if (path.startsWith('/trash')) {
    const res = await trashRoutes(request, path, env, json, role === 'admin' ? {} : { withinMinutes: FAMILY_UNDO_MINUTES });
    if (res) return res;
  }

  // Admin > Tags & names: rename, merge or remove a tag or a person's name everywhere (src/tag-admin.js).
  if (path.startsWith('/tags')) {
    const res = await tagAdminRoutes(request, path, env, json);
    if (res) return res;
  }

  if (path === '/people' && method === 'GET') {
    // ?lite=1 (the background helper, every few minutes): just the face samples as saved, without
    // rebuilding them or counting everyone's photos, which reads every tagged photo.
    // ?review=1 (the Review page, which waits for this before it can check photos): no photo counts or sample
    // photo lists (Review doesn't show them), and out-of-date face samples are rebuilt after answering, so the
    // page isn't held up by it (approving photos marks everyone on them for a rebuild). The next load has them.
    const lite = url.searchParams.get('lite') === '1';
    const review = url.searchParams.get('review') === '1';
    const slim = lite || review;
    const t0 = Date.now();
    if (!slim) await refreshStaleSamples(env.DB); // face samples rebuilt from the latest marks (src/face-samples.js)
    else if (review) {
      const work = refreshStaleSamples(env.DB).catch((err) => console.error('Face samples not rebuilt', err));
      if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
    }
    const t1 = Date.now();
    const { results } = await env.DB.prepare(`SELECT id, name, birthday, pet, no_faces, deceased, passed_on, growing_up, descriptors, sample_years,
        ${slim ? "'[]'" : '(SELECT json_group_array(photo_id) FROM face_sample_photos WHERE person_id = people.id)'} AS sample_photo_ids,
        ${slim ? 'NULL' : '(SELECT COUNT(*) FROM photo_people WHERE person_id = people.id)'} AS photo_count
      FROM people ORDER BY name`).all();
    const t2 = Date.now();
    // The face samples are stored as JSON already and come to a few MB for a whole family. They're passed
    // through as they are: reading them in and writing them out again took several times the Worker's CPU allowance.
    const body = results.map(({ descriptors, sample_years, sample_photo_ids, ...p }) => JSON.stringify({ ...p, pet: !!p.pet, no_faces: !!p.no_faces, deceased: !!p.deceased, growing_up: !!p.growing_up }).slice(0, -1)
      + `,"descriptors":${descriptors || '[]'},"sample_years":${sample_years || '[]'},"sample_photo_ids":${sample_photo_ids || '[]'}}`);
    // Review orders its "Who is in this photo?" names by who was tagged lately (src/recent-people.js).
    const recent = lite ? [] : await recentlyTagged(env.DB);
    // How long each part took, shown in the browser's network panel (to find what's slow on the live site).
    const timing = `samples;dur=${t1 - t0}, people;dur=${t2 - t1}, recent;dur=${Date.now() - t2}`;
    return new Response(`{"people":[${body.join(',')}],"recent":${JSON.stringify(recent)}}`,
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Server-Timing': timing } });
  }
  if (path === '/people' && method === 'POST') {
    let { name, pet, noFaces } = await request.json();
    // Anyone can add someone new to tag; only the admin sets them up for face recognition or as a pet.
    if (role !== 'admin') { pet = false; noFaces = true; }
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean) return json({ error: 'Name required' }, 400);
    // Someone already on the list (whatever the capitals) is returned as they are rather than added twice.
    const pick = 'SELECT id, name, pet, no_faces, deceased, descriptors FROM people WHERE name = ? COLLATE NOCASE';
    let person = await env.DB.prepare(pick).bind(clean).first();
    if (!person) {
      await env.DB.prepare('INSERT OR IGNORE INTO people (name, pet, no_faces) VALUES (?, ?, ?)').bind(clean, pet ? 1 : 0, noFaces && !pet ? 1 : 0).run();
      person = await env.DB.prepare(pick).bind(clean).first();
    }
    return json({ ok: true, person: person && { ...person, pet: !!person.pet, no_faces: !!person.no_faces, deceased: !!person.deceased, descriptors: JSON.parse(person.descriptors) } });
  }
  if ((m = path.match(/^\/people\/(\d+)$/)) && method === 'PATCH') {
    const body = await request.json();
    const id = Number(m[1]);
    if ('pet' in body) {
      // Turning a person into a pet (or back) starts their samples over; their photo tags stay.
      const person = await env.DB.prepare('SELECT pet FROM people WHERE id = ?').bind(id).first();
      if (!person) return json({ error: 'Not found' }, 404);
      if (!!person.pet !== !!body.pet) await env.DB.batch(setPetStatements(env.DB, id, !!body.pet));
    }
    if ('noFaces' in body) {
      const person = await env.DB.prepare('SELECT no_faces FROM people WHERE id = ?').bind(id).first();
      if (!person) return json({ error: 'Not found' }, 404);
      if (!!person.no_faces !== !!body.noFaces) await env.DB.batch(setNoFacesStatements(env.DB, id, !!body.noFaces));
    }
    if ('deceased' in body || 'passedOn' in body) {
      // Admin only (this route isn't open to family logins). The date is optional.
      const on = /^\d{4}-\d{2}-\d{2}$/.test(body.passedOn || '') ? body.passedOn : null;
      if ('deceased' in body) await env.DB.prepare('UPDATE people SET deceased = ?, passed_on = ? WHERE id = ?').bind(body.deceased ? 1 : 0, body.deceased ? on : null, id).run();
      else await env.DB.prepare('UPDATE people SET passed_on = ? WHERE id = ? AND deceased = 1').bind(on, id).run();
    }
    // Shown in Growing up on the timeline (admin only, like the rest of this route).
    if ('growingUp' in body) await env.DB.prepare('UPDATE people SET growing_up = ? WHERE id = ?').bind(body.growingUp ? 1 : 0, id).run();
    if ('birthday' in body) {
      const bd = /^\d{4}-\d{2}-\d{2}$/.test(body.birthday || '') ? body.birthday : null;
      await env.DB.prepare('UPDATE people SET birthday = ? WHERE id = ?').bind(bd, id).run();
    }
    return json({ ok: true });
  }
  if ((m = path.match(/^\/people\/(\d+)\/descriptors$/)) && method === 'POST') {
    const { descriptor, photoId } = await request.json();
    const person = await env.DB.prepare('SELECT descriptors, pet, no_faces FROM people WHERE id = ?').bind(Number(m[1])).first();
    if (!person) return json({ error: 'Not found' }, 404);
    if (person.no_faces) return json({ error: 'Face recognition is off for this person' }, 409);
    const K = person.pet ? KINDS.pet : KINDS.face;
    if (!Array.isArray(descriptor) || descriptor.length !== K.dims || !descriptor.every(Number.isFinite)) return json({ error: person.pet ? 'Bad pet data' : 'Bad face data' }, 400);
    const list = JSON.parse(person.descriptors);
    const rounded = descriptor.map((n) => Math.round(n * 1e5) / 1e5);
    list.push(rounded);
    const fromPhoto = typeof photoId === 'string' && /^[\w-]{1,80}$/.test(photoId) ? photoId : null;
    await env.DB.batch([
      env.DB.prepare('UPDATE people SET descriptors = ? WHERE id = ?').bind(JSON.stringify(list.slice(-K.keep)), Number(m[1])),
      // Kept as an extra sample (with its photo's date, if it came from one), so rebuilding the list keeps it.
      env.DB.prepare('INSERT INTO face_extra_samples (person_id, kind, descriptor, photo_id) VALUES (?, ?, ?, ?)')
        .bind(Number(m[1]), person.pet ? 'pet' : 'face', JSON.stringify(rounded), fromPhoto),
      staleStatement(env.DB, Number(m[1])),
      // Remember which photo it came from so the face picker can leave that photo out next time.
      ...(fromPhoto ? [env.DB.prepare('INSERT OR IGNORE INTO face_sample_photos (person_id, photo_id) VALUES (?, ?)').bind(Number(m[1]), fromPhoto)] : []),
    ]);
    return json({ ok: true, count: list.length });
  }
  if ((m = path.match(/^\/people\/(\d+)$/)) && method === 'DELETE') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM photo_people WHERE person_id = ?').bind(Number(m[1])),
      env.DB.prepare('DELETE FROM face_sample_photos WHERE person_id = ?').bind(Number(m[1])),
      ...forgetPersonFacesStatements(env.DB, Number(m[1])),
      env.DB.prepare('DELETE FROM growing_picks WHERE person_id = ?').bind(Number(m[1])),
      env.DB.prepare('DELETE FROM quote_people WHERE person_id = ?').bind(Number(m[1])),
      env.DB.prepare('DELETE FROM people WHERE id = ?').bind(Number(m[1])),
    ]);
    return json({ ok: true });
  }

  if (path === '/senders' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT email, name FROM senders ORDER BY name, email').all();
    return json({ senders: results });
  }
  if (path === '/senders' && method === 'POST') {
    const { email, name } = await request.json();
    const addr = bareAddress(email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) return json({ error: 'That doesn’t look like an email address' }, 400);
    await env.DB.prepare('INSERT INTO senders (email, name) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name')
      .bind(addr, String(name || '').trim().slice(0, 60) || null).run();
    return json({ ok: true });
  }
  if (path === '/senders' && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM senders WHERE email = ?').bind(bareAddress(url.searchParams.get('email'))).run();
    return json({ ok: true });
  }

  return json({ error: 'Not found' }, 404);
}

// ---- Upload page ----------------------------------------------------------
const PART_SIZE_LIMIT = 95 * 1024 * 1024;

/** Cleans the caption, tags, people and name the uploader typed. */
/** Whose name admin uploads are saved under. */
const adminName = (env) => String(env.LOGIN_NAME || env.ADMIN_NAME || 'Admin').trim().slice(0, 60) || 'Admin';

function readUploadMeta(raw, fallbackName = 'Upload') {
  const m = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {});
  const lm = Number(m.lastModified);
  return {
    filename: String(m.filename || '').slice(0, 200),
    type: String(m.type || ''),
    fallbackDate: Number.isFinite(lm) && lm > 0 ? new Date(lm) : null,
    caption: String(m.caption || '').trim().slice(0, 300) || null,
    tags: [...new Set((Array.isArray(m.tags) ? m.tags : []).map(cleanTag).filter(Boolean))].slice(0, 30),
    personIds: [...new Set((Array.isArray(m.personIds) ? m.personIds : []).map(Number).filter(Number.isInteger))],
    sender: String(m.uploader || '').trim().slice(0, 60) || fallbackName,
    batchId: /^[\w-]{8,64}$/.test(m.batchId || '') ? m.batchId : crypto.randomUUID(),
    hash: /^[0-9a-f]{64}$/.test(m.hash || '') ? m.hash : null, // computed by the browser for big files
  };
}

async function upload(request, url, env, role = 'family', ctx = null) {
  // Uploads from the admin login are from the admin (their name is set on /setup) unless another name was typed.
  const uploadMeta = (raw) => readUploadMeta(raw, role === 'admin' ? adminName(env) : 'Upload');
  const path = url.pathname.slice('/api/upload'.length);
  const store = d1Store(env);

  // Which of these files are already on the site? Lets the page skip them before uploading.
  // Dates for photos that came in without one, typed on the Upload page.
  if (path === '/date' && request.method === 'POST') return uploadDates(request, env);

  // "Add from a link": an iCloud shared album, or a Drive, Dropbox or Mail Drop file (src/link-import.js).
  // Only pages opened before links were queued in one step still ask this first.
  if (path === '/link/look' && request.method === 'POST') {
    const { url: link } = await request.json();
    const r = await lookLink(env, String(link || '').slice(0, 2000));
    return json(r, r.error ? 400 : 200);
  }
  // Pressing Get photos puts the link in a queue the server works through (src/link-queue.js), so the page can be left.
  if (path === '/link/queue' && request.method === 'POST') {
    const body = await request.json();
    const tz = typeof body.timeZone === 'string' && /^[\w/+-]{1,60}$/.test(body.timeZone) ? body.timeZone : 'UTC';
    const queued = queueLink(env, String(body.url || '').trim().slice(0, 2000), uploadMeta(body.meta), { timeZone: tz, note: body.note });
    ctx?.waitUntil?.(queued.catch(() => {})); // reading a big album takes a few seconds: carry on if the page is closed meanwhile
    const r = await queued;
    if (r.error) return json(r, 400);
    if (r.job) keepLinksGoing(env, ctx, 25000);
    return json(r);
  }
  if (path === '/link/jobs' && request.method === 'GET') return json({ jobs: await listJobs(env.DB) });
  // An open site page lends a hand, so links come in faster than the every-minute timer alone.
  if (path === '/link/work' && request.method === 'POST') {
    const r = await runLinkQueue(env, store, { budgetMs: 20000 });
    return json({ ...r, jobs: await listJobs(env.DB) });
  }
  if (path === '/link/stop' && request.method === 'POST') {
    const { id } = await request.json();
    const job = await stopJob(env.DB, String(id || ''));
    return job ? json({ job }) : json({ error: 'Not found' }, 404);
  }
  // Pause (the next link starts), Resume (just behind the one coming in now), Retry (held items now)
  // and Cancel, which can also delete what the link already brought in, for good (src/link-queue.js).
  if (path === '/link/pause' && request.method === 'POST') {
    const { id } = await request.json();
    const job = await pauseJob(env.DB, String(id || ''));
    if (job) keepLinksGoing(env, ctx, 25000);
    return job ? json({ job }) : json({ error: 'Not found' }, 404);
  }
  if (path === '/link/resume' && request.method === 'POST') {
    const { id } = await request.json();
    const job = await resumeJob(env.DB, String(id || ''));
    if (job) keepLinksGoing(env, ctx, 25000);
    return job ? json({ job }) : json({ error: 'Not found' }, 404);
  }
  // Look at a link again for late photos now, or stop looking (src/link-queue.js).
  if (path === '/link/check' && request.method === 'POST') {
    const { id } = await request.json();
    const r = await checkNow(env, String(id || ''));
    if (r?.found) keepLinksGoing(env, ctx, 25000);
    return r ? json(r, r.error ? 400 : 200) : json({ error: 'Not found' }, 404);
  }
  if (path === '/link/uncheck' && request.method === 'POST') {
    const { id } = await request.json();
    const job = await stopChecking(env.DB, String(id || ''));
    return job ? json({ job }) : json({ error: 'Not found' }, 404);
  }
  if (path === '/link/note' && request.method === 'POST') {
    const { id, note } = await request.json();
    const job = await setNote(env.DB, String(id || ''), note);
    return job ? json({ job }) : json({ error: 'Not found' }, 404);
  }
  if (path === '/link/retry' && request.method === 'POST') {
    const { id } = await request.json();
    const job = await retryJob(env.DB, String(id || ''));
    if (job) keepLinksGoing(env, ctx, 25000);
    return job ? json({ job }) : json({ error: 'Not found' }, 404);
  }
  if (path === '/link/cancel' && request.method === 'POST') {
    const { id, remove } = await request.json();
    const r = await cancelJob(env.DB, String(id || ''), { remove: remove === true, bucket: env.PHOTOS });
    if (r.job) keepLinksGoing(env, ctx, 25000);
    return r.job ? json(r) : json({ error: 'Not found' }, 404);
  }
  if (path === '/link/fetch' && request.method === 'POST') {
    const body = await request.json();
    const r = await fetchLinkItem(env, store, { url: String(body.url || '').slice(0, 2000), item: body.item || {} }, uploadMeta(body.meta));
    return json(r, r.error ? 422 : 200);
  }

  if (path === '/check' && request.method === 'POST') {
    const { hashes = [], batchId = null, meta = null } = await request.json();
    const list = hashes.filter((h) => /^[0-9a-f]{64}$/.test(h)).slice(0, 500);
    if (!list.length) return json({ existing: [], mine: [] });
    const marks = list.map(() => '?').join(',');
    const { results } = await env.DB.prepare(`SELECT id, hash, batch_id FROM photos WHERE hash IN (${marks})
      UNION ALL SELECT photo_id, hash, NULL FROM photo_hashes WHERE hash IN (${marks})`).bind(...list, ...list).all();
    // Checking one file with its tags, people and caption: the page won't send a file that's already
    // here, so add what the person typed to the copy on the site instead.
    if (meta && list.length === 1 && results[0]) {
      const m = uploadMeta(meta);
      await store.mergeInto(results[0].id, m.tags, m.personIds, m.caption);
    }
    // "mine": already saved from this same upload batch, e.g. it finished just before the page was refreshed.
    // "ids": which photo each one is, so photos shared from a phone can be sent on to someone (public/upload.js).
    return json({ existing: results.map((r) => r.hash), mine: results.filter((r) => batchId && r.batch_id === batchId).map((r) => r.hash),
      ids: Object.fromEntries(results.map((r) => [r.hash, r.id])) });
  }

  // One file up to ~95 MB, sent as the request body.
  if (path === '' && request.method === 'PUT') {
    const meta = uploadMeta(request.headers.get('X-Upload-Meta') && decodeURIComponent(request.headers.get('X-Upload-Meta')));
    const type = mediaType(meta.type, meta.filename);
    if (!type) return json({ error: 'Only photos, videos and PDFs can be uploaded.' }, 400);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.byteLength) return json({ error: 'Empty file' }, 400);
    const r = await saveMedia(store, { ...meta, bytes, contentType: type, fallbackSource: 'file' });
    if (r.duplicateOf) return json({ duplicate: true, id: r.duplicateOf, mine: await sameBatch(env, r.duplicateOf, meta.batchId) });
    return json({ id: r.row.id, taken_at: r.row.taken_at, needsDate: NEEDS_DATE_SOURCES.includes(r.row.taken_at_source) });
  }

  // Big videos: sent in pieces straight into storage.
  if (path === '/large/start' && request.method === 'POST') {
    const meta = uploadMeta(await request.json());
    const type = mediaType(meta.type, meta.filename);
    if (!type) return json({ error: 'Only photos, videos and PDFs can be uploaded.' }, 400);
    if (meta.hash) {
      const existing = await store.findByHash(meta.hash);
      if (existing) {
        await store.mergeInto(existing, meta.tags, meta.personIds, meta.caption);
        return json({ duplicate: true, id: existing, mine: await sameBatch(env, existing, meta.batchId) });
      }
    }
    const takenAt = naive(meta.fallbackDate && !isNaN(meta.fallbackDate) ? meta.fallbackDate : new Date());
    const id = crypto.randomUUID();
    const key = originalKey(takenAt, id, meta.filename, type);
    const mpu = await env.PHOTOS.createMultipartUpload(key, { httpMetadata: { contentType: type } });
    return json({ id, key, uploadId: mpu.uploadId });
  }
  if (path === '/large/part' && request.method === 'PUT') {
    const key = url.searchParams.get('key'), uploadId = url.searchParams.get('uploadId');
    const part = Number(url.searchParams.get('part'));
    if (!/^originals\/\d{4}\/[\w-]+\.[a-z0-9]+$/.test(key || '') || !uploadId || !(part >= 1 && part <= 10000)) return json({ error: 'Bad request' }, 400);
    const len = Number(request.headers.get('Content-Length') || 0);
    if (len > PART_SIZE_LIMIT) return json({ error: 'Piece too big' }, 413);
    const mpu = env.PHOTOS.resumeMultipartUpload(key, uploadId);
    try {
      const uploaded = await mpu.uploadPart(part, request.body);
      return json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
    } catch (err) {
      // 410 tells the page to start this file over; anything else it simply retries.
      if (uploadGone(err)) return json({ error: 'This upload expired. Starting it again.' }, 410);
      throw err;
    }
  }
  if (path === '/large/complete' && request.method === 'POST') {
    const body = await request.json();
    const meta = uploadMeta(body.meta);
    const type = mediaType(meta.type, meta.filename);
    const { id, key, uploadId, parts } = body;
    if (!type || !/^[\w-]{36}$/.test(id || '') || !String(key || '').includes(id) || !Array.isArray(parts)) return json({ error: 'Bad request' }, 400);
    // Safe to send twice: if the first try worked but the answer got lost, report success again.
    if (await env.DB.prepare('SELECT 1 FROM photos WHERE id = ?').bind(id).first()) return json({ id });
    const mpu = env.PHOTOS.resumeMultipartUpload(key, uploadId);
    try {
      await mpu.complete(parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })));
    } catch (err) {
      if (!(await env.PHOTOS.head(key))) {
        if (uploadGone(err)) return json({ error: 'This upload expired. Starting it again.' }, 410);
        throw err;
      }
    }
    // Big files skip the usual reading on the way in, so read the date from the stored file now.
    let found = null;
    try { found = await dateFromStored(env.PHOTOS, key, type); } catch (err) { console.warn('date read failed', err); }
    const takenAt = found?.takenAt || naive(meta.fallbackDate && !isNaN(meta.fallbackDate) ? meta.fallbackDate : new Date());
    const source = found?.source || (meta.fallbackDate ? 'file' : 'received');
    await store.insertPhoto({ id, r2_key: key, content_type: type, taken_at: takenAt, taken_at_source: source,
      lat: found?.lat ?? null, lon: found?.lon ?? null, caption: meta.caption, sender: meta.sender, hash: meta.hash, batch_id: meta.batchId }, meta.tags, meta.personIds);
    return json({ id, taken_at: takenAt, needsDate: !found });
  }
  return json({ error: 'Not found' }, 404);
}

/** True when a duplicate photo was saved by this same upload batch (so for the person it's simply "added"). */
async function sameBatch(env, id, batchId) {
  const row = await env.DB.prepare('SELECT batch_id FROM photos WHERE id = ?').bind(id).first();
  return !!batchId && row?.batch_id === batchId;
}

/** Storage no longer knows this multipart upload (finished already, cancelled, or expired). */
function uploadGone(err) {
  return /NoSuchUpload|does not exist|not found|10024/i.test(String(err?.message || err));
}

/** Upload links for the iPhone share button: make one, list them, turn one off (public/phone.js). */
async function phoneKeyRoutes(request, url, env, path) {
  if (env.DEMO) return json({ error: 'Upload links are turned off in the demo.' }, 403);
  if (path === '/api/phone-keys' && request.method === 'GET') return json({ keys: await listPhoneKeys(env.DB) });
  if (path === '/api/phone-keys' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const r = await makePhoneKey(env.DB, body.name, url.origin);
    return json(r, r.error ? 400 : 200);
  }
  const m = path.match(/^\/api\/phone-keys\/([\w-]{36})$/);
  if (m && request.method === 'DELETE') {
    await stopPhoneKey(env.DB, m[1]);
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

/** One file from the iPhone share button. Answers with a short message the Shortcut can show. */
async function phoneUpload(request, env, key) {
  if (request.method !== 'POST') return json({ error: 'Send photos here with the Add to Family Photos shortcut.' }, 405);
  const owner = await findPhoneKey(env.DB, key);
  if (!owner) {
    await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
    return json({ error: 'This upload link doesn’t work any more. Make a new one on the site’s Phone app page.' }, 403);
  }
  const file = await readSentFile(request).catch(() => null);
  if (!file || !file.bytes.byteLength) return json({ error: 'Nothing was sent.' }, 400);
  const type = mediaType(file.type, file.filename);
  if (!type) return json({ error: 'Only photos, videos and PDFs can be added.' }, 400);
  const batchId = batchFor(owner);
  const lm = Number(file.lastModified);
  const r = await saveMedia(d1Store(env), {
    bytes: file.bytes, contentType: type, filename: file.filename.slice(0, 200), sender: owner.name, batchId,
    fallbackDate: Number.isFinite(lm) && lm > 0 ? new Date(lm) : null, fallbackSource: 'file',
  });
  await notePhoneUpload(env.DB, owner, batchId, !r.duplicateOf);
  if (r.duplicateOf) return json({ ok: true, duplicate: true, message: 'Already on the site' });
  return json({ ok: true, id: r.row.id, message: 'Added to the family photos' });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
