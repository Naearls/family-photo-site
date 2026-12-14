// Admin > Tags & names (/admin/tags): rename, merge or remove a tag or a person's name on every photo at once
// (src/tag-admin.js). Removing a person uses the same call as the People page.
const $ = (id) => document.getElementById(id);
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
let tags = [];
let people = [];

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401 || res.status === 403) { location.href = '/login?admin=1'; throw new Error('not admin'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 409) throw new Error(data.error || `Request failed (${res.status})`);
  return { status: res.status, data };
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });
const say = (text) => { $('tn-status').textContent = text; };
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);

/** Same rules as the site's tags (src/ingest.js cleanTag), so the page can tell when a rename merges. */
const cleanTag = (raw) => {
  const t = String(raw).toLowerCase().replace(/[’‘]/g, "'").replace(/^\s*#/, '')
    .replace(/[\s_-]+/g, ' ').replace(/[^\p{L}\p{N}' ]/gu, '').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '');
  return !t || t.length > 40 || /^\d+$/.test(t) ? '' : t;
};

/** One row: the name, its photo count (a link to those photos), Rename and Remove. Rename edits in place. */
function row({ label, count, href, value, kind, onRename, onRemove }) {
  const li = el('li', { className: 'tn-row' });
  const show = () => {
    const name = el('strong', { className: 'tn-name', textContent: label });
    const n = el('a', { className: 'muted small-text tn-count', href, textContent: plural(count, 'photo') });
    const rename = el('button', { type: 'button', className: 'small secondary', textContent: 'Rename' });
    const remove = el('button', { type: 'button', className: 'link danger', textContent: 'Remove' });
    rename.addEventListener('click', edit);
    remove.addEventListener('click', onRemove);
    li.replaceChildren(name, n, rename, remove);
  };
  const edit = () => {
    const form = el('form', { className: 'row tn-edit' });
    const input = el('input', { value, required: true, maxLength: kind === 'tag' ? 40 : 60 });
    input.setAttribute('aria-label', `New ${kind === 'tag' ? 'tag' : 'name'} for ${label}`);
    const save = el('button', { type: 'submit', className: 'small', textContent: 'Save' });
    const cancel = el('button', { type: 'button', className: 'link', textContent: 'Cancel' });
    cancel.addEventListener('click', show);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true;
      try { if (await onRename(input.value)) return; } catch (err) { alert(err.message); }
      save.disabled = false;
    });
    form.append(input, save, cancel);
    li.replaceChildren(form);
    input.focus();
    input.select();
  };
  show();
  return li;
}

async function renameTag(t, to) {
  const next = cleanTag(to);
  if (!next) { alert('A tag needs letters (up to 40), and can’t be just a number.'); return false; }
  if (next === t.tag) { draw(); return true; }
  const other = tags.find((x) => x.tag === next);
  if (other && !confirm(`#${next} is already a tag on ${plural(other.count, 'photo')}. Put #${t.tag} together with it? Photos tagged #${t.tag} (${t.count}) will be tagged #${next} instead.`)) return false;
  const { data } = await post('/api/admin/tags/rename', { from: t.tag, to: next });
  say(data.merged ? `#${t.tag} is now part of #${next} on every photo.` : `Renamed #${t.tag} to #${next} on ${plural(data.count, 'photo')}.`);
  await load();
  return true;
}

async function removeTag(t) {
  if (!confirm(`Take #${t.tag} off ${plural(t.count, 'photo')}? The photos stay; only the tag goes.`)) return;
  try {
    const { data } = await post('/api/admin/tags/remove', { tag: t.tag });
    say(`Took #${t.tag} off ${plural(data.count, 'photo')}.`);
  } catch (err) { alert(err.message); }
  await load();
}

async function renamePerson(p, to) {
  const name = to.replace(/\s+/g, ' ').trim();
  if (!name) return false;
  if (name === p.name) { draw(); return true; }
  let { status, data } = await post(`/api/admin/tags/people/${p.id}/rename`, { name });
  if (status === 409) {
    const o = data.conflict;
    if (!confirm(`${o.name} is already on the list (${plural(o.count, 'photo')}). Put ${p.name} together with ${o.name}? Every photo, face and birthday of ${p.name} (${plural(p.count, 'photo')}) moves to ${o.name}, and ${p.name} is taken off the list.`)) return false;
    ({ data } = await post(`/api/admin/tags/people/${p.id}/rename`, { name, merge: true }));
    say(`${p.name} is now part of ${data.into.name}.`);
  } else say(`Renamed ${p.name} to ${name} everywhere.`);
  await load();
  return true;
}

async function removePerson(p) {
  if (!confirm(`Remove ${p.name}? Their name will be taken off ${plural(p.count, 'photo')}${p.no_faces ? '' : ', and any face data kept for them is deleted'}. The photos stay.`)) return;
  try {
    await api(`/api/admin/people/${p.id}`, { method: 'DELETE' });
    say(`Removed ${p.name}.`);
  } catch (err) { alert(err.message); }
  await load();
}

function draw() {
  const find = $('tn-find').value.trim().toLowerCase().replace(/^[#@]/, '');
  const show = $('tn-show').value;
  const ps = people.filter((p) => !find || p.name.toLowerCase().includes(find));
  const ts = tags.filter((t) => !find || t.tag.includes(find));
  $('tn-people-sec').hidden = show === 'tags';
  $('tn-tags-sec').hidden = show === 'people';
  $('tn-people').replaceChildren(...ps.map((p) => row({
    label: p.name + (p.pet ? ' (pet)' : ''), value: p.name, kind: 'person', count: p.count, href: `/?q=${encodeURIComponent(p.name)}`,
    onRename: (to) => renamePerson(p, to), onRemove: () => removePerson(p),
  })));
  $('tn-tags').replaceChildren(...ts.map((t) => row({
    label: `#${t.tag}`, value: t.tag, kind: 'tag', count: t.count, href: `/?q=${encodeURIComponent(`#${t.tag}`)}`,
    onRename: (to) => renameTag(t, to), onRemove: () => removeTag(t),
  })));
  $('tn-people-count').textContent = find ? `${ps.length} of ${people.length}` : `${people.length}`;
  $('tn-tags-count').textContent = find ? `${ts.length} of ${tags.length}` : `${tags.length}`;
  $('tn-people-none').hidden = ps.length > 0;
  $('tn-tags-none').hidden = ts.length > 0;
}

async function load() {
  ({ data: { tags, people } } = await api('/api/admin/tags'));
  draw();
}

const params = new URLSearchParams(location.search);
if (params.get('q')) $('tn-find').value = params.get('q');
if (['people', 'tags'].includes(params.get('show'))) $('tn-show').value = params.get('show');
$('tn-find').addEventListener('input', draw);
$('tn-show').addEventListener('change', draw);
load().catch((err) => say(err.message));
