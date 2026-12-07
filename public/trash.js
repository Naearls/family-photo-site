// Admin page: photos in the Trash. Put them back, or delete them for good.
import { $, SHORT_DAY, api, asDate, tile } from './common.js';

let photos = [];
const selected = new Set();
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });

async function load() {
  const data = await api('/api/admin/trash');
  photos = data.photos;
  for (const id of [...selected]) if (!photos.some((p) => p.id === id)) selected.delete(id);
  $('trash-intro').textContent = `Deleted photos wait here, hidden from everyone, so you can put them back. After ${data.days} days they are removed for good. Copies already saved to your Dropbox backup stay there.`;
  $('trash-empty').hidden = photos.length > 0;
  $('empty-trash').hidden = !photos.length;
  $('select-all').hidden = !photos.length;
  $('trash-count').textContent = data.total ? `${plural(data.total, 'photo')} in the Trash${data.total > photos.length ? ` (showing the newest ${photos.length})` : ''}` : '';
  $('grid').replaceChildren(...photos.map(card));
  update();
}

function card(p) {
  const label = [p.days_left ? `${plural(p.days_left, 'day')} left` : 'Goes today', p.deleted_by && `asked by ${p.deleted_by}`].filter(Boolean).join(' · ');
  const t = tile({ ...p, taken_at_source: 'manual' }, { label, onClick: () => toggle(p.id) });
  t.title = `${p.caption ? `${p.caption}, ` : ''}taken ${SHORT_DAY.format(asDate(p.taken_at))}`;
  t.classList.toggle('picked', selected.has(p.id));
  t.setAttribute('aria-pressed', selected.has(p.id));
  return t;
}

function toggle(id) {
  selected.has(id) ? selected.delete(id) : selected.add(id);
  $('grid').replaceChildren(...photos.map(card));
  update();
}

function update() {
  $('bulk').hidden = !selected.size;
  $('sel-count').textContent = `${plural(selected.size, 'photo')} picked`;
  $('select-all').textContent = photos.length && selected.size === photos.length ? 'Select none' : 'Select all';
}

async function act(how) {
  const photoIds = [...selected];
  const n = plural(photoIds.length, 'photo');
  if (how === 'purge' && !confirm(`Delete ${n} for good? This can't be undone.`)) return;
  const buttons = document.querySelectorAll('#bulk button');
  buttons.forEach((b) => { b.disabled = true; });
  $('msg').textContent = 'Working…';
  try {
    const r = await post(`/api/admin/trash/${how}`, { photoIds });
    selected.clear();
    await load();
    $('msg').textContent = '';
    $('trash-count').textContent = how === 'restore'
      ? `Put back ${plural(r.count, 'photo')}.${r.alreadyBack?.length ? ` ${plural(r.alreadyBack.length, 'photo')} stayed here because someone sent ${r.alreadyBack.length === 1 ? 'it' : 'them'} in again, so ${r.alreadyBack.length === 1 ? 'it is' : 'they are'} already on the site.` : ''}`
      : `Deleted ${plural(r.count, 'photo')} for good.`;
    if (r.alreadyBack?.length) for (const id of r.alreadyBack) selected.add(id);
    update();
  } catch (err) { $('msg').textContent = err.message; } finally { buttons.forEach((b) => { b.disabled = false; }); }
}

$('select-all').addEventListener('click', () => {
  if (selected.size === photos.length) selected.clear(); else photos.forEach((p) => selected.add(p.id));
  $('grid').replaceChildren(...photos.map(card));
  update();
});
$('bulk-clear').addEventListener('click', () => { selected.clear(); $('grid').replaceChildren(...photos.map(card)); update(); });
$('restore').addEventListener('click', () => act('restore'));
$('purge').addEventListener('click', () => act('purge'));
$('empty-trash').addEventListener('click', async () => {
  const { total } = await api('/api/admin/trash');
  if (!total || !confirm(`Delete all ${plural(total, 'photo')} in the Trash for good? This can't be undone.`)) return;
  $('empty-trash').disabled = true;
  try { await post('/api/admin/trash/purge', { all: true }); selected.clear(); await load(); $('trash-count').textContent = 'The Trash is empty.'; }
  catch (err) { $('trash-count').textContent = err.message; } finally { $('empty-trash').disabled = false; }
});

load().catch((err) => { $('trash-count').textContent = err.message; });
