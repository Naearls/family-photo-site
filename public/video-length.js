// How long a video is, for the "▶ 0:42" badges on Review. The length is read in the browser
// from the start of the file (a small range request to R2), only for tiles on screen, two at a
// time, and remembered for the visit. Nothing is stored and the database is never asked.

/** 42.3 → "0:42", 3725 → "1:02:05". Unknown → "". */
export function formatDuration(secs) {
  if (!Number.isFinite(secs) || secs <= 0) return '';
  const s = Math.max(1, Math.round(secs));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

const known = new Map(); // url -> Promise<number | null>
const queue = [];
let running = 0;

function next() {
  while (running < 2 && queue.length) {
    const { url, resolve } = queue.shift();
    running++;
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true;
    let timer;
    const finish = (secs) => {
      clearTimeout(timer);
      v.onloadedmetadata = v.onerror = null;
      v.removeAttribute('src'); v.load();
      running--; resolve(secs); next();
    };
    v.onloadedmetadata = () => finish(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => finish(null);
    timer = setTimeout(() => finish(null), 20000);
    v.src = url;
  }
}

/** The length of the video at url in seconds, or null when the browser can't tell. */
export function videoLength(url) {
  if (!known.has(url)) known.set(url, new Promise((resolve) => { queue.push({ url, resolve }); next(); }));
  return known.get(url);
}

/** Remembers a length the page already knows (e.g. from the big player). */
export function rememberLength(url, secs) {
  if (Number.isFinite(secs) && secs > 0) known.set(url, Promise.resolve(secs));
}

let seen;
/** Fills el's text with the video's length once el scrolls into view. */
export function showLengthWhenVisible(el, url, { prefix = '▶ ' } = {}) {
  const fill = () => videoLength(url).then((secs) => { const t = formatDuration(secs); if (t) el.textContent = prefix + t; });
  if (!('IntersectionObserver' in window)) { fill(); return; }
  seen ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      e.target._fillLength?.();
    }
  }, { rootMargin: '200px' });
  el._fillLength = fill;
  seen.observe(el);
}
