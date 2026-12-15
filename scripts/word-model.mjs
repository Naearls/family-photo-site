// Makes the "words" half of the picture model (MobileCLIP-S0's text side) small enough for browsers, for
// "describe it" search (public/describe-search.js). Run by scripts/vendor.mjs at build time.
//
// The model as published is 85 MB, more than half of it one table: 512 numbers for each of the 49,408
// word pieces it knows. Here that table is taken out of the model and saved as 49 small files of
// 1,024 pieces each (as signed bytes plus one scale per piece, a quarter of the size and the same
// results). A search then downloads only the few files holding its own word pieces, and the model
// itself, now about 35 MB, takes the looked-up numbers instead of word-piece numbers. The model is
// split in two files, because Cloudflare serves files of at most 25 MB.
import { mkdirSync, writeFileSync } from 'node:fs';
import onnxProto from 'onnx-proto';

const { onnx } = onnxProto;
export const ROWS_PER_FILE = 1024;
export const PART_BYTES = 20 * 1024 * 1024;
const TABLE = 'embedding_layer.weight';
const FLOAT = 1, FLOAT16 = 10;

/** float16 bits to a number. */
export function halfToFloat(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

/**
 * Takes the word-piece table out of the model. Returns { model (bytes), rows: { count, dims, files: [bytes] } },
 * each rows file being ROWS_PER_FILE float32 scales followed by ROWS_PER_FILE x dims signed bytes.
 */
export function splitWordModel(bytes) {
  const model = onnx.ModelProto.decode(bytes);
  const g = model.graph;
  const t = g.initializer.find((i) => i.name === TABLE);
  if (!t || t.dataType !== FLOAT16 || t.dims.length !== 2) throw new Error('The word model is not the expected one');
  const count = Number(t.dims[0]), dims = Number(t.dims[1]);
  const raw = t.rawData;
  const half = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const files = [];
  for (let start = 0; start < count; start += ROWS_PER_FILE) {
    const out = new ArrayBuffer(ROWS_PER_FILE * 4 + ROWS_PER_FILE * dims);
    const scales = new Float32Array(out, 0, ROWS_PER_FILE), q = new Int8Array(out, ROWS_PER_FILE * 4);
    for (let r = 0; r < ROWS_PER_FILE && start + r < count; r++) {
      const row = Array.from(half.subarray((start + r) * dims, (start + r + 1) * dims), halfToFloat);
      const max = Math.max(...row.map(Math.abs)) || 1;
      scales[r] = max / 127;
      for (let k = 0; k < dims; k++) q[r * dims + k] = Math.round((row[k] / max) * 127);
    }
    files.push(new Uint8Array(out));
  }
  // The lookup it did becomes an input: "token_embeds" (float32, [batch, pieces, dims]), turned into
  // float16 by a Cast where the lookup's answer used to come from.
  const gi = g.node.findIndex((n) => n.opType === 'Gather' && n.input[0] === TABLE);
  if (gi < 0) throw new Error('The word model has no word-piece lookup');
  const lookupOut = g.node[gi].output[0];
  g.node.splice(gi, 1, onnx.NodeProto.create({
    opType: 'Cast', name: 'token_embeds_cast', input: ['token_embeds'], output: [lookupOut],
    attribute: [onnx.AttributeProto.create({ name: 'to', type: onnx.AttributeProto.AttributeType.INT, i: FLOAT16 })],
  }));
  g.initializer.splice(g.initializer.indexOf(t), 1);
  g.input.push(onnx.ValueInfoProto.create({
    name: 'token_embeds',
    type: { tensorType: { elemType: FLOAT, shape: { dim: [{ dimParam: 'batch_size' }, { dimParam: 'sequence_length' }, { dimValue: dims }] } } },
  }));
  return { model: onnx.ModelProto.encode(model).finish(), rows: { count, dims, files } };
}

/** Writes the model parts, the word-piece files and the word list into `dir`. */
export function writeWordModel(dir, modelBytes, tokenizerJson) {
  const { model, rows } = splitWordModel(modelBytes);
  mkdirSync(dir, { recursive: true });
  const parts = [];
  for (let at = 0, i = 0; at < model.length; at += PART_BYTES, i++) {
    writeFileSync(`${dir}/model-${i}.bin`, model.subarray(at, at + PART_BYTES));
    parts.push(`model-${i}.bin`);
  }
  rows.files.forEach((f, i) => writeFileSync(`${dir}/rows-${i}.bin`, f));
  // Only what the word splitter needs (public/word-pieces.js): the pieces and the order to join letters in.
  const tok = JSON.parse(tokenizerJson);
  writeFileSync(`${dir}/pieces.json`, JSON.stringify({ vocab: tok.model.vocab, merges: tok.model.merges }));
  writeFileSync(`${dir}/info.json`, JSON.stringify({ parts, size: model.length, rows: rows.count, dims: rows.dims, rowsPerFile: ROWS_PER_FILE }));
  return { parts: parts.length, rowFiles: rows.files.length, size: model.length };
}
