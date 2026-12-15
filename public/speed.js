// The speed test page: times each part of the site on its own (see src/speedtest.js) and says which one is slow.
const $ = (id) => document.getElementById(id);
const BIG_STATIC = '/vendor/models/ssd_mobilenetv1_model.bin'; // ~5.6 MB, served by Cloudflare without the site's code
const CITIES = { DFW: 'Dallas', OKC: 'Oklahoma City', TUL: 'Tulsa', MCI: 'Kansas City', IAH: 'Houston', AUS: 'Austin',
  SAT: 'San Antonio', DEN: 'Denver', ORD: 'Chicago', STL: 'St. Louis', MSP: 'Minneapolis', ATL: 'Atlanta', IAD: 'Ashburn, Virginia',
  EWR: 'Newark', JFK: 'New York', BOS: 'Boston', MIA: 'Miami', LAX: 'Los Angeles', SJC: 'San Jose', SEA: 'Seattle',
  PHX: 'Phoenix', SLC: 'Salt Lake City', DTW: 'Detroit', CLT: 'Charlotte', MEM: 'Memphis', LAS: 'Las Vegas', OMA: 'Omaha' };

const rows = [];
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const ms = (n) => (Number.isFinite(n) ? `${Math.round(n)} ms` : '—');
const mbps = (bytes, t) => ((bytes || 0) * 8) / (t / 1000) / 1e6;

// Every request gives up after `limit` ms, so a very slow connection still gets to the end of the test. Downloads
// read as they arrive and stop at the time limit; the speed comes from what arrived by then.
const LIMIT_MS = 15000;
const DOWNLOAD_MS = 10000;
async function get(url, as = 'json', limit = LIMIT_MS) {
  const t = performance.now();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limit);
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: stop.signal });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    if (as === 'json') return { body: await res.json(), ms: performance.now() - t, bytes: 0 };
    let bytes = 0, cut = false;
    const reader = res.body.getReader();
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; }
    } catch (err) {
      if (!stop.signal.aborted) throw err;
      cut = true; // time ran out part way: what arrived still gives the speed
    }
    return { ms: performance.now() - t, bytes, cut };
  } catch (err) {
    if (stop.signal.aborted) throw Object.assign(new Error(`no answer within ${Math.round(limit / 1000)} seconds`), { timeout: true });
    throw err;
  } finally { clearTimeout(timer); }
}
/** Like get, but a request that times out counts as `limit` ms instead of stopping the test. */
async function tryGet(url, as = 'json', limit = LIMIT_MS) {
  try { return await get(url, as, limit); } catch (err) { if (err.timeout) return { ms: limit, timedOut: true, body: {} }; throw err; }
}
const bust = (url) => `${url}${url.includes('?') ? '&' : '?'}r=${Math.random().toString(36).slice(2)}`;

function addRow(what, result, normal, slow) {
  rows.push({ what, result, normal, slow });
  const tr = document.createElement('tr');
  if (slow) tr.className = 'slow';
  for (const text of [what, result, normal, slow ? 'Slow' : 'OK']) tr.append(Object.assign(document.createElement('td'), { textContent: text }));
  $('results').querySelector('tbody').append(tr);
  $('results').hidden = false;
}

