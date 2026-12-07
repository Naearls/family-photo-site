// Admin page: suggested fixes from the family, approved or declined with one tap.
import { $, SHORT_DAY, ago, api, asDate, tile } from './common.js';
import { showPhotos } from './viewer.js';

let names = {};

async function load() {
  const { suggestions, people } = await api('/api/admin/suggestions');
  names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  $('fixes-empty').hidden = suggestions.length > 0;
  $('approve-all').hidden = suggestions.length < 2;
  $('fix-count').textContent = suggestions.length ? `${suggestions.length} waiting` : '';
  $('approve-all').onclick = async () => {
    $('approve-all').disabled = true;
    for (const s of suggestions) await decide(s.id, 'approve').catch(() => {});
    $('approve-all').disabled = false;
    load();
  };
  $('fixes').replaceChildren(...suggestions.map(card));
}

function card(s) {
  const el = document.createElement('article');
  el.className = 'fix';
  const photo = { id: s.photo_id, r2_key: s.r2_key, thumb_key: s.thumb_key, content_type: s.content_type, taken_at: s.taken_at, taken_at_source: 'manual', caption: s.caption, tags: s.tags, people: s.person_ids.map((id) => ({ id, name: names[id] })) };
  const body = document.createElement('div');
  body.className = 'fix-body';
  const head = document.createElement('p');
  head.append(Object.assign(document.createElement('strong'), { textContent: s.name }), ' ',
    Object.assign(document.createElement('span'), { className: 'muted', textContent: `suggested ${ago(s.created_at)}` }));
  const list = document.createElement('ul');
  for (const line of describe(s)) list.append(Object.assign(document.createElement('li'), { textContent: line }));
  const actions = document.createElement('div');
  actions.className = 'row';
  const yes = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Approve' });
  const no = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Decline' });
  const status = Object.assign(document.createElement('span'), { className: 'muted small-text' });
  for (const [b, how] of [[yes, 'approve'], [no, 'decline']]) {
    b.addEventListener('click', async () => {
      yes.disabled = no.disabled = true;
      try {
        await decide(s.id, how);
        status.textContent = how === 'approve' ? 'Approved ✓' : 'Declined';
        el.classList.add('decided');
        setTimeout(() => { el.remove(); if (!$('fixes').children.length) load(); }, 900);
      } catch (err) { status.textContent = err.message; yes.disabled = no.disabled = false; }
    });
  }
  actions.append(yes, no, status);
  body.append(head, list);
  if (s.note) body.append(Object.assign(document.createElement('p'), { className: 'fix-note', textContent: `“${s.note}”` }));
  body.append(actions);
  el.append(tile(photo, { onClick: () => showPhotos([photo], 0) }), body);
  return el;
}

function describe(s) {
  const c = s.changes, out = [];
  if ('caption' in c) out.push(c.caption ? `Caption: “${s.caption || '(none)'}” → “${c.caption}”` : `Remove the caption “${s.caption}”`);
  if (c.takenAt) out.push(`Date: ${SHORT_DAY.format(asDate(s.taken_at))} → ${SHORT_DAY.format(asDate(c.takenAt.slice(0, 10)))}`);
  if (c.addTags) out.push(`Add tags: ${c.addTags.join(', ')}`);
  if (c.removeTags) out.push(`Remove tags: ${c.removeTags.join(', ')}`);
  if (c.addPeople) out.push(`Add: ${c.addPeople.map((id) => names[id] || 'someone').join(', ')}`);
  if (c.removePeople) out.push(`Remove: ${c.removePeople.map((id) => names[id] || 'someone').join(', ')}`);
  if (c.newPeople) out.push(`New person (approving adds them to the family list): ${c.newPeople.join(', ')}`);
  if (c.remove) out.push(`Remove this photo from the site (approving moves it to the Trash, where you can put it back for 30 days)`);
  return out;
}

const decide = (id, how) => api(`/api/admin/suggestions/${id}/${how}`, { method: 'POST' });

load();
