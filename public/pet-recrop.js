// Redoes dog and cat data saved before animals were cropped to their own box (migration 0055, public/pets.js
// describe). The background helper (photo-helper.js) runs a turn of this on computers when nothing newer is
// waiting: a few boxes at a time, each looked at again in its photo and sent back. Until a box is redone it
// isn't used as a sample, so pet guesses come back as this works through the family's photos.
// After that, photos with a dog or cat in them are looked at once more with the newer finder (migration 0057),
// so a second dog it missed before (a white doodle it took for a teddy bear) gets a box.
import { loadPetModels, describe, detectPets } from './pets.js';
import { loadImage } from './faces.js';
import { whenCalm } from './calm.js';

const LOCK = 'photo-helper-pets'; // one tab per browser
const BATCH = 5;
let off = false; // the pet models didn't load here: leave it to other computers

async function getJson(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {} });
  if (!res.ok) throw new Error(`${path} failed (${res.status})`);
  return res.json();
}

/** The photo as an image, null when it's gone or can't be opened here, or throws when the site can't be reached. */
async function photo(key) {
  const res = await fetch(`/media/${encodeURI(key)}`, { credentials: 'same-origin' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Photo download failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  try { return await loadImage(url); } catch { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** One turn: redoes a few boxes, or once those are done, looks at a photo again. True when there was something to do. */
export async function recropTurn() {
  if (off || !navigator.locks) return false;
  return navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    const { pets } = await getJson(`/api/admin/pets/recrop?limit=${BATCH}`);
    if (!pets.length) return recheckOne();
    if (!(await loadPetModels())) { off = true; return false; }
    const items = [];
    let img = null, imgOf = null;
    for (const p of pets) {
      await whenCalm();
      if (imgOf !== p.photo_id) {
        img = p.content_type?.startsWith('image/') ? await photo(p.r2_key) : null;
        imgOf = p.photo_id;
      }
      if (!img) { items.push({ photoId: p.photo_id, idx: p.idx, descriptor: null }); continue; }
      // Boxes are stored in the size the photo was scanned at.
      const sx = img.naturalWidth / p.width, sy = img.naturalHeight / p.height;
      const box = { x: p.box.x * sx, y: p.box.y * sy, width: p.box.width * sx, height: p.box.height * sy };
      items.push({ photoId: p.photo_id, idx: p.idx, descriptor: await describe(img, box) });
    }
    if (img) img.src = '';
    await getJson('/api/admin/pets/recrop', { method: 'POST', body: JSON.stringify({ items }) });
    return true;
  });
}

let family = null, familyAt = 0;
const FAMILY_MS = 15 * 60_000;

const RECHECK_BATCH = 5; // photos per turn: fewer round trips, and hidden tabs only get a timer about once a minute

/**
 * Looks for dogs and cats again in a few photos waiting in Review (migrations 0057-0059), using their 800px
 * copy. True when there was one to look at.
 */
async function recheckOne() {
  const { photos } = await getJson(`/api/admin/pets/recheck?limit=${RECHECK_BATCH}`);
  if (!photos.length) return false;
  if (!(await loadPetModels())) { off = true; return false; }
  if (!family || Date.now() - familyAt > FAMILY_MS) {
    family = (await getJson('/api/admin/people?lite=1')).people.filter((x) => x.pet && x.descriptors?.length);
    familyAt = Date.now();
  }
  for (const p of photos) {
    await whenCalm();
    const img = p.content_type?.startsWith('image/') ? await photo(p.thumb_key || p.r2_key) : null;
    let body = {};
    if (img) {
      const found = await detectPets(img, { family });
      body = { width: img.naturalWidth, height: img.naturalHeight, faces: found.map((f) => ({ box: f.box, descriptor: f.descriptor })) };
      img.src = '';
    }
    await getJson(`/api/admin/pets/recheck/${encodeURIComponent(p.id)}`, { method: 'POST', body: JSON.stringify(body) });
  }
  return true;
}
