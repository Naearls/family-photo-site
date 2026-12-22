// Face recognition helpers shared by the admin and review pages.
// Everything runs in this browser using face-api (bundled under /vendor), so faces never leave the computer.
import { samplesNear } from './face-years.js';
import { whenCalm } from './calm.js';
export { photoYear } from './face-years.js';

// How sure the site must be before it puts a name on a face. A wrong name that gets approved teaches the site
// the wrong face, so a face it isn't sure about is left for a person to name: a blank is better than a wrong name.
// - A face is compared with each person's AGREE closest samples (from around the photo's year), averaged, so one
//   odd sample (blurry, a look-alike cousin) can't name a face on its own, and people with many samples don't
//   win just because they have more chances of one being close.
// - That average must be under MATCH_THRESHOLD (lower = stricter).
// - The next most likely person must be at least TIE_MARGIN further away, whether or not they'd pass the
//   threshold themselves: children's faces (cousins, siblings) are often within a few hundredths of each other.
// - Nobody is in a photo twice. Once some faces have names, the faces still blank are looked at again without
//   those people (ruleOut): a face about as close to two brothers is the second one when the first is already
//   named on another face. Tested on 1,555 confirmed faces: 31 more named rightly, none wrongly.
// The People page shows how these rules do on the family's own saved faces (faceRuleCheck).
export const MATCH_THRESHOLD = 0.45;
export const TIE_MARGIN = 0.06;
export const AGREE = 2;
// Until 2026-12-14 the rule was: the single closest sample under 0.5, and a 0.03 margin over anyone else under 0.5.
export const OLD_RULE = { threshold: 0.5, margin: 0.03, agree: 1, marginAll: false };
export const RULE = { threshold: MATCH_THRESHOLD, margin: TIE_MARGIN, agree: AGREE, marginAll: true, ruleOut: true };
export const THUMB_MAX = 800;

export let faceapi = null;
const FACE_API = '/vendor/face-api.esm.js'; // a variable, so test tools don't try to bundle it

let modelsLoading = null;

/** Loads the face models (once per page). Resolves to true if face matching is available. */
export function loadModels() {
  modelsLoading ||= loadModelsOnce();
  return modelsLoading;
}

async function loadModelsOnce() {
  try {
    faceapi = await import(/* @vite-ignore */ FACE_API);
    await faceapi.tf.ready();
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri('/vendor/models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('/vendor/models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('/vendor/models'),
    ]);
    return true;
  } catch (err) {
    console.error(err);
    faceapi = null;
    return false;
  }
}

export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This browser can’t open this photo type.'));
    img.src = url;
  });
}

/** Faces in an image as plain { box: {x, y, width, height}, descriptor: number[] } objects. */
export async function detect(img, { minConfidence = 0.5 } = {}) {
  if (!faceapi) return [];
  const found = await faceapi.detectAllFaces(img, new faceapi.SsdMobilenetv1Options({ minConfidence }))
    .withFaceLandmarks().withFaceDescriptors();
  return found.map((f) => {
    const { x, y, width, height } = f.detection.box;
    return { box: { x, y, width, height }, descriptor: Array.from(f.descriptor) };
  });
}

/**
 * A face inside a box someone drew by hand, as { box, descriptor, found }. The area around the box is
 * enlarged and searched again with a very loose detector, so a small or turned face the first look missed
 * usually gets found (found: true, with the face's own box). If it still isn't, the drawn box itself is
 * described (found: false): less exact, but it lets someone teach the site a face it can't find.
 * Resolves to null if face recognition isn't loaded.
 */
