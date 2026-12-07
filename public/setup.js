// Getting started page (/setup): the checklist from GET /api/admin/setup (src/setup.js).
const $ = (id) => document.getElementById(id);

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401 || res.status === 403) { location.href = '/login?admin=1'; throw new Error('not admin'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
let typed = false; // don't overwrite names someone is typing

function mark(el, done) {
  el.classList.toggle('is-done', !!done);
  const tick = el.querySelector('.tick');
  if (tick) tick.textContent = done ? '✓' : '○';
  for (const d of el.querySelectorAll('.when-done')) d.hidden = !done;
  for (const t of el.querySelectorAll('.when-todo')) t.hidden = !!done;
}

async function load() {
  const { steps, done, total } = await api('/api/admin/setup');
  $('progress').textContent = done === total ? `All ${total} steps done. Your site is ready.` : `${done} of ${total} steps done`;
  for (const key of ['names', 'domain', 'email', 'senders', 'people', 'photos']) mark($(`step-${key}`), steps[key].done);
  for (const key of ['weekly', 'backup', 'adminEmail']) mark($(`extra-${key}`), steps[key].done);

  const f = $('names').elements;
  if (!typed) { f.site_name.value = steps.names.siteName || ''; f.admin_name.value = steps.names.adminName || ''; }

  const siteUrl = steps.domain.siteUrl || location.origin;
  Object.assign($('site-url'), { href: siteUrl, textContent: siteUrl.replace(/^https:\/\//, '') });
  $('current-host').textContent = steps.domain.currentHost;
  if (steps.domain.done) $('example-address').textContent = `photos@${new URL(siteUrl).host.replace(/^www\./, '')}`;
  $('photo-address').textContent = steps.email.address || '';

  $('sender-count').textContent = steps.senders.count ? `${plural(steps.senders.count, 'address')} so far.` : '';
  $('people-count').textContent = steps.people.count ? `${plural(steps.people.count, 'person', 'people')} so far, ${steps.people.withFaces} with face photos.` : '';
  $('photo-count').textContent = steps.photos.count ? `${plural(steps.photos.count, 'photo')} so far.` : '';
  const away = steps.senders.turnedAway;
  $('turned-away').hidden = !away;
  if (away) $('turned-away-from').textContent = away.from;
}

$('names').addEventListener('input', () => { typed = true; });
$('names').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  try {
    await api('/api/admin/setup', { method: 'PUT', body: JSON.stringify({ site_name: f.site_name.value, admin_name: f.admin_name.value }) });
    $('names-status').textContent = 'Saved';
    typed = false;
    load();
  } catch (err) { $('names-status').textContent = err.message; }
});

$('allow-turned-away').addEventListener('click', async () => {
  try {
    await api('/api/admin/senders', { method: 'POST', body: JSON.stringify({ email: $('turned-away-from').textContent, name: $('turned-away-name').value }) });
    load();
  } catch (err) { alert(err.message); }
});

$('recheck').addEventListener('click', () => load().catch((err) => { $('progress').textContent = err.message; }));
// Coming back from the Cloudflare dashboard in another tab: check again.
document.addEventListener('visibilitychange', () => { if (!document.hidden) load().catch(() => {}); });
load().catch((err) => { $('progress').textContent = err.message; });
