// Photos waiting for Review whose faces were guessed under an older, looser matching rule are matched again
// here with the current rule (public/faces.js), from the face data stored with each photo: no photo is
// downloaded and the face models aren't needed. Faces someone already marked stay as they are.
import { matchFaces, photoYear } from './faces.js';

/**
 * Matches every photo the site has marked for it (src/photo-checks.js reguessBatch), a batch at a time.
 * `onMatches` gets { photoId: [person ids marked or guessed] } after each batch, to update the tiles.
 */
export async function reguessStoredFaces(people, onMatches = () => {}) {
  const humans = people.filter((p) => !p.pet);
  for (let round = 0; round < 50; round++) {
    const res = await fetch('/api/admin/checks/reguess', { credentials: 'same-origin' });
    if (!res.ok) return;
    const { photos = [] } = await res.json();
    if (!photos.length) return;
    const body = { photos: photos.map((p) => ({ id: p.id, guesses: guessesFor(humans, p) })) };
    const saved = await fetch('/api/admin/checks/reguess', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!saved.ok) return;
    onMatches((await saved.json()).matches || {});
  }
}

/** New guesses for one photo's stored faces: [{ idx, suggestedId }] for the faces nobody marked. */
export function guessesFor(humans, photo) {
  const faces = photo.faces || [];
  const skip = faces.map((f) => f.person_id != null);
  const taken = faces.map((f) => f.person_id).filter((id) => id != null);
  const found = matchFaces(humans, faces.map((f) => (Array.isArray(f.descriptor) ? f.descriptor : [])), photoYear(photo), { taken, skip });
  return faces.flatMap((f, i) => (skip[i] ? [] : [{ idx: f.idx, suggestedId: found[i]?.person.id ?? null }]));
}
