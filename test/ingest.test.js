import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTags, parsePeople, captionFromSubject, readPhotoMeta, readPdfDate, ingestEmail, bareAddress, mediaType } from '../src/ingest.js';
import { confirmationText, buildReplyMime } from '../src/reply.js';

const withExif = new Uint8Array(readFileSync(new URL('./fixtures/with-exif.jpg', import.meta.url)));
const noExif = new Uint8Array(readFileSync(new URL('./fixtures/no-exif.jpg', import.meta.url)));

function mime({ subject, text, attachments = [], date = 'Tue, 11 Nov 2025 09:15:00 +0000' }) {
  const b = 'BOUNDARY123';
  const parts = [
    `--${b}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`,
    ...attachments.map(([name, bytes, type = 'image/jpeg']) =>
      `--${b}\r\nContent-Type: ${type}; name="${name}"\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n`),
  ];
  return `From: Grandma <Grandma@Example.com>\r\nTo: photos@family.test\r\nSubject: ${subject}\r\nDate: ${date}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${b}"\r\n\r\n${parts.join('')}--${b}--\r\n`;
}

function memoryStore(people = [{ id: 1, name: 'Emma' }, { id: 2, name: 'Jack Smith' }]) {
  const objects = new Map(), rows = [], merges = [], hashes = new Map();
  return {
    objects, rows, merges,
    listPeople: async () => people,
    findByHash: async (h) => hashes.get(h) || null,
    putObject: async (k, bytes, type) => objects.set(k, { bytes, type }),
    insertPhoto: async (row, tags, personIds) => { rows.push({ row, tags, personIds }); hashes.set(row.hash, row.id); },
    mergeInto: async (id, tags, personIds, caption) => merges.push({ id, tags, personIds, caption }),
  };
}

describe('parseTags', () => {
  it('reads hashtags from subject and body', () => {
    expect(parseTags('Beach day #Beach #summer-2025', 'So fun! #grandmas_house')).toEqual(['beach', 'summer 2025', 'grandmas house']);
  });
  it('allows spaces until the next marker, comma, period or line end', () => {
    expect(parseTags("Emma's swim #beach day #grandma's house", '')).toEqual(['beach day', "grandma's house"]);
    expect(parseTags('', '#lake trip, more soon. #cabin\n#first snow')).toEqual(['lake trip', 'cabin', 'first snow']);
  });
  it('treats a long run of words as a sentence and keeps only the first word', () => {
    expect(parseTags('', 'We had a blast #beach was so much fun today')).toEqual(['beach']);
  });
  it('reads a "Tags:" line', () => {
    expect(parseTags('Pics', "Hi all\nTags: Birthday, Emma's party; cake\n")).toEqual(['birthday', "emma's party", 'cake']);
  });
  it('ignores urls, numbers, quoted replies and signatures', () => {
    const body = 'see https://x.com/page#section and #1\n> #oldtag\nOn Mon, Bob wrote:\n#alsoold';
    expect(parseTags('', body)).toEqual([]);
  });
});

describe('captionFromSubject', () => {
  it('strips Fwd/Re and hashtags', () => {
    expect(captionFromSubject('Fwd: RE: Emma at the lake #lake #summer')).toBe('Emma at the lake');
    expect(captionFromSubject('#justtags')).toBeNull();
    expect(captionFromSubject('Swim day with @Emma #pool day')).toBe('Swim day with Emma');
  });
});

describe('parsePeople', () => {
  const fam = [{ id: 1, name: 'Emma' }, { id: 2, name: 'Jack Smith' }, { id: 3, name: 'Emma Jane' }];
  it('matches @mentions by full or first name', () => {
    expect(parsePeople('Park @Emma @jack', '', fam).map((p) => p.id)).toEqual([1, 2]);
    expect(parsePeople('', 'with @Emma Jane today', fam).map((p) => p.id)).toEqual([3]);
  });
  it('ignores email addresses and unknown names', () => {
    expect(parsePeople('', 'from grandma@example.com and @Bob', fam)).toEqual([]);
  });
});

describe('bareAddress', () => {
  it('lowercases and pulls the address out of a display name', () => {
    expect(bareAddress('Grandma <Grandma@Example.com>')).toBe('grandma@example.com');
  });
});

describe('readPhotoMeta', () => {
  it('reads date taken and GPS', async () => {
    const m = await readPhotoMeta(withExif);
    expect(m.takenAt).toBe('2025-07-04T18:32:10');
    expect(m.lat).toBeCloseTo(40.446111, 4);
    expect(m.lon).toBeCloseTo(-79.982222, 4);
  });
  it('returns nulls when there is no metadata', async () => {
    expect(await readPhotoMeta(noExif)).toEqual({ takenAt: null, lat: null, lon: null });
  });
});

