// Face recognition helpers shared by the admin and review pages.
// Everything runs in this browser using face-api (bundled under /vendor), so faces never leave the computer.
import { samplesNear } from './face-years.js';
export { photoYear } from './face-years.js';

export const MATCH_THRESHOLD = 0.5; // lower = stricter. 0.5 works well for a small family list.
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
 * Closest known person for a face descriptor, or null if nobody is close enough. `year` is when the photo
 * was taken (photoYear): each person's faces from around then are used when there are enough of them.
 */
export function bestMatch(people, descriptor, year = null) {
  if (!faceapi) return null;
  let best = null;
  for (const p of people) {
    if (p.pet) continue; // pets are matched by public/pets.js
    for (const d of samplesNear(p, year)) {
      const dist = faceapi.euclideanDistance(descriptor, d);
      if (dist < MATCH_THRESHOLD && (!best || dist < best.dist)) best = { person: p, dist };
    }
  }
  return best;
}

/**
 * Who each face in one photo is, with each person on at most one face. `descriptors` are the photo's faces;
 * `taken` lists people already marked on a face of this photo, and `skip[i]` is true for faces already
 * marked (both are left as they are). The closest face-and-person pair wins first, so when two faces both
 * look most like the same person, the closer one gets them and the other gets its next-best match (or nobody).
 * Returns one { person, dist } or null per face.
 */
export function matchFaces(people, descriptors, year = null, { taken = [], skip = [] } = {}) {
  const out = descriptors.map(() => null);
  if (!faceapi) return out;
  const pairs = [];
  descriptors.forEach((descriptor, i) => {
    if (skip[i] || !descriptor?.length) return;
    for (const p of people) {
      if (p.pet || taken.includes(p.id)) continue; // pets are matched by public/pets.js
      let dist = Infinity;
      for (const d of samplesNear(p, year)) dist = Math.min(dist, faceapi.euclideanDistance(descriptor, d));
      if (dist < MATCH_THRESHOLD) pairs.push({ i, person: p, dist });
    }
  });
  return assignPairs(pairs, out, (a, b) => a.dist - b.dist);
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