async function run() {
  $('run').disabled = true; $('copy').hidden = true; $('verdict').textContent = '';
  $('results').querySelector('tbody').replaceChildren(); rows.length = 0;
  const step = (t) => { $('state').textContent = t; };
  const found = {};
  try {
    step('Reaching Cloudflare…');
    const edge = [];
    for (let i = 0; i < 5; i++) { const r = await tryGet(bust('/favicon.svg'), 'bytes', 8000); edge.push(r.ms); if (r.timedOut) break; }
    found.edge = median(edge);
    addRow('Reach Cloudflare (no site code)', ms(found.edge), 'under 150 ms', found.edge > 300);

    step('Reaching the site\'s code…');
    const ping = [], before = [];
    for (let i = 0; i < 5; i++) { const r = await get(bust('/api/speed/ping')); ping.push(r.ms); before.push(r.body.before); found.at = r.body; }
    found.ping = median(ping); found.before = median(before);
    addRow('Reach the site\'s code', ms(found.ping), 'under 250 ms', found.ping > 500);
    addRow('  of which the site\'s start-up (sign-in, settings)', ms(found.before), 'under 50 ms', found.before > 200);
    const a = found.at;
    $('where').textContent = `Answered by Cloudflare's ${CITIES[a.colo] ? `${CITIES[a.colo]} (${a.colo})` : a.colo || 'unknown'} data center`
      + `${a.city ? `, for a visitor near ${a.city}${a.region ? `, ${a.region}` : ''}` : ''}${a.protocol ? ` · ${a.protocol}` : ''}.`;

    step('Asking the database…');
    const db = [];
    for (let i = 0; i < 3; i++) db.push((await get(bust('/api/speed/db'))).body);
    found.db = median(db.map((d) => d.first)); found.dbCount = median(db.map((d) => d.count));
    addRow('Database, one small read (inside Cloudflare)', ms(found.db), 'under 30 ms', found.db > 150);
    addRow('Database, count photos to review (inside Cloudflare)', ms(found.dbCount), 'under 50 ms', found.dbCount > 300);

    step('Reading from photo storage…');
    const st = [];
    for (let i = 0; i < 3; i++) st.push((await get(bust('/api/speed/storage'))).body);
    if (st[0].error) addRow('Photo storage', st[0].error, '', false);
    else {
      found.storage = median(st.map((s) => s.firstByte + s.read));
      addRow('Photo storage, one small photo (inside Cloudflare)', ms(found.storage), 'under 150 ms', found.storage > 500);
      const shown = [];
      for (let i = 0; i < 5; i++) {
        const r = await tryGet(bust(`/media/${encodeURI(st[0].key)}`), 'bytes', 8000);
        shown.push(r.ms);
        if (r.timedOut) break; // one is enough to show it's slow
      }
      found.photo = median(shown);
      addRow('One small photo, start to finish in this browser', ms(found.photo), 'under 400 ms', found.photo > 1000);
    }

    step('Download speed from Cloudflare…');
    const big = await tryGet(bust(BIG_STATIC), 'bytes', DOWNLOAD_MS);
    found.staticMbps = mbps(big.bytes, big.ms);
    addRow('Download speed, Cloudflare only', `${found.staticMbps.toFixed(1)} Mbps`, 'close to your usual speed', found.staticMbps < 10);

    step('Download speed through the site\'s code…');
    const down = await tryGet(bust('/api/speed/down?mb=10'), 'bytes', DOWNLOAD_MS);
    found.workerMbps = mbps(down.bytes, down.ms);
    addRow('Download speed through the site\'s code', `${found.workerMbps.toFixed(1)} Mbps`, 'close to the line above', found.workerMbps < found.staticMbps / 3);

    $('verdict').textContent = verdict(found);
    step('Done.');
  } catch (err) {
    step(`Stopped: ${err.message}`);
  }
  $('copy').hidden = !rows.length;
  $('run').disabled = false;
}

function verdict(f) {
  if (f.edge > 300 || f.staticMbps < 10) {
    const dc = f.at?.colo ? ` (it went to Cloudflare's ${CITIES[f.at.colo] || f.at.colo} data center)` : '';
    return `Reaching Cloudflare itself is slow from here${dc}, before the site's own code is involved. That points at the route between your internet provider and Cloudflare, not the site. If speed.cloudflare.com is fast at the same time, your provider is sending this site's traffic a slower way; tell them, with these results.`;
  }
  if (f.before > 200) return 'The site\'s start-up on each request (sign-in check and settings) is slow. That\'s in the site\'s code; send these results to Claude.';
  if (f.db > 150 || f.dbCount > 300) return 'The database is answering slowly. That\'s inside Cloudflare (the site\'s D1 database), not your connection; send these results to Claude.';
  if (f.storage > 500) return 'Photo storage is answering slowly. That\'s inside Cloudflare (R2), not your connection.';
  if (f.photo > 1000) return 'Each photo takes a long time to arrive even though every part tested alone is fine. Send these results to Claude.';
  if (f.ping > 500) return 'Requests to the site\'s code are slow, but Cloudflare itself is fine. Send these results to Claude.';
  return 'Every part looks normal right now. If the site still feels slow, send these results to Claude with a note of which page.';
}

$('run').addEventListener('click', run);
$('copy').addEventListener('click', async () => {
  const text = [$('where').textContent, ...rows.map((r) => `${r.what.trim()}: ${r.result} (normal ${r.normal})`), $('verdict').textContent].join('\n');
  try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Couldn\'t copy'; }
});
