// ☆ Favorite (src/family-albums.js): one tap puts a photo in the family's Favorites album, a second takes
// it out. Shared by the whole family, so a star someone else gave shows for everyone. Used by the photo
// screen (viewer.js) and Review (review.js).
import { api, myName } from './common.js';

/** Turns ☆ Favorite on or off for these photos and keeps each photo's `favorite` in step. Throws on failure. */
export async function setFavorite(photos, on) {
  const ids = photos.map((p) => p.id);
  const was = photos.map((p) => !!p.favorite);
  photos.forEach((p) => { p.favorite = on; }); // feels instant
  try {
    return await api('/api/favorites', { method: 'POST', body: JSON.stringify(on ? { add: ids, name: myName() } : { remove: ids }) });
  } catch (err) {
    photos.forEach((p, i) => { p.favorite = was[i]; });
    throw err;
  }
}

/** Draws a ☆/★ Favorite button for a photo that is (or isn't) a favorite. */
export function paintFavorite(button, on) {
  button.setAttribute('aria-pressed', String(!!on));
  button.textContent = on ? '★ Favorite' : '☆ Favorite';
  button.title = on ? 'In the family’s Favorites album. Tap to take it out.' : 'Add to the family’s Favorites album';
}
