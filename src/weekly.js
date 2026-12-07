// The weekly "new photos" email: every Sunday, everyone on the list gets a short email with a few
// of the week's new photos (as pictures inside the email, since the site itself needs the password),
// a photo from this week in past years, and a button to the site. Nothing is sent in a quiet week.
//
// Sending to any address needs Cloudflare Email Service with the site's domain onboarded
// (Compute > Email Service > Email Sending), and the WEEKLY send_email binding in wrangler.jsonc.

export const WEEKLY_CRON = '0 14 * * SUN'; // Sundays, 14:00 UTC (morning in the US). Must match wrangler.jsonc. Cloudflare counts days 1-7 from Sunday, so 0 is refused; SUN is clear.
const PICTURES = 6; // photos shown in the email
const MAX_PICTURE_BYTES = 1_500_000; // per picture; thumbnails are much smaller
const MAX_SUBSCRIBERS = 100;

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cleanEmail = (s) => String(s || '').trim().toLowerCase().replace(/^.*<([^>]+)>.*$/, '$1');
const validEmail = (s) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(s) && s.length <= 200;
const token = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, '0')).join('');

// ---- Who gets it (family pages) ----
/** Routes under /api/weekly for anyone signed in. Returns null when the path isn't one of these. */
export async function weeklyRoutes(request, url, env, role) {
  const path = url.pathname, method = request.method;
  if (path === '/api/weekly' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT email, name, added_by, created_at, last_sent_at, last_error FROM weekly_subscribers ORDER BY name, email').all();
    return json({ subscribers: results, ready: !!env.WEEKLY, admin: role === 'admin' });
  }
  if (path === '/api/weekly' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const email = cleanEmail(body.email);
    if (!validEmail(email)) return json({ error: 'That doesn’t look like an email address' }, 400);
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM weekly_subscribers').first();
    if (n >= MAX_SUBSCRIBERS) return json({ error: 'The list is full' }, 400);
    const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || null;
    const by = String(body.addedBy || '').replace(/\s+/g, ' ').trim().slice(0, 40) || null;
    await env.DB.prepare(`INSERT INTO weekly_subscribers (email, name, token, added_by) VALUES (?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET name = COALESCE(excluded.name, name)`).bind(email, name, token(), by).run();
    return json({ ok: true });
  }
  if (path === '/api/weekly' && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM weekly_subscribers WHERE email = ?').bind(cleanEmail(url.searchParams.get('email'))).run();
    return json({ ok: true });
  }
  // Admin: send this week's email now to one address on the list, to see what it looks like.
  if (path === '/api/weekly/test' && method === 'POST') {
    if (role !== 'admin') return json({ error: 'Admin password required' }, 403);
    const { email } = await request.json().catch(() => ({}));
    const r = await sendWeekly(env, { only: cleanEmail(email), force: true });
    return json(r, r.error ? 400 : 200);
  }
  return null;
}

// ---- Unsubscribing (no password: the link in the email carries a secret token) ----
const page = (title, body) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"></head>
<body class="login-page"><div class="login-card">${body}</div></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function unsubscribe(request, url, env) {
  const t = url.searchParams.get('t') || '';
  const row = /^[0-9a-f]{36}$/.test(t) ? await env.DB.prepare('SELECT email FROM weekly_subscribers WHERE token = ?').bind(t).first() : null;
  // A GET only asks, so mail scanners that open links don't unsubscribe anyone; the button (or the
  // email app's one-tap unsubscribe, which POSTs) does it.
  if (request.method === 'POST') {
    if (row) await env.DB.prepare('DELETE FROM weekly_subscribers WHERE token = ?').bind(t).run();
    return page('Unsubscribed', '<h1>Done</h1><p>You won’t get the weekly photo email any more.</p>');
  }
  if (!row) return page('Unsubscribe', '<h1>Already off the list</h1><p>This address doesn’t get the weekly photo email.</p>');
  return page('Unsubscribe', `<h1>Stop the weekly email?</h1><p>${esc(row.email)} won’t get the Sunday photo email any more.</p>
    <form method="post" action="/unsubscribe?t=${esc(t)}"><button type="submit">Unsubscribe</button></form>`);
}

// ---- What goes in it ----
const score = (p) => 3 * (p.hearts || 0) + 2 * (p.comments || 0) + (p.people || 0) + (p.caption ? 1 : 0);

