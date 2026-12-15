// The last few tags added on Review, so the same tags can go on several photos in a row with one tap.
// There are no personal logins, so they are kept on this device (like pinned people).

const KEY = 'fp_recent_tags';
export const RECENT_TAGS = 3;

const norm = (t) => String(t).trim().replace(/^#+/, '').replace(/\s+/g, ' ');

/** The last tags used on this device, newest first. */
export function recentTags() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((t) => typeof t === 'string' && t).slice(0, RECENT_TAGS) : [];
  } catch { return []; }
}

/** Remembers tags just added (in the order they were typed: the last one counts as the newest). */
export function rememberTags(tags) {
  const fresh = (tags || []).map(norm).filter(Boolean).reverse();
  if (!fresh.length) return recentTags();
  const seen = new Set();
  const list = [...fresh, ...recentTags()].filter((t) => {
    const k = t.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, RECENT_TAGS);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private mode: kept for this visit only */ }
  return list;
}

/** Recent tags that aren't in `have` (tags already on the photo, any case, with or without #). */
export function recentNotIn(have) {
  const on = new Set([...(have || [])].map((t) => norm(t).toLowerCase()));
  return recentTags().filter((t) => !on.has(t.toLowerCase()));
}
