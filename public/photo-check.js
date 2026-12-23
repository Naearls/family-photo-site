// Checks one new photo: thumbnail, JPEG copy of an iPhone (HEIC) photo, faces, pets, suggested tags,
// "what's in it" labels for search, and look-alike merging. Used by the Review page for the photos it
// shows, and by the background helper (photo-helper.js) on every other page. What it finds is saved on
// the site (stored faces, and a finished "check" with the suggested tags), so the work is done once.
import { faceapi, loadImage, detect, matchFaces, photoYear, makeThumb, videoThumb, videoFrameFaces, peopleInFrames } from './faces.js';
import { convertPhoto, isHeic } from './heic.js';
import { petModelsLoaded, detectPets, matchPets, findObjects, sceneChances, PET_MAYBE } from './pets.js';
import { suggestTags } from './autotag.js';
import { scanPhoto } from './label-scan.js';
import { loadSceneModel, lookAt } from './scenes.js';
import { currentLookFor, lookForLabels, untaughtScenes } from './look-for.js';
import { PHRASE_MIN } from './labels.js';
import { currentTagLooks, tagsThatFit } from './tag-looks.js';
import { fingerprint, sendFingerprint } from './fingerprint.js';
import { isPdf, pdfFirstPage } from './pdf.js';
import { saveTileFromBlob } from './tiles.js';
import { whenCalm } from './calm.js';

const media = (key) => `/media/${encodeURI(key)}`;
const isVideo = (p) => p.content_type.startsWith('video/');

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {} });
  if (res.status === 401) throw new Error('Please log in');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}
const send = (path, body, method = 'POST') => api(path, { method, body: JSON.stringify(body) });

/** Saves thumbnail `blob` of photo `p`, and the small copy for the photo grids made from it (tiles.js). */
async function saveThumb(p, blob, onThumb) {
  const { thumb_key } = await api(`/api/admin/photos/${p.id}/thumb`, { method: 'PUT', body: blob });
  p.thumb_key = thumb_key;
  await saveTileFromBlob(p.id, blob, { top: isPdf(p) }).catch((err) => console.warn('Making the grid tile failed', err));
  onThumb(blob);
}

/**
 * Makes the JPEG copy of iPhone (HEIC) photo `p` and its thumbnail, without looking for faces. Much quicker than
 * checkPhoto, so a page does this for all its new iPhone photos first. checkPhoto skips what's done here.
 */
export async function convertFirst(p, onThumb = () => {}) {
  if (!isHeic(p)) return;
  await convertPhoto(p);
  if (p.thumb_key) return;
  const img = await loadImage(media(p.r2_key));
  try {
    await whenCalm(p);
    const blob = p.thumb_key ? null : await makeThumb(img, img.naturalWidth, img.naturalHeight);
    if (blob) await saveThumb(p, blob, onThumb);
  } finally { img.src = ''; }
}

/**
 * Checks photo `p` (Review page shape). `people` is the family list with face samples, `allTags` every tag
 * on the site. `onThumb(blob)` is called when a new thumbnail is saved. `waitForLabels` waits for the
 * "what's in it" scan instead of leaving it running. Resolves to what was found:
 * { size, faces, pets, matches, suggested, objects, chances, facesSaved, taught, petsSaved, petTaught, merged, saved }
 * where `saved` says the finished check was stored (so no browser needs to do this photo again).
 */