describe('ingestEmail', () => {
  it('saves each photo with metadata, tags, people and caption', async () => {
    const store = memoryStore();
    let n = 0;
    const raw = mime({ subject: 'Fourth of July #fireworks @Emma', text: 'Tags: family, summer', attachments: [['IMG_1.JPG', withExif], ['IMG_2.jpg', noExif]] });
    const out = await ingestEmail(raw, { sender: 'grandma@example.com', store, newId: () => `id${++n}` });
    const saved = out.saved;
    expect(saved).toHaveLength(2);
    expect(saved[0]).toMatchObject({ taken_at: '2025-07-04T18:32:10', taken_at_source: 'exif', caption: 'Fourth of July Emma', r2_key: 'originals/2025/id2.jpg', batch_id: 'id1' });
    expect(saved[0].lat).toBeCloseTo(40.446, 2);
    expect(saved[1]).toMatchObject({ taken_at: '2025-11-11T09:15:00', taken_at_source: 'email', lat: null, batch_id: 'id1' });
    expect(store.rows[0].tags).toEqual(['fireworks', 'family', 'summer']);
    expect(store.rows[0].personIds).toEqual([1]);
    expect(out.people).toEqual(['Emma']);
    expect(store.objects.get('originals/2025/id2.jpg').type).toBe('image/jpeg');
  });

  it('skips a photo already on the site and merges the new tags into it', async () => {
    const store = memoryStore();
    await ingestEmail(mime({ subject: 'a', text: '', attachments: [['a.jpg', withExif]] }), { sender: 'a@b.c', store });
    const out = await ingestEmail(mime({ subject: 'again #lake', text: '', attachments: [['a.jpg', withExif], ['b.jpg', noExif]] }), { sender: 'c@d.e', store });
    expect(out.saved).toHaveLength(1);
    expect(out.duplicates).toHaveLength(1);
    expect(store.merges[0].tags).toEqual(['lake']);
    expect(store.merges[0].caption).toBe('again');
  });

  it('accepts short videos', async () => {
    const store = memoryStore();
    const out = await ingestEmail(mime({ subject: 'clip', text: '', attachments: [['IMG_9.MOV', noExif, 'video/quicktime']] }), { sender: 'a@b.c', store });
    expect(out.saved[0]).toMatchObject({ content_type: 'video/quicktime', taken_at_source: 'email' });
    expect(out.videos).toBe(1);
  });

  it('skips tiny images like signature logos and other kinds of files', async () => {
    const store = memoryStore();
    const raw = mime({ subject: 'hi', text: 'x', attachments: [['logo.png', new Uint8Array(500), 'image/png'],
      ['notes.docx', noExif, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']] });
    expect((await ingestEmail(raw, { sender: 'a@b.c', store })).saved).toHaveLength(0);
  });

  it('accepts photos sent as octet-stream with an image filename', async () => {
    const store = memoryStore();
    const raw = mime({ subject: '', text: '', attachments: [['photo.jpeg', withExif, 'application/octet-stream']] });
    const [p] = (await ingestEmail(raw, { sender: 'a@b.c', store })).saved;
    expect(p.content_type).toBe('image/jpeg');
    expect(p.caption).toBeNull();
  });
});

const pdf = (info = '') => new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n${info}\ntrailer << /Root 1 0 R >>\n%%EOF\n`);

describe('PDFs', () => {
  it('reads when the PDF was made', () => {
    expect(readPdfDate(pdf("2 0 obj << /Producer (Scanner) /CreationDate (D:20240615143005-05'00') >> endobj"))?.toISOString())
      .toBe('2024-06-15T14:30:05.000Z');
    expect(readPdfDate(pdf('/CreationDate (D:2023)'))?.toISOString()).toBe('2023-01-01T00:00:00.000Z');
    expect(readPdfDate(pdf('<x:xmpmeta><xmp:CreateDate>2022-09-01T08:15:00Z</xmp:CreateDate></x:xmpmeta>'))?.toISOString())
      .toBe('2022-09-01T08:15:00.000Z');
  });
  it('ignores missing or nonsense dates', () => {
    expect(readPdfDate(pdf())).toBeNull();
    expect(readPdfDate(pdf('/CreationDate (D:19800101)'))).toBeNull();
    expect(readPdfDate(pdf('/CreationDate (D:20241399)'))).toBeNull();
    expect(readPdfDate(pdf(`/CreationDate (D:${new Date().getUTCFullYear() + 2}0101)`))).toBeNull();
  });
  it('knows a PDF by its type or its name', () => {
    expect(mediaType('application/pdf', 'x')).toBe('application/pdf');
    expect(mediaType('application/octet-stream', 'Report Card.PDF')).toBe('application/pdf');
    expect(mediaType('', 'drawing.pdf')).toBe('application/pdf');
  });
  it('saves PDFs from email with tags and people, dated from the file or else the email', async () => {
    const store = memoryStore();
    const raw = mime({ subject: 'Report card @Emma #school', text: '', attachments: [
      ['report.pdf', pdf('/CreationDate (D:20250605120000Z)'), 'application/pdf'],
      ['drawing.pdf', pdf('/Title (tiny)'), 'application/octet-stream'],
    ] });
    const out = await ingestEmail(raw, { sender: 'a@b.c', store });
    expect(out.saved).toHaveLength(2);
    expect(out.saved[0]).toMatchObject({ content_type: 'application/pdf', taken_at: '2025-06-05T12:00:00', taken_at_source: 'pdf', caption: 'Report card Emma', tags: ['school'] });
    expect(out.saved[0].r2_key).toMatch(/^originals\/2025\/[\w-]+\.pdf$/);
    expect(out.saved[1]).toMatchObject({ content_type: 'application/pdf', taken_at: '2025-11-11T09:15:00', taken_at_source: 'email' });
    expect(store.rows[0].personIds).toEqual([1]);
    expect(out.pdfs).toBe(2);
    expect(store.objects.get(out.saved[0].r2_key).type).toBe('application/pdf');
  });
});

describe('confirmation email', () => {
  const base = { saved: [], duplicates: [], tags: [], people: [], videos: 0, subject: 'Beach' };
  it('summarizes what was added', () => {
    const t = confirmationText({ ...base, saved: [{}, {}, {}], videos: 1, tags: ['beach day'], people: ['Emma'], duplicates: ['x'] }, 'https://site.test');
    expect(t).toContain('2 photos and 1 video');
    expect(t).toContain('https://site.test');
    expect(t).toContain('Tags: beach day');
    expect(t).toContain('People: Emma');
    expect(t).toContain('1 photo was already on the site');
  });
  it('counts PDFs and doesn’t ask for their dates', () => {
    const t = confirmationText({ ...base, saved: [{ content_type: 'image/jpeg', taken_at_source: 'exif' }, { content_type: 'application/pdf', taken_at_source: 'email' }], pdfs: 1 }, 'https://site.test');
    expect(t).toContain('1 photo and 1 PDF');
    expect(t).not.toContain('didn’t include the date');
    expect(confirmationText({ ...base, saved: [{}, {}, {}], videos: 1, pdfs: 1 }, 'https://site.test')).toContain('1 photo, 1 video and 1 PDF');
  });
  it('explains when nothing was attached', () => {
    expect(confirmationText(base, 'https://site.test')).toContain('didn’t find any photos');
  });
  it('builds a threaded reply', () => {
    const m = buildReplyMime({ from: 'photos@site.test', to: 'grandma@example.com', subject: 'Beach ☀️', inReplyTo: '<abc@x>', text: 'Hi' });
    expect(m).toContain('In-Reply-To: <abc@x>');
    expect(m).toContain('Subject: =?UTF-8?B?');
    expect(m).toContain('Auto-Submitted: auto-replied');
    expect(m.split('\r\n\r\n')[1].trim()).toBe(btoa('Hi'));
  });
});

describe('share links', async () => {
  const { findLinks, classify } = await import('../src/links.js');
  it('recognizes Drive, Dropbox and Mail Drop links', () => {
    const html = '<a href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=drive_link">IMG_1.MOV</a>';
    const text = 'see https://www.dropbox.com/scl/fi/abc/beach.jpg?rlkey=xyz&dl=0 and https://drive.google.com/drive/folders/1Zz';
    const links = findLinks(text, html);
    expect(links.map((l) => l.provider)).toEqual(['Google Drive', 'Dropbox', 'Google Drive folder']);
    expect(links[0].download).toContain('drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOp');
    expect(links[1].download).toContain('dl=1');
    expect(links[2].album).toBe(true);
    expect(classify('https://www.icloud.com/attachment/?u=https%3A%2F%2Fcvws.icloud-content.com%2Fx&f=IMG.MOV').download).toBe('https://cvws.icloud-content.com/x');
    expect(findLinks('https://example.com/photo.jpg', '')).toEqual([]);
  });

  it('downloads public links and reports private ones', async () => {
    const store = memoryStore();
    const fake = async (url) => url.includes('PUBLICFILE123')
      ? new Response(withExif, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="IMG_5.JPG"' } })
      : new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } });
    const raw = mime({ subject: 'big ones #lake', text: 'https://drive.google.com/file/d/PUBLICFILE123/view\nhttps://drive.google.com/file/d/PRIVATEFILE45/view' });
    const out = await ingestEmail(raw, { sender: 'a@b.c', store, fetchImpl: fake });
    expect(out.saved).toHaveLength(1);
    expect(out.saved[0]).toMatchObject({ content_type: 'image/jpeg', taken_at_source: 'exif', tags: ['lake'] });
    expect(out.linkProblems[0]).toContain('Anyone with the link');
    expect(confirmationText(out, 'https://site.test')).toContain('https://site.test/upload');
  });
});

describe('big PDFs sent in pieces', () => {
  it('reads the date from the stored file', async () => {
    const { dateFromStored } = await import('../src/redate.js');
    const bytes = pdf('/CreationDate (D:20210301090000)');
    const bucket = {
      head: async () => ({ size: bytes.byteLength }),
      get: async (key, opts) => {
        const r = opts?.range;
        const part = !r ? bytes : r.suffix ? bytes.slice(-r.suffix) : bytes.slice(r.offset, r.offset + r.length);
        return { arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
      },
    };
    expect(await dateFromStored(bucket, 'originals/2026/x.pdf', 'application/pdf'))
      .toEqual({ takenAt: '2021-03-01T09:00:00', source: 'pdf', lat: null, lon: null });
  });
});
