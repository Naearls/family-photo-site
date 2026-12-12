// Phone app page: how to put the site on the home screen, and the iPhone share button's upload link.
import { isStandalone } from './phone-app.js';

// The "Add to Family Photos" Apple Shortcut (an iCloud link). It's the same for every family's site:
// when it's added it asks for the person's upload link, which carries the site's own address.
export const SHORTCUT_URL = '';

const $ = (id) => document.getElementById(id);
const ua = navigator.userAgent;
const isIphone = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);

function show(which) {
  for (const p of ['iphone', 'android']) {
    $(p).hidden = p !== which;
    $(`tab-${p}`).setAttribute('aria-selected', String(p === which));
  }
}

async function init() {
  const me = await fetch('/api/me', { credentials: 'same-origin' }).then((r) => (r.status === 401 ? null : r.json())).catch(() => ({}));
  if (!me) { location.href = '/login'; return; }
  for (const el of document.querySelectorAll('.site-name')) el.textContent = me.siteName || 'Family Photos';
  for (const el of document.querySelectorAll('.site-address')) el.textContent = location.host;

  $('tab-iphone').addEventListener('click', () => show('iphone'));
  $('tab-android').addEventListener('click', () => show('android'));
  show(isAndroid ? 'android' : 'iphone');
  if (!isIphone && !isAndroid) $('computer-note').hidden = false;
  if (isStandalone()) $('in-app-note').hidden = false;

  // Android: Chrome's own install offer, when it has one.
  const offer = () => { if (window.fpInstallPrompt) $('install-ready').hidden = false; };
  offer();
  window.addEventListener('fp-installable', offer);
  $('install').addEventListener('click', async () => {
    const p = window.fpInstallPrompt;
    if (!p) return;
    p.prompt();
    const { outcome } = await p.userChoice;
    if (outcome === 'accepted') { $('install-ready').hidden = true; window.fpInstallPrompt = null; }
  });

  if (SHORTCUT_URL) $('shortcut-link').href = SHORTCUT_URL;
  else $('shortcut-step').innerHTML = 'The <strong>Add to Family Photos</strong> shortcut isn’t ready yet. Check back soon.';

  $('key-name').value = localStorage.getItem('fp_uploader') || '';
  $('key-form').addEventListener('submit', makeKey);
  $('key-copy').addEventListener('click', copyKey);
  if (me.demo) {
    $('key-form').innerHTML = '<p class="muted">Upload links are turned off in the demo.</p>';
    return;
  }
  loadKeys();
}

async function makeKey(e) {
  e.preventDefault();
  const name = $('key-name').value.trim();
  if (!name) { $('key-name').focus(); return; }
  const r = await fetch('/api/phone-keys', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  }).then((res) => res.json()).catch(() => ({ error: 'Couldn’t reach the site. Please try again.' }));
  if (r.error) { alert(r.error); return; }
  $('key-link').value = r.link;
  $('key-made').hidden = false;
  loadKeys();
}

async function copyKey() {
  try {
    await navigator.clipboard.writeText($('key-link').value);
  } catch {
    $('key-link').select();
    document.execCommand('copy');
  }
  $('key-copy').textContent = 'Copied ✓';
  setTimeout(() => { $('key-copy').textContent = 'Copy'; }, 2500);
}

async function loadKeys() {
  const { keys = [] } = await fetch('/api/phone-keys', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({}));
  $('keys').hidden = !keys.length;
  const list = $('key-list');
  list.replaceChildren(...keys.map((k) => {
    const li = document.createElement('li');
    const used = k.last_used_at ? `last used ${new Date(k.last_used_at).toLocaleDateString()}, ${k.uploads} added` : 'not used yet';
    li.innerHTML = '<span><strong></strong> <span class="muted small-text"></span></span> <button type="button" class="link">Turn off</button>';
    li.querySelector('strong').textContent = k.name;
    li.querySelector('.muted').textContent = `made ${new Date(k.created_at).toLocaleDateString()}, ${used}`;
    li.querySelector('button').addEventListener('click', async () => {
      if (!confirm(`Turn off ${k.name}’s upload link? Their share button will stop working until they make a new one.`)) return;
      await fetch(`/api/phone-keys/${k.id}`, { method: 'DELETE', credentials: 'same-origin' });
      loadKeys();
    });
    return li;
  }));
}

init();