export async function describeBox(img, box) {
  if (!faceapi) return null;
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const pad = Math.max(box.width, box.height) * 0.4;
  const sx = Math.max(0, box.x - pad), sy = Math.max(0, box.y - pad);
  const sw = Math.min(w, box.x + box.width + pad) - sx, sh = Math.min(h, box.y + box.height + pad) - sy;
  const scale = Math.min(4, 512 / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  const found = await faceapi.detectAllFaces(c, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.1 }))
    .withFaceLandmarks().withFaceDescriptors();
  // The face nearest the middle of the drawn box, as long as its middle is inside the box.
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  let best = null, bestDist = Infinity;
  for (const f of found) {
    const b = f.detection.box;
    const fb = { x: sx + b.x / scale, y: sy + b.y / scale, width: b.width / scale, height: b.height / scale };
    const cx = fb.x + fb.width / 2, cy = fb.y + fb.height / 2;
    if (cx < box.x || cx > box.x + box.width || cy < box.y || cy > box.y + box.height) continue;
    const d = Math.hypot(cx - mid.x, cy - mid.y);
    if (d < bestDist) { best = { box: fb, descriptor: Array.from(f.descriptor), found: true }; bestDist = d; }
  }
  if (best) return best;
  // Nothing found: describe the drawn box as it is (squared up, the way the face model expects a face).
  const side = Math.max(box.width, box.height);
  const fc = document.createElement('canvas');
  fc.width = fc.height = 150;
  fc.getContext('2d').drawImage(img, box.x + box.width / 2 - side / 2, box.y + box.height / 2 - side / 2, side, side, 0, 0, 150, 150);
  const d = await faceapi.computeFaceDescriptor(fc);
  return { box: { ...box }, descriptor: Array.from(Array.isArray(d) ? d[0] : d), found: false };
}

/**
 * Closest known person for a face descriptor, or null if nobody is close enough. `year` is when the photo
 * was taken (photoYear): each person's faces from around then are used when there are enough of them.
 */
export function bestMatch(people, descriptor, year = null) {
  return matchFaces(people, [descriptor], year)[0];
}

/**
 * How far a face is from a person: the average of their `agree` closest samples from around the photo's year
 * (all of them when they have fewer).
 */
function distanceTo(person, descriptor, year, agree = AGREE) {
  const near = samplesNear(person, year);
  if (!near.length) return Infinity;
  if (agree <= 1) {
    let dist = Infinity;
    for (const d of near) dist = Math.min(dist, euclid(descriptor, d));
    return dist;
  }
  const dists = near.map((d) => euclid(descriptor, d)).sort((a, b) => a - b).slice(0, agree);
  return dists.reduce((a, b) => a + b, 0) / dists.length;
}

