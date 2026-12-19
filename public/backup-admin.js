// Admin › Dropbox backup (/admin/backup) (connect, status, monthly email).
const $ = (id) => document.getElementById(id);

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function show(text, isError = false) {
  const el = $('backup-message');
  el.textContent = text;
  el.className = isError ? 'error' : '';
  el.hidden = !text;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
const n = (x) => Number(x).toLocaleString();

async function load() {
  const s = await api('/api/admin/backup');
  $('backup-redirect').textContent = s.redirectUri;
  const keyInput = $('backup-key').elements.namedItem('appKey');
  if (document.activeElement !== keyInput) keyInput.value = s.appKey;
  const reportInput = $('backup-report').elements.namedItem('reportTo');
  if (document.activeElement !== reportInput) reportInput.value = s.reportTo;

  $('backup-connect').textContent = s.connected ? 'Reconnect Dropbox' : 'Connect Dropbox';
  $('backup-connect').hidden = !s.appKey;
  $('backup-run').hidden = !s.connected;
  $('backup-disconnect').hidden = !s.connected;

  let summary;
  if (!s.appKey) summary = 'Not set up yet. Start with step 1.';
  else if (!s.connected) summary = 'App key saved. Now press Connect Dropbox.';
  else {
    summary = `Connected to ${s.account || 'Dropbox'}. ${n(s.copied)} copied, ${n(s.waiting)} waiting. Last successful backup: ${when(s.lastOkAt)}.`;
    if (s.lastError) summary += ` Last problem: ${s.lastError}`;
  }
  $('backup-summary').textContent = summary;
  $('backup-summary').className = s.connected && !s.healthy && s.lastError ? 'error' : 'muted';
}

$('backup-key').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/backup/settings', { method: 'PUT', body: JSON.stringify({ appKey: e.target.elements.namedItem('appKey').value }) });
    show('App key saved.');
    await load();
  } catch (err) { show(err.message, true); }
});

$('backup-report').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/backup/settings', { method: 'PUT', body: JSON.stringify({ reportTo: e.target.elements.namedItem('reportTo').value }) });
    show('Saved. Press “Send a test” to check it arrives.');
  } catch (err) { show(err.message, true); }
});

$('backup-test').addEventListener('click', async () => {
  try {
    await api('/api/admin/backup/test-email', { method: 'POST' });
    show('Test email sent. Check your inbox (and spam).');
  } catch (err) { show(err.message, true); }
});

$('backup-run').addEventListener('click', async (e) => {
  e.target.disabled = true;
  show('Copying to Dropbox…');
  try {
    const r = await api('/api/admin/backup/run', { method: 'POST' });
    if (r.error) show(`Problem: ${r.error}`, true);
    else show(`Copied ${n(r.copied)}${r.waiting ? `; ${n(r.waiting)} more will go in the next hourly runs` : '. Everything is backed up'}.`);
    await load();
  } catch (err) { show(err.message, true); } finally { e.target.disabled = false; }
});

$('backup-disconnect').addEventListener('click', async () => {
  if (!window.confirm('Stop backing up to Dropbox? Files already in Dropbox stay there.')) return;
  await api('/api/admin/backup/disconnect', { method: 'POST' });
  show('Disconnected.');
  await load();
});

// Coming back from Dropbox.
const back = new URLSearchParams(location.search).get('backup');
if (back) {
  show(back === 'connected' ? 'Dropbox connected. Press “Back up now” to start, or wait for the hourly run.' : back, back !== 'connected');
  history.replaceState(null, '', '/admin/backup');
}
load().catch((err) => show(err.message, true));
