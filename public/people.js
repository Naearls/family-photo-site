// Family & tagged people page (/admin/people): everyone who can be tagged on photos, whether the site
// recognizes them by face, by how they look (pets) or not at all, plus their samples and birthdays.
import { loadModels, loadImage, detect, describeBox, drawBoxes, matchFaces, photoYear, faceRuleCheck, OLD_RULE } from './faces.js';
import { loadPetModels, detectPets, matchPets, describe } from './pets.js';
import { clickableFaces } from './face-pick.js';
import { boxDrawing, sameness } from './box-draw.js';
import { convertPhoto, isHeic, showHeicFallback } from './heic.js';
import { closeOnBackdrop } from './dialog-close.js';
import { NEEDS_DATE_SOURCES as NEEDS_DATE } from './date-input.js';

const $ = (id) => document.getElementById(id);
let people = [];
const modelsReady = loadModels(); // true once face recognition is ready
const humans = () => people.filter((p) => !p.pet);
const pets = () => people.filter((p) => p.pet);

// Faces and pets are chosen the same way; this is what differs. Pet models load only when a pet needs them.
const KIND = {
  face: {
    api: 'faces', candidates: 'face-candidates', unscanned: '', ready: () => modelsReady,
    detect: (img, loose) => detect(img, loose ? { minConfidence: 0.2 } : {}),
    match: (ds, year) => matchFaces(humans(), ds, year), thing: 'face', things: 'faces', sample: 'face sample',
    describeBox: (img, box) => describeBox(img, box),
    noLoad: 'Face recognition did not load in this browser. Try Chrome or Safari on a computer.',
  },
  pet: {
    api: 'pets', candidates: 'pet-candidates', unscanned: '&for=pets', ready: () => loadPetModels(),
    detect: (img, loose) => detectPets(img, { ...(loose ? { minScore: 0.2 } : {}), family: pets() }),
    match: (ds) => matchPets(pets(), ds), thing: 'dog or cat', things: 'dogs or cats', sample: 'pet sample',
    describeBox: async (img, box) => ({ box, descriptor: await describe(img, box), found: true }),
    noLoad: 'Pet recognition did not load in this browser. Try Chrome or Safari on a computer.',
  },
};
const kindOf = (p) => KIND[p.pet ? 'pet' : 'face'];

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401 || res.status === 403) { location.href = '/login?admin=1'; throw new Error('not admin'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
const post = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });


// How each person is recognized: by face, not at all (tagged by hand only), or as a pet.
const MODES = [['face', 'Family (face recognition)'], ['none', 'Tagged by hand'], ['pet', 'Pet']];
const modeOf = (p) => (p.pet ? 'pet' : p.no_faces ? 'none' : 'face');
const BODY = { face: { pet: false, noFaces: false }, none: { pet: false, noFaces: true }, pet: { pet: true } };

function switchMessage(p, to) {
  const n = p.name, samples = plural(p.descriptors.length, p.pet ? 'pet sample' : 'face sample');
  const kept = `${n} stays tagged on their photos.`;
  if (to === 'none') return `Turn off face recognition for ${n}? ${p.descriptors.length ? `Their ${samples} and the` : 'The'} face data from every face marked as ${n} will be deleted, and the site will never suggest ${n} from a face. You can still tag ${n} on photos, with @${n.split(' ')[0]} in emails, and search for them.`;
  if (to === 'pet') return `Make ${n} a pet? Pets are recognized by how the animal looks, not by face.${p.descriptors.length ? ` ${n}’s ${samples} will be cleared.` : ''} Then pick a few photos of ${n} (the photos already tagged with ${n} are shown first). ${kept}`;
  return `Turn on face recognition for ${n}?${p.pet ? ` Their ${samples} will be cleared.` : ''} Then pick 3–5 photos of ${n}’s face, and the site will start suggesting ${n} on new photos. ${kept}`;
}

// Enough samples for the site to start recognizing someone.
const ENOUGH = { face: 3, pet: 5 };
const needsSamples = (p) => modeOf(p) !== 'none' && p.descriptors.length < ENOUGH[modeOf(p)];
const KIND_LABEL = { face: 'Family', none: 'Tagged by hand', pet: 'Pet' };

/** "Mar 4, 2019 (age 7)", or with the age they'd have been for someone who has passed away. */
function birthdayText(p) {
  const d = new Date(`${p.birthday}T00:00:00Z`);
  if (Number.isNaN(+d)) return p.birthday;
  const when = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  if (p.deceased) return when;
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age--;
  return age >= 0 ? `${when} (age ${age})` : when;
}

const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const openEdits = new Set(); // people whose Edit panel is open, kept open when the list redraws