function euclid(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

/**
 * Who each face in one photo is, with each person on at most one face. `descriptors` are the photo's faces;
 * `taken` lists people already marked on a face of this photo, and `skip[i]` is true for faces already
 * marked (both are left as they are). The closest face-and-person pair wins first, so when two faces both
 * look most like the same person, the closer one gets them and the other is left blank.
 * A face nearly as close to two people (TIE_MARGIN) gets nobody, unless one of them is already on another
 * face here (rule.ruleOut). Returns one { person, dist } or null per face.
 * `rule` is for comparing rules (faceRuleCheck); pages use the default.
 */
export function matchFaces(people, descriptors, year = null, { taken = [], skip = [], rule = RULE } = {}) {
  const out = descriptors.map(() => null);
  const pairs = [];
  const compared = []; // per face: everyone, closest first
  descriptors.forEach((descriptor, i) => {
    if (skip[i] || !descriptor?.length) return;
    const all = [];
    for (const p of people) {
      if (p.pet) continue; // pets are matched by public/pets.js
      all.push({ i, person: p, dist: distanceTo(p, descriptor, year, rule.agree), taken: taken.includes(p.id) });
    }
    all.sort((a, b) => a.dist - b.dist);
    compared[i] = all;
    const near = all.filter((m) => !m.taken && m.dist < rule.threshold);
    // Too close to call: the runner-up is anyone else (new rule), or only someone also under the threshold (old).
    const rivals = rule.marginAll ? all.filter((m) => m.person !== near[0]?.person) : near.slice(1);
    if (near.length && rivals.length && rivals[0].dist - near[0].dist < rule.margin) return;
    // New rule: only the face's own best guess. If a closer face in the photo gets that person, this face only
    // gets someone else by passing the same test again without them (below).
    pairs.push(...(rule.marginAll ? near.slice(0, 1) : near).map(({ taken: _, ...m }) => m));
  });
  assignPairs(pairs, out, (a, b) => a.dist - b.dist);
  if (!rule.ruleOut) return out;
  // Second look at the blank faces, leaving out everyone already on another face: same threshold, same lead.
  const named = new Set([...taken, ...out.filter(Boolean).map((m) => m.person.id)]);
  if (!named.size) return out;
  const second = [];
  compared.forEach((all, i) => {
    if (out[i]) return;
    const [best, next] = all.filter((m) => !named.has(m.person.id));
    if (!best || best.dist >= rule.threshold || (next && next.dist - best.dist < rule.margin)) return;
    second.push({ i, person: best.person, dist: best.dist });
  });
  return assignPairs(second, out, (a, b) => a.dist - b.dist);
}

/**
 * How a matching rule does on the family's own saved faces: each saved face is hidden from its owner in turn
 * and matched against everyone's other saved faces, as if it were a new photo. Returns how many it named
 * rightly, wrongly, and left blank. (Faces of people who aren't on the list can't be checked this way.)
 */
export function faceRuleCheck(people, rule = RULE) {
  const humans = people.filter((p) => !p.pet && p.descriptors?.length);
  const out = { right: 0, wrong: 0, blank: 0 };
  for (const p of humans) {
    p.descriptors.forEach((descriptor, i) => {
      const year = p.sample_years?.[i] ?? null;
      const without = { ...p, descriptors: p.descriptors.filter((_, j) => j !== i), sample_years: (p.sample_years || []).filter((_, j) => j !== i) };
      const m = matchFaces(humans.map((x) => (x === p ? without : x)), [descriptor], year, { rule })[0];
      out[!m ? 'blank' : m.person.id === p.id ? 'right' : 'wrong']++;
    });
  }
  return out;
}

/** Hands out face-and-person pairs best first, skipping faces and people already handed out. */
function assignPairs(pairs, out, better) {
  const used = new Set();
  for (const { i, person, ...rest } of pairs.sort(better)) {
    if (out[i] || used.has(person.id)) continue;
    out[i] = { person, ...rest };
    used.add(person.id);
  }
  return out;
}

/** A small JPEG of an image or video frame, for the timeline. */
export function makeThumb(source, width, height) {
  const scale = Math.min(1, THUMB_MAX / Math.max(width, height));
  const c = document.createElement('canvas');
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
}

/** Loads a video and returns a thumbnail of a frame near the start. */
export async function videoThumb(url) {
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error('This browser can’t play this video type.'));
      video.src = url;
    });
    video.currentTime = Math.min(1, (video.duration || 2) / 2);
    await new Promise((r) => { video.onseeked = r; });
    return await makeThumb(video, video.videoWidth, video.videoHeight);
  } finally {
    video.removeAttribute('src'); video.load();
  }
}

// ---- Who is in a video ---------------------------------------------------------------
// Videos get no face boxes: about ten frames, spread evenly through the video, are looked at, and the
// people recognized are ticked in the "Who is in this photo?" list. Nothing from a video teaches the site
// anyone's face.
export const VIDEO_FACE_FRAMES = 10;
const VIDEO_FACE_MAX = 1280;    // frames are looked at no bigger than this (long side)
const VIDEO_FACE_MIN = 48;      // faces smaller than this (in pixels) are too blurry to guess from
const VIDEO_SURE = 0.38;        // a face this close to someone counts even if they're in only one frame

// Frames are blurrier than photos and ruling people out was only tested on photos, so videos don't use it.
const VIDEO_RULE = { ...RULE, ruleOut: false };

/** When to look at a video `duration` seconds long: `n` evenly spaced times (fewer for very short clips). */
export function videoFaceTimes(duration, n = VIDEO_FACE_FRAMES) {
  if (!(duration > 0) || !Number.isFinite(duration)) return [0];
  const count = Math.max(1, Math.min(n, Math.ceil(duration)));
  return Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) * duration / count) * 100) / 100);
}

