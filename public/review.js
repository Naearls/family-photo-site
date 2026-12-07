// Review page: new photos as a grid of small tiles. Faces are matched in the background,
// one photo at a time. Pick many photos to approve them or add people and tags together.
import { faceapi, loadModels, loadImage, detect, bestMatch, makeThumb, videoThumb, drawBoxes } from './faces.js';
import { localToday } from './common.js';
import { parseDateInput, dateBoxValue, NEEDS_DATE_SOURCES, pickedDatesText } from './date-input.js';
import { clickableFaces, askWho, NOT_THEM } from './face-pick.js';
import { attachTagComplete } from './tag-complete.js';
import { attachTagChips } from './tag-chips.js';
import { convertPhoto, isHeic } from './heic.js';
import { loadPetModels, petModelsLoaded, detectPets, bestPet, findObjects, sceneChances } from './pets.js';
import { suggestTags } from './autotag.js';
import { scanPhoto } from './label-scan.js';
import { fingerprint, sendFingerprint } from './fingerprint.js';
import { loadTags } from './tag-complete.js';
import { isPdf, pdfFirstPage } from './pdf.js';
import { addToList, openList } from './share-list.js';
import { showHeicFallback } from './heic.js';

const $ = (id) => document.getElementById(id);
const media = (key) => `/media/${encodeURI(key)}`;
const isVideo = (p) => p.content_type.startsWith('video/');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401) { location.href = '/login'; throw new Error('Please log in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
const send = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

/** "beach, Birthday #cake" → ["beach", "Birthday", "cake"] */
export function splitTags(text) {
  return String(text || '').split(/[,;#]/).map((t) => t.trim()).filter(Boolean);
}

/** Names to show on a tile: people already on the photo plus face matches waiting for approval. */
export function tileNames(personIds, matches, namesById) {
  return [...new Set([...personIds, ...matches])].map((id) => namesById.get(id)).filter(Boolean).join(', ');
}

/** Ids between two positions (inclusive), for shift-click range selection. */
export function rangeIds(list, from, to) {
  const [a, b] = from < to ? [from, to] : [to, from];
  return list.slice(a, b + 1).map((it) => it.p.id);
}

// ---- State ------------------------------------------------------------------
let people = [];
const names = new Map();
let mode = 'review';          // 'review' = needs review, 'batch' = one upload, 'undated' = needs a date, 'all' = every photo,
                              // 'merges' = copies of one picture that were merged (admin only)
const batch = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('batch'); // set when the Upload page sent someone here
let isAdmin = false;          // only the admin teaches face recognition (tapping a face box saves a face sample)
/** Modes where faces are matched in the background and saving also approves. */
const reviewing = () => mode === 'review' || mode === 'batch';
let items = [];               // { p, personIds, tags, matches, faces, size, state, el }
let total = 0;                // photos waiting for review in all
let undatedTotal = 0;         // photos nobody knows the date of
let nextOffset = null;        // paging for "All photos"
let gen = 0;                  // bumped on reload so old background work stops
const selected = new Set();
let anchor = null;            // last tile picked, for shift-click
const chosenPeople = new Set();
let modelsOk = null;           // null while face recognition is still loading
let modelsReady = null;
let queueRun = Promise.resolve(); // the current background face-matching pass
let petsReady = Promise.resolve(false); // picture models: find pets and suggest tags
let allTags = [];               // every tag on the site, so suggestions use the family's own spelling
const humans = () => people.filter((x) => !x.pet);
const pets = () => people.filter((x) => x.pet);

const normalize = (p) => ({
  p,
  personIds: p.person_ids ?? (p.people || []).map((x) => x.id),
  tags: p.tags || [],
  matches: [], faces: null, pets: [], suggested: [], size: null, state: 'waiting', promise: null, el: null,
});

/** Face boxes then pet boxes, as drawn and tapped in the bigger view. */
const allBoxes = (it) => [...(it.faces || []), ...(it.pets || [])];

// ---- Loading ----------------------------------------------------------------
async function load({ append = false } = {}) {
  const g = append ? gen : ++gen;
  if (!append) { items = []; selected.clear(); anchor = null; $('grid').replaceChildren(); }
  $('status').textContent = 'Loading…';
  $('more').hidden = true;
  let fresh;
  try {
    if (mode === 'batch') {
      fresh = (await api(`/api/admin/pending?batch=${encodeURIComponent(batch)}`)).photos;
    } else if (mode === 'review') {
      const data = await api('/api/admin/pending');
      total = data.total;
      fresh = data.photos;
    } else if (mode === 'undated') {
      const data = await api('/api/admin/undated');
      undatedTotal = data.total;
      fresh = data.photos;
    } else {
      const q = encodeURIComponent($('q').value.trim());
      const data = await api(`/api/photos?q=${q}&offset=${append ? nextOffset : 0}&today=${localToday()}`);
      nextOffset = data.nextOffset;
      fresh = data.photos;
    }
  } catch (err) { $('status').textContent = err.message; return; }
  if (g !== gen) return;
  const added = fresh.map(normalize);
  items.push(...added);
  for (const it of added) $('grid').append(renderTile(it));
  $('more').hidden = mode !== 'all' || nextOffset == null;
  $('empty').hidden = items.length > 0;
  $('empty').textContent = mode === 'batch' ? 'All done! Your photos are on the timeline.'
    : mode === 'review' ? 'All caught up. No new photos to review.'
    : mode === 'undated' ? 'Every photo has a date.' : 'No photos match that search.';
  updateCount();
  refreshSelection();
  updateStatus();
  if (reviewing()) queueRun = processQueue(g);
}

function updateCount() {
  $('count').textContent = total ? `(${total})` : '';
  $('undated-count').textContent = undatedTotal ? `(${undatedTotal})` : '';
}


/** Shows how a typed date was understood, under the box. */
function dateHint(input, hint) {
  const text = input.value.trim();
  const parsed = parseDateInput(text);
  hint.textContent = !text ? '' : parsed ? `→ ${parsed.label}` : 'Try 6/15/2024, June 2024, or 2024';
  hint.classList.toggle('error', !!text && !parsed);
  return parsed;
}

function updateStatus() {
  if (mode === 'all') {
    $('status').textContent = `${plural(items.length, 'photo')} shown${nextOffset != null ? ' (more below)' : ''}`;
    return;
  }
  if (mode === 'undated') {
    $('status').textContent = items.length ? `These came in without a “date taken”, so they’re sorted by the date they were sent or uploaded. Pick some and set a date below, or tap one to fix it.` : '';
    return;
  }
  if (!items.length) { $('status').textContent = ''; return; }
  if (modelsOk === null) { $('status').textContent = 'Loading face recognition…'; return; }
  const done = items.filter((it) => it.state === 'done' || it.state === 'failed').length;
  const more = mode === 'review' && total > items.length ? ` Showing the oldest ${items.length} of ${total}; the rest appear as you approve these.` : '';
  if (modelsOk === false) $('status').textContent = `Face matching couldn’t load in this browser, so tick names by hand.${more}`;
  else if (done < items.length && pets().length) $('status').textContent = `Matching faces and pets: ${done} of ${items.length} checked…${more}`;
  else if (done < items.length) $('status').textContent = `Matching faces: ${done} of ${items.length} checked…${more}`;
  else $('status').textContent = `Face matching finished for ${plural(items.length, 'photo')}.${more}`;
}

// ---- Tiles --------------------------------------------------------------------
function renderTile(it) {
  const el = document.createElement('div');
  el.className = 'rtile';
  const open = document.createElement('button');
  open.type = 'button'; open.className = 'rt-open';
  open.setAttribute('aria-label', it.p.caption || 'Open photo');
  const img = document.createElement('img');
  img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
  if (it.p.thumb_key) img.src = media(it.p.thumb_key);
  else if (mode === 'all' && !isVideo(it.p) && !isPdf(it.p)) img.src = media(it.p.r2_key);
  else img.hidden = true;
  open.append(img);
  if (isVideo(it.p)) open.append(Object.assign(document.createElement('span'), { className: 'play', textContent: '▶' }));
  if (isPdf(it.p)) { el.classList.add('is-pdf'); open.append(Object.assign(document.createElement('span'), { className: 'pdf-badge', textContent: 'PDF' })); }
  open.append(Object.assign(document.createElement('span'), { className: 'names' }));
  open.addEventListener('click', () => openDetail(items.indexOf(it)));
  const check = document.createElement('button');
  check.type = 'button'; check.className = 'rt-check'; check.textContent = '✓';
  check.setAttribute('role', 'checkbox');
  check.setAttribute('aria-label', 'Pick this photo');
  check.addEventListener('click', (e) => toggleSelect(it, e.shiftKey));
  el.append(open, check);
  it.el = el;
  updateTile(it);
  return el;
}

function updateTile(it) {
  if (!it.el) return;
  const on = selected.has(it.p.id);
  it.el.classList.toggle('selected', on);
  it.el.classList.toggle('working', it.state === 'working');
  it.el.classList.toggle('failed', it.state === 'failed' && !it.p.thumb_key);
  it.el.querySelector('.rt-check').setAttribute('aria-checked', String(on));
  it.el.querySelector('.names').textContent = mode === 'undated'
    ? `${it.p.taken_at_source === 'email' ? 'Sent' : 'Added'} ${it.p.taken_at.slice(0, 10)}`
    : tileNames(it.personIds, reviewing() ? it.matches : [], names);
}

function setThumb(it, url) {
  const img = it.el?.querySelector('img');
  if (img) { img.src = url; img.hidden = false; }
}

// ---- Background face matching ----------------------------------------------
async function processQueue(g) {
  await modelsReady;
  for (const it of items) {
    if (g !== gen) return;
    if (it.state === 'waiting') await ensureProcessed(it);
    updateStatus();
    if (selected.has(it.p.id)) renderBulkSuggest();
  }
  updateStatus();
}

/** Makes a thumbnail if there isn't one and finds faces. Safe to call more than once. */
function ensureProcessed(it) {
  it.promise ||= processItem(it);
  return it.promise;
}

async function processItem(it) {
  await modelsReady;
  await petsReady;
  it.state = 'working'; updateTile(it);
  const p = it.p;
  try {
    if (isVideo(p)) {
      if (!p.thumb_key) {
        const blob = await videoThumb(media(p.r2_key));
        if (blob) await saveThumb(it, blob);
      }
      it.faces = [];
      // What's in the video (a frame every few seconds), for search. Runs on while the page moves on.
      if (p.needs_labels !== 0) scanPhoto(p).catch((err) => console.warn('Scanning the video failed', err));
    } else if (isPdf(p)) {
      // A PDF gets a picture of its first page. Faces aren't looked for in documents.
      if (!p.thumb_key) {
        const { blob } = await pdfFirstPage(media(p.r2_key));
        await saveThumb(it, blob);
      }
      it.faces = [];
    } else {
      // iPhone (HEIC) photo: make the JPEG copy everyone else will see. If that fails, Safari can still open the HEIC.
      if (isHeic(p)) await convertPhoto(p).catch((err) => console.warn('HEIC convert failed', err));
      const img = await loadImage(media(p.r2_key));
      it.size = { w: img.naturalWidth, h: img.naturalHeight };
      let fp = null;
      try { fp = fingerprint(img); } catch (err) { console.warn('Fingerprint failed', err); }
      if (!p.thumb_key) {
        const blob = await makeThumb(img, img.naturalWidth, img.naturalHeight);
        if (blob) await saveThumb(it, blob);
      }
      it.faces = await detect(img);
      const guesses = it.faces.map((f) => bestMatch(humans(), f.descriptor)?.person.id ?? null);
      let petGuesses = [];
      if (petModelsLoaded()) {
        const objects = await findObjects(img).catch((err) => { console.warn('Object detection failed', err); return []; });
        if (pets().length) {
          it.pets = await detectPets(img, { objects }).catch((err) => { console.warn('Pet detection failed', err); return []; });
          petGuesses = it.pets.map((f) => bestPet(pets(), f.descriptor)?.person.id ?? null);
        }
        const chances = await sceneChances(img).catch(() => null);
        Object.assign(it, { objects, chances });
        const onPhoto = new Set([...it.personIds, ...guesses, ...petGuesses]);
        it.suggested = suggestTags({ chances, objects, photo: p, peopleOnPhoto: people.filter((x) => onPhoto.has(x.id)), existing: allTags, current: it.tags });
      }
      it.matches = [...new Set([...guesses, ...petGuesses].filter(Boolean))];
      // Save what's in the photo (and words in it) for search, reusing what was just found.
      if (petModelsLoaded() && p.needs_labels !== 0) {
        scanPhoto(p, { img, objects: it.objects, chances: it.chances })
          .catch((err) => console.warn('Scanning the photo failed', err))
          .finally(() => { img.src = ''; }); // free memory on phones
      } else img.src = '';
      if (faceapi) await storeFaces(it, guesses); // only when face detection actually ran
      if (petModelsLoaded() && pets().length) await storePets(it, petGuesses);
      // Another copy of the same picture already on the site? Then the two become one.
      const r = fp && await sendFingerprint(p.id, fp).catch(() => null);
      if (r?.merged) mergedCopies(r.merged);
    }
    it.state = 'done';
  } catch (err) {
    it.state = 'failed';
    it.error = err.message;
  }
  updateTile(it);
}

/**
 * Stores the faces found, so the face picker on the admin page knows which photos still have unmarked
 * faces. If the photo was checked before, the stored faces (and who they're marked as) win.
 */
async function storeFaces(it, guesses) {
  try {
    const scan = await send(`/api/admin/photos/${it.p.id}/faces`, {
      width: it.size.w, height: it.size.h,
      faces: it.faces.map((f, i) => ({ ...f, suggestedId: guesses[i] })),
    });
    if (scan.faces?.length === it.faces.length) {
      it.facesSaved = true;
      scan.faces.forEach((f) => { if (f.person_name) (it.taught ||= {})[f.idx] = f.person_name; });
    }
  } catch { /* face matching still works on this page without it */ }
}

/** Same as storeFaces, for the dogs and cats found (only looked for once the family has a pet). */
async function storePets(it, guesses) {
  try {
    const scan = await send(`/api/admin/photos/${it.p.id}/pets`, {
      width: it.size.w, height: it.size.h,
      faces: it.pets.map((f, i) => ({ box: f.box, descriptor: f.descriptor, suggestedId: guesses[i] })),
    });
    if (scan.faces?.length === it.pets.length) {
      it.petsSaved = true;
      scan.faces.forEach((f) => { if (f.person_name) (it.petTaught ||= {})[f.idx] = f.person_name; });
    }
  } catch { /* pet matching still works on this page without it */ }
}

/** Says animal `index` is pet `person`: becomes their pet sample, and the animal counts as marked. */
async function markPet(it, index, person) {
  if (it.petsSaved) {
    await send(`/api/admin/photos/${it.p.id}/pets/${index}/assign`, { personId: person.id });
  } else {
    await send(`/api/admin/people/${person.id}/descriptors`, { descriptor: it.pets[index].descriptor, photoId: it.p.id });
  }
  person.descriptors.push(it.pets[index].descriptor);
  (it.petTaught ||= {})[index] = person.name;
}

/** Says face `index` is `person`: becomes their face sample, and the face counts as marked. */
async function markFace(it, index, person) {
  if (it.facesSaved) {
    // For someone without face recognition the site marks the face but keeps no face data for it.
    await send(`/api/admin/photos/${it.p.id}/faces/${index}/assign`, { personId: person.id });
  } else if (!person.no_faces) {
    await send(`/api/admin/people/${person.id}/descriptors`, { descriptor: it.faces[index].descriptor, photoId: it.p.id });
  }
  if (!person.no_faces) person.descriptors.push(it.faces[index].descriptor);
  (it.taught ||= {})[index] = person.name;
}

async function saveThumb(it, blob) {
  const { thumb_key } = await api(`/api/admin/photos/${it.p.id}/thumb`, { method: 'PUT', body: blob });
  it.p.thumb_key = thumb_key;
  setThumb(it, URL.createObjectURL(blob));
}

// ---- Picking photos ------------------------------------------------------------
function toggleSelect(it, range) {
  const i = items.indexOf(it);
  const on = !selected.has(it.p.id);
  const ids = range && anchor != null && items[anchor] ? rangeIds(items, anchor, i) : [it.p.id];
  for (const id of ids) on ? selected.add(id) : selected.delete(id);
  anchor = i;
  refreshSelection();
}

function refreshSelection() {
  for (const id of [...selected]) if (!items.some((it) => it.p.id === id)) selected.delete(id);
  items.forEach(updateTile);
  const n = selected.size;
  $('bulk').hidden = n === 0;
  document.body.classList.toggle('has-bulk', n > 0);
  $('sel-count').textContent = `${plural(n, 'photo')} picked`;
  $('bulk-approve').hidden = !reviewing();
  $('bulk-approve').textContent = `Approve ${plural(n, 'photo')}`;
  $('bulk-add').textContent = `Add to ${plural(n, 'photo')}`;
  $('bulk-hint').textContent = reviewing()
    ? 'Tap people and/or type tags. Approve adds them too, or use Add to keep the photos waiting for review.'
    : 'Tap people and/or type tags, then choose Add or Take off.';
  $('select-all').textContent = n && n === items.length ? 'Clear selection' : 'Select all';
  renderBulkSuggest();
  renderPickedDates();
}

/** What date the picked photos already have (read from each photo), shown above the date box. */
function renderPickedDates() {
  const picked = items.filter((it) => selected.has(it.p.id)).map((it) => it.p);
  $('bulk-date-now').textContent = pickedDatesText(picked);
  $('bulk-date').placeholder = picked.length && picked.every((p) => !NEEDS_DATE_SOURCES.includes(p.taken_at_source))
    ? 'Change the date: 6/15/2024, June 2024 or 2024' : 'Date: 6/15/2024, June 2024 or 2024';
}

/** Picked photos that each suggested tag was suggested for, most common first. */
function pickedSuggestions() {
  const byTag = new Map();
  for (const it of items) {
    if (!selected.has(it.p.id)) continue;
    for (const t of it.suggested) byTag.set(t, [...(byTag.get(t) || []), it]);
  }
  return [...byTag].sort((a, b) => b[1].length - a[1].length);
}

function renderBulkSuggest() {
  const list = mode === 'undated' ? [] : pickedSuggestions();
  $('bulk-suggest').hidden = !list.length;
  const box = $('bulk-suggest-chips');
  box.replaceChildren();
  for (const [tag, its] of list) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle suggest-chip',
      textContent: its.length > 1 ? `${tag} (${its.length})` : tag });
    b.addEventListener('click', () => addSuggested(tag, its, b));
    box.append(b);
  }
}

/** Adds a suggested tag to the photos it was suggested for (they stay waiting for review). */
async function addSuggested(tag, its, button) {
  button.disabled = true;
  try {
    await send('/api/admin/bulk', { photoIds: its.map((it) => it.p.id), addTags: [tag] });
    for (const it of its) {
      it.tags = [...new Set([...it.tags, tag.toLowerCase()])];
      it.suggested = it.suggested.filter((t) => t !== tag);
    }
    $('bulk-msg').textContent = `Added #${tag} to ${plural(its.length, 'photo')}.`;
    renderBulkSuggest();
  } catch (err) {
    $('bulk-msg').textContent = err.message;
    button.disabled = false;
  }
}

function renderBulkPeople() {
  const box = $('bulk-people');
  box.replaceChildren();
  for (const person of people) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip-toggle'; b.textContent = person.name;
    b.setAttribute('aria-pressed', String(chosenPeople.has(person.id)));
    b.addEventListener('click', () => {
      chosenPeople.has(person.id) ? chosenPeople.delete(person.id) : chosenPeople.add(person.id);
      b.setAttribute('aria-pressed', String(chosenPeople.has(person.id)));
    });
    box.append(b);
  }
  if (!people.length) box.append(Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: 'Add family members on the People page (Admin › People) first.' }));
}

