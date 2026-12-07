// "See more photos from this location": photos taken within a short walk of one photo.
// A plain distance check (good enough at this size); the box test first lets the database skip
// most photos cheaply.

/** How close counts as "the same place": about the size of a park, a beach stretch or a few houses. */
export const NEARBY_METERS = 300;
const M_PER_DEG = 111320;

/** SQL and args matching photos within NEARBY_METERS of a point (the photo itself included). */
export function nearSql(lat, lon, meters = NEARBY_METERS) {
  const dLat = meters / M_PER_DEG;
  const k = Math.max(0.01, Math.cos((lat * Math.PI) / 180)); // a degree of longitude shrinks away from the equator
  const dLon = Math.min(180, dLat / k);
  return {
    sql: `(p.lat BETWEEN ? AND ? AND p.lon BETWEEN ? AND ?
      AND (p.lat - ?) * (p.lat - ?) + (p.lon - ?) * (p.lon - ?) * ? <= ?)`,
    args: [lat - dLat, lat + dLat, lon - dLon, lon + dLon, lat, lat, lon, lon, k * k, dLat * dLat],
  };
}

/** Where a photo was taken, or null if it has no location (or doesn't exist). */
export async function photoPlace(db, id) {
  const r = await db.prepare('SELECT lat, lon FROM photos WHERE id = ?').bind(id).first();
  return r && r.lat != null && r.lon != null ? r : null;
}

/** How many other photos were taken near this one (0 when it has no location). */
export async function nearbyCount(db, id) {
  const place = await photoPlace(db, id);
  if (!place) return 0;
  const { sql, args } = nearSql(place.lat, place.lon);
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM photos p WHERE ${sql} AND p.id != ?`).bind(...args, id).first();
  return r?.n || 0;
}