function personRow(p) {
  const K = kindOf(p);
  const mode = modeOf(p);
  const li = el('li', { className: `pcard kind-${mode}` });
  li.dataset.id = p.id;

  // Top: picture-less avatar, name, photo count, kind.
  const avatar = el('span', { className: 'pc-avatar', textContent: p.pet ? '🐾' : (p.name.trim()[0] || '?').toUpperCase() });
  avatar.setAttribute('aria-hidden', 'true');
  const photos = el('a', { className: 'pc-photos', href: `/?q=${encodeURIComponent(p.name)}`, textContent: plural(p.photo_count || 0, 'photo') });
  const who = el('div', { className: 'pc-who' }, el('strong', { className: 'pc-name', textContent: p.name }), photos);
  const badge = el('span', { className: 'pc-kind', textContent: KIND_LABEL[mode] });
  const top = el('div', { className: 'pc-top' }, avatar, who, badge);

  // Facts worth seeing at a glance.
  const facts = el('div', { className: 'pc-facts' });
  if (p.birthday) facts.append(el('span', { textContent: `🎂 ${birthdayText(p)}` }));
  if (p.deceased) facts.append(el('span', { textContent: `🕊 In loving memory${p.passed_on ? ` · ${p.passed_on.slice(0, 4)}` : ''}` }));

  // Recognition: how many samples, and how to add more.
  const status = el('div', { className: 'pc-status' });
  if (mode === 'none') {
    status.append(el('span', { className: 'muted', textContent: 'Tagged by hand only. No face data kept.' }));
  } else {
    const n = p.descriptors.length;
    const count = el('button', { type: 'button', className: 'link pc-count', textContent: n ? `${plural(n, p.pet ? 'saved sample' : 'saved face')} ›` : (p.pet ? 'No samples yet' : 'No saved faces yet') });
    count.disabled = !n;
    count.addEventListener('click', () => openSaved(p));
    if (needsSamples(p)) status.classList.add('needs');
    const need = needsSamples(p) ? el('span', { className: 'pc-need', textContent: `Needs ${ENOUGH[mode] - n} more to be recognized` }) : '';
    const pick = el('button', { type: 'button', className: 'small', textContent: p.pet ? 'Add photos' : 'Add faces' });
    pick.title = `Pick ${p.name} in photos already on the site`;
    pick.addEventListener('click', () => openPicker(p));
    const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    const upload = el('label', { className: 'pc-upload', textContent: 'or upload files' }, file);
    const progress = el('span', { className: 'muted small-text' });
    file.addEventListener('change', () => addSamples(p, file.files, progress));
    status.append(el('div', { className: 'pc-count-row' }, count, need), el('div', { className: 'pc-actions' }, pick, upload, progress));
  }

  // Edit: everything that's set once and rarely changed.
  const edit = el('button', { type: 'button', className: 'small secondary pc-edit-btn', textContent: 'Edit' });
  edit.setAttribute('aria-expanded', 'false');
  const panel = el('div', { className: 'pc-edit', hidden: true });
  const setOpen = (open) => {
    panel.hidden = !open;
    edit.setAttribute('aria-expanded', String(open));
    edit.textContent = open ? 'Done' : 'Edit';
    li.classList.toggle('editing', open);
    if (open) openEdits.add(p.id); else openEdits.delete(p.id);
  };
  edit.addEventListener('click', () => {
    const closing = !panel.hidden;
    setOpen(panel.hidden);
    if (closing && li.dataset.changed) drawPeople(); // show new facts (birthday, Growing up…) on the card
  });
  top.append(edit);
  const changed = () => { li.dataset.changed = '1'; };

  const how = document.createElement('select');
  for (const [v, label] of MODES) how.append(new Option(label, v, false, v === mode));
  how.addEventListener('change', async () => {
    const to = how.value;
    if (!confirm(switchMessage(p, to))) { how.value = mode; return; }
    how.disabled = true;
    try { await post(`/api/admin/people/${p.id}`, BODY[to], 'PATCH'); } catch (err) { alert(err.message); }
    refresh();
  });

  const bd = el('input', { type: 'date', value: p.birthday || '', className: 'birthday' });
  bd.addEventListener('change', async () => {
    try { await post(`/api/admin/people/${p.id}`, { birthday: bd.value }, 'PATCH'); p.birthday = bd.value || null; changed(); } catch (err) { alert(err.message); }
  });

  // Passed away: their photos make up the "In loving memory" albums. The date is optional.
  const gone = el('input', { type: 'checkbox', checked: !!p.deceased });
  const goneOn = el('input', { type: 'date', value: p.passed_on || '', title: 'Date they passed away (optional)', hidden: !p.deceased });
  gone.addEventListener('change', async () => {
    goneOn.hidden = !gone.checked;
    try { await post(`/api/admin/people/${p.id}`, { deceased: gone.checked, passedOn: goneOn.value }, 'PATCH'); p.deceased = gone.checked; changed(); } catch (err) { alert(err.message); gone.checked = !gone.checked; }
  });
  goneOn.addEventListener('change', async () => {
    try { await post(`/api/admin/people/${p.id}`, { passedOn: goneOn.value }, 'PATCH'); p.passed_on = goneOn.value || null; changed(); } catch (err) { alert(err.message); }
  });

  // Renaming (and putting two people together) is on Admin > Tags & names, with every tag.
  const rename = el('a', { className: 'button small secondary', textContent: 'Rename or merge', href: `/admin/tags?show=people&q=${encodeURIComponent(p.name)}` });
  const del = el('button', { type: 'button', className: 'link danger', textContent: `Remove ${p.name}` });
  del.addEventListener('click', async () => {
    if (!confirm(`Remove ${p.name}? Their name will be taken off all photos.`)) return;
    await api(`/api/admin/people/${p.id}`, { method: 'DELETE' });
    openEdits.delete(p.id);
    refresh();
  });

  const field = (label, ...control) => el('label', { className: 'pc-field' }, el('span', { textContent: label }), ...control);
  const check = (box, label, ...more) => el('label', { className: 'pc-check' }, box, ` ${label}`, ...more);
  panel.append(
    field('Recognized as', how),
    field('Birthday', bd),
    check(gone, 'Passed away', goneOn),
    el('div', { className: 'pc-edit-actions' }, rename, del),
  );

  li.append(top, facts, status, panel);
  if (!facts.childElementCount) facts.remove();
  if (openEdits.has(p.id)) setOpen(true);
  return li;
}

