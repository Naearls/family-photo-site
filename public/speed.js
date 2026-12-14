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
const mbps = (bytes, t) => (bytes * 8) / (t / 1000) / 1e6;

async function get(url, as = 'json') {
  const t = performance.now();
  const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const body = as === 'json' ? await res.json() : await res.arrayBuffer();
  return { body, ms: performance.now() - t, bytes: as === 'json' ? 0 : body.byteLength };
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
    for (let i = 0; i < 5; i++) edge.push((await get(bust('/favicon.svg'), 'bytes')).ms);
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
      for (let i = 0; i < 5; i++) shown.push((await get(bust(`/media/${encodeURI(st[0].key)}`), 'bytes')).ms);
      found.photo = median(shown);
      addRow('One small photo, start to finish in this browser', ms(found.photo), 'under 400 ms', found.photo > 1000);
    }

    step('Download speed from Cloudflare…');
    const big = await get(bust(BIG_STATIC), 'bytes');
    found.staticMbps = mbps(big.bytes, big.ms);
    addRow('Download speed, Cloudflare only', `${found.staticMbps.toFixed(1)} Mbps`, 'close to your usual speed', found.staticMbps < 10);

    step('Download speed through the site\'s code…');
    const down = await get(bust('/api/speed/down?mb=10'), 'bytes');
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
    return 'Reaching Cloudflare itself is slow from here, before the site\'s own code is involved. That points at the connection between this computer and Cloudflare (internet provider, Wi-Fi or Cloudflare), not the site.';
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
