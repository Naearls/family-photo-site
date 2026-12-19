// Admin › Updates (/admin/updates, src/updates.js): only on families' own copies, and never in the demo.
import { $, api, isDemo } from './admin-common.js';

async function loadUpdates(refresh = false) {
  const u = await api(`/api/admin/updates${refresh ? '?refresh=1' : ''}`);
  if (u.original) { $('updates-current').textContent = 'This is the original site, so it doesn’t take updates from here.'; $('updates-check').hidden = true; return; }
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
isDemo.then((demo) => {
  if (demo) { $('updates-current').textContent = 'Updates are turned off in the demo.'; $('updates-check').hidden = true; return; }
  loadUpdates().catch((err) => { $('updates-current').textContent = err.message; });
});