let show = 'all';
const FILTERS = [
  ['all', 'Everyone', () => true],
  ['face', 'Family', (p) => modeOf(p) === 'face'],
  ['none', 'Tagged by hand', (p) => modeOf(p) === 'none'],
  ['pet', 'Pets', (p) => modeOf(p) === 'pet'],
  ['needs', 'Need faces', needsSamples],
];

function drawChips() {
  $('people-show').replaceChildren(...FILTERS.map(([v, label, test]) => {
    const n = people.filter(test).length;
    const b = el('button', { type: 'button', className: 'chip-toggle', textContent: `${label} ${n}` });
    b.setAttribute('aria-pressed', String(v === show));
    b.hidden = v === 'needs' && !n && show !== 'needs';
    b.addEventListener('click', () => { show = v; drawPeople(); });
    return b;
  }));
}

function drawPeople() {
  const find = $('people-find').value.trim().toLowerCase();
  const test = FILTERS.find(([v]) => v === show)[2];
  const list = people.filter((p) => test(p) && (!find || p.name.toLowerCase().includes(find)));
  $('people').replaceChildren(...list.map(personRow));
  drawChips();
  $('people-none').hidden = list.length > 0;
  drawAddOffer();
  showFaceCheck();
}

/** One box finds and adds: a typed name nobody has yet can be added right under it. */
function drawAddOffer() {
  const name = $('people-find').value.trim().replace(/\s+/g, ' ');
  const taken = people.some((p) => p.name.toLowerCase() === name.toLowerCase());
  $('add-name').textContent = `“${name}”`;
  $('add-person').hidden = !name || taken;
  $('people-none').textContent = name && !taken ? `Nobody called “${name}” yet.` : 'Nobody here yet.';
}

// How sure face guesses are, worked out on the family's own saved faces (each one matched as if it were new).
let faceCheckFor = null;
function showFaceCheck() {
  const el = $('face-check');
  const key = people.map((p) => `${p.id}:${p.descriptors.length}`).join();
  if (key === faceCheckFor) return;
  faceCheckFor = key;
  const now = faceRuleCheck(people), before = faceRuleCheck(people, OLD_RULE);
  const total = now.right + now.wrong + now.blank;
  el.hidden = total < 10;
  const named = (r) => `named ${r.right + r.wrong} (${r.right} right, ${r.wrong} wrong), left ${r.blank} blank`;
  el.textContent = `How sure face guesses are: matching each of the ${total} saved faces as if it were a new photo, the site ${named(now)}. `
    + `The looser matching used before 14 Dec 2026 ${named(before)}.`;
}

async function loadPeople() {
  ({ people } = await api('/api/admin/people'));
  drawPeople();
}
$('people-find').addEventListener('input', drawPeople);
// Enter in the box adds the typed name when nobody has it yet.
$('people-find').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !$('add-person').hidden) { e.preventDefault(); $('add-person').requestSubmit(); }
});

async function addSamples(person, files, countEl) {
  const K = kindOf(person);
  countEl.textContent = person.pet ? ' loading pet recognition…' : ' loading face recognition…';
  if (!(await K.ready())) { alert(K.noLoad); return; }
  let added = 0, skipped = 0;
  picker.filesCancelled = false;
  for (const f of files) {
    if (picker.filesCancelled) break;
    countEl.textContent = ` working on ${f.name}…`;
    const url = URL.createObjectURL(f);
    try {
      const img = await loadImage(url);
      const faces = await K.detect(img);
      // Exactly one face (or animal) found: that's the one. None or several: show the photo and ask, so the
      // right one can be tapped, or a box drawn around one the site didn't find.
      const face = faces.length === 1 ? faces[0] : await chooseInFile(person, img, faces, f.name);
      if (face === CANCELLED) break;
      if (!face) { skipped++; continue; }
      await post(`/api/admin/people/${person.id}/descriptors`, { descriptor: face.descriptor });
      added++;
    } catch { skipped++; } finally { URL.revokeObjectURL(url); }
  }
  if (picker.fileMode) { picker.fileMode = false; $('picker').close(); }
  alert(`Added ${plural(added, K.sample)} for ${person.name}.${skipped ? ` ${skipped} photo(s) skipped.` : ''}`);
  refresh();
}

