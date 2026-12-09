// Admin page: new photos, photo dates, who can email photos in, passwords and the Dropbox backup.
// Reviewing new photos (and copies merged into one) is on /admin/review (review.js); family and tagged people are on /admin/people (people.js).

const $ = (id) => document.getElementById(id);

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401 || res.status === 403) { location.href = '/login?admin=1'; throw new Error('not admin'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
const post = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

// Re-read dates from photo files, a few photos per request so each stays quick.
async function redate() {
  const btn = $('redate'), status = $('redate-status');
  btn.disabled = true;
  let after = '', checked = 0, fixed = 0;
  try {
    for (;;) {
      status.textContent = `Looking… ${checked} checked, ${fixed} dates found`;
      const r = await post('/api/admin/redate', { after });
      checked += r.checked; fixed += r.fixed;
      if (!r.next) break;
      after = r.next;
    }
    status.textContent = checked
      ? `Done: found the real date for ${fixed} of ${checked} photo${checked === 1 ? '' : 's'}.${checked > fixed ? ' The rest have no date inside, so they still need one typed in.' : ''}`
      : 'No photos need a date.';
  } catch (err) {
    status.textContent = `Stopped: ${err.message}. Press the button again to carry on.`;
  }
  btn.disabled = false;
}
document.getElementById('redate')?.addEventListener('click', redate);

// Spotted labels for search (public/label-scan.js): how many photos are left, and scanning them all now.
let scanStop = false;
async function scanStatus() {
  const { left, total } = await api('/api/labels/pending?limit=1&total=1');
  $('scan-status').textContent = left ? `${left} of ${total} photos and videos not looked at yet` : `All ${total} photos and videos looked at`;
  return left;
}
async function scanLabels() {
  const btn = $('scan-labels');
  btn.disabled = true; scanStop = false; $('scan-stop').hidden = false;
  $('scan-status').textContent = 'Loading the picture and text readers…';
  try {
    const { catchUp } = await import('./label-scan.js');
    const r = await catchUp({
      shouldStop: () => scanStop,
      onProgress: ({ left, done, failed }) => { $('scan-status').textContent = `Looking… ${done} done, ${left} left${failed ? `, ${failed} this browser couldn’t open` : ''}`; },
    });
    $('scan-status').textContent = `${r.stopped ? 'Stopped' : 'Done'}: ${r.done} looked at${r.failed ? `, ${r.failed} this browser couldn’t open (an iPhone may manage them)` : ''}.`;
  } catch (err) {
    $('scan-status').textContent = `Stopped: ${err.message}. Press the button again to carry on.`;
  }
  btn.disabled = false; $('scan-stop').hidden = true;
}
document.getElementById('scan-labels')?.addEventListener('click', scanLabels);
document.getElementById('scan-stop')?.addEventListener('click', () => { scanStop = true; });
if (document.getElementById('scan-status')) scanStatus().catch(() => {});

async function loadPendingCount() {
  const { total } = await api('/api/admin/pending?count=1');
  $('pending-count').textContent = total ? `${total} waiting` : 'All caught up';
}
async function loadSenders() {
  const { senders } = await api('/api/admin/senders');
  const list = $('senders'); list.replaceChildren();
  for (const s of senders) {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('strong'), { textContent: s.name || s.email }),
      Object.assign(document.createElement('span'), { className: 'muted', textContent: s.name ? ` ${s.email}` : '' }));
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger', textContent: 'Remove' });
    del.addEventListener('click', async () => { await api(`/api/admin/senders?email=${encodeURIComponent(s.email)}`, { method: 'DELETE' }); loadSenders(); });
    li.append(del);
    list.append(li);
  }
}

$('add-sender').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = e.target.elements;
    await post('/api/admin/senders', { name: f.namedItem('name').value, email: f.namedItem('email').value });
    e.target.reset();
    loadSenders();
  } catch (err) { alert(err.message); }
});

// Jump links down the side (a bar across the top on phones). A link hides while its section is hidden,
// and the link for the section on screen is highlighted.
const setTopH = () => document.documentElement.style.setProperty('--top-h', `${document.querySelector('.top').offsetHeight}px`);
setTopH();
if ('ResizeObserver' in window) new ResizeObserver(setTopH).observe(document.querySelector('.top'));
const jumpLinks = [...document.querySelectorAll('#admin-jump a')];
const sectionOf = (a) => document.getElementById(a.getAttribute('href').slice(1));
function syncJump() { for (const a of jumpLinks) a.hidden = !sectionOf(a) || sectionOf(a).hidden; }
new MutationObserver(syncJump).observe(document.querySelector('.admin-sections'), { subtree: true, attributes: true, attributeFilter: ['hidden'] });
syncJump();
function markCurrent() {
  const shown = jumpLinks.filter((a) => !a.hidden);
  const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  const line = document.querySelector('.top').offsetHeight + 80;
  const cur = atBottom ? shown.at(-1) : shown.filter((a) => sectionOf(a).getBoundingClientRect().top <= line).at(-1) || shown[0];
  if (!cur || cur.classList.contains('current')) return;
  for (const a of jumpLinks) a.classList.toggle('current', a === cur);
  const bar = $('admin-jump');  // on phones, keep the highlighted link in view in the sideways-scrolling bar
  if (bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: cur.offsetLeft - 16, behavior: 'smooth' });
}
addEventListener('scroll', () => requestAnimationFrame(markCurrent), { passive: true });
markCurrent();