export async function checkPhoto(p, { people = [], allTags = [], personIds = [], tags = [], onThumb = () => {}, waitForLabels = false } = {}) {
  const humans = people.filter((x) => !x.pet), pets = people.filter((x) => x.pet);
  const r = { size: null, faces: [], pets: [], matches: [], suggested: [], objects: null, chances: null,
    facesSaved: false, taught: null, petsSaved: false, petTaught: null, merged: null, saved: false };
  const thumb = (blob) => saveThumb(p, blob, onThumb);
  let complete = true; // everything that should have run did, so the check can be saved
  let labels = null;

  if (isVideo(p)) {
    await whenCalm(p); // each heavy step waits until the person isn't clicking or typing (calm.js)
    if (!p.thumb_key) {
      const blob = await videoThumb(media(p.r2_key));
      if (blob) await thumb(blob);
    }
    // What's in the video (a frame every few seconds), for search.
    if (p.needs_labels !== 0 && p.needs_labels !== false) { await whenCalm(p); labels = scanPhoto(p); }
    // Who is in it: about ten frames are looked at, and the people recognized are ticked (no face boxes).
    if (faceapi) {
      const frames = humans.some((x) => x.descriptors?.length)
        ? await videoFrameFaces(media(p.r2_key)).catch((err) => { console.warn('Looking for faces in the video failed', err); return []; })
        : [];
      r.matches = peopleInFrames(humans, frames, photoYear(p)).map((m) => m.person.id);
    } else complete = false;
  } else if (isPdf(p)) {
    // A PDF gets a picture of its first page. Faces aren't looked for in documents.
    if (!p.thumb_key) {
      await whenCalm(p);
      const { blob } = await pdfFirstPage(media(p.r2_key));
      await thumb(blob);
    }
  } else {
    // iPhone (HEIC) photo: make the JPEG copy everyone else will see. If that fails, Safari can still open the HEIC.
    await whenCalm(p); // each heavy step waits until the person isn't clicking or typing (calm.js)
    if (isHeic(p)) await convertPhoto(p).catch((err) => console.warn('HEIC convert failed', err));
    await whenCalm(p);
    const img = await loadImage(media(p.r2_key));
    let ownsImg = true;
    try {
      r.size = { w: img.naturalWidth, h: img.naturalHeight };
      let fp = null;
      try { fp = fingerprint(img); } catch (err) { console.warn('Fingerprint failed', err); }
      if (!p.thumb_key) {
        await whenCalm(p);
        const blob = await makeThumb(img, img.naturalWidth, img.naturalHeight);
        if (blob) await thumb(blob);
      }
      await whenCalm(p);
      r.faces = await detect(img);
      // Each person is guessed for at most one face in the photo (the closest one).
      const guesses = matchFaces(humans, r.faces.map((f) => f.descriptor), photoYear(p)).map((m) => m?.person.id ?? null);
      let petGuesses = [];
      if (petModelsLoaded()) {
        await whenCalm(p);
        // Low enough to include unsure animals for detectPets; tags and labels keep their own higher limits.
        const objects = await findObjects(img, { minScore: PET_MAYBE }).catch((err) => { console.warn('Object detection failed', err); return []; });
        if (pets.length) {
          await whenCalm(p);
          r.pets = await detectPets(img, { objects, family: pets }).catch((err) => { console.warn('Pet detection failed', err); return []; });
          petGuesses = matchPets(pets, r.pets.map((f) => f.descriptor)).map((m) => m?.person.id ?? null);
        }
        await whenCalm(p);
        const chances = await sceneChances(img).catch(() => null);
        Object.assign(r, { objects, chances });
        // The newer picture model: playgrounds and artwork, the family's own "Things to look for", and
        // tags whose photos this one looks like (learned from the family's tagging).
        await whenCalm(p);
        const look = (await loadSceneModel()) ? await lookAt(img).catch(() => null) : null;
        r.look = look;
        const prepared = look ? await currentLookFor() : [];
        const extra = look ? [
          ...Object.entries(untaughtScenes(look.scores, prepared)).filter(([, s]) => s >= PHRASE_MIN).map(([l]) => l),
          ...lookForLabels(look.vector, prepared).map((l) => l.label),
          ...tagsThatFit(look.vector, await currentTagLooks()),
        ] : [];
        const onPhoto = new Set([...personIds, ...guesses, ...petGuesses]);
        r.suggested = suggestTags({ chances, objects, extra, photo: p, peopleOnPhoto: people.filter((x) => onPhoto.has(x.id)), existing: allTags, current: tags });
      } else complete = false;
      r.matches = [...new Set([...guesses, ...petGuesses].filter(Boolean))];
      // Save what's in the photo (and words in it) for search, reusing what was just found.
      if (petModelsLoaded() && p.needs_labels !== 0 && p.needs_labels !== false) {
        ownsImg = false;
        labels = scanPhoto(p, { img, objects: r.objects, chances: r.chances, look: r.look }).finally(() => { img.src = ''; }); // free memory on phones
      }
      if (faceapi) await storeFaces(p, r, guesses); // only when face detection actually ran
      else complete = false;
      if (petModelsLoaded() && pets.length) await storePets(p, r, petGuesses);
      if (faceapi && !r.facesSaved) complete = false;
      if (petModelsLoaded() && pets.length && !r.petsSaved) complete = false;
      // Another copy of the same picture already on the site? Then the two become one.
      const m = fp && await sendFingerprint(p.id, fp).catch(() => null);
      if (m?.merged) r.merged = m.merged;
    } finally { if (ownsImg) img.src = ''; }
  }
  if (labels) {
    labels = labels.catch((err) => console.warn('Scanning the photo failed', err));
    if (waitForLabels) await labels;
    // Still running (when not waited for): the background helper waits for it after giving the Review page its turn.
    r.labelsDone = labels;
  }
  // A merged-away copy is gone from the site; nothing to save for it.
  if (complete && !r.merged?.dropped?.includes(p.id)) {
    r.saved = await send(`/api/admin/photos/${p.id}/check`, { width: r.size?.w || 0, height: r.size?.h || 0, tags: r.suggested,
      ...(isVideo(p) ? { people: r.matches } : {}) }, 'PUT')
      .then(() => true, () => false);
  }
  return r;
}

