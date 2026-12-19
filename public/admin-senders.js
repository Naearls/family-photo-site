// Admin › Who can email photos in (/admin/senders): the addresses allowed to email photos to the site.
import { $, api, post } from './admin-common.js';

async function loadSenders() {
  const { senders } = await api('/api/admin/senders');
  const list = $('senders'); list.replaceChildren();
  if (!senders.length) list.append(Object.assign(document.createElement('li'), { className: 'muted', textContent: 'Nobody yet. Add the first address above.' }));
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

loadSenders();
