// Answers that every page view asks for but that change slowly (the tag list, album counts, years), kept
// for a few minutes instead of being worked out again from every photo each time. Cloudflare's free plan
// allows 5 million database rows read a day, and these each read through all the photos or tags.
//
// Kept in this Worker's memory and in Cloudflare's cache for the data centre, so a new Worker instance
// nearby doesn't start from nothing. The demo site keeps its own copies.
// One memory per database binding (the family's and the demo's are different objects).
const memories = new WeakMap();
const memoryOf = (env) => {
  const db = env?.DB || memories;
  if (!memories.has(db)) memories.set(db, new Map());
  return memories.get(db);
};
const MAX_ENTRIES = 50;

const cacheKey = (env, key) => `${env?.DEMO ? 'demo' : 'family'}:${key}`;
const cacheUrl = (k) => `https://read-cache.internal/${encodeURIComponent(k)}`;
const edgeCache = () => { try { return globalThis.caches?.default || null; } catch { return null; } };

/** `compute()`'s answer (JSON-able), worked out at most once every `seconds` (per Worker and data centre). */
export async function cachedRead(env, key, seconds, compute) {
  const k = cacheKey(env, key), memory = memoryOf(env);
  const hit = memory.get(k);
  if (hit && hit.until > Date.now()) return hit.value;
  const cache = edgeCache();
  if (cache) {
    const res = await cache.match(cacheUrl(k)).catch(() => null);
    const until = Number(res?.headers.get('X-Until'));
    if (res && until > Date.now()) {
      const value = await res.json();
      remember(memory, k, value, until);
      return value;
    }
  }
  const value = await compute();
  const until = Date.now() + seconds * 1000;
  remember(memory, k, value, until);
  if (cache) {
    await cache.put(cacheUrl(k), new Response(JSON.stringify(value), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${seconds}`, 'X-Until': String(until) },
    })).catch(() => {});
  }
  return value;
}

/** Drops a kept answer (after a change that should show at once, such as a new hand-made album). */
export async function forgetCached(env, key) {
  const k = cacheKey(env, key);
  memoryOf(env).delete(k);
  await edgeCache()?.delete(cacheUrl(k)).catch(() => {});
}

function remember(memory, k, value, until) {
  memory.delete(k);
  memory.set(k, { value, until });
  if (memory.size > MAX_ENTRIES) memory.delete(memory.keys().next().value);
}

/** Every tag on the site (for reading search words), kept ten minutes. */
export const allTags = (env) => cachedRead(env, 'all-tags', 600, async () =>
  (await env.DB.prepare('SELECT DISTINCT tag FROM tags').all()).results.map((r) => r.tag));
