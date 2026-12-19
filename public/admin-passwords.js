// Admin › Passwords (/admin/passwords): change them here instead of in Cloudflare (src/passwords.js).
import { $, api, post, isDemo } from './admin-common.js';

const SOURCE_TEXT = { site: '(set here)', cloudflare: '(set in Cloudflare)', null: '(not set)' };
async function loadPasswords() {
  const { sources } = await api('/api/admin/passwords');
  for (const span of document.querySelectorAll('.main-passwords [data-source]')) {
    span.textContent = { site: '(set on this site earlier; setting it in Cloudflare takes over)', cloudflare: '(set in Cloudflare)', null: '(not set yet: add it in Cloudflare)' }[sources[span.dataset.source] ?? null];
  }
  for (const form of document.querySelectorAll('.password-form[data-role]')) {
    const src = sources[form.dataset.role] ?? null;
    form.querySelector('[data-source]').textContent = SOURCE_TEXT[src];
    const off = form.querySelector('[data-off]');
    if (off) off.hidden = !src;
  }
}
for (const form of document.querySelectorAll('.password-form[data-role]')) {
  const status = form.querySelector('[role=status]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const role = form.dataset.role;
    try {
      await post('/api/admin/passwords', { role, password: form.elements.password.value }, 'PUT');
      form.reset();
      status.textContent = 'Changed';
      loadPasswords();
    } catch (err) { status.textContent = err.message; }
  });
  form.querySelector('[data-off]')?.addEventListener('click', async () => {
    try {
      await api('/api/admin/passwords', { method: 'DELETE', body: JSON.stringify({ role: form.dataset.role }) });
      status.textContent = 'The demo is off';
      loadPasswords();
    } catch (err) { status.textContent = err.message; }
  });
}

// More logins: named passwords, each Family or Admin (src/passwords.js loginRoutes).
const LEVEL = { family: 'Family', admin: 'Admin' };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function loginRow(login) {
  const status = el('span', { className: 'muted', role: 'status' });
  const level = el('select', { ariaLabel: `What ${login.name} can use` },
    el('option', { value: 'family', textContent: 'Family (photos)' }), el('option', { value: 'admin', textContent: 'Admin (photos and Admin pages)' }));
  level.value = login.role;
  level.addEventListener('change', async () => {
    try { await post(`/api/admin/logins/${login.id}`, { role: level.value }, 'PATCH'); status.textContent = `Now ${LEVEL[level.value]}`; }
    catch (err) { status.textContent = err.message; level.value = login.role; }
  });
  const pw = el('input', { type: 'text', autocomplete: 'off', minLength: 6, placeholder: 'New password', required: true });
  const change = el('form', { className: 'row' }, pw, el('button', { type: 'submit', textContent: 'Change password' }));
  change.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await post(`/api/admin/logins/${login.id}`, { password: pw.value }, 'PATCH'); change.reset(); status.textContent = 'Password changed. Anyone using the old one is signed out.'; }
    catch (err) { status.textContent = err.message; }
  });
  const remove = el('button', { type: 'button', className: 'link danger', textContent: 'Remove' });
  remove.addEventListener('click', async () => {
    if (remove.dataset.sure !== '1') { remove.dataset.sure = '1'; remove.textContent = `Yes, remove ${login.name}`; status.textContent = 'Anyone using it is signed out. Photos they added stay.'; return; }
    try { await api(`/api/admin/logins/${login.id}`, { method: 'DELETE' }); loadLogins(); }
    catch (err) { status.textContent = err.message; }
  });
  return el('li', { className: 'login-row' }, el('strong', { textContent: login.name }), level, change, remove, status);
}

async function loadLogins() {
  const { logins } = await api('/api/admin/logins');
  const list = $('login-list');
  list.replaceChildren(...logins.map(loginRow));
  if (!logins.length) list.append(el('li', { className: 'muted', textContent: 'None yet.' }));
}

$('login-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const status = f.querySelector('[role=status]');
  try {
    const { login } = await post('/api/admin/logins', { name: f.elements.name.value, password: f.elements.password.value, role: f.elements.role.value });
    f.reset();
    status.textContent = `Added. ${login.name} can sign in with that password now.`;
    loadLogins();
  } catch (err) { status.textContent = err.message; }
});

isDemo.then((demo) => {
  if (demo) { $('passwords-demo').hidden = false; return; }
  Promise.all([loadPasswords(), loadLogins()]).then(() => { $('passwords').hidden = false; }).catch(() => {});
});