/** This week's new photos, the senders, and a photo from this week in an earlier year. */
export async function weekSummary(env, now = new Date()) {
  const since = new Date(now.getTime() - 7 * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
  const { results } = await env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption,
      COALESCE(s.name, p.sender) AS sent_by,
      (SELECT COUNT(*) FROM hearts WHERE photo_id = p.id) AS hearts,
      (SELECT COUNT(*) FROM comments WHERE photo_id = p.id) AS comments,
      (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) AS people,
      (SELECT group_concat(pe.name, ', ') FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS names
    FROM photos p LEFT JOIN senders s ON s.email = p.sender WHERE p.created_at >= ? ORDER BY p.taken_at`).bind(since).all();
  const comments = (await env.DB.prepare('SELECT COUNT(*) AS n FROM comments WHERE created_at >= ?').bind(since).first()).n;
  // "This week, years ago": the best photo taken within 3 days of today's date in an earlier year.
  const md = (d) => d.toISOString().slice(5, 10);
  const days = [-3, -2, -1, 0, 1, 2, 3].map((k) => md(new Date(now.getTime() + k * 86400000)));
  const past = await env.DB.prepare(`SELECT p.id, p.r2_key, p.thumb_key, p.content_type, p.taken_at, p.caption,
      (SELECT group_concat(pe.name, ', ') FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pp.photo_id = p.id) AS names
    FROM photos p WHERE substr(p.taken_at, 6, 5) IN (${days.map(() => '?').join(',')}) AND substr(p.taken_at, 1, 4) < ? AND p.created_at < ?
      AND (p.thumb_key IS NOT NULL OR p.content_type = 'image/jpeg')
    ORDER BY (SELECT COUNT(*) FROM hearts WHERE photo_id = p.id) DESC, (SELECT COUNT(*) FROM photo_people WHERE photo_id = p.id) DESC, p.taken_at LIMIT 1`)
    .bind(...days, now.toISOString().slice(0, 4), since).first();
  const showable = (p) => p.thumb_key || p.content_type === 'image/jpeg';
  const picks = results.filter(showable).sort((a, b) => score(b) - score(a)).slice(0, PICTURES).sort((a, b) => a.taken_at.localeCompare(b.taken_at));
  const senders = [...new Set(results.map((p) => p.sent_by).filter(Boolean))];
  return { year: Number(now.toISOString().slice(0, 4)), count: results.length, videos: results.filter((p) => p.content_type.startsWith('video/')).length, senders, picks, past, comments };
}

/** "Grandma, Dad and Sue" */
export function names(list) {
  if (list.length <= 1) return list.join('');
  if (list.length > 4) return `${list.slice(0, 3).join(', ')} and ${list.length - 3} others`;
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

export function subjectFor(w) {
  const what = `${w.count} new photo${w.count === 1 ? '' : 's'}${w.videos ? ' and videos' : ''}`;
  return w.senders.length ? `This week: ${what} from ${names(w.senders)}` : `This week: ${what}`;
}

const SHORT = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dateOf = (p) => SHORT.format(new Date(`${p.taken_at.slice(0, 10)}T00:00:00Z`));

const yearsAgo = (w) => { const n = w.year - Number(w.past.taken_at.slice(0, 4)); return n === 1 ? 'a year ago' : `${n} years ago`; };

/** The email's HTML and plain text. Pictures refer to inline attachments named cid:p0, cid:p1… and cid:past. */
export function weeklyBodies(w, { site, siteName, unsubscribeUrl, pictureIds }) {
  const shown = w.picks.filter((p) => pictureIds.has(p.id));
  const cell = (p, i) => `<td width="50%" valign="top" style="padding:6px"><img src="cid:p${i}" width="270" alt="${esc(p.caption || 'Family photo')}" style="display:block;width:100%;max-width:270px;height:220px;object-fit:cover;border-radius:10px">
    <div style="font:13px/1.4 Arial,sans-serif;color:#5c5048;padding-top:4px">${esc([dateOf(p), p.names, p.caption].filter(Boolean).join(' · '))}</div></td>`;
  const rows = [];
  for (let i = 0; i < shown.length; i += 2) rows.push(`<tr>${cell(shown[i], i)}${shown[i + 1] ? cell(shown[i + 1], i + 1) : '<td></td>'}</tr>`);
  const pastBlock = w.past && pictureIds.has(w.past.id) ? `
    <h2 style="font:600 18px Arial,sans-serif;color:#2b2420;margin:28px 0 8px">This week, ${yearsAgo(w)}</h2>
    <img src="cid:past" width="560" alt="" style="display:block;width:100%;max-width:560px;border-radius:10px">
    <div style="font:13px/1.4 Arial,sans-serif;color:#5c5048;padding-top:4px">${esc([dateOf(w.past), w.past.names, w.past.caption].filter(Boolean).join(' · '))}</div>` : '';
  const intro = `${w.senders.length ? `${esc(names(w.senders))} added` : 'The family added'} <b>${w.count}</b> new photo${w.count === 1 ? '' : 's'}${w.videos ? ` and videos` : ''} this week${w.comments ? `, and there ${w.comments === 1 ? 'was 1 new comment' : `were ${w.comments} new comments`}` : ''}.`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;background:#fbf7f2">
  <div style="max-width:600px;margin:0 auto;padding:20px 16px">
    <h1 style="font:700 24px Arial,sans-serif;color:#2b2420;margin:0 0 6px">${esc(siteName)}</h1>
    <p style="font:16px/1.5 Arial,sans-serif;color:#2b2420;margin:0 0 14px">${intro}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows.join('')}</table>
    <p style="margin:18px 0"><a href="${esc(site)}" style="display:inline-block;background:#c2603a;color:#fff;font:600 16px Arial,sans-serif;padding:12px 22px;border-radius:10px;text-decoration:none">See all the photos</a></p>
    ${pastBlock}
    <p style="font:12px/1.5 Arial,sans-serif;color:#776a60;margin-top:30px">You get this on Sundays when there are new photos. <a href="${esc(unsubscribeUrl)}" style="color:#776a60">Stop these emails</a>.</p>
  </div></body></html>`;
  const text = [`${siteName}`, '', intro.replace(/<\/?b>/g, ''), '', ...shown.map((p) => `- ${[dateOf(p), p.names, p.caption].filter(Boolean).join(' · ')}`), '',
    `See all the photos: ${site}`, '', `Stop these emails: ${unsubscribeUrl}`].join('\n');
  return { html, text };
}

async function picture(env, p) {
  const key = p.thumb_key || p.r2_key;
  const obj = await env.PHOTOS.get(key);
  if (!obj) return null;
  const bytes = await obj.arrayBuffer();
  return bytes.byteLength <= MAX_PICTURE_BYTES ? bytes : null;
}

/**
 * Sends the weekly email to everyone on the list (or `only` one address). Skips a week with no
 * new photos unless `force`. Records how each send went for the Weekly email page.
 */
export async function sendWeekly(env, { now = new Date(), only = null, force = false } = {}) {
  if (!env.WEEKLY) return { error: 'Email sending isn’t set up yet (the WEEKLY binding).' };
  const subs = (await env.DB.prepare('SELECT email, name, token FROM weekly_subscribers').all()).results.filter((s) => !only || s.email === only);
  if (!subs.length) return { error: only ? 'That address isn’t on the list' : 'Nobody is on the list', sent: 0 };
  const w = await weekSummary(env, now);
  if (!w.count && !force) return { sent: 0, skipped: 'no new photos' };

  const attachments = [];
  const pictureIds = new Set();
  for (const [i, p] of w.picks.entries()) {
    const bytes = await picture(env, p);
    if (!bytes) continue;
    pictureIds.add(p.id);
    attachments.push({ content: bytes, filename: `photo-${i + 1}.jpg`, type: 'image/jpeg', disposition: 'inline', contentId: `p${i}` });
  }
  // cid numbers follow the shown order, so renumber after leaving out any that couldn't be attached.
  let n = 0;
  for (const a of attachments) a.contentId = `p${n++}`;
  if (w.past) {
    const bytes = await picture(env, w.past);
    if (bytes) { pictureIds.add(w.past.id); attachments.push({ content: bytes, filename: 'this-week-years-ago.jpg', type: 'image/jpeg', disposition: 'inline', contentId: 'past' }); }
  }

  const site = env.SITE_URL || 'https://example.com';
  const siteName = env.SITE_NAME || 'Family Photos';
  const from = { email: `photos@${env.MAIL_DOMAIN || new URL(site).hostname}`, name: siteName };
  const subject = w.count ? subjectFor(w) : `${siteName}: a quiet week`;
  let sent = 0;
  const failed = [];
  for (const s of subs) {
    const unsubscribeUrl = `${site}/unsubscribe?t=${s.token}`;
    const { html, text } = weeklyBodies(w, { site, siteName, unsubscribeUrl, pictureIds });
    try {
      await env.WEEKLY.send({
        to: s.name ? { email: s.email, name: s.name } : s.email, from, subject, html, text, attachments,
        headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
      await env.DB.prepare('UPDATE weekly_subscribers SET last_sent_at = ?, last_error = NULL WHERE email = ?').bind(now.toISOString().replace(/\.\d+Z$/, 'Z'), s.email).run();
      sent++;
    } catch (err) {
      const msg = String(err?.code || err?.message || err).slice(0, 200);
      await env.DB.prepare('UPDATE weekly_subscribers SET last_error = ? WHERE email = ?').bind(msg, s.email).run();
      failed.push({ email: s.email, error: msg });
    }
  }
  return { sent, failed, count: w.count };
}
