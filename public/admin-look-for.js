// Admin › Photo scanning priorities (/admin/photo-search): the family's own things for the photo scan to spot (src/look-for.js).
// The words are turned into the picture model's numbers here in the browser (describe-search.js) and
// checked against every photo already scanned (their numbers are kept in this browser). Photos already
// tagged with the word are used as examples, and so are the ones ticked in the preview: with examples,
// photos are matched by looking like them, which is much more reliable than the words alone. Only the
// ticked photos get it as a real tag; the unticked ones shown are kept off it. New photos are checked during
// their scan (label-scan.js).
import { api, tile } from './common.js';
import { describeVector, syncPhotoVectors, forgetPhotos } from './describe-search.js';
import { packVector } from './scenes.js';
import { prepareLookFor, lookScore, lookChance, likeness, averageOf, LOOK_MIN } from './look-for.js';

const $ = (id) => document.getElementById(id);
const post = (path, body, method = 'POST') => api(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const SHOWN = 200; // possible matches shown in the preview (photos already marked are always shown)
const CHUNK = 500; // photos sent per request
// With example photos the preview casts a wider net than the scan of new photos does (EXAMPLE_MIN), since
// someone picks the right ones here; the words still bring in photos the examples miss.
const PREVIEW_MIN = 0.5;

// What's being looked at: { label, phrase, vec, tagged: Set, photos: Map, shown: [id], picked: Set, learn }.
// Photos the scan already marked with the word start ticked; the ticked ones count as examples once
// "Find more like the ticked ones" is pressed (`learn`), and when saving.
let preview = null;

async function loadList() {
  const list = $('look-list');
  if (!list) return;
  const { items = [] } = await api('/api/look-for').catch(() => ({}));
  if ($('look-list-head')) $('look-list-head').hidden = !items.length;
  list.replaceChildren(...items.map((it) => {
    const li = document.createElement('li');
    const name = Object.assign(document.createElement('a'), { href: `/?q=${encodeURIComponent(it.label)}`, textContent: it.label });
    const desc = Object.assign(document.createElement('span'), { className: 'muted',
      textContent: [it.phrase !== it.label ? it.phrase : '', it.examples ? 'learned from example photos' : ''].filter(Boolean).join(' · ') });
    const again = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Check photos' });
    again.addEventListener('click', () => {
      $('look-label').value = it.label;
      $('look-phrase').value = it.phrase !== it.label ? it.phrase : '';
      $('look-add').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('look-add').requestSubmit();
    });
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: 'Remove' });
    remove.addEventListener('click', async () => {
      if (!confirm(`Stop looking for “${it.label}”? It comes off photos where it was only spotted. The #${it.label} tag stays on photos that have it (remove it on Tags & names if you want it gone).`)) return;
      remove.disabled = true;
      try { await api(`/api/admin/look-for/${it.id}`, { method: 'DELETE' }); li.remove(); }
      catch (err) { remove.disabled = false; $('look-status').textContent = err.message; }
    });
    li.append(name, desc, again, remove);
    return li;
  }));
}

/** The average of the example photos (tagged with the word, plus the ones ticked), or null. */
function examplesOf(p) {
  return averageOf([...p.tagged, ...(p.learn ? p.picked : [])].map((id) => p.photos.get(id)));
}

/** Photos not tagged yet where the thing is spotted, best first: [[id, score]]. */
function candidates(p) {
  const ex = examplesOf(p);
  const [item] = prepareLookFor([{ id: 0, label: p.label, phrase: p.phrase || p.label, vec: p.vec, examples: ex ? packVector(ex) : null }]);
  const out = [];
  for (const [id, v] of p.photos) {
    if (p.tagged.has(id)) continue;
    const { score } = lookScore(v, item);
    const near = item.ex ? score >= PREVIEW_MIN || lookChance(v, item) >= LOOK_MIN : score >= LOOK_MIN;
    if (near || p.picked.has(id) || p.spotted.has(id)) out.push([id, item.ex ? likeness(v, item.ex) : score]);
  }
  return out.sort((a, b) => b[1] - a[1]);
}

function updateButtons() {
  const n = preview.picked.size;
  $('look-save').textContent = n ? `Save and tag the ${n} ticked photo${n === 1 ? '' : 's'} #${preview.label}` : 'Save (no photos ticked; new photos are still checked)';
  $('look-more').hidden = !n;
  $('look-all').textContent = preview.shown.length && preview.shown.every((id) => preview.picked.has(id)) ? 'Untick all' : 'Tick all';
}

function pickTile(btn, id, on) {
  if (on) preview.picked.add(id); else preview.picked.delete(id);
  btn.classList.toggle('picked', on);
  btn.setAttribute('aria-pressed', String(on));
}

