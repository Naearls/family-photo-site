// The speed test page (/speed): small requests that each time one part of the site, so a slow site can be
// pinned on the right thing: the connection to Cloudflare, the site's own code (the Worker), the database (D1),
// or photo storage (R2). The times measured here, inside Cloudflare, come back in the answer; the page adds the
// round trip from the browser. Nothing is stored. Only for people signed in.

const MB = 1024 * 1024;
export const MAX_DOWN_MB = 20;

/** Milliseconds spent on `fn` (Date.now inside a Worker moves on during waits for the database or storage). */
async function timed(fn) {
  const t = Date.now();
  const value = await fn();
  return { ms: Date.now() - t, value };
}

/** Which Cloudflare data center answered, and from where the visitor came (as Cloudflare saw it). */
const where = (request) => ({
  colo: request.cf?.colo || null,
  city: request.cf?.city || null,
  region: request.cf?.region || null,
  country: request.cf?.country || null,
  protocol: request.cf?.httpProtocol || null,
});

const noStore = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const answer = (data) => new Response(JSON.stringify(data), { headers: noStore });

/**
 * GET /api/speed/ping      nothing but the Worker (plus the sign-in check every request has)
 * GET /api/speed/db        three small database reads, each timed inside Cloudflare
 * GET /api/speed/storage   one recent small photo read from storage, timed inside Cloudflare
 * GET /api/speed/down?mb=N N MB made up by the Worker on the spot (download speed without storage)
 * `before` is how long the request spent in the site's shared start-up (settings, sign-in) before getting here.
 */
export async function speedRoutes(request, path, env, before = 0) {
  if (!path.startsWith('/api/speed/') || request.method !== 'GET') return null;
  const at = where(request);

  if (path === '/api/speed/ping') return answer({ ok: true, before, ...at });

  if (path === '/api/speed/db') {
    const one = await timed(() => env.DB.prepare('SELECT 1 AS x').first());
    const again = await timed(() => env.DB.prepare('SELECT 1 AS x').first());
    const count = await timed(() => env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE faces_processed = 0').first());
    return answer({ before, first: one.ms, second: again.ms, count: count.ms, waiting: count.value?.n ?? null, ...at });
  }

  if (path === '/api/speed/storage') {
    const pick = await timed(() => env.DB.prepare(
      'SELECT thumb_key FROM photos WHERE thumb_key IS NOT NULL ORDER BY created_at DESC LIMIT 1').first());
    const key = pick.value?.thumb_key;
    if (!key) return answer({ before, error: 'No photos with a small copy yet', ...at });
    const get = await timed(() => env.PHOTOS.get(key));
    if (!get.value) return answer({ before, error: 'Photo not found in storage', ...at });
    const read = await timed(() => get.value.arrayBuffer());
    return answer({ before, db: pick.ms, firstByte: get.ms, read: read.ms, bytes: read.value.byteLength, key, ...at });
  }

  if (path === '/api/speed/down') {
    const mb = Math.min(MAX_DOWN_MB, Math.max(1, Math.round(Number(new URL(request.url).searchParams.get('mb')) || 5)));
    const chunk = new Uint8Array(MB);
    for (let i = 0; i < chunk.length; i += 4096) chunk[i] = (i * 31) & 255; // not all zeros, so nothing squeezes it
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (sent >= mb) { controller.close(); return; }
        controller.enqueue(chunk);
        sent++;
      },
    });
    return new Response(body, { headers: {
      'Content-Type': 'application/octet-stream', 'Content-Length': String(mb * MB),
      'Cache-Control': 'no-store', 'Content-Encoding': 'identity', 'X-Speed-Colo': at.colo || '',
    } });
  }
  return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: noStore });
}
