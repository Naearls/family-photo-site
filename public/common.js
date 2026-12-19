// Small helpers shared by the timeline, calendar, map and growing-up pages.
import { showHeicFallback } from './heic.js';
import { fingerprintWhenLoaded } from './fingerprint.js';
import { isPdf, ensurePdfThumb } from './pdf.js';
import { usePins } from './pins.js';
import { tileUrl, useTile } from './tiles.js';

export { useTile };

export { isPdf };

export const $ = (id) => document.getElementById(id);
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const SHORT_MONTH = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
export const DAY = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const SHORT_DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

// Stored dates are the camera's local time; parse them as UTC so they display unchanged.
export const asDate = (s) => new Date(s.length === 10 ? `${s}T00:00:00Z` : s + 'Z');
export const thumb = (p) => `/media/${encodeURI(p.thumb_key || p.r2_key)}`;
/** The small grid copy (public/tiles.js), or the thumbnail/original when there's none yet. */
export const tileSrc = (p) => tileUrl(p) || thumb(p);
export const full = (p) => `/media/${encodeURI(p.r2_key)}`;
export const isVideo = (p) => p.content_type.startsWith('video/');
/** A video or PDF whose picture hasn't been made yet, so there's nothing to show as an image. */
export const noPicture = (p) => !p.thumb_key && !p.content_type.startsWith('image/');
export const pad = (n) => String(n).padStart(2, '0');

export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (res.status === 401) { location.href = '/login'; throw new Error('logged out'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

/** "3 yrs 2 mo" — how old someone was when the photo was taken. */
export function ageAt(birthday, date) {
  if (!birthday || !date || date.slice(0, 10) < birthday) return null;
  const [by, bm, bd] = birthday.split('-').map(Number);
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  let months = (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
  if (months < 1) {
    const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(by, bm - 1, bd)) / 86400000);
    return days < 14 ? `${days} day${days === 1 ? '' : 's'}` : `${Math.floor(days / 7)} wks`;
  }
  const yrs = Math.floor(months / 12); months %= 12;
  if (!yrs) return `${months} mo`;
  return months ? `${yrs} yr${yrs > 1 ? 's' : ''} ${months} mo` : `${yrs} yr${yrs > 1 ? 's' : ''}`;
}
export const withAge = (person, takenAt) => {
  const a = ageAt(person.birthday, takenAt);
  return a ? `${person.name} (${a})` : person.name;
};

/** Fills in the site name, the admin link and which view tab is current. */
let mePromise = null;
/** Who is looking: { role: 'family' | 'admin', siteName }. Asked once per page. */
// The admin's pinned people come with it, so they're the same on every computer (pins.js).
// The last answer is kept on this device and used at once, so a page doesn't wait a round trip for it; the fresh
// answer follows and is kept for next time. Cleared at the login page, so a new login never sees an old one.
const ME_KEY = 'fp_me';
const meSlot = () => `${ME_KEY}:${/(?:^|; )fp_mode=(\w+)/.exec(document.cookie)?.[1] || ''}`;
export const whoAmI = () => (mePromise ||= (() => {
  const fresh = api('/api/me').then((me) => {
    try { localStorage.setItem(ME_KEY, JSON.stringify({ slot: meSlot(), me })); } catch { /* private mode */ }
    usePins(me);
    return me;
  });
  let kept = null;
  try {
    const saved = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    if (saved?.slot === meSlot() && saved.me?.role) kept = saved.me;
  } catch { /* nothing kept */ }
  if (!kept) return fresh;
  fresh.catch(() => {}); // logged out: api() already sends the page to the login screen
  usePins(kept);
  return Promise.resolve(kept);
})());

export async function setupPage() {
  const me = await whoAmI();
  const nameEl = $('site-name');
  if (nameEl) nameEl.textContent = me.siteName;
  if (!document.title.includes('·')) document.title = me.siteName;
  else document.title = document.title.replace(/·.*$/, `· ${me.siteName}`);
  const adminLink = $('admin-link');
  if (adminLink) adminLink.hidden = me.role !== 'admin';
  for (const a of document.querySelectorAll('.views a')) {
    if (a.getAttribute('href') === location.pathname) a.setAttribute('aria-current', 'page');
  }
  setUpMoreMenu();
  showNewComments();
  return me;
}

// ---- "New comments" badge on the Comments tab ----
const SEEN_KEY = 'fp_comments_seen';
const nowStamp = () => new Date().toISOString().slice(0, 19) + 'Z';
export function markCommentsSeen() {
  try { localStorage.setItem(SEEN_KEY, nowStamp()); } catch { /* private mode */ }
}
async function showNewComments() {
  const badge = document.getElementById('new-comments');
  if (!badge || location.pathname === '/comments') return;
  let seen = null;
  try { seen = localStorage.getItem(SEEN_KEY); } catch { return; }
  if (!seen) { markCommentsSeen(); return; } // first visit on this device: nothing is "new" yet
  const { count } = await api(`/api/comments?since=${encodeURIComponent(seen)}&count=1`).catch(() => ({ count: 0 }));
  badge.textContent = count > 99 ? '99+' : count;
  badge.hidden = !count;
  badge.setAttribute('aria-label', `${count} new`);
}

/** A square photo button like the ones on the timeline. */
export function tile(p, { label, onClick } = {}) {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'tile';
  if (p.id) btn.dataset.photoId = p.id; // lets the viewer hide a photo deleted from it
  const img = document.createElement('img');
  img.loading = 'lazy'; img.decoding = 'async';
  if (!useTile(img, p)) img.src = thumb(p);
  showHeicFallback(img, p, thumb);
  fingerprintWhenLoaded(img, p); // lets the site spot other copies of this picture
  img.alt = p.caption || (p.people?.length ? p.people.map((x) => x.name).join(', ') : isPdf(p) ? 'PDF document' : 'Family photo');
  btn.append(img);
  if (isVideo(p)) {
    if (!p.thumb_key) img.remove();
    btn.append(Object.assign(document.createElement('span'), { className: 'play', textContent: '▶' }));
  } else if (isPdf(p)) {
    btn.classList.add('is-pdf');
    btn.append(Object.assign(document.createElement('span'), { className: 'pdf-badge', textContent: 'PDF' }));
    if (!p.thumb_key) {
      // No first-page picture yet: show a page icon, and make the picture in the background.
      img.removeAttribute('src'); img.hidden = true;
      btn.append(Object.assign(document.createElement('span'), { className: 'pdf-icon', textContent: '📄', ariaHidden: 'true' }));
      ensurePdfThumb(p).then((key) => {
        if (!key) return;
        img.src = thumb(p); img.hidden = false;
        btn.querySelector('.pdf-icon')?.remove();
      });
    }
  }
  if (label) btn.append(Object.assign(document.createElement('span'), { className: 'names', textContent: label }));
  // ★ in the corner: in the family's Favorites album (public/favorite.js). The viewer flips .is-fav.
  btn.append(Object.assign(document.createElement('span'), { className: 'fav-badge', textContent: '★', title: 'Favorite' }));
  btn.classList.toggle('is-fav', !!p.favorite);
  const h = p.hearts?.length || 0, c = p.comment_count || 0, st = p.story_count || 0;
  if (h || c || st) btn.append(Object.assign(document.createElement('span'), { className: 'social', textContent: [h && `♥ ${h}`, c && `💬 ${c}`, st && `🎙 ${st}`].filter(Boolean).join('  ') }));
  if (onClick) btn.addEventListener('click', onClick);
  return btn;
}

// ---- The viewer's name, typed once and remembered on this device ----
const NAME_KEY = 'fp_name';
export function myName() {
  try { return localStorage.getItem(NAME_KEY) || localStorage.getItem('fp_uploader') || ''; } catch { return ''; }
}
export function setMyName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode: asked again next time */ }
}

