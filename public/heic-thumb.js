// The small picture an iPhone puts inside each HEIC photo (about 320 pixels). Turning a whole HEIC photo into
// a JPEG takes a browser a few seconds, so Review squares of new iPhone photos stayed empty until their turn
// came. The small picture opens in a few hundredths of a second, so it fills the square meanwhile.
//
// The converter (heic-to) only hands out a file's main picture. So this makes a copy of the file in which the
// small picture is marked as the main one: two labels in the file's index change, nothing moves.

const kindAt = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

/** The boxes (a HEIC file is boxes in boxes) between `at` and `end`: { kind, body, end }, offsets in the file. */
function* boxes(v, at, end) {
  while (at + 8 <= end) {
    let size = v.getUint32(at), body = at + 8;
    const kind = kindAt(v, at + 4);
    if (size === 1) { size = Number(v.getBigUint64(at + 8)); body += 8; }
    if (size === 0) size = end - at; // runs to the end
    if (size < body - at || at + size > end) return; // damaged
    yield { kind, body, end: at + size };
    at += size;
  }
}
const find = (list, kind) => { for (const b of list) if (b.kind === kind) return b; return null; };

/**
 * A copy of HEIC file `buffer` (ArrayBuffer) whose main picture is the small one inside it, or null if it has none.
 */
export function smallPictureFirst(buffer) {
  try {
    const out = buffer.slice(0);
    const v = new DataView(out);
    const meta = find(boxes(v, 0, out.byteLength), 'meta');
    if (!meta) return null;
    const inside = [...boxes(v, meta.body + 4, meta.end)]; // + 4: version and flags
    const pitm = find(inside, 'pitm'), iref = find(inside, 'iref');
    if (!pitm || !iref) return null;
    const wideMain = v.getUint8(pitm.body) > 0, wide = v.getUint8(iref.body) > 0; // 32-bit picture numbers
    const main = wideMain ? v.getUint32(pitm.body + 4) : v.getUint16(pitm.body + 4);
    const id = (o) => (wide ? v.getUint32(o) : v.getUint16(o));
    const step = wide ? 4 : 2;
    for (const ref of boxes(v, iref.body + 4, iref.end)) {
      if (ref.kind !== 'thmb') continue; // "picture `from` is the small version of these pictures"
      const from = id(ref.body), count = v.getUint16(ref.body + step);
      const of = Array.from({ length: count }, (_, i) => id(ref.body + step + 2 + i * step));
      if (!of.includes(main)) continue;
      if (wideMain) v.setUint32(pitm.body + 4, from); else v.setUint16(pitm.body + 4, from);
      // No longer called a small version, or the converter would leave it out ("cdsc" = "describes").
      [...'cdsc'].forEach((c, i) => v.setUint8(ref.body - 4 + i, c.charCodeAt(0)));
      return out;
    }
  } catch { /* damaged file */ }
  return null;
}
