// Copies the face recognition library and models into public/vendor so the site
// never depends on an outside CDN. Runs automatically before `wrangler dev`/`deploy`.
import { cpSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { schemaModule } from './demo-schema.mjs';

const pkg = 'node_modules/@vladmandic/face-api';
mkdirSync('public/vendor/models', { recursive: true });
cpSync(`${pkg}/dist/face-api.esm.js`, 'public/vendor/face-api.esm.js');
for (const m of ['ssd_mobilenetv1_model', 'face_landmark_68_model', 'face_recognition_model']) {
  cpSync(`${pkg}/model/${m}-weights_manifest.json`, `public/vendor/models/${m}-weights_manifest.json`);
  cpSync(`${pkg}/model/${m}.bin`, `public/vendor/models/${m}.bin`);
}
console.log('Face recognition files copied to public/vendor');

// Map library (Leaflet) and its "bunch nearby pins together" add-on, for the map page.
mkdirSync('public/vendor/leaflet/images', { recursive: true });
cpSync('node_modules/leaflet/dist/leaflet.js', 'public/vendor/leaflet/leaflet.js');
cpSync('node_modules/leaflet/dist/leaflet.css', 'public/vendor/leaflet/leaflet.css');
cpSync('node_modules/leaflet/dist/images', 'public/vendor/leaflet/images', { recursive: true });
cpSync('node_modules/leaflet.markercluster/dist/leaflet.markercluster.js', 'public/vendor/leaflet/leaflet.markercluster.js');
cpSync('node_modules/leaflet.markercluster/dist/MarkerCluster.css', 'public/vendor/leaflet/MarkerCluster.css');
console.log('Map files copied to public/vendor/leaflet');

// HEIC (iPhone photo) reader, so browsers other than Safari can turn those photos into JPEGs.
cpSync('node_modules/heic-to/dist/heic-to.js', 'public/vendor/heic-to.js');
console.log('HEIC converter copied to public/vendor');

// PDF reader (Mozilla's pdf.js), so browsers can draw the first page of a PDF as its timeline picture.
// The "legacy" build also runs on older iPhones and iPads.
mkdirSync('public/vendor/pdfjs', { recursive: true });
cpSync('node_modules/pdfjs-dist/legacy/build/pdf.min.mjs', 'public/vendor/pdfjs/pdf.min.mjs');
cpSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', 'public/vendor/pdfjs/pdf.worker.min.mjs');
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `public/vendor/pdfjs/${dir}`, { recursive: true });
}
console.log('PDF reader copied to public/vendor/pdfjs');

// Pet recognition models (dogs and cats), from Google's TensorFlow.js model storage: an object detector
// (COCO-SSD, finds the animals) and MobileNet v2 (describes how each one looks). Both are Apache-2.0.
// They aren't on npm, so they're downloaded once and kept in public/vendor/pets; a build without them
// still works, the admin pages just say pet matching didn't load.
const PET_MODELS = {
  detector: { url: 'https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2', shards: 5 },
  embedder: { url: 'https://storage.googleapis.com/tfjs-models/savedmodel/mobilenet_v2_1.0_224', shards: 4 },
};
async function download(url, file) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      return;
    } catch (err) {
      if (attempt >= 3) throw new Error(`${url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}
try {
  for (const [name, { url, shards }] of Object.entries(PET_MODELS)) {
    const dir = `public/vendor/pets/${name}`;
    const files = ['model.json', ...Array.from({ length: shards }, (_, i) => `group1-shard${i + 1}of${shards}`)];
    if (files.every((f) => existsSync(`${dir}/${f}`))) continue;
    mkdirSync(dir, { recursive: true });
    for (const f of files) await download(`${url}/${f}`, `${dir}/${f}.part`);
    for (const f of files) renameSync(`${dir}/${f}.part`, `${dir}/${f}`);
  }
  console.log('Pet recognition models ready in public/vendor/pets');
} catch (err) {
  console.warn(`WARNING: pet recognition models could not be downloaded (${err.message}). Pet matching will be off until the next build.`);
}

// Reading words in photos (signs, cakes, jerseys) for search: Tesseract OCR, which runs in the browser,
// with its English data. Only the "LSTM" engine is copied (the newer, smaller one); the library picks the
// fastest of the three builds the browser can run.
mkdirSync('public/vendor/ocr', { recursive: true });
cpSync('node_modules/tesseract.js/dist/tesseract.esm.min.js', 'public/vendor/ocr/tesseract.esm.min.js');
cpSync('node_modules/tesseract.js/dist/worker.min.js', 'public/vendor/ocr/worker.min.js');
for (const v of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) cpSync(`node_modules/tesseract.js-core/tesseract-core-${v}.wasm.js`, `public/vendor/ocr/tesseract-core-${v}.wasm.js`);
cpSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'public/vendor/ocr/eng.traineddata.gz');
console.log('Text reader (OCR) copied to public/vendor/ocr');

// The demo site builds its own database from the same migrations (src/demo.js).
writeFileSync('src/demo-schema.js', schemaModule());
console.log('Demo database schema written to src/demo-schema.js');

// Which GitHub repository and Worker this build came from, so Admin › Updates can link to the
// right "Get updates" page (src/updates.js). Only the owner/name is kept, never any credentials.
// It sits outside vendor/ so it stays behind the password (vendor/ is served without the Worker).
try {
  const { execSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const remote = execSync('git remote get-url origin', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const repo = remote.match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] || null;
  const worker = readFileSync('wrangler.jsonc', 'utf8').match(/"name"\s*:\s*"([^"]+)"/)?.[1] || null;
  writeFileSync('public/build-info.json', JSON.stringify({ repo, worker, builtAt: new Date().toISOString() }));
} catch {
  writeFileSync('public/build-info.json', JSON.stringify({ repo: null, worker: null }));
}
