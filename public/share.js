// "Share link" sheet: makes a secret link to one photo or album that works without the password
// (src/share.js), lets you copy or send it, and stop it again. Used by the photo viewer and albums page.
import { $, api, myName } from './common.js';

// New links last a week or a month (asked for 2026-12-16). Links made before keep their own end date.
export const EXPIRY_CHOICES = [
  { days: 30, label: 'For a month' },
  { days: 7, label: 'For a week' },
];

const HTML = `
  <form method="dialog" class="sheet-form" id="sh-form">
    <div class="sheet-head"><strong id="sh-title">Share a link</strong><button type="button" class="link" id="sh-close">Done</button></div>
    <p class="muted small-text" id="sh-intro"></p>
    <div id="sh-links" class="share-links"></div>
    <div id="sh-new" class="sheet-form">
      <label class="field">How long should the link work? <select id="sh-days"></select></label>
      <button type="button" id="sh-make">Make a link</button>
    </div>
    <p id="sh-status" class="small-text" role="status"></p>
  </form>`;

let current = null; // { kind, target, what }

function ensureSheet() {
  let d = $('share-sheet');
  if (d) return d;
  d = Object.assign(document.createElement('dialog'), { id: 'share-sheet', className: 'sheet' });
  d.innerHTML = HTML;
  document.body.append(d);
  $('sh-days').append(...EXPIRY_CHOICES.map((c) => Object.assign(document.createElement('option'), { value: c.days, textContent: c.label })));
  $('sh-close').addEventListener('click', () => d.close());
  $('sh-make').addEventListener('click', makeLink);
  return d;
}

/** Opens the sheet for one photo (kind 'photo', target = photo id) or album (kind 'album', target = album key). */
export async function openShare({ kind, target, what }) {
  const d = ensureSheet();
  current = { kind, target, what };
  $('sh-title').textContent = kind === 'album' ? 'Share this album' : `Share this ${what || 'photo'}`;
  $('sh-intro').textContent = kind === 'album'
    ? 'Anyone you send the link to can see this album\'s photos without the password, including ones added later. They can\'t see anything else on the site.'
    : `Anyone you send the link to can see this ${what || 'photo'} without the password. They can't see anything else on the site, or who is tagged in it.`;
  $('sh-status').textContent = '';
  $('sh-links').replaceChildren();
  if (!d.open) d.showModal();
  try {
    const { shares } = await api(`/api/shares?${new URLSearchParams({ kind, target })}`);
    drawLinks(shares);
  } catch (err) {
    $('sh-status').textContent = err.message;
  }
}

function drawLinks(shares) {
  $('sh-links').replaceChildren(...shares.map(linkRow));
  $('sh-make').textContent = shares.length ? 'Make another link' : 'Make a link';
}

/** "Works until June 3, 2027", "Works until someone stops it" */
export function untilText(s) {
  if (!s.expires_at) return 'Works until someone stops it';
  const d = new Date(s.expires_at);
  return `${s.expired || d < new Date() ? 'Ended' : 'Works until'} ${d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`;
}

/** "Made by Grandma · opened 3 times" */
export function aboutText(s) {
  return [s.created_by && `Made by ${s.created_by}`, s.views ? `opened ${s.views === 1 ? 'once' : `${s.views} times`}` : 'not opened yet'].filter(Boolean).join(' · ');
}

export function linkRow(s, { onStop } = {}) {
  const row = Object.assign(document.createElement('div'), { className: 'share-link' });
  const input = Object.assign(document.createElement('input'), { value: s.url, readOnly: true, ariaLabel: 'Link' });
  input.addEventListener('focus', () => input.select());
  const copy = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Copy' });
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(s.url); } catch { input.select(); document.execCommand?.('copy'); }
    copy.textContent = 'Copied ✓';
    setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
  });
  const buttons = Object.assign(document.createElement('div'), { className: 'row' });
  buttons.append(copy);
  if (navigator.share) {
    const send = Object.assign(document.createElement('button'), { type: 'button', className: 'secondary', textContent: 'Send…' });
    send.addEventListener('click', () => navigator.share({ url: s.url }).catch(() => {}));
    buttons.append(send);
  }
  const stop = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger', textContent: 'Stop sharing' });
  stop.addEventListener('click', async () => {
    stop.disabled = true;
    try {
      await api(`/api/shares/${encodeURIComponent(s.token)}`, { method: 'DELETE' });
      row.remove();
      if (onStop) onStop(s);
      else { $('sh-status').textContent = 'Stopped. That link doesn\'t work any more.'; $('sh-make').textContent = $('sh-links').children.length ? 'Make another link' : 'Make a link'; }
    } catch (err) {
      stop.disabled = false;
      alert(err.message);
    }
  });
  buttons.append(stop);
  row.append(input, buttons, Object.assign(document.createElement('p'), { className: 'muted small-text', textContent: `${untilText(s)} · ${aboutText(s)}` }));
  return row;
}

async function makeLink() {
  const btn = $('sh-make');
  btn.disabled = true;
  $('sh-status').textContent = '';
  try {
    const { share } = await api('/api/shares', { method: 'POST', body: JSON.stringify({ kind: current.kind, target: current.target, days: Number($('sh-days').value), name: myName() }) });
    $('sh-links').prepend(linkRow(share));
    $('sh-make').textContent = 'Make another link';
    try { await navigator.clipboard.writeText(share.url); $('sh-status').textContent = 'Link made and copied. Paste it into a text or email.'; }
    catch { $('sh-status').textContent = 'Link made. Copy it and paste it into a text or email.'; }
  } catch (err) {
    $('sh-status').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}