/** Copies of one picture were merged: drop the merged-away ones from the list and update the one kept. */
function mergedCopies({ kept, dropped, tags, person_ids }) {
  const k = items.find((x) => x.p.id === kept);
  if (k) { k.tags = tags; k.personIds = person_ids; updateTile(k); }
  removeItems(dropped);
}

function removeItems(ids) {
  const gone = new Set(ids);
  for (const it of items) if (gone.has(it.p.id)) it.el?.remove();
  items = items.filter((it) => !gone.has(it.p.id));
  for (const id of gone) selected.delete(id);
  if (mode === 'review') total = Math.max(0, total - gone.size);
  if (mode === 'undated') undatedTotal = Math.max(0, undatedTotal - gone.size);
  updateCount();
  refreshSelection();
  updateStatus();
  $('empty').hidden = items.length > 0;
  // The page shows the oldest few hundred; fetch the next ones once these are done.
  if (mode === 'review' && !items.length && total > 0) load();
}

async function bulkDate() {
  const picked = items.filter((it) => selected.has(it.p.id));
  const parsed = dateHint($('bulk-date'), $('bulk-date-hint'));
  if (!picked.length || !parsed) { if (!parsed) $('bulk-date').focus(); return; }
  $('bulk-setdate').disabled = true;
  try {
    await send('/api/admin/dates', { photoIds: picked.map((it) => it.p.id), date: $('bulk-date').value });
    $('bulk-msg').textContent = `Set ${plural(picked.length, 'photo')} to ${parsed.label}.`;
    for (const it of picked) Object.assign(it.p, { taken_at: parsed.takenAt, taken_at_source: 'manual', date_precision: parsed.precision === 'day' ? null : parsed.precision });
    if (mode === 'undated') removeItems(picked.map((it) => it.p.id));
    $('bulk-date').value = ''; $('bulk-date-hint').textContent = '';
    renderPickedDates();
  } catch (err) {
    $('bulk-msg').textContent = err.message;
  } finally { $('bulk-setdate').disabled = false; }
}