/**
 * Who is in a video, from the faces found in its frames (`frames` is one list of { box, descriptor } per
 * frame). Each frame is matched like a photo (one face per person, close calls left unnamed). Someone counts
 * when they're recognized in two or more frames, or once very clearly, so one odd frame doesn't tick a
 * cousin. Returns [{ person, frames, dist }], most frames first.
 */
export function peopleInFrames(people, frames, year = null) {
  const seen = new Map();
  for (const faces of frames) {
    const usable = faces.filter((f) => f.box.width >= VIDEO_FACE_MIN && f.box.height >= VIDEO_FACE_MIN);
    for (const m of matchFaces(people, usable.map((f) => f.descriptor), year, { rule: VIDEO_RULE })) {
      if (!m) continue;
      const s = seen.get(m.person.id) || { person: m.person, frames: 0, dist: Infinity };
      s.frames++;
      s.dist = Math.min(s.dist, m.dist);
      seen.set(m.person.id, s);
    }
  }
  return [...seen.values()].filter((s) => s.frames >= 2 || s.dist <= VIDEO_SURE)
    .sort((a, b) => b.frames - a.frames || a.dist - b.dist);
}

/** Finds the faces in about ten frames of a video. Resolves to one list of faces per frame looked at. */
export async function videoFrameFaces(url, n = VIDEO_FACE_FRAMES) {
  if (!faceapi) return [];
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  const frames = [];
  const c = document.createElement('canvas');
  try {
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error('This browser can’t play this video type.'));
      video.src = url;
    });
    const scale = Math.min(1, VIDEO_FACE_MAX / Math.max(video.videoWidth, video.videoHeight, 1));
    c.width = Math.round(video.videoWidth * scale); c.height = Math.round(video.videoHeight * scale);
    for (const t of videoFaceTimes(video.duration, n)) {
      video.currentTime = t;
      await new Promise((r) => { video.onseeked = r; setTimeout(r, 8000); });
      await new Promise((r) => { video.requestVideoFrameCallback?.(r); setTimeout(r, 500); }); // the new frame is drawn
      await whenCalm(); // between frames, wait until the person isn't clicking or typing (calm.js)
      c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
      frames.push(await detect(c));
    }
  } finally {
    c.width = 0; c.height = 0;
    video.removeAttribute('src'); video.load();
  }
  return frames;
}

/** A green circle with a white ✓ centred on the box's top-right corner (kept inside the photo). */
function drawCheck(ctx, b, lw, width) {
  const r = lw * 4.5;
  const cx = Math.min(b.x + b.width, width - r), cy = Math.max(b.y, r);
  ctx.save();
  ctx.fillStyle = '#2f9e6b';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = lw * 0.9; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy); ctx.lineTo(cx - r * 0.1, cy + r * 0.38); ctx.lineTo(cx + r * 0.5, cy - r * 0.35); ctx.stroke();
  ctx.restore();
}

/**
 * Draws face boxes (green with a name when recognized, amber when not) over an image. Faces whose
 * `marked[i]` is true (someone already said who it is) get a ✓ in the box's top-right corner.
 */
export function drawBoxes(canvas, width, height, faces, labels, marked = []) {
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  const lw = Math.max(3, width / 250);
  ctx.lineWidth = lw; ctx.font = `${lw * 6}px system-ui, sans-serif`;
  faces.forEach((f, i) => {
    const b = f.box;
    ctx.strokeStyle = labels[i] ? '#2f9e6b' : '#e0a030';
    ctx.strokeRect(b.x, b.y, b.width, b.height);
    if (labels[i]) {
      const y = Math.min(b.y + b.height, height - lw * 8); // inside the box when it reaches the bottom edge
      ctx.fillStyle = '#2f9e6b';
      ctx.fillRect(b.x, y, ctx.measureText(labels[i]).width + lw * 3, lw * 8);
      ctx.fillStyle = '#fff';
      ctx.fillText(labels[i], b.x + lw * 1.5, y + lw * 6);
    }
    if (marked[i]) drawCheck(ctx, b, lw, width);
  });
}
