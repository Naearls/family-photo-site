// Makes quiet videos loud enough to hear. A phone held far from whoever is talking records
// them faintly, and a video can't be turned up past 100%, so the sound is run through the browser's own audio
// tools on its way to the speakers: listen to how loud it is, turn quiet sound up, and hold back sudden loud
// parts so they don't crackle. Videos that are loud enough already are left as they are. Nothing is changed in
// the stored file, and downloads are the original.
//
// Once a video's sound goes through an AudioContext it can't be taken back out, and a context the browser
// hasn't allowed to start plays nothing at all. So a video is only connected once the context is really
// running (that takes a tap somewhere on the page); until then it plays the ordinary way.

/** Loudness (RMS, 1 = as loud as a file can be) quiet videos are brought up to: about -17 dB, like most online video. */
export const TARGET = 0.14;
/** The most a video is turned up: 16 times (24 dB). More would mostly bring up hiss. */
export const MAX_GAIN = 16;
/** Quieter than this (about -66 dB) is a silent moment: it says nothing about how loud the talking is. */
export const SILENCE = 0.0005;
const EVERY_MS = 100;
const KEY = 'louderVideos'; // 'off' when someone turned it off on this device

/** Average loudness of some sound samples. */
export function rms(samples) {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/**
 * How loud the video has been over the last few seconds, after hearing `now`. One bang or shout mustn't turn
 * the talking after it back down (the limiter catches those), so a rise counts only a bit more than a fall.
 */
export function nextLevel(level, now) {
  if (!(now >= SILENCE)) return level;
  if (level === null) return now;
  return level + (now - level) * (now > level ? 0.06 : 0.03);
}

/** How many times louder to play a video that has lately been at `level`. Never quieter than it was. */
export function gainFor(level) {
  return level === null ? 1 : Math.min(MAX_GAIN, Math.max(1, TARGET / level));
}

let ctx = null;
let onTap = null; // gets the newest player ready (a page shows one video at a time)
const wired = new WeakMap(); // video -> { start, stop } once its sound goes through the context

const context = () => {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!ctx && Ctx) { try { ctx = new Ctx(); } catch { /* no audio device */ } }
  return ctx;
};

// iPhones treat this kind of sound like a game's and mute it with the ring/silent switch, unless told it's a
// video playing. Only while a video plays: 'playback' would stop the microphone working for voice stories.
const session = () => globalThis.navigator?.audioSession;
const setSession = (type) => { try { if (session()) session().type = type; } catch { /* leave it */ } };
const isApplePhone = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// Browsers only let sound tools start from a tap, and a press on the video's own Play button doesn't always
// count, so any tap on the page gets them ready.
function watchTaps(fn) {
  if (!onTap) for (const ev of ['pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(ev, () => onTap(), { capture: true, passive: true });
  onTap = fn;
}

function wire(video) {
  const source = ctx.createMediaElementSource(video);
  const meter = ctx.createAnalyser();
  const gain = ctx.createGain();
  const limit = ctx.createDynamicsCompressor();
  meter.fftSize = 8192; // about the last sixth of a second
  limit.threshold.value = -3; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.2;
  source.connect(meter);
  source.connect(gain).connect(limit).connect(ctx.destination);

  const samples = new Float32Array(meter.fftSize);
  let level = null, timer = 0, skip = 0;
  const set = (g, secs) => gain.gain.setTargetAtTime(g, ctx.currentTime, secs);
  const listen = () => {
    if (video.muted || !video.volume || skip-- > 0) return;
    meter.getFloatTimeDomainData(samples);
    // The volume slider works before this point; undo it, or turning a video down would turn it back up.
    level = nextLevel(level, rms(samples) / video.volume);
    set(gainFor(level), 0.15);
  };
  video.addEventListener('volumechange', () => { skip = 3; }); // what was just heard is partly at the old volume
  const w = {
    start() { clearInterval(timer); if (!video.paused) timer = setInterval(listen, EVERY_MS); },
    pause() { clearInterval(timer); },
    off() { clearInterval(timer); set(1, 0.05); },
    reset() { level = null; set(1, 0.01); }, // the same player showing another video
  };
  wired.set(video, w);
  return w;
}

/**
 * Turns quiet sound up in `video`, whatever it plays, and wires `button` to switch that off and on (remembered
 * on this device). Call once per video element.
 */
export function louder(video, button) {
  if (!(globalThis.AudioContext || globalThis.webkitAudioContext)) { button.hidden = true; return; }
  let choice = null;
  try { choice = localStorage.getItem(KEY); } catch { /* private browsing */ }
  // An older iPhone can't be told this is a video, so with the ringer off it would go silent: only when asked.
  let want = choice !== 'off' && !(isApplePhone() && !session());

  const paint = () => {
    button.textContent = want ? '🔊 Louder: on' : '🔊 Louder: off';
    button.setAttribute('aria-pressed', String(want));
    button.title = want ? 'Quiet sound is being turned up. Tap for the sound as recorded.' : 'Tap to turn quiet sound up';
  };
  const begin = async () => {
    // A video already connected needs the context running to be heard at all, wanted louder or not.
    if (!want && !wired.has(video)) return;
    const c = context();
    if (!c) return;
    if (c.state !== 'running') await Promise.race([c.resume().catch(() => {}), new Promise((r) => { setTimeout(r, 1000); })]);
    if (c.state !== 'running' || video.paused) return;
    setSession('playback');
    let w = wired.get(video);
    if (!w && want) { try { w = wire(video); } catch { return; } }
    if (w && want) w.start();
  };
  const rest = () => { wired.get(video)?.pause(); if (wired.has(video)) setSession('auto'); };

  watchTaps(() => {
    if (!want && !wired.has(video)) return;
    const c = context();
    if (c && c.state !== 'running') c.resume().then(() => { if (!video.paused) begin(); }).catch(() => {});
  });
  video.addEventListener('play', begin);
  for (const ev of ['pause', 'ended', 'emptied']) video.addEventListener(ev, rest);
  video.addEventListener('emptied', () => wired.get(video)?.reset());
  button.addEventListener('click', () => {
    want = !want;
    try { localStorage.setItem(KEY, want ? 'on' : 'off'); } catch { /* just for now, then */ }
    if (want) { if (!video.paused) begin(); } else wired.get(video)?.off();
    paint();
  });
  paint();
  button.hidden = false;
  if (!video.paused) begin();
}
