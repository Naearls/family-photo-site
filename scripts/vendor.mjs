// Copies the face recognition library and models into public/vendor so the site
// never depends on an outside CDN. Runs automatically before `wrangler dev`/`deploy`.
import { cpSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { schemaModule } from './demo-schema.mjs';
import { codeFilesModule } from './code-files.mjs';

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

// Playgrounds and kids' artwork in photos (public/scenes.js): Apple's MobileCLIP-S0 picture model, run by
// Microsoft's ONNX Runtime (MIT, from npm). The model isn't on npm, so its picture half is downloaded once
// from Hugging Face at a fixed version and checked; a build without it still works, scanning just waits
// for the next build. Its license (Apple's, which allows copying it with the notice) is kept beside it.
mkdirSync('public/vendor/ort', { recursive: true });
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  cpSync(`node_modules/onnxruntime-web/dist/${f}`, `public/vendor/ort/${f}`);
}
const SCENE_MODEL = 'https://huggingface.co/Xenova/mobileclip_s0/resolve/757d59c9c6870a76a4b0306f05f5061bca15c39f/';
const SCENE_FILES = {
  'onnx/vision_model_fp16.onnx': ['mobileclip_s0.onnx', '22b1d36ecc6837e8205aee05003440a25e1c1ee0c7e2945dbb9dd597211c59dc'],
  LICENSE: ['LICENSE.txt', null],
};
try {
  const { createHash } = await import('node:crypto');
  const { readFileSync } = await import('node:fs');
  mkdirSync('public/vendor/scenes', { recursive: true });
  for (const [from, [to, sha]] of Object.entries(SCENE_FILES)) {
    const file = `public/vendor/scenes/${to}`;
    if (existsSync(file)) continue;
    await download(SCENE_MODEL + from, `${file}.part`);
    if (sha && createHash('sha256').update(readFileSync(`${file}.part`)).digest('hex') !== sha) throw new Error(`${from} is not the expected file`);
    renameSync(`${file}.part`, file);
  }
  console.log('Scene model (playgrounds, artwork) ready in public/vendor/scenes');
} catch (err) {
  console.warn(`WARNING: the scene model could not be downloaded (${err.message}). Scanning photos for search waits until the next build.`);
}

// "Describe it" search (public/describe-search.js): the same model's words half, made smaller and split
// into pieces browsers fetch as needed (scripts/word-model.mjs). Without it the search still works, just
// not the "Photos that look like …" row.
try {
  const { createHash } = await import('node:crypto');
  const { readFileSync, rmSync } = await import('node:fs');
  const { writeWordModel } = await import('./word-model.mjs');
  if (!existsSync('public/vendor/words/info.json')) {
    const tmp = 'public/vendor/words-download';
    mkdirSync(tmp, { recursive: true });
    const files = {
      'onnx/text_model_fp16.onnx': '2f74b7b3abd9f3a70dcc60115f627bbadb9534606ac841400f9841f49bf980cc',
      'tokenizer.json': '72ed5c96db5729294468543e4bc75fce14ca63f58e37300290189ba1c1e52b85',
    };
    const got = {};
    for (const [from, sha] of Object.entries(files)) {
      const file = `${tmp}/${from.split('/').pop()}`;
      if (!existsSync(file)) await download(SCENE_MODEL + from, file);
      got[from] = readFileSync(file);
      if (createHash('sha256').update(got[from]).digest('hex') !== sha) { rmSync(file); throw new Error(`${from} is not the expected file`); }
    }
    const r = writeWordModel('public/vendor/words', got['onnx/text_model_fp16.onnx'], got['tokenizer.json'].toString('utf8'));
    rmSync(tmp, { recursive: true, force: true });
    console.log(`Describe-it search model ready in public/vendor/words (${r.parts} parts, ${r.rowFiles} word-piece files)`);
  }
} catch (err) {
  console.warn(`WARNING: the describe-it search model could not be made (${err.message}). That search will be off until the next build.`);
}

// The demo site builds its own database from the same migrations (src/demo.js).
writeFileSync('src/demo-schema.js', schemaModule());
console.log('Demo database schema written to src/demo-schema.js');

// The site's code files, what each imports, and their version (src/code-files-serve.js).
writeFileSync('src/code-files.js', codeFilesModule());
console.log('Code file list written to src/code-files.js');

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
