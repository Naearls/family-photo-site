// Admin (/admin): a list of the admin pages with a line about each, plus a few live notes on it
// (photos waiting in Review, setup steps left, an update ready). Each section is its own page.
import { $, api, isDemo } from './admin-common.js';

// Old links went to a section of the one long Admin page (/admin#backup); send them to its own page now.
const MOVED = { 'new-photos': '/admin/review', spotted: '/admin/photo-search', 'look-for': '/admin/photo-search', people: '/admin/people',
  'tags-names': '/admin/tags', 'senders-panel': '/admin/senders', 'add-sender': '/admin/senders', senders: '/admin/senders',
  passwords: '/admin/passwords', weekly: '/weekly', backup: '/admin/backup', 'dropbox-links': '/admin/dropbox-links', updates: '/admin/updates' };
const moved = MOVED[location.hash.slice(1)];
if (moved) location.replace(moved);

const note = (id, text) => { const el = $(id); if (el) el.textContent = text; };

api('/api/admin/pending?count=1').then(({ total }) => note('pending-count', total ? `${total} waiting` : 'All caught up')).catch(() => {});

isDemo.then((demo) => {
  if (demo) {
    // Getting started, passwords and updates are for the real site only.
    for (const id of ['card-setup', 'card-passwords', 'card-updates']) $(id)?.remove();
    return;
  }
  api('/api/admin/setup').then(({ done, total }) => {
    note('setup-progress', done >= total ? 'All done' : `${done} of ${total} steps done`);
    if (done < total) $('card-setup').classList.add('needs-you');
  }).catch(() => {});
  // Updates only apply to families' own copies of the site, not the original.
  api('/api/admin/updates').then((u) => {
    if (u.original) { $('card-updates').remove(); return; }
    $('card-updates').hidden = false;
    if (u.newer?.length) { note('updates-note', 'New version ready'); $('card-updates').classList.add('needs-you'); }
  }).catch(() => {});
});
