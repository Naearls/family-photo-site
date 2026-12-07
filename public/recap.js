// Recaps page: lists the movies (every three months and every year) and plays one on a canvas.
// Photos get a slow zoom, videos play a couple of seconds from the middle, with a title at the
// start and the end. "Save as a video file" plays it once more while recording the canvas.
import { $, api, asDate, full, isVideo, setupPage, thumb } from './common.js';

const W = 1280, H = 720;
const TITLE_SECS = 3, END_SECS = 3, PHOTO_SECS = 1.9, VIDEO_SECS = 2.2, FADE = 0.45;
const LOOKAHEAD = 4; // clips loaded ahead of the one playing
const SHORT_DAY = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });

/** Builds the movie's timeline: [{ kind: 'title'|'photo'|'video'|'end', start, secs, clip? }]. */
export function buildTimeline(clips, title) {
  const out = [];
  let t = 0;
  const add = (seg) => { out.push({ ...seg, start: t }); t += seg.secs; };
  add({ kind: 'title', secs: TITLE_SECS, text: title });
  for (const c of clips) add({ kind: isVideo(c) ? 'video' : 'photo', secs: isVideo(c) ? VIDEO_SECS : PHOTO_SECS, clip: c });
  add({ kind: 'end', secs: END_SECS, text: `${clips.length} moments` });
  return { segments: out, total: t };
}

/** Which segment is on screen at time t, and how far into it. */
export function segmentAt(segments, t) {
  let i = segments.findIndex((s) => t < s.start + s.secs);
  if (i < 0) i = segments.length - 1;
  return { i, local: t - segments[i].start };
}

/** Where a video clip starts: from the middle, so it skips the fumbling at the start. */
export const clipStart = (duration, secs = VIDEO_SECS) => (Number.isFinite(duration) && duration > secs ? Math.max(0, duration / 2 - secs / 2) : 0);

// ---- Loading what each clip needs ----
const media = new Map(); // segment index -> Promise<{ img } | { video } | { failed }>

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve({ img }));
    img.onerror = () => resolve({ failed: true });
    img.src = src;
  });
}

function loadVideo(clip) {
  return new Promise((resolve) => {
    const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', src: full(clip) });
    v.setAttribute('playsinline', '');
    const fail = () => resolve({ failed: true });
    const timer = setTimeout(fail, 15000);
    v.addEventListener('error', () => { clearTimeout(timer); fail(); }, { once: true });
    v.addEventListener('loadedmetadata', () => {
      v.currentTime = clipStart(v.duration);
      v.addEventListener('seeked', () => { clearTimeout(timer); resolve({ video: v }); }, { once: true });
    }, { once: true });
  });
}

function ensureLoaded(movie, i) {
  const seg = movie.segments[i];
  if (!seg?.clip || media.has(i)) return media.get(i);
  const p = seg.kind === 'video' ? loadVideo(seg.clip) : loadImage(full(seg.clip)).then((r) => (r.failed && seg.clip.thumb_key ? loadImage(thumb(seg.clip)) : r));
  media.set(i, p);
  p.then((r) => { media.set(i, Promise.resolve(r)); movie.ready.set(i, r); });
  return p;
}

function forget(movie, below) {
  for (const i of [...movie.ready.keys()]) {
    if (i >= below) continue;
    const r = movie.ready.get(i);
    if (r.video) { r.video.pause(); r.video.removeAttribute('src'); r.video.load(); }
    movie.ready.delete(i); media.delete(i);
  }
}

// ---- Drawing ----
function cover(w, h) { const s = Math.max(W / w, H / h); return { w: w * s, h: h * s }; }
function contain(w, h) { const s = Math.min(W / w, H / h); return { w: w * s, h: h * s }; }

