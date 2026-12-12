// A bar under a video that's always on show: play/pause, the time, and a progress bar you can click or drag
// to jump around the video (the browser's own controls hide themselves, and are fiddly on long videos).
/** "1:05" (or "1:02:05") for a number of seconds, rounded down like a video player's clock. */
export function clock(secs) {
  const s = Number.isFinite(secs) && secs > 0 ? Math.floor(secs) : 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/**
 * Wires the bar `bar` (see review.html: .vid-bar with .vb-play, .vb-now, .vb-seek, .vb-len, .vb-mute,
 * .vb-full) to `video`. Call once; it follows whatever the video plays next. `onSeek` runs when the
 * person moves the bar (Review hides its big Play cover then, so the frame they jumped to shows).
 */
export function videoBar(video, bar, { onSeek = () => {} } = {}) {
  const q = (c) => bar.querySelector(c);
  const play = q('.vb-play'), now = q('.vb-now'), seek = q('.vb-seek'), len = q('.vb-len'), mute = q('.vb-mute'), full = q('.vb-full');
  let dragging = false, frame = 0;

  const paint = (t) => {
    const d = video.duration;
    const pct = Number.isFinite(d) && d > 0 ? Math.min(100, (t / d) * 100) : 0;
    seek.style.setProperty('--done', `${pct}%`);
    now.textContent = clock(t);
  };
  const buffered = () => {
    const d = video.duration, b = video.buffered;
    const end = b?.length && Number.isFinite(d) && d > 0 ? b.end(b.length - 1) / d * 100 : 0;
    seek.style.setProperty('--loaded', `${Math.min(100, end)}%`);
  };
  const sync = () => {
    const d = video.duration;
    const known = Number.isFinite(d) && d > 0;
    seek.max = known ? String(d) : '0';
    seek.disabled = !known;
    len.textContent = known ? clock(Math.round(d)) : '';
    if (!dragging) { seek.value = String(video.currentTime || 0); paint(video.currentTime || 0); }
    buffered();
  };
  const showPlaying = () => {
    const on = !video.paused && !video.ended;
    play.textContent = on ? '❚❚' : '▶';
    play.setAttribute('aria-label', on ? 'Pause' : 'Play');
    cancelAnimationFrame(frame);
    // Move the bar smoothly while playing (timeupdate alone only fires a few times a second).
    const tick = () => { if (!dragging) { seek.value = String(video.currentTime); paint(video.currentTime); } frame = requestAnimationFrame(tick); };
    if (on) frame = requestAnimationFrame(tick);
  };
  const showMuted = () => {
    mute.textContent = video.muted || video.volume === 0 ? '🔇' : '🔊';
    mute.setAttribute('aria-label', video.muted ? 'Turn sound on' : 'Turn sound off');
  };

  play.addEventListener('click', () => { if (video.paused || video.ended) video.play().catch(() => {}); else video.pause(); });
  video.addEventListener('click', () => { if (video.paused || video.ended) video.play().catch(() => {}); else video.pause(); });
  mute.addEventListener('click', () => { video.muted = !video.muted; });
  full.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (video.requestFullscreen) video.requestFullscreen().catch(() => {});
    else video.webkitEnterFullscreen?.(); // iPhone
  });
  if (!video.requestFullscreen && !video.webkitEnterFullscreen) full.hidden = true;

  // Clicking anywhere on the bar jumps there; dragging moves through the video as you go.
  const jump = () => {
    const t = Number(seek.value);
    paint(t);
    if (Number.isFinite(t)) video.currentTime = t;
    onSeek(t);
  };
  seek.addEventListener('pointerdown', () => { dragging = true; });
  seek.addEventListener('input', jump);
  const stop = () => { if (!dragging) return; dragging = false; jump(); };
  seek.addEventListener('change', stop);
  seek.addEventListener('pointerup', stop);
  seek.addEventListener('pointercancel', stop);

  for (const ev of ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'emptied']) video.addEventListener(ev, sync);
  video.addEventListener('progress', buffered);
  for (const ev of ['play', 'pause', 'ended', 'emptied']) video.addEventListener(ev, showPlaying);
  video.addEventListener('volumechange', showMuted);
  sync(); showPlaying(); showMuted();
}
