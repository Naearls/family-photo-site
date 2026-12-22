// The site's menus, in one place: the five sections with their tabs, and the ☰ menu.
//
// The Worker puts the header, the section's tabs and the phone's bottom bar into every page that has
// <header class="top" data-site-nav></header> (src/site-nav.js), so they're there before any script runs.
// public/site-nav.js then fills in the site name, the Review and Comments counts, and opens the ☰ menu.
// A new page: give it that empty header, and add it below (as a tab of a section, or in MENU).
// Plain data and string building only, so the Worker and the browser can both use it.

const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  home: svg('<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.5V20h4.5v-6h4v6h4.5V9.5"/>'),
  photos: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
  albums: svg('<rect x="3" y="7" width="14" height="13" rx="2"/><path d="M7 4h12a2 2 0 0 1 2 2v11"/>'),
  grow: svg('<path d="M12 21V11"/><path d="M12 11c0-4 3-7 7-7 0 4-3 7-7 7Z"/><path d="M12 14c0-3-2.5-5.5-6-5.5 0 3 2.5 5.5 6 5.5Z"/>'),
  quote: svg('<path d="M4 5h16v11H9l-5 4Z"/><path d="M9 9.5h.01M9 9.5c0 1.5-.5 2.5-1.5 3M14 9.5h.01M14 9.5c0 1.5-.5 2.5-1.5 3"/>'),
  make: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  chat: svg('<path d="M4 5h16v11H9l-5 4Z"/>'),
  upload: svg('<path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M4 20h16"/>'),
  review: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  phone: svg('<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
  logout: svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4"/><path d="M6 12h10"/>'),
};

/**
 * The four ways to look at photos. Each tab is a link; `match` says when a page belongs to it
 * (path, plus the link's own words when several tabs share a page, like the timeline and Growing up).
 */
export const SECTIONS = [
  { key: 'photos', label: 'Photos', icon: 'photos', tabs: [
    { label: 'Timeline', href: '/' },
    { label: 'Calendar', href: '/calendar' },
    { label: 'Map', href: '/map' },
    { label: 'On this day', href: '/?q=on+this+day', match: (path, q) => path === '/' && /on this day/i.test(q.get('q') || '') },
  ] },
  { key: 'albums', label: 'Albums', icon: 'albums', tabs: [
    { label: 'All albums', href: '/albums' },
    { label: 'Favorites', href: '/albums?album=favorites', match: (path, q) => path === '/albums' && q.get('album') === 'favorites' },
  ] },
  // One page: tick one name for one child by age, two or more for side by side (public/growing-up.js).
  { key: 'grow', label: 'Growing up', icon: 'grow', tabs: [
    { label: 'Growing up', href: '/?grow=1', match: (path, q) => path === '/' && q.get('grow') === '1' },
  ] },
  // Funny things the kids said and stories about them (public/quotes.html). One page, so no tabs of its own.
  { key: 'quotes', label: 'Quotes & stories', icon: 'quote', tabs: [
    { label: 'Quotes & stories', href: '/quotes' },
  ] },
  { key: 'make', label: 'Watch & make', icon: 'make', tabs: [
    { label: 'Slideshow', href: '/slideshow' },
    { label: 'Recaps', href: '/recaps' },
    { label: 'Photo book', href: '/book' },
  ] },
];

/** The ☰ menu, in groups. `admin` items only show for the admin. */
export const MENU = [
  { title: 'Add photos', items: [
    { label: 'Upload', href: '/upload', icon: 'upload' },
    { label: 'Review new photos', href: '/review', icon: 'review', badge: 'nav-review-n' },
    { label: 'Phone app', href: '/phone', icon: 'phone' },
  ] },
  { title: 'Family', items: [
    { label: 'Comments', href: '/comments', icon: 'chat', badge: 'nav-comments-n' },
    { label: 'Shared links', href: '/shared', icon: 'link' },
    { label: 'Sunday email', href: '/weekly', icon: 'mail' },
  ] },
  { title: 'Settings', items: [
    { label: 'Admin', href: '/admin', icon: 'gear', admin: true },
    { label: 'Log out', href: '/logout', icon: 'logout' },
  ] },
];