function drawPicture(ctx, src, w, h, progress, seed) {
  // Blurred, darkened fill behind, the whole picture on top with a slow zoom.
  const c = cover(w, h);
  ctx.save();
  if ('filter' in ctx) ctx.filter = 'blur(24px) brightness(0.5)';
  else ctx.globalAlpha = 0.35;
  ctx.drawImage(src, (W - c.w * 1.1) / 2, (H - c.h * 1.1) / 2, c.w * 1.1, c.h * 1.1);
  ctx.restore();
  const k = contain(w, h);
  // Landscape photos fill the frame (a little is cropped); portrait ones are shown whole.
  const fill = w / h > 1.2 ? Math.min(1.25, Math.max(W / k.w, H / k.h)) : 1;
  const zoom = fill * (1 + 0.07 * progress);
  const dx = (seed % 2 ? 1 : -1) * 18 * progress;
  ctx.drawImage(src, (W - k.w * zoom) / 2 + dx, (H - k.h * zoom) / 2, k.w * zoom, k.h * zoom);
}

function drawLabel(ctx, clip) {
  const when = SHORT_DAY.format(asDate(clip.taken_at));
  const line = [when, clip.names].filter(Boolean).join('  ·  ');
  ctx.save();
  const g = ctx.createLinearGradient(0, H - 110, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.6)');
  ctx.fillStyle = g; ctx.fillRect(0, H - 110, W, 110);
  ctx.fillStyle = '#fff'; ctx.font = '600 30px system-ui, -apple-system, sans-serif';
  ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 6;
  ctx.fillText(line, 40, H - 36, W - 80);
  ctx.restore();
}

function drawCard(ctx, text, sub) {
  ctx.fillStyle = '#1c1916'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.fillStyle = '#f2ebe4'; ctx.textAlign = 'center';
  ctx.font = '700 64px system-ui, -apple-system, sans-serif';
  ctx.fillText(text, W / 2, H / 2, W - 120);
  ctx.fillStyle = '#e38461'; ctx.font = '500 32px system-ui, -apple-system, sans-serif';
  ctx.fillText(sub, W / 2, H / 2 + 60, W - 120);
  ctx.restore();
}

function drawSegment(ctx, movie, i, local) {
  const seg = movie.segments[i];
  if (seg.kind === 'title') return drawCard(ctx, seg.text, movie.siteName);
  if (seg.kind === 'end') return drawCard(ctx, movie.siteName, seg.text);
  const r = movie.ready.get(i);
  if (!r || r.failed) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); return; }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  if (r.img) drawPicture(ctx, r.img, r.img.naturalWidth, r.img.naturalHeight, local / seg.secs, i);
  else drawPicture(ctx, r.video, r.video.videoWidth || W, r.video.videoHeight || H, local / seg.secs * 0.3, i);
  drawLabel(ctx, seg.clip);
}

// ---- Playing ----
const movie = { segments: [], total: 0, t: 0, playing: false, last: 0, ready: new Map(), siteName: '', raf: 0, onEnd: null, skipFailed: true };

function ready(i) {
  const seg = movie.segments[i];
  return !seg?.clip || movie.ready.has(i);
}

function frame(now) {
  const ctx = $('rc-canvas').getContext('2d');
  const dt = movie.last ? Math.min(0.1, (now - movie.last) / 1000) : 0;
  movie.last = now;
  let { i, local } = segmentAt(movie.segments, movie.t);
  for (let k = i; k <= i + LOOKAHEAD && k < movie.segments.length; k++) ensureLoaded(movie, k);
  // Clips that couldn't load are skipped.
  while (movie.ready.get(i)?.failed && i < movie.segments.length - 1) { movie.t = movie.segments[i + 1].start; ({ i, local } = segmentAt(movie.segments, movie.t)); }
  const waiting = !ready(i) || (local > movie.segments[i].secs - FADE && !ready(i + 1));
  $('rc-wait').hidden = !waiting || !movie.playing;
  if (movie.playing && !waiting) movie.t = Math.min(movie.total, movie.t + dt);
  ({ i, local } = segmentAt(movie.segments, movie.t));

  // Videos play only while they are on screen.
  for (const [k, r] of movie.ready) {
    if (!r.video) continue;
    const on = movie.playing && !waiting && (k === i || (k === i + 1 && local > movie.segments[i].secs - FADE));
    if (on && r.video.paused) r.video.play().catch(() => {});
    if (!on && !r.video.paused) r.video.pause();
  }

  drawSegment(ctx, movie, i, local);
  const seg = movie.segments[i];
  if (local > seg.secs - FADE && i + 1 < movie.segments.length && ready(i + 1)) {
    ctx.save();
    ctx.globalAlpha = (local - (seg.secs - FADE)) / FADE;
    drawSegment(ctx, movie, i + 1, 0);
    ctx.restore();
  }
  forget(movie, i - 1);

  if (movie.t >= movie.total && movie.playing) {
    setPlaying(false);
    movie.onEnd?.();
    return;
  }
  movie.raf = requestAnimationFrame(frame);
}