// ---- Choosing face samples from photos already on the site ------------------------
// Faces found in each photo are stored, along with who each face has been marked as, so the picker
// only offers photos that still have a face to mark:
//   1. photos tagged with the person that haven't given them a face sample yet, then
//   2. other photos with at least one face nobody has marked.
// Photos nobody has checked for faces yet are checked here in the background and added as they're found.
const picker = { person: null, gen: 0, tiles: new Map(), seen: new Set(), next: {}, current: null, added: 0, taught: 0 };
const MIN_FACE = 80; // narrower faces are marked but not learned from (SAMPLE_LIMITS in src/face-samples.js)
const media = (key) => `/media/${encodeURI(key)}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

async function openPicker(person) {
  const g = ++picker.gen;
  const K = kindOf(person);
  Object.assign(picker, { person, K, added: 0, taught: 0, tiles: new Map(), seen: new Set(), next: { tagged: 0, others: 0 } });
  $('pk-back').hidden = false;
  $('pk-skip').hidden = true;
  if (person.pet) {
    $('pk-title').textContent = `Pet samples for ${person.name}`;
    $('pk-help').textContent = `Tap a photo, then tap ${person.name}, or use “Draw a box” to drag a box around ${person.name} if the site didn’t find them. 5 or more photos from different angles and ages work best, and each photo is also tagged with ${person.name}. Pets are matched by how they look, so dogs that look alike will sometimes be mixed up.`;
    $('pk-tagged-head').textContent = `Tagged with ${person.name}, not marked yet`;
    $('pk-others-head').textContent = 'Other photos with dogs or cats nobody has marked yet';
  } else {
    $('pk-title').textContent = `Face samples for ${person.name}`;
    $('pk-help').textContent = `Tap a photo, then tap ${person.name}’s face, or use “Draw a box” to drag a box around a face the site didn’t find. 3–5 faces from different ages work best, and each photo is also tagged with ${person.name}.`;
    $('pk-tagged-head').textContent = `Tagged with ${person.name}, face not marked yet`;
    $('pk-others-head').textContent = 'Other photos with faces nobody has marked yet';
  }
  for (const k of ['tagged', 'others']) $(`pk-${k}`).replaceChildren();
  $('pk-note').textContent = 'Loading…';
  $('pk-scan').textContent = '';
  showList();
  $('picker').showModal();
  try {
    await loadCandidates('tagged', g);
    await loadCandidates('others', g);
  } catch (err) { $('pk-note').textContent = err.message; return; }
  if (g !== picker.gen) return;
  updatePickerSections();
  scanOlderPhotos(g);
}

async function loadCandidates(kind, g) {
  if (picker.next[kind] == null) return;
  const data = await api(`/api/admin/${picker.K.candidates}?person=${picker.person.id}&kind=${kind}&offset=${picker.next[kind]}`);
  if (g !== picker.gen) return;
  data.photos.forEach((p) => addPickerTile(kind, p));
  picker.next[kind] = data.nextOffset;
  updatePickerSections();
}

function addPickerTile(kind, p) {
  if (picker.seen.has(p.id)) return;
  picker.seen.add(p.id);
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'rtile pk-tile' });
  const img = Object.assign(document.createElement('img'), { alt: p.caption || 'Photo', loading: 'lazy', src: media(p.thumb_key || p.r2_key) });
  showHeicFallback(img, p, (x) => media(x.thumb_key || x.r2_key));
  b.append(img);
  b.addEventListener('click', () => showPhoto(p));
  picker.tiles.set(p.id, b);
  $(`pk-${kind}`).append(b);
}

function removePickerTile(id) {
  picker.tiles.get(id)?.remove();
  picker.tiles.delete(id);
  updatePickerSections();
}

function updatePickerSections() {
  for (const k of ['tagged', 'others']) {
    $(`pk-${k}-sec`).hidden = !$(`pk-${k}`).children.length;
    $(`pk-${k}-more`).hidden = picker.next[k] == null;
  }
  const none = !picker.tiles.size;
  $('pk-note').textContent = none ? `No photos with an unmarked ${picker.K.thing} right now.` : '';
}

/** Detects faces (or pets) in a photo here in the browser and stores them. Resolves to the stored scan. */
async function scanPhoto(p, K) {
  if (isHeic(p)) await convertPhoto(p).catch(() => {}); // iPhone photo: use its JPEG copy (Safari can still open the HEIC)
  const img = await loadImage(media(p.r2_key));
  const found = await K.detect(img);
  const guesses = K.match(found.map((f) => f.descriptor), photoYear(p)); // each person on one face at most
  const faces = found.map((f, i) => ({ box: f.box, descriptor: f.descriptor, suggestedId: guesses[i]?.person.id ?? null }));
  const scan = await post(`/api/admin/photos/${p.id}/${K.api}`, { width: img.naturalWidth, height: img.naturalHeight, faces });
  img.src = '';
  return scan;
}

async function scanOlderPhotos(g) {
  const K = picker.K;
  if (!(await K.ready())) { $('pk-scan').textContent = `${K.noLoad} Older photos can’t be checked for ${K.things} here.`; return; }
  const skip = [];
  let checked = 0;
  while (g === picker.gen && $('picker').open) {
    const { total, photos } = await api(`/api/admin/unscanned?limit=10${K.unscanned}&skip=${encodeURIComponent(skip.join(','))}`);
    if (!photos.length) break;
    for (const p of photos) {
      if (g !== picker.gen || !$('picker').open) return;
      $('pk-scan').textContent = `Looking for ${K.things} in older photos: ${plural(Math.max(total - checked, 0), 'photo')} left. New ones appear above as they’re found.`;
      try {
        const scan = await scanPhoto(p, K);
        // Has a face nobody has marked: offer it. Photos tagged with the person stay listed either way.
        if (scan.faces?.some((f) => !f.person_id)) { addPickerTile('others', p); updatePickerSections(); }
      } catch { skip.push(p.id); } // e.g. an iPhone photo this browser can't open
      checked++;
    }
  }
  if (g === picker.gen) $('pk-scan').textContent = skip.length ? `${plural(skip.length, 'photo')} couldn’t be opened in this browser (iPhone photos open in Safari).` : '';
}

function showList() {
  $('pk-list').hidden = false;
  $('pk-view').hidden = true;
  picker.current = null;
  stopDrawing();
}

async function showPhoto(p) {
  const K = picker.K;
  const show = (scan) => {
    Object.assign(current, { faces: scan.faces, width: scan.width, height: scan.height, labels: scan.faces.map((f) => f.person_name || null) });
    drawBoxes(canvas, current.width, current.height, current.faces, current.labels, current.labels.map(Boolean));
  };
  $('pk-list').hidden = true;
  $('pk-view').hidden = false;
  stopDrawing();
  const status = $('pk-status');
  const canvas = $('pk-boxes');
  canvas.width = 0; canvas.height = 0;
  status.textContent = `Looking for ${K.things}…`;
  if (isHeic(p)) await convertPhoto(p).catch(() => {});
  $('pk-img').src = media(p.r2_key);
  const current = { photo: p, faces: [], width: 0, height: 0, labels: [] };
  picker.current = current;
  try {
    let scan = await api(`/api/admin/photos/${p.id}/${K.api}`);
    if (!scan.scanned) {
      if (!(await K.ready())) { status.textContent = K.noLoad; return; }
      scan = await scanPhoto(p, K);
    }
    if (picker.current !== current) return;
    show(scan);
    // Nothing unmarked found: look again, closer, before giving up (small or turned faces are easy to miss).
    if (!scan.faces.some((f) => !f.person_id) && (await K.ready())) {
      status.textContent = `Looking closer for ${K.things}…`;
      const img = await loadImage(media(p.r2_key));
      const found = (await K.detect(img, true)).map((f) => ({ box: f.box, descriptor: f.descriptor }));
      scan = await post(`/api/admin/photos/${p.id}/${K.api}/more`, { width: img.naturalWidth, height: img.naturalHeight, faces: found });
      img.src = '';
      if (picker.current !== current) return;
      show(scan);
    }
    const open = current.labels.filter((l) => !l).length;
    status.textContent = viewMessage(scan.faces.length, open);
  } catch (err) {
    status.textContent = `${err.message} Go back and try another.`;
  }
}

/** What to do next on the photo shown, from how many faces (or pets) were found and how many aren't marked. */
function viewMessage(count, open) {
  const n = picker.person.name, K = picker.K, pet = picker.person.pet;
  const draw = pet ? `drag a box around all of ${n}` : `drag a box around ${n}’s face`;
  const other = picker.current?.file ? 'tap “Skip this photo”' : 'go back and try another';
  if (!count) return `No ${K.things} found in this photo. Tap “Draw a box” and ${draw}, or ${other}.`;
  if (!open) return `Every ${K.thing} found is already marked. Tap a ✓ one to change it, tap “Draw a box” and ${draw}, or ${other}.`;
  return `Tap ${pet ? n : `${n}’s face`}, or tap “Draw a box” and ${draw} if it wasn’t found. Orange boxes aren’t marked yet; ✓ ones already are (tap one to change it).`;
}

clickableFaces($('pk-boxes'), () => picker.current, (i) => markFace(i));

// A face can be stored without its face data (wiped while face recognition was off for whoever was marked on it).
// Marking such a face teaches nothing until it's looked at again. `f` is { id, r2_key, content_type, idx, box, width }.
async function readFaceAgain(f) {
  if (!(await modelsReady)) return false;
  if (isHeic(f)) await convertPhoto(f).catch(() => {});
  const img = await loadImage(media(f.r2_key));
  const k = img.naturalWidth / f.width; // the box is in the scan's size
  const got = await describeBox(img, { x: f.box.x * k, y: f.box.y * k, width: f.box.width * k, height: f.box.height * k });
  img.src = '';
  if (!got?.descriptor?.length) return false;
  return (await post(`/api/admin/photos/${f.id}/faces/${f.idx}/data`, { descriptor: got.descriptor }, 'PUT')).filled;
}

/** Faces already marked that never got their face data back: read them now, so they count. */
async function readBlankFaces() {
  const { faces } = await api('/api/admin/blank-faces');
  let filled = 0;
  for (const f of faces) {
    try { if (await readFaceAgain(f)) filled++; } catch { /* a photo this browser can't open: tried again next visit */ }
  }
  if (filled) await refresh();
}

async function markFace(i) {
  const cur = picker.current;
  if (cur.file) { cur.done(cur.faces[i]); return; }
  const person = picker.person;
  const K = picker.K;
  const was = cur.labels[i];
  if (was === person.name) { $('pk-status').textContent = `That ${K.thing === 'face' ? 'face' : 'one'} is already marked as ${was}.`; return; }
  if (!picker.tiles.has(cur.photo.id) && picker.seen.has(cur.photo.id)) {
    $('pk-status').textContent = `This photo is already one of ${person.name}’s ${K.sample}s. Go back to pick another.`;
    return;
  }
  // A face marked as someone else (✓) can be changed: it moves to this person and stops teaching the site `was`.
  if (was && !confirm(`That ${K.thing === 'face' ? 'face' : 'one'} is marked as ${was}. Change it to ${person.name}?`)) return;
  try {
    await post(`/api/admin/photos/${cur.photo.id}/${K.api}/${cur.faces[i].idx}/assign`, { personId: person.id });
    // One face per person in a photo: the server moved their mark here from any other face.
    cur.labels = cur.labels.map((l, j) => (j !== i && l === person.name ? null : l));
    cur.labels[i] = person.name;
    if (was) cur.faces[i].person_id = person.id;
    const face = cur.faces[i];
    let why = '';
    if (!person.pet && face.box.width < MIN_FACE) why = `it’s too small in this photo to learn ${person.name}’s face from`;
    else if (!person.pet && face.no_data) {
      $('pk-status').textContent = 'Reading the face…';
      const ok = await readFaceAgain({ ...cur.photo, idx: face.idx, box: face.box, width: cur.width }).catch(() => false);
      if (ok) face.no_data = false; else why = 'the site couldn’t read it. It will try again next time this page is opened';
    }
    drawBoxes($('pk-boxes'), cur.width, cur.height, cur.faces, cur.labels, cur.labels.map(Boolean));
    removePickerTile(cur.photo.id); // gone from the list when you go back
    picker.added++;
    if (picker.current !== cur) return;
    if (why) { $('pk-status').textContent = `Marked as ${person.name}, but this face isn’t used for recognizing them: ${why}. Go back to pick another.`; return; }
    picker.taught++;
    $('pk-status').textContent = `Added. That’s ${plural(picker.taught, `new ${K.sample}`)} for ${person.name}. This photo is now off the list. Go back to pick another, or close when done.`;
  } catch (err) { $('pk-status').textContent = err.message; }
}

// ---- Drawing a box by hand -------------------------------------------------------------
// For a face (or a dog) the site didn't find. The box is described the same way a found one is and then
// marked as the person, so it teaches the site just like tapping a found box. Works with a finger on phones.
const redrawBoxes = () => {
  const cur = picker.current;
  if (cur) drawBoxes($('pk-boxes'), cur.width, cur.height, cur.faces, cur.labels, cur.labels.map(Boolean));
};
const drawer = boxDrawing($('pk-boxes'), {
  state: () => picker.current,
  redraw: redrawBoxes,
  onBox: (box) => {
    picker.current.drawn = box;
    $('pk-draw-save').textContent = `Save box as ${picker.person.name}`;
    $('pk-draw-save').hidden = false;
    $('pk-status').textContent = `Happy with the box? Tap “Save box as ${picker.person.name}”, or drag again to redo it.`;
  },
});

function stopDrawing() {
  drawer.off();
  if (picker.current) picker.current.drawn = null;
  $('pk-draw').hidden = false;
  $('pk-draw-save').hidden = true;
  $('pk-draw-cancel').hidden = true;
  $('pk-draw-save').disabled = false;
}

$('pk-draw').addEventListener('click', () => {
  if (!picker.current?.width) return;
  drawer.on();
  $('pk-draw').hidden = true;
  $('pk-draw-cancel').hidden = false;
  const n = picker.person.name;
  $('pk-status').textContent = picker.person.pet
    ? `Drag a box around all of ${n} (the whole animal works best: that’s how the site sees dogs and cats in new photos).`
    : `Drag a box around ${n}’s face, from the top of the forehead to the chin.`;
});

$('pk-draw-cancel').addEventListener('click', () => {
  stopDrawing();
  redrawBoxes();
  const cur = picker.current;
  if (cur) $('pk-status').textContent = viewMessage(cur.faces.length, cur.labels.filter((l) => !l).length);
});

$('pk-draw-save').addEventListener('click', async () => {
  const cur = picker.current, K = picker.K, person = picker.person;
  if (!cur?.drawn) return;
  $('pk-draw-save').disabled = true;
  $('pk-status').textContent = 'Saving…';
  try {
    if (!(await K.ready())) throw new Error(K.noLoad);
    const img = cur.img || await loadImage(media(cur.photo.r2_key));
    // The stored boxes are in the scan's size; the photo opened now may be a different size (an iPhone copy).
    const k = (img.naturalWidth || img.width) / cur.width;
    const scaled = (b, f) => ({ x: b.x * f, y: b.y * f, width: b.width * f, height: b.height * f });
    const got = await K.describeBox(img, scaled(cur.drawn, k));
    if (picker.current !== cur) return;
    if (!got?.descriptor?.length) throw new Error(K.noLoad);
    const box = scaled(got.box, 1 / k);
    const warn = !person.pet && !got.found
      ? ` The site couldn’t find a face in that box, so it saved the box as drawn. If ${person.name} is a dog or cat, set them to “Pet” in the list instead: face recognition only knows human faces.` : '';
    // Much the same box as one already there: use that one rather than adding it twice.
    const same = cur.faces.findIndex((f) => sameness(f.box, box) > 0.6);
    stopDrawing();
    if (same >= 0) { await markFace(same); return; }
    if (cur.file) { cur.done({ box, descriptor: got.descriptor }); return; }
    const scan = await post(`/api/admin/photos/${cur.photo.id}/${K.api}/more`,
      { width: cur.width, height: cur.height, faces: [{ box, descriptor: got.descriptor }], drawn: true });
    if (picker.current !== cur) return;
    cur.faces = scan.faces;
    cur.labels = scan.faces.map((f) => f.person_name || null);
    const i = scan.faces.findIndex((f) => f.idx === scan.added?.[0]);
    if (i < 0) throw new Error('The box couldn’t be saved. Try again.');
    await markFace(i);
    if (warn) $('pk-status').textContent += warn;
  } catch (err) {
    $('pk-status').textContent = err.message;
    $('pk-draw-save').disabled = false;
  }
});

// ---- Choosing the face in a photo file (Add photo files) ---------------------------------
// When a file has no face (or pet) the site can find, or several, it's shown here to tap or draw on.
const CANCELLED = Symbol('cancelled');

function chooseInFile(person, img, faces, name) {
  return new Promise((resolve) => {
    const K = kindOf(person);
    Object.assign(picker, { person, K, gen: picker.gen + 1, added: 0, fileMode: true });
    const done = (face) => { if (picker.current?.done === done) picker.current = null; resolve(face); };
    picker.current = { file: true, img, faces, width: img.naturalWidth, height: img.naturalHeight, labels: faces.map(() => null), done };
    $('pk-title').textContent = `${person.pet ? 'Pet' : 'Face'} samples for ${person.name}`;
    $('pk-help').textContent = name;
    $('pk-list').hidden = true;
    $('pk-view').hidden = false;
    $('pk-back').hidden = true;
    $('pk-skip').hidden = false;
    stopDrawing();
    $('pk-status').textContent = viewMessage(faces.length, faces.length);
    $('pk-img').src = img.src;
    redrawBoxes();
    if (!$('picker').open) $('picker').showModal();
  });
}

$('pk-skip').addEventListener('click', () => picker.current?.file && picker.current.done(null));

$('pk-back').addEventListener('click', showList);
$('pk-tagged-more').addEventListener('click', () => loadCandidates('tagged', picker.gen));
$('pk-others-more').addEventListener('click', () => loadCandidates('others', picker.gen));
$('pk-close').addEventListener('click', () => $('picker').close());
$('picker').addEventListener('close', () => {
  picker.gen++;
  stopDrawing();
  if (picker.fileMode) { // closed while adding files: stop there
    picker.fileMode = false;
    picker.filesCancelled = true;
    if (picker.current?.file) picker.current.done(CANCELLED);
  }
  if (picker.added) refresh();
});

// ---- Checking the faces that teach the site someone's face ---------------------------
// Every face marked as the person, cut out of its photo. A wrong one (someone else) or a poor one (blurry,
// turned away, the back of a head) makes the site guess them for other people's faces, so each can be set
// aside (stays marked, isn't used for matching) or taken off them. Faces too small to compare well aren't used.
const saved = { person: null, gen: 0, changed: false };

async function openSaved(person) {
  const g = ++saved.gen;
  const K = kindOf(person);
  Object.assign(saved, { person, changed: false });
  const n = person.name;
  $('sv-title').textContent = person.pet ? `${n}: marked photos` : `${n}’s saved faces`;
  $('sv-help').textContent = person.pet
    ? `Each one marked as ${n}. Set aside any that are blurry or not really ${n}.`
    : `Every face marked as ${n}, newest first. The site compares new photos with these. If one isn’t ${n}, tap “Not ${n}”. If it is ${n} but blurry, turned away or the back of the head, tap “Don’t use”: it stays marked but won’t be used to recognize ${n}.`;
  $('sv-grid').replaceChildren();
  $('sv-note').textContent = 'Loading…';
  $('saved').showModal();
  let faces;
  try { ({ faces } = await api(`/api/admin/people/${person.id}/${K.api}`)); } catch (err) { $('sv-note').textContent = err.message; return; }
  if (g !== saved.gen) return;
  const used = faces.filter((f) => f.used).length;
  $('sv-note').textContent = !faces.length ? `Nothing marked as ${n} yet. Use “Add faces”.`
    : `${plural(faces.length, K.thing === 'face' ? 'face' : 'one')} marked, ${used} used for recognizing ${n}.`;
  $('sv-grid').replaceChildren(...faces.map((f) => savedTile(f, person, K, g)));
}

function savedTile(f, person, K, g) {
  const tile = Object.assign(document.createElement('div'), { className: 'sv-face' });
  const canvas = document.createElement('canvas');
  canvas.width = 160; canvas.height = 160;
  const when = Object.assign(document.createElement('span'), { textContent: NEEDS_DATE.includes(f.taken_at_source) ? 'No date' : f.taken_at.slice(0, 7) });
  const why = Object.assign(document.createElement('span'), { className: 'sv-why' });
  const aside = Object.assign(document.createElement('button'), { type: 'button', className: 'small secondary' });
  const not = Object.assign(document.createElement('button'), { type: 'button', className: 'link danger', textContent: `Not ${person.name}` });
  const show = () => {
    tile.classList.toggle('off', !f.used);
    why.textContent = f.no_sample ? 'Not used (set aside)' : f.used ? '' : f.box.width < MIN_FACE && !person.pet ? 'Not used (too small)' : 'Not used (not read yet)';
    aside.textContent = f.no_sample ? 'Use again' : 'Don’t use';
    aside.hidden = !f.used && !f.no_sample; // too small: nothing to switch
  };
  show();
  aside.addEventListener('click', async () => {
    aside.disabled = true;
    try {
      await post(`/api/admin/photos/${f.photo_id}/${K.api}/${f.idx}/aside`, { aside: !f.no_sample }, 'PUT');
      f.no_sample = !f.no_sample;
      f.used = !f.no_sample && (person.pet || f.box.width >= MIN_FACE);
      saved.changed = true;
      show();
    } catch (err) { alert(err.message); }
    aside.disabled = false;
  });
  not.addEventListener('click', async () => {
    if (!confirm(`Take this ${K.thing === 'face' ? 'face' : 'one'} off ${person.name}? It goes back to unmarked, and the photo is untagged from ${person.name} unless another face on it is marked as them.`)) return;
    try {
      await api(`/api/admin/photos/${f.photo_id}/${K.api}/${f.idx}/assign`, { method: 'DELETE' });
      saved.changed = true;
      tile.remove();
    } catch (err) { alert(err.message); }
  });
  const link = Object.assign(document.createElement('a'), { href: media(f.r2_key), target: '_blank', rel: 'noopener', className: 'muted', textContent: 'See whole photo' });
  tile.append(canvas, when, why, aside, not, link);
  drawCrop(canvas, f, g);
  return tile;
}

/** Draws the face, with a little room around it, cut out of the photo's thumbnail (or the photo). */
async function drawCrop(canvas, f, g) {
  let img;
  try { img = await loadImage(media(f.thumb_key || f.r2_key)); } catch { return; } // e.g. an iPhone photo with no thumbnail yet
  if (g !== saved.gen) return;
  const sx = img.naturalWidth / f.width, sy = img.naturalHeight / f.height;
  const side = Math.max(f.box.width, f.box.height) * 1.5;
  const cx = f.box.x + f.box.width / 2, cy = f.box.y + f.box.height / 2;
  canvas.getContext('2d').drawImage(img, (cx - side / 2) * sx, (cy - side / 2) * sy, side * sx, side * sy, 0, 0, canvas.width, canvas.height);
  img.src = '';
}

$('sv-close').addEventListener('click', () => $('saved').close());
closeOnBackdrop($('saved'));
$('saved').addEventListener('close', () => { saved.gen++; if (saved.changed) refresh(); });

$('add-person').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('people-find').value.trim().replace(/\s+/g, ' ');
  if (!name) return;
  const how = e.target.elements.namedItem('how').value;
  try { await post('/api/admin/people', { name, pet: how === 'pet', noFaces: how === 'none' }); } catch (err) { alert(err.message); return; }
  e.target.reset();
  // Show the new person on their own, ready for face photos.
  show = 'all';
  await refresh();
  $('people-find').select();
});

async function refresh() {
  await loadPeople();
}

await loadPeople();
readBlankFaces().catch(() => {});