await Promise.all([loadSenders(), loadPendingCount()]);

// The demo (tester login) can't set up or change the real site, so those parts stay hidden there.
const isDemo = fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).then((me) => !!me.demo).catch(() => true);

// New sites: a reminder at the top until the Getting started steps are done (/setup).
isDemo.then((demo) => {
  if (demo) { document.querySelector('a[href="/setup"]')?.remove(); return; }
  api('/api/admin/setup').then(({ done, total }) => {
    if (done >= total) return;
    $('setup-progress').textContent = `${done} of ${total} setup steps done.`;
    $('setup-banner').hidden = false;
  }).catch(() => {});
});

// Passwords: change them here instead of in Cloudflare (src/passwords.js).
const SOURCE_TEXT = { site: '(set here)', cloudflare: '(set in Cloudflare)', null: '(not set)' };
async function loadPasswords() {
  const { sources } = await api('/api/admin/passwords');
  for (const form of document.querySelectorAll('.password-form')) {
    const src = sources[form.dataset.role] ?? null;
    form.querySelector('[data-source]').textContent = SOURCE_TEXT[src];
    const off = form.querySelector('[data-off]');
    if (off) off.hidden = !src;
  }
}
for (const form of document.querySelectorAll('.password-form')) {
  const status = form.querySelector('[role=status]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const role = form.dataset.role;
    try {
      await post('/api/admin/passwords', { role, password: form.elements.password.value }, 'PUT');
      form.reset();
      status.textContent = role === 'admin' ? 'Changed. Sign in again with the new one.' : 'Changed';
      if (role === 'admin') setTimeout(() => { location.href = '/login?admin=1'; }, 1500);
      loadPasswords();
    } catch (err) { status.textContent = err.message; }
  });
  form.querySelector('[data-off]')?.addEventListener('click', async () => {
    try {
      await api('/api/admin/passwords', { method: 'DELETE', body: JSON.stringify({ role: form.dataset.role }) });
      status.textContent = 'The demo is off';
      loadPasswords();
    } catch (err) { status.textContent = err.message; }
  });
}
$('passwords').hidden = true;
isDemo.then((demo) => { if (!demo) loadPasswords().then(() => { $('passwords').hidden = false; }).catch(() => {}); });

// Updates (src/updates.js): only on families' own copies, and never in the demo.
async function loadUpdates(refresh = false) {
  const u = await api(`/api/admin/updates${refresh ? '?refresh=1' : ''}`);
  if (u.original) return;
  $('updates').hidden = false;
  $('updates-current').textContent = `This site is on version ${u.current}.`;
  $('updates-status').textContent = u.error || (u.newer.length ? '' : 'You have the newest version.');
  $('updates-new').hidden = !u.newer.length;
  if (u.newer.length) {
    $('updates-headline').textContent = u.newer.length === 1 ? `Version ${u.latest} is ready. What’s new:` : `${u.newer.length} newer versions are ready (newest ${u.latest}). What’s new:`;
    const box = $('updates-notes');
    box.replaceChildren();
    for (const v of u.newer) {
      if (u.newer.length > 1) box.append(Object.assign(document.createElement('p'), { className: 'small-text muted', textContent: `Version ${v.version}` }));
      const ul = document.createElement('ul');
      for (const n of v.notes) ul.append(Object.assign(document.createElement('li'), { textContent: n }));
      box.append(ul);
    }
  }
  $('updates-go').href = u.updatePage;
  $('updates-back').hidden = !u.previous;
  $('updates-previous').textContent = u.previous || '';
  $('updates-back-link').href = u.updatePage;
  $('updates-cf').href = u.cloudflarePage;
}
$('updates-check').addEventListener('click', () => {
  $('updates-status').textContent = 'Checking…';
  loadUpdates(true).catch((err) => { $('updates-status').textContent = err.message; });
});
isDemo.then((demo) => { if (!demo) loadUpdates().catch(() => {}); });
