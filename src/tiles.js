// Small "tile" copies of photos for the grids (Timeline, Albums, Review...). A tile is made in the browser
// from the photo's 800 px thumbnail (public/tiles.js) and stored at the same path under tiles/ instead of
// thumbs/, so any page can work out where it is from thumb_key alone. Until it's made, /media/tiles/...
// hands out the thumbnail (src/index.js media()).

/** Where the tile of a photo with this thumbnail lives, or null if there's no thumbnail. */
export const tileKey = (thumbKey) => (typeof thumbKey === 'string' && thumbKey.startsWith('thumbs/') ? `tiles/${thumbKey.slice('thumbs/'.length)}` : null);

/** The thumbnail a tile key was made from. */
export const thumbForTile = (key) => `thumbs/${key.slice('tiles/'.length)}`;