function setPlaying(on) {
  movie.playing = on;
  movie.last = 0;
  $('rc-play').textContent = on ? '❚❚ Pause' : '▶ Play';
  $('rc-big-play').hidden = on;
  cancelAnimationFrame(movie.raf);
  movie.raf = requestAnimationFrame(frame);
}

function restart() {
  forget(movie, Infinity);
  movie.t = 0;
}

// ---- Saving as a file ----
export function pickVideoMime(isSupported = (t) => window.MediaRecorder?.isTypeSupported?.(t)) {
  for (const t of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) if (isSupported(t)) return t;
  return '';
}

async function saveVideo() {
  const canvas = $('rc-canvas');
  const mime = pickVideoMime();
  if (!canvas.captureStream || !mime) { $('rc-status').textContent = 'This browser can’t save the movie as a file. Try Chrome or Safari on a computer.'; return; }
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    const blob = new Blob(chunks, { type: mime.split(';')[0] });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${movie.siteName.replace(/[^\w ]+/g, '').trim() || 'Family'} recap ${movie.period}.${mime.startsWith('video/mp4') ? 'mp4' : 'webm'}` });
    document.body.append(a); a.click(); a.remove();
    $('rc-status').textContent = 'Saved. Look in your Downloads.';
    $('rc-save').disabled = false;
  };
  $('rc-save').disabled = true;
  $('rc-status').textContent = `Saving: the movie plays once while it records (about ${Math.round(movie.total)} seconds). Keep this page open and on screen.`;
  restart();
  movie.onEnd = () => { movie.onEnd = null; setTimeout(() => rec.stop(), 300); };
  rec.start(1000);
  setPlaying(true);
}

// ---- Pages ----
async function showList() {
  const { periods } = await api('/api/recap');
  $('none').hidden = periods.length > 0;
  $('periods').replaceChildren(...periods.map((p) => {
    const a = Object.assign(document.createElement('a'), { className: `rc-item${p.kind === 'year' ? ' rc-year' : ''}`, href: `/recaps?period=${p.period}` });
    a.append(Object.assign(document.createElement('span'), { className: 'rc-play', textContent: '▶' }),
      Object.assign(document.createElement('strong'), { textContent: p.title }),
      Object.assign(document.createElement('span'), { className: 'muted small-text', textContent: `${p.count} photos and videos` }));
    return a;
  }));
}

async function showMovie(period) {
  $('list-view').hidden = true;
  $('movie-view').hidden = false;
  document.querySelector('.views a[href="/recaps"]')?.setAttribute('aria-current', 'page');
  const data = await api(`/api/recap?period=${encodeURIComponent(period)}`);
  $('rc-title').textContent = data.title;
  $('rc-sub').textContent = `${data.clips.length} moments picked from ${data.total} photos and videos · about ${Math.round(buildTimeline(data.clips, '').total)} seconds`;
  const tl = buildTimeline(data.clips, data.title);
  Object.assign(movie, tl, { period });
  restart();
  setPlaying(false);
  const toggle = () => {
    if (movie.playing) { setPlaying(false); return; }
    if (movie.t >= movie.total) restart();
    setPlaying(true);
  };
  $('rc-play').addEventListener('click', toggle);
  $('rc-big-play').addEventListener('click', toggle);
  $('rc-canvas').addEventListener('click', toggle);
  $('rc-restart').addEventListener('click', () => { restart(); setPlaying(true); });
  $('rc-full').addEventListener('click', () => { const el = $('stage'); (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el); });
  $('rc-save').addEventListener('click', saveVideo);
}

async function init() {
  const me = await setupPage();
  movie.siteName = me.siteName;
  const period = new URLSearchParams(location.search).get('period');
  if (period) await showMovie(period); else await showList();
}

if (typeof document !== 'undefined' && $('rc-canvas')) init();