/** "5 min ago", "Yesterday", "Mar 3" */
export function ago(iso) {
  const t = Date.parse(iso.endsWith('Z') ? iso : `${iso}Z`);
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 172800) return 'yesterday';
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 300 * 86400 ? 'numeric' : undefined });
}

// ---- "More" tab: the less-used views in a small drop-down ----
function setUpMoreMenu() {
  const more = document.querySelector('.more-views');
  if (!more || more.dataset.ready) return;
  more.dataset.ready = '1';
  const summary = more.querySelector('summary');
  const menu = more.querySelector('.more-menu');
  const current = menu.querySelector(`a[href="${location.pathname}"]`);
  if (current) { more.classList.add('current'); summary.textContent = current.textContent; }
  // The tab row scrolls sideways on phones, which would clip the menu, so it is placed on the page itself.
  const place = () => {
    const r = summary.getBoundingClientRect();
    const w = Math.max(menu.offsetWidth, 180);
    menu.style.top = `${r.bottom + 4}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  };
  more.addEventListener('toggle', () => { if (more.open) place(); });
  const close = () => { more.open = false; };
  const follow = () => { if (more.open) place(); };
  window.addEventListener('scroll', follow, { passive: true });
  window.addEventListener('resize', follow);
  more.closest('.views')?.addEventListener('scroll', follow, { passive: true });
  document.addEventListener('click', (e) => { if (more.open && !more.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && more.open) { close(); summary.focus(); } });
}