async function bulk(action) {
  const picked = items.filter((it) => selected.has(it.p.id));
  if (!picked.length) return;
  const personIds = [...chosenPeople];
  const tags = splitTags($('bulk-tags').value);
  const msg = $('bulk-msg');
  const n = plural(picked.length, 'photo');

  if ((action === 'add' || action === 'remove') && !personIds.length && !tags.length) {
    msg.textContent = 'First tap the people and/or type the tags you want, then try again.';
    return;
  }
  if (action === 'delete' && !confirm(`Move ${n} to the Trash? They disappear for everyone. You can put them back from the Trash for 30 days.`)) return;
  if (action === 'approve') {
    const unchecked = picked.filter((it) => it.state !== 'done' && !isVideo(it.p) && modelsOk).length;
    if (unchecked && !confirm(`Faces haven’t been checked yet in ${plural(unchecked, 'photo')}. Approve anyway? Only the people you tapped will be added to those.`)) return;
  }

  const buttons = document.querySelectorAll('#bulk button');
  buttons.forEach((b) => { b.disabled = true; });
  msg.textContent = 'Saving…';
  try {
    const photoIds = picked.map((it) => it.p.id);
    if (action === 'delete') {
      await send('/api/admin/bulk-delete', { photoIds });
      msg.textContent = `Moved ${n} to the Trash.`;
      removeItems(photoIds);
    } else {
      const remove = action === 'remove';
      await send('/api/admin/bulk', {
        photoIds,
        [remove ? 'removePersonIds' : 'addPersonIds']: personIds,
        [remove ? 'removeTags' : 'addTags']: tags,
        approve: action === 'approve',
        matches: action === 'approve' ? Object.fromEntries(picked.map((it) => [it.p.id, it.matches])) : undefined,
      });
      const what = [...personIds.map((id) => names.get(id)), ...tags.map((t) => `#${t}`)].join(', ');
      if (action === 'approve') {
        msg.textContent = `Approved ${n}${what ? ` and added ${what}` : ''}.`;
        removeItems(photoIds);
      } else {
        for (const it of picked) {
          if (remove) {
            it.personIds = it.personIds.filter((id) => !personIds.includes(id));
            it.matches = it.matches.filter((id) => !personIds.includes(id));
            it.tags = it.tags.filter((t) => !tags.map((x) => x.toLowerCase()).includes(t));
          } else {
            it.personIds = [...new Set([...it.personIds, ...personIds])];
            it.tags = [...new Set([...it.tags, ...tags.map((t) => t.toLowerCase())])];
          }
          updateTile(it);
        }
        msg.textContent = remove ? `Took ${what} off ${n}.` : `Added ${what} to ${n}.`;
      }
    }
    chosenPeople.clear();
    renderBulkPeople();
    $('bulk-tags').value = '';
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

// ---- One photo, bigger ---------------------------------------------------------
let cur = -1;
let boxes = {};

async function openDetail(i) {
  const it = items[i];
  if (!it) { $('detail').close(); return; }
  cur = i;
  const p = it.p;
  const dlg = $('detail');
  $('d-caption').value = p.caption || '';
  $('d-tags').value = it.tags.join(', ');
  $('d-tags').dispatchEvent(new Event('input')); // redraw the tag buttons for this photo
  $('d-date').value = dateBoxValue(p);
  $('d-date').dataset.was = $('d-date').value;
  dateHint($('d-date'), $('d-date-hint'));
  if (NEEDS_DATE_SOURCES.includes(p.taken_at_source)) $('d-date-hint').textContent = `No “date taken” in the file. It’s sorted by the day it was ${p.taken_at_source === 'email' ? 'sent' : 'added'}, ${p.taken_at.slice(0, 10)}.`;
  $('d-save').textContent = reviewing() ? 'Save and approve' : 'Save';
  $('d-prev').disabled = i === 0;
  $('d-next').disabled = i === items.length - 1;
  const status = $('d-status');

  const who = $('d-who');
  who.querySelectorAll('label, p').forEach((n) => n.remove());
  boxes = {};
  const start = new Set([...it.personIds, ...(reviewing() ? it.matches : [])]);
  for (const person of people) {
    const label = document.createElement('label');
    label.className = 'check';
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', value: person.id, checked: start.has(person.id) });
    cb.addEventListener('change', () => {
      cb.dataset.touched = '1';
      // Unticking a wrong face match drops it at once, so the tile and "Approve" leave them off too.
      if (!cb.checked) it.matches = it.matches.filter((id) => id !== person.id);
      else if (reviewing() && !it.matches.includes(person.id)) it.matches.push(person.id);
      updateTile(it);
    });
    label.append(cb, ` ${person.name}`);
    who.append(label);
    boxes[person.id] = cb;
  }
  if (!people.length) who.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Add family members on the People page (Admin › People) to tag faces.' }));

  const img = $('d-img'), video = $('d-video'), canvas = $('d-boxes');
  canvas.width = 0; canvas.height = 0;
  if (isVideo(p)) {
    img.hidden = true; img.removeAttribute('src');
    video.hidden = false; video.src = media(p.r2_key);
    status.textContent = 'Video. Tick who is in it, then save.';
  } else if (isPdf(p)) {
    video.pause(); video.removeAttribute('src'); video.hidden = true;
    img.hidden = !p.thumb_key;
    if (p.thumb_key) img.src = media(p.thumb_key); else img.removeAttribute('src');
    status.replaceChildren('PDF. Add a caption, tags and who it’s about, then save. ',
      Object.assign(document.createElement('a'), { href: media(p.r2_key), target: '_blank', rel: 'noopener', textContent: 'Open the PDF' }));
  } else {
    video.pause(); video.removeAttribute('src'); video.hidden = true;
    img.hidden = false; img.src = media(p.r2_key);
    status.textContent = it.state === 'done' ? '' : 'Looking for faces…';
  }
  if (!dlg.open) dlg.showModal();

  $('d-suggest').hidden = true;
  if (isVideo(p)) return;
  if (isPdf(p)) {
    if (!p.thumb_key) await ensureProcessed(it);
    if (cur === i && dlg.open && p.thumb_key) { img.src = media(p.thumb_key); img.hidden = false; }
    return;
  }
  await ensureProcessed(it);
  if (cur !== i || !dlg.open) return;
  renderDetailSuggest(it);
  if (!img.src.endsWith(media(p.r2_key))) img.src = media(p.r2_key); // now the JPEG copy of an iPhone photo
  if (it.state === 'failed') {
    status.textContent = isHeic(p)
      ? 'This iPhone (HEIC) photo couldn’t be opened here. Try this page in Safari. You can still tick names and save.'
      : `${it.error} You can still tick names and save.`;
    return;
  }
  // Kept between openings, so a name someone took off doesn't come back.
  it.labels ||= [
    ...it.faces.map((f, n) => it.taught?.[n] || bestMatch(humans(), f.descriptor)?.person.name),
    ...it.pets.map((f, n) => it.petTaught?.[n] || bestPet(pets(), f.descriptor)?.person.name),
  ];
  const labels = it.labels;
  if (it.size) drawBoxes(canvas, it.size.w, it.size.h, allBoxes(it), labels);
  if (reviewing()) for (const id of it.matches) if (boxes[id] && !boxes[id].dataset.touched) boxes[id].checked = true;
  const known = labels.filter(Boolean).length;
  const found = [it.faces.length && plural(it.faces.length, 'face'), it.pets.length && plural(it.pets.length, 'pet')].filter(Boolean).join(' and ');
  status.textContent = !faceapi ? 'Tick who is in the photo.'
    : !found ? 'No faces found. Tick names by hand if needed.'
    : `Found ${found}, recognized ${known}. Tap a box to name it or take off a wrong name, check the names, then save.`;
}

/** Suggested tags under the tags box; tapping one adds it to the box (saved with the photo). */
function renderDetailSuggest(it) {
  const inBox = new Set(splitTags($('d-tags').value).map((t) => t.toLowerCase()));
  const left = it.suggested.filter((t) => !inBox.has(t.toLowerCase()));
  $('d-suggest').hidden = !left.length;
  const box = $('d-suggest-chips');
  box.replaceChildren();
  for (const tag of left) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip-toggle suggest-chip', textContent: tag });
    b.addEventListener('click', () => {
      const v = $('d-tags').value.trim().replace(/,\s*$/, '');
      $('d-tags').value = v ? `${v}, ${tag}` : tag;
      $('d-tags').dispatchEvent(new Event('input')); // redraws the tag buttons and these suggestions
    });
    box.append(b);
  }
}

/** Tapping a face or pet box: say who it is. Saves it as a sample so the matcher learns, and ticks the name. */
async function nameFace(index, event) {
  const it = items[cur];
  if (!it?.faces || !allBoxes(it)[index]) return;
  const isPet = index >= it.faces.length;
  const n = isPet ? index - it.faces.length : index;
  const choices = isPet ? pets() : humans();
  if (!choices.length) {
    if (isPet) $('d-status').textContent = 'To name pets, add them on the Admin page and tick Pet.';
    return;
  }
  const taught = isPet ? it.petTaught : it.taught;
  if (taught?.[n]) { $('d-status').textContent = `That one is already marked as ${taught[n]}.`; return; }
  const was = it.labels?.[index];
  const person = await askWho(event, choices, { current: was });
  if (!person || items[cur] !== it) return;
  if (person === NOT_THEM) {
    it.labels[index] = null;
    untickIfGone(it, was);
    drawBoxes($('d-boxes'), it.size.w, it.size.h, allBoxes(it), it.labels);
    $('d-status').textContent = `Took ${was} off. Press Save to keep it.`;
    return;
  }
  try {
    // Only the admin teaches face recognition; for everyone else tapping a box just ticks the name.
    if (isAdmin) await (isPet ? markPet(it, n, person) : markFace(it, n, person));
    it.labels[index] = person.name;
    if (was && was !== person.name) untickIfGone(it, was); // the matcher guessed the wrong person
    if (boxes[person.id]) { boxes[person.id].checked = true; boxes[person.id].dataset.touched = '1'; }
    if (reviewing() && !it.matches.includes(person.id)) it.matches.push(person.id);
    drawBoxes($('d-boxes'), it.size.w, it.size.h, allBoxes(it), it.labels);
    $('d-status').textContent = isAdmin ? `Saved that ${isPet ? 'pet' : 'face'} as ${person.name}, so it will be recognized next time.`
      : `Ticked ${person.name}. Press Save to keep it.`;
  } catch (err) { $('d-status').textContent = err.message; }
}

/** Unticks a wrongly guessed person, unless another face or pet in the photo is still labeled as them. */
function untickIfGone(it, name) {
  if (!name || it.labels.includes(name)) return;
  const person = people.find((x) => x.name === name);
  if (!person) return;
  it.matches = it.matches.filter((id) => id !== person.id);
  if (boxes[person.id]) { boxes[person.id].checked = false; boxes[person.id].dataset.touched = '1'; }
  updateTile(it);
}

async function saveDetail() {
  const it = items[cur];
  if (!it) return;
  const p = it.p;
  const ids = Object.values(boxes).filter((b) => b.checked).map((b) => Number(b.value));
  const tags = splitTags($('d-tags').value);
  const date = $('d-date').value.trim();
  const dateChanged = date && date !== $('d-date').dataset.was;
  const parsed = dateChanged ? parseDateInput(date) : null;
  if (dateChanged && !parsed) { dateHint($('d-date'), $('d-date-hint')); $('d-date').focus(); return; }
  $('d-save').disabled = true;
  try {
    await send(`/api/admin/photos/${p.id}`, {
      caption: $('d-caption').value,
      tags,
      // Only send the date if it was changed, so the camera's date stays marked as such.
      ...(dateChanged ? { takenAt: date } : {}),
    }, 'PATCH');
    await send(`/api/admin/photos/${p.id}/people`, { personIds: ids });
    // One face and one name: safe to learn from, so matching improves as the kids grow. Same for one pet.
    const humanIds = ids.filter((id) => humans().some((x) => x.id === id));
    const petIds = ids.filter((id) => pets().some((x) => x.id === id));
    if (isAdmin && it.faces?.length === 1 && humanIds.length === 1 && !it.taught) {
      const person = people.find((x) => x.id === humanIds[0]);
      if (person) await markFace(it, 0, person).catch(() => {});
    }
    if (isAdmin && it.pets?.length === 1 && petIds.length === 1 && !it.petTaught) {
      const pet = people.find((x) => x.id === petIds[0]);
      if (pet) await markPet(it, 0, pet).catch(() => {});
    }
    if (parsed) Object.assign(p, { taken_at: parsed.takenAt, taken_at_source: 'manual', date_precision: parsed.precision === 'day' ? null : parsed.precision });
    if (reviewing() || (mode === 'undated' && parsed)) {
      const i = cur;
      removeItems([p.id]);
      if (items[i]) openDetail(i); else $('detail').close();
    } else {
      p.caption = $('d-caption').value;
      it.personIds = ids;
      it.tags = tags.map((t) => t.toLowerCase());
      updateTile(it);
      $('d-status').textContent = 'Saved.';
    }
  } catch (err) {
    $('d-status').textContent = err.message;
  } finally {
    $('d-save').disabled = false;
  }
}

async function deleteDetail() {
  const it = items[cur];
  if (!it || !confirm('Move this photo to the Trash? It disappears for everyone. You can put it back from the Trash for 30 days.')) return;
  try {
    await api(`/api/admin/photos/${it.p.id}`, { method: 'DELETE' });
    const i = cur;
    removeItems([it.p.id]);
    if (items[i]) openDetail(i); else $('detail').close();
  } catch (err) { $('d-status').textContent = err.message; }
}

// ---- Wiring ------------------------------------------------------------------
function setMode(m) {
  if (m === mode) return;
  mode = m;
  for (const t of ['review', 'undated', 'batch', 'all', 'merges']) $(`tab-${t}`).setAttribute('aria-pressed', String(m === t));
  $('q').hidden = m !== 'all';
  const merges = m === 'merges';
  for (const id of ['r-main', 'r-select', 'r-help']) $(id).hidden = merges;
  $('merges-view').hidden = !merges;
  if (merges) {
    ++gen;  // stop face matching for the photos that were showing
    items = []; selected.clear(); refreshSelection();
    loadMerges();
  } else load();
}

// ---- Merged copies (admin only) -------------------------------------------------
// The same picture sent twice as different files is merged into one when it arrives (src/near-dupes.js).
// Here the admin can check those and split two that are really different photos.
const shortDay = (s) => (s ? new Date(s.slice(0, 10) + 'T00:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }) : '');
let mergesTotal = 0;

function mergeSide(label, p) {
  const fig = document.createElement('figure');
  if (p) {
    const img = Object.assign(document.createElement('img'), { loading: 'lazy', alt: label, src: media(p.thumb_key || p.r2_key) });
    showHeicFallback(img, p, (x) => media(x.thumb_key || x.r2_key));
    fig.append(img);
  }
  fig.append(Object.assign(document.createElement('figcaption'), { textContent: `${label}${p?.taken_at ? ` · ${shortDay(p.taken_at)}` : ''}` }));
  return fig;
}

function updateMergesCount() {
  $('merges-count').textContent = mergesTotal ? `(${mergesTotal})` : '';
  $('merges-empty').hidden = mergesTotal > 0;
}

async function loadMerges() {
  let merges;
  try { ({ merges } = await api('/api/admin/merges')); } catch (err) { $('merges-empty').hidden = false; $('merges-empty').textContent = err.message; return; }
  mergesTotal = merges.length;
  $('tab-merges').hidden = false;
  updateMergesCount();
  $('merges').replaceChildren(...merges.map((m) => {
    const li = document.createElement('li');
    const split = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Different photos' });
    split.addEventListener('click', async () => {
      split.disabled = true;
      try {
        await send(`/api/admin/merges/${m.id}/split`, {});
        li.remove();
        mergesTotal--;
        updateMergesCount();
      } catch (err) { alert(err.message); split.disabled = false; }
    });
    li.append(mergeSide('Kept', m.kept), mergeSide('Merged in', m.dropped), split);
    return li;
  }));
}

function init() {
  $('tab-review').addEventListener('click', () => setMode('review'));
  $('tab-all').addEventListener('click', () => setMode('all'));
  $('tab-undated').addEventListener('click', () => setMode('undated'));
  $('tab-batch').addEventListener('click', () => setMode('batch'));
  $('tab-merges').addEventListener('click', () => setMode('merges'));
  $('bulk-setdate').addEventListener('click', bulkDate);
  $('bulk-date').addEventListener('input', () => dateHint($('bulk-date'), $('bulk-date-hint')));
  $('bulk-date').addEventListener('keydown', (e) => { if (e.key === 'Enter') bulkDate(); });
  $('d-date').addEventListener('input', () => dateHint($('d-date'), $('d-date-hint')));
  $('d-tags').addEventListener('input', () => { if (items[cur]) renderDetailSuggest(items[cur]); });
  let timer = null;
  $('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(), 500); });
  $('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); load(); } });
  $('more').addEventListener('click', () => load({ append: true }));
  $('select-all').addEventListener('click', () => {
    if (selected.size === items.length) selected.clear();
    else items.forEach((it) => selected.add(it.p.id));
    refreshSelection();
  });
  $('bulk-clear').addEventListener('click', () => { selected.clear(); refreshSelection(); });
  $('bulk-approve').addEventListener('click', () => bulk('approve'));
  $('bulk-add').addEventListener('click', () => bulk('add'));
  $('bulk-remove').addEventListener('click', () => bulk('remove'));
  $('bulk-delete').addEventListener('click', () => bulk('delete'));
  $('bulk-list').addEventListener('click', () => {
    const picked = items.filter((it) => selected.has(it.p.id)).map((it) => it.p);
    const added = addToList(picked);
    $('bulk-msg').textContent = added ? `Added ${plural(added, 'photo')} to your share list.` : 'Those are already in your share list.';
    openList();
  });

  attachTagComplete($('bulk-tags'));
  attachTagComplete($('d-tags'));
  attachTagChips($('d-tags'));
  const dlg = $('detail');
  clickableFaces($('d-boxes'), () => {
    const it = items[cur];
    return it?.size && it.faces ? { faces: allBoxes(it), width: it.size.w, height: it.size.h } : null;
  }, nameFace);
  $('d-close').addEventListener('click', () => dlg.close());
  $('d-prev').addEventListener('click', () => openDetail(cur - 1));
  $('d-next').addEventListener('click', () => openDetail(cur + 1));
  $('d-save').addEventListener('click', saveDetail);
  $('d-delete').addEventListener('click', deleteDetail);
  dlg.addEventListener('close', () => { $('d-video').pause(); cur = -1; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.addEventListener('keydown', (e) => {
    if (!dlg.open || e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowLeft' && cur > 0) openDetail(cur - 1);
    if (e.key === 'ArrowRight' && cur < items.length - 1) openDetail(cur + 1);
  });
}

async function start() {
  init();
  modelsReady = loadModels().then((ok) => { modelsOk = ok; updateStatus(); });
  isAdmin = (await api('/api/me')).role === 'admin';
  document.querySelectorAll('.admin-only').forEach((el) => { el.hidden = !isAdmin; });
  $('tab-batch').hidden = !batch;
  // Merged copies: the chip only shows for the admin, and only once there are some (or when linked here from Admin).
  const show = new URLSearchParams(location.search).get('show');
  $('tab-merges').hidden = true;
  if (isAdmin) api('/api/admin/merges').then(({ merges }) => { mergesTotal = merges.length; $('tab-merges').hidden = !mergesTotal && show !== 'merges'; updateMergesCount(); }).catch(() => {});
  ({ people } = await api('/api/admin/people'));
  for (const p of people) names.set(p.id, p.name);
  [petsReady, allTags] = [loadPetModels(), await loadTags()];
  renderBulkPeople();
  api('/api/admin/undated?count=1').then((d) => { undatedTotal = d.total; updateCount(); }).catch(() => {});
  if (batch) setMode('batch');
  else if (show === 'undated') setMode('undated');
  else if (show === 'merges' && isAdmin) setMode('merges');
  else await load();
  convertBacklog();
}

/**
 * iPhone (HEIC) photos already on the site that don't have a JPEG copy yet (sent before this was
 * added, or approved without being opened here). Works through them quietly after face matching.
 */
async function convertBacklog() {
  const line = $('heic-status');
  await queueRun;
  let done = 0, failed = 0;
  const skip = new Set();
  for (;;) {
    let data;
    try { data = await api('/api/admin/heic?limit=50'); } catch { break; }
    const todo = data.photos.filter((p) => !skip.has(p.id));
    if (!todo.length) break;
    const all = data.total - skip.size + done + failed;
    for (const p of todo) {
      line.hidden = false;
      line.textContent = `Making iPhone photos viewable in every browser: ${done + failed + 1} of ${all}…`;
      try { await convertPhoto(p); done++; } catch (err) { console.warn('HEIC convert failed', err); failed++; skip.add(p.id); }
    }
  }
  if (!done && !failed) return;
  line.hidden = false;
  line.textContent = failed
    ? `Made ${plural(done, 'iPhone photo')} viewable everywhere. ${plural(failed, 'photo')} couldn’t be converted in this browser; try this page in Safari.`
    : `Made ${plural(done, 'iPhone photo')} viewable in every browser.`;
}

if (typeof document !== 'undefined' && document.getElementById('grid')) start();