async function render() {
  const p = preview;
  const found = candidates(p);
  const ids = [...new Set([...found.slice(0, SHOWN).map(([id]) => id), ...p.picked])];
  const data = ids.length ? await api(`/api/photos?ids=${ids.slice(0, 100).join(',')}`).catch(() => null) : { photos: [] };
  for (let i = 100; data && i < ids.length; i += 100) { // the API gives 100 at a time
    const rest = await api(`/api/photos?ids=${ids.slice(i, i + 100).join(',')}`).catch(() => null);
    if (rest) data.photos.push(...rest.photos);
  }
  if (preview !== p) return;
  const byId = new Map((data?.photos || []).map((x) => [x.id, x]));
  forgetPhotos(ids.filter((id) => data && !byId.has(id))); // deleted since
  p.shown = ids.filter((id) => byId.has(id));
  $('look-grid').replaceChildren(...p.shown.map((id) => {
    const btn = tile(byId.get(id), { onClick: () => { pickTile(btn, id, !p.picked.has(id)); updateButtons(); } });
    pickTile(btn, id, p.picked.has(id));
    return btn;
  }));
  const how = p.tagged.size
    ? `Using the ${p.tagged.size} photo${p.tagged.size === 1 ? '' : 's'} already tagged “${p.label}”${p.learn && p.picked.size ? ' and the ones you ticked' : ''} as examples.`
    : p.learn && p.picked.size ? 'Using the photos you ticked as examples.' : 'Matched by the words alone (no photos are tagged with it yet).';
  const marked = p.spotted.size ? ` The ${p.spotted.size} the scan had already marked start ticked: untick any that are wrong.` : '';
  $('look-status').textContent = p.shown.length
    ? `${how} ${found.length} possible match${found.length === 1 ? '' : 'es'}${found.length > SHOWN ? ` (best ${SHOWN} shown)` : ''}. Tap the right ones to tick them; ticked photos get the tag.${marked}`
    : `${how} No other photos look like a match.`;
  $('look-found').hidden = false;
  updateButtons();
}

async function showPreview(e) {
  e.preventDefault();
  const label = $('look-label').value.trim(), phrase = $('look-phrase').value.trim();
  if (!label) return;
  const status = $('look-status'), btn = $('look-preview');
  btn.disabled = true;
  status.textContent = 'Looking through the photos… (the first time downloads the word list, about 35 MB)';
  $('look-found').hidden = true;
  try {
    const [vector, photos, known] = await Promise.all([describeVector(phrase || label), syncPhotoVectors(),
      api(`/api/admin/look-for/examples?tag=${encodeURIComponent(label)}`).catch(() => ({}))]);
    if (!photos.size) { status.textContent = 'No photos have been scanned yet, so there’s nothing to check.'; return; }
    const spotted = new Set((known.spotted || []).filter((id) => photos.has(id)));
    preview = { label, phrase, vec: packVector(vector), tagged: new Set((known.ids || []).filter((id) => photos.has(id))),
      spotted, photos, shown: [], picked: new Set(spotted), learn: false };
    await render();
  } catch (err) {
    console.warn('Things to look for: preview failed', err);
    status.textContent = 'This browser couldn’t run the picture model. Try again on a computer with Chrome, Edge, Firefox or Safari.';
  } finally { btn.disabled = false; }
}

async function save() {
  if (!preview) return;
  const p = preview, status = $('look-status'), btn = $('look-save');
  btn.disabled = true;
  try {
    p.learn = true;
    const ex = examplesOf(p);
    const { item } = await post('/api/admin/look-for', { label: p.label, phrase: p.phrase, vec: p.vec, examples: ex ? packVector(ex) : null });
    const matches = [...p.picked].map((id) => [id, 1]);
    const rejects = p.shown.filter((id) => !p.picked.has(id));
    for (let i = 0; i < Math.max(matches.length, rejects.length); i += CHUNK) {
      status.textContent = 'Saving…';
      await post(`/api/admin/look-for/${item.id}/apply`, { matches: matches.slice(i, i + CHUNK), rejects: rejects.slice(i, i + CHUNK) });
    }
    status.textContent = `Saved “${item.label}”${matches.length ? ` and tagged ${matches.length} photo${matches.length === 1 ? '' : 's'} #${item.label}` : ''}. New photos are checked for it as they come in, and every photo tagged #${item.label} from now on helps it learn.`;
    preview = null;
    $('look-found').hidden = true;
    $('look-add').reset();
    await loadList();
  } catch (err) {
    status.textContent = err.message;
  } finally { btn.disabled = false; }
}

$('look-add')?.addEventListener('submit', showPreview);
$('look-save')?.addEventListener('click', save);
$('look-more')?.addEventListener('click', () => { if (preview) { preview.learn = true; render(); } });
$('look-all')?.addEventListener('click', () => {
  if (!preview) return;
  const on = !preview.shown.every((id) => preview.picked.has(id));
  for (const btn of $('look-grid').children) pickTile(btn, btn.dataset.photoId, on);
  updateButtons();
});
$('look-cancel')?.addEventListener('click', () => { preview = null; $('look-found').hidden = true; $('look-status').textContent = ''; });
loadList();