/** Which tab of which section a page is ({ section, tab } or {} for pages outside the sections). */
export function currentNav(path, search = '') {
  const q = new URLSearchParams(search);
  // A more specific tab (one with its own `match`) wins over the plain page it shares a path with.
  for (const pass of [true, false]) {
    for (const section of SECTIONS) {
      for (const tab of section.tabs) {
        if (pass !== !!tab.match) continue;
        const hit = tab.match ? tab.match(path, q) : path === tab.href.split('?')[0];
        if (hit) return { section, tab };
      }
    }
  }
  return {};
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cur = (on) => (on ? ' aria-current="page"' : '');

/** What goes inside <header class="top">: home + site name, the sections, then Upload, Review, Comments and ☰. */
export function headerHtml(path, search = '') {
  const { section } = currentNav(path, search);
  const sections = SECTIONS.map((s) => `<a href="${s.tabs[0].href}" data-section="${s.key}"${cur(s === section)}>${ICONS[s.icon]}<span>${esc(s.label)}</span></a>`).join('');
  return `<a href="/" class="home-link" title="Home: all photos" aria-label="Home">${ICONS.home}</a>`
    + '<span class="site-name" id="site-name">Family Photos</span>'
    + `<nav class="sections" aria-label="Ways to look at photos">${sections}</nav>`
    + '<nav class="top-actions" aria-label="Add and check photos">'
    + `<a href="/upload" class="button small nav-upload"${cur(path === '/upload')}>${ICONS.upload}<span>Upload</span></a>`
    + `<a href="/review" class="nav-pill nav-review"${cur(path === '/review' || path === '/admin/review')}>${ICONS.review}<span class="label">Review</span> <span class="badge" id="nav-review-badge" hidden></span></a>`
    + `<a href="/comments" class="nav-pill nav-comments" title="Comments" aria-label="Comments"${cur(path === '/comments')}>${ICONS.chat}<span class="badge dot" id="new-comments" hidden></span></a>`
    + `<button type="button" class="nav-pill nav-menu-btn" id="nav-menu-open" aria-haspopup="true" aria-expanded="false" aria-controls="nav-menu" title="Menu">${ICONS.menu}<span class="sr-only">Menu</span><span class="badge dot" id="nav-menu-dot" hidden></span></button>`
    + '</nav>';
}

/** The current section's tabs, under the header (nothing on pages outside the sections). */
export function tabsHtml(path, search = '') {
  const { section, tab } = currentNav(path, search);
  if (!section || section.tabs.length < 2) return '';
  return `<nav class="section-tabs" aria-label="${esc(section.label)}">${section.tabs.map((t) => `<a href="${t.href}"${cur(t === tab)}>${esc(t.label)}</a>`).join('')}</nav>`;
}

/** The ☰ menu itself (a sheet from the bottom on phones, a drop-down on computers), and the phone's bottom bar. */
export function footerHtml(path, search = '') {
  const { section } = currentNav(path, search);
  const groups = MENU.map((g) => `<p class="nav-menu-title">${esc(g.title)}</p>${g.items.map((i) => `<a href="${i.href}"${i.admin ? ' class="admin-only" hidden' : ''}${cur(path === i.href)}>${ICONS[i.icon]}<span>${esc(i.label)}</span>${i.badge ? `<span class="badge" id="${i.badge}" hidden></span>` : ''}</a>`).join('')}`).join('');
  const bar = SECTIONS.map((s) => `<a href="${s.tabs[0].href}" data-section="${s.key}"${cur(s === section)}>${ICONS[s.icon]}<span>${esc(s.label)}</span></a>`).join('');
  return `<div class="nav-menu" id="nav-menu" role="menu" aria-label="Menu" hidden><div class="nav-menu-grip" aria-hidden="true"></div>${groups}</div>`
    + `<nav class="tab-bar" aria-label="Sections">${bar}</nav>`;
}