/**
 * Stores the faces found, so the face picker on the admin page knows which photos still have unmarked
 * faces. If the photo was checked before, the stored faces (and who they're marked as) win.
 */
async function storeFaces(p, r, guesses) {
  try {
    const scan = await send(`/api/admin/photos/${p.id}/faces`, {
      width: r.size.w, height: r.size.h,
      faces: r.faces.map((f, i) => ({ ...f, suggestedId: guesses[i] })),
    });
    if (scan.faces?.length === r.faces.length) {
      r.facesSaved = true;
      scan.faces.forEach((f) => { if (f.person_name) (r.taught ||= {})[f.idx] = f.person_name; });
    }
  } catch { /* face matching still works on the Review page without it */ }
}

/** Same as storeFaces, for the dogs and cats found (only looked for once the family has a pet). */
async function storePets(p, r, guesses) {
  try {
    const scan = await send(`/api/admin/photos/${p.id}/pets`, {
      width: r.size.w, height: r.size.h,
      faces: r.pets.map((f, i) => ({ box: f.box, descriptor: f.descriptor, suggestedId: guesses[i] })),
    });
    if (scan.faces?.length === r.pets.length) {
      r.petsSaved = true;
      scan.faces.forEach((f) => { if (f.person_name) (r.petTaught ||= {})[f.idx] = f.person_name; });
    }
  } catch { /* pet matching still works on the Review page without it */ }
}

/** A photo checked earlier (here or in another browser): what the Review page needs to show it. */
export async function loadCheck(p) {
  const c = await api(`/api/admin/photos/${p.id}/check`);
  const taught = (list) => list.reduce((o, f) => (f.person_name ? { ...(o || {}), [f.idx]: f.person_name } : o), null);
  return {
    size: c.width && c.height ? { w: c.width, h: c.height } : null,
    faces: c.faces.map((f) => ({ box: f.box, descriptor: f.descriptor })),
    pets: c.pets.map((f) => ({ box: f.box, descriptor: f.descriptor })),
    suggested: c.tags || [],
    facesSaved: c.facesSaved, petsSaved: c.petsSaved,
    taught: taught(c.faces), petTaught: taught(c.pets),
  };
}
