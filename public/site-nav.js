// The header's moving parts (the markup itself comes with the page, see public/nav.js and src/site-nav.js):
// the site name, the ☰ menu, how many photos wait in Review, new comments, and which tab is current
// when a page changes its own address (the timeline switching to On this day or Growing up).
import { api, whoAmI, markCommentsSeen } from './common.js';
import { currentNav } from './nav.js';

const $ = (id) => document.getElementById(id);
const menu = $('nav-menu');

function setUp() {
  if (!menu) return;
  document.body.classList.add('has-site-nav');
  // Review and Upload keep their own bars at the bottom of a phone screen, so the sections bar isn't shown there.
  if (['/review', '/admin/review', '/upload'].includes(location.pathname)) document.body.classList.add('no-tab-bar');
  whoAmI().then((me) => {
    const name = $('site-name');
    if (name && me.siteName) name.textContent = me.siteName;
    for (const a of menu.querySelectorAll('.admin-only')) a.hidden = me.role !== 'admin';
  }).catch(() => {});
  setUpMenu();
  showReviewCount();
  showNewComments();
  followAddress();
}

// ---- ☰ menu: a drop-down under the button on computers, a sheet from the bottom on phones ----
function setUpMenu() {
  const openers = [$('nav-menu-open')].filter(Boolean);
  let opener = null;
  const place = () => {
    if (!opener || matchMedia('(max-width: 900px)').matches) { menu.style.top = menu.style.right = ''; return; }
    const r = opener.getBoundingClientRect();
    menu.style.top = `${r.bottom + 6}px`;
    menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  };
  const close = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    document.body.classList.remove('nav-menu-open');
    for (const b of openers) b.setAttribute('aria-expanded', 'false');
    opener?.focus({ preventScroll: true });
    opener = null;
  };
  for (const b of openers) b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu.hidden) return close();
    opener = b;
    menu.hidden = false;
    document.body.classList.add('nav-menu-open');
    b.setAttribute('aria-expanded', 'true');
    place();
    menu.querySelector('a:not([hidden])')?.focus({ preventScroll: true });
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.addEventListener('resize', place);
}

// ---- Review count: how many photos are waiting, asked at most once a minute per tab ----
const REVIEW_KEY = 'fp_nav_review';
async function showReviewCount() {
  let n = null;
  try {
    const kept = JSON.parse(sessionStorage.getItem(REVIEW_KEY) || 'null');
    if (kept && Date.now() - kept.at < 60_000) n = kept.n;
  } catch { /* nothing kept */ }
  if (n === null) {
    n = await api('/api/admin/pending?count=1').then((r) => r.total || 0).catch(() => 0);
    try { sessionStorage.setItem(REVIEW_KEY, JSON.stringify({ n, at: Date.now() })); } catch { /* private mode */ }
  }
  for (const id of ['nav-review-badge', 'nav-review-n']) {
    const b = $(id);
    if (!b) continue;
    b.textContent = n > 999 ? '999+' : n;
    b.hidden = !n;
  }
  const pill = document.querySelector('.nav-review');
  if (pill) pill.title = n ? `${n} new photo${n === 1 ? '' : 's'} waiting for names` : 'Review new photos';
}

// ---- "New comments" badge (was on the Comments tab) ----
const SEEN_KEY = 'fp_comments_seen';
async function showNewComments() {
  if (location.pathname === '/comments') return;
  let seen = null;
  try { seen = localStorage.getItem(SEEN_KEY); } catch { return; }
  if (!seen) { markCommentsSeen(); return; } // first visit on this device: nothing is "new" yet
  const { count } = await api(`/api/comments?since=${encodeURIComponent(seen)}&count=1`).catch(() => ({ count: 0 }));
  const text = count > 99 ? '99+' : String(count);
  const top = $('new-comments');
  if (top) { top.textContent = text; top.hidden = !count; }
  const inMenu = $('nav-comments-n');
  if (inMenu) { inMenu.textContent = `${text} new`; inMenu.hidden = !count; }
  const dot = $('nav-menu-dot'); // phones: Comments is only in the ☰ menu
  if (dot) { dot.textContent = text; dot.hidden = !count; }
  const link = document.querySelector('.nav-comments');
  if (link && count) link.setAttribute('aria-label', `Comments, ${count} new`);
}

// ---- Keep the current tab marked when the page changes its own address ----
function markCurrent() {
  const { section, tab } = currentNav(location.pathname, location.search);
  for (const a of document.querySelectorAll('.sections a, .tab-bar a')) {
    const on = !!section && a.dataset.section === section.key;
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const tabs = document.querySelector('.section-tabs');
  if (!tabs) return;
  for (const a of tabs.querySelectorAll('a')) {
    if (tab && a.getAttribute('href') === tab.href) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}
function followAddress() {
  for (const fn of ['pushState', 'replaceState']) {
    const orig = history[fn];
    history[fn] = function (...args) { const r = orig.apply(this, args); markCurrent(); return r; };
  }
  window.addEventListener('popstate', markCurrent);
}

setUp();
