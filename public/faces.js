// Face recognition helpers shared by the admin and review pages.
// Everything runs in this browser using face-api (bundled under /vendor), so faces never leave the computer.
export const MATCH_THRESHOLD = 0.5; // lower = stricter. 0.5 works well for a small family list.
export const THUMB_MAX = 800;

export let faceapi = null;
const FACE_API = '/vendor/face-api.esm.js'; // a variable, so test tools don't try to bundle it

/** Loads the face models. Resolves to true if face matching is available. */
export async function loadModels() {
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

/** Closest known person for a face descriptor, or null if nobody is close enough. */
export function bestMatch(people, descriptor) {
  if (!faceapi) return null;
  let best = null;
  for (const p of people) {
    if (p.pet) continue; // pets are matched by public/pets.js
    for (const d of p.descriptors) {
      const dist = faceapi.euclideanDistance(descriptor, d);
      if (dist < MATCH_THRESHOLD && (!best || dist < best.dist)) best = { person: p, dist };
    }
  }
  return best;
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

/** Draws face boxes (green with a name when recognized, amber when not) over an image. */
export function drawBoxes(canvas, width, height, faces, labels) {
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
  });
}
