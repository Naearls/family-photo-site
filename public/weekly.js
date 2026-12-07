// Weekly email page: who gets the Sunday "new photos" email (src/weekly.js).
import { $, ago, api, myName, setupPage } from './common.js';

async function load() {
  const { subscribers, ready, admin } = await api('/api/weekly');
  $('not-ready').hidden = ready || !admin;
  $('empty').hidden = subscribers.length > 0;
  $('list').replaceChildren(...subscribers.map((s) => {
    const li = document.createElement('li');
    const who = Object.assign(document.createElement('strong'), { textContent: s.name || s.email });
    const info = Object.assign(document.createElement('span'), { className: 'muted',
      textContent: [s.name ? s.email : '', s.last_sent_at ? `last sent ${ago(s.last_sent_at)}` : 'not sent yet', s.added_by ? `added by ${s.added_by}` : ''].filter(Boolean).join(' · ') });
    li.append(who, info);
    if (s.last_error) li.append(Object.assign(document.createElement('span'), { className: 'error small-text', textContent: `Last try didn’t go through (${s.last_error})` }));
    if (admin) {
      const test = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Send this week’s now' });
      test.addEventListener('click', async () => {
        test.disabled = true;
        try {
          const r = await api('/api/weekly/test', { method: 'POST', body: JSON.stringify({ email: s.email }) });
          $('status').textContent = r.sent ? `Sent to ${s.email}.` : `Not sent: ${r.failed?.[0]?.error || r.skipped || 'unknown problem'}`;
        } catch (err) { $('status').textContent = err.message; }
        test.disabled = false;
        load();
      });
      li.append(test);
    }
    const rm = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger', textContent: 'Remove' });
    rm.addEventListener('click', async () => {
      if (!confirm(`Stop sending the weekly email to ${s.email}?`)) return;
      await api(`/api/weekly?email=${encodeURIComponent(s.email)}`, { method: 'DELETE' });
      load();
    });
    li.append(rm);
    return li;
  }));
}

async function init() {
  await setupPage();
  $('add').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/weekly', { method: 'POST', body: JSON.stringify({ name: $('name').value, email: $('email').value, addedBy: myName() }) });
      $('status').textContent = `${$('name').value || $('email').value} will get it from next Sunday.`;
      $('name').value = ''; $('email').value = '';
      load();
    } catch (err) { $('status').textContent = err.message; }
  });
  load();
}

init();
