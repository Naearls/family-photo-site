// Admin › Dropbox folder links (/admin/dropbox-links) (the app key and secret that let the site open shared Dropbox folders).
const $ = (id) => document.getElementById(id);
const form = $('dbl-form');

async function api(opts = {}) {
  const res = await fetch('/api/admin/dropbox-links', { credentials: 'same-origin', ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function show(text, isError = false) {
  const el = $('dbl-message');
  el.textContent = text;
  el.className = isError ? 'error' : '';
  el.hidden = !text;
}

function render(s) {
  const key = form.elements.namedItem('appKey');
  if (document.activeElement !== key) key.value = s.appKey || s.backupAppKey || '';
  $('dbl-summary').textContent = s.ready
    ? 'Ready. Shared Dropbox folder links can be pasted on the Upload page or emailed in.'
    : 'Not set up yet. Shared Dropbox folders are turned away until it is.';
  $('dbl-remove').hidden = !s.ready;
  form.elements.namedItem('appSecret').placeholder = s.ready ? 'App secret (saved)' : 'App secret';
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  show('Checking with Dropbox…');
  try {
    const s = await api({ method: 'PUT', body: JSON.stringify({
      appKey: form.elements.namedItem('appKey').value, appSecret: form.elements.namedItem('appSecret').value }) });
    form.elements.namedItem('appSecret').value = '';
    render(s);
    show('Saved. Dropbox accepted the key and secret.');
  } catch (err) {
    show(err.message, true);
  } finally {
    button.disabled = false;
  }
});

$('dbl-remove').addEventListener('click', async () => {
  try { render(await api({ method: 'DELETE' })); show('Removed.'); } catch (err) { show(err.message, true); }
});

api().then(render).catch((err) => show(err.message, true));
