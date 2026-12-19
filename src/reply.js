// Builds the "got your photos" confirmation email sent back to the person who emailed them in.

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The friendly text of the confirmation. */
export function confirmationText(summary, siteUrl) {
  const { saved, duplicates, tags, people, videos, pdfs = 0, linkProblems = [], queued = [] } = summary;
  const photos = saved.length - videos - pdfs;
  const lines = [];
  if (saved.length) {
    const parts = [photos && plural(photos, 'photo'), videos && plural(videos, 'video'), pdfs && plural(pdfs, 'PDF')].filter(Boolean);
    const what = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
    lines.push(`Thanks! We got your ${what}, and ${saved.length === 1 ? 'it’s' : 'they’re'} on the family timeline now:`, siteUrl, '');
    if (tags.length) lines.push(`Tags: ${tags.join(', ')}`);
    if (people.length) lines.push(`People: ${people.join(', ')}`);
    // A PDF without a date of its own is simply dated the day it was sent; that's usually right.
    const undated = saved.filter((r) => r.taken_at_source && !['exif', 'video', 'pdf'].includes(r.taken_at_source) && !r.content_type?.startsWith('application/')).length;
    if (undated) lines.push(`${plural(undated, 'photo')} didn’t include the date ${undated === 1 ? 'it was' : 'they were'} taken, so for now ${undated === 1 ? 'it’s' : 'they’re'} dated the day you sent ${undated === 1 ? 'it' : 'them'}. Tap “Suggest a fix” on the photo to give the real date.`);
    if (duplicates.length) lines.push(`${plural(duplicates.length, 'photo was', 'photos were')} already on the site, so we didn’t add ${duplicates.length === 1 ? 'it' : 'them'} again.`);
  } else if (duplicates.length) {
    lines.push(`Thanks! ${duplicates.length === 1 ? 'That photo is' : 'Those photos are'} already on the family timeline, so we didn’t add ${duplicates.length === 1 ? 'it' : 'them'} again:`, siteUrl);
    if (tags.length || people.length) lines.push('', 'We added your tags and names to the existing photos.');
  } else if (queued.length) {
    lines.push('Thanks! We got your email.');
  } else if (linkProblems.length) {
    lines.push('We got your email, but couldn’t add anything from it yet.');
  } else {
    lines.push('We got your email, but didn’t find any photos, videos or PDFs attached.',
      '', 'To add photos, attach them to an email and send it to this address.',
      `Large videos can be added with the Upload button on the site: ${siteUrl}`);
  }
  for (const q of queued) {
    const name = q.title ? `“${q.title}”` : `your ${q.provider} link`;
    lines.push('', q.nothing
      ? `Everything in ${name} is already on the site, so there was nothing new to add.`
      : `We’re bringing in ${q.total ? plural(q.total, 'photo or video', 'photos and videos') : 'the photos'} from ${name}. They’ll show up on the site over the next few minutes, ready to look over on the Review page: ${siteUrl}/review`);
    if (!q.nothing && (tags.length || people.length) && !saved.length) {
      if (tags.length) lines.push(`Tags: ${tags.join(', ')}`);
      if (people.length) lines.push(`People: ${people.join(', ')}`);
    }
  }
  if (linkProblems.length) {
    lines.push('', 'Something needs a look:', ...linkProblems.map((p) => `- ${p}`), '', `Upload button: ${siteUrl}/upload`);
  }
  lines.push('', 'Tip: add tags with #beach day or a line like "Tags: beach, birthday", and name people with @Emma.');
  return lines.join('\n');
}

function encodeHeader(v) {
  // RFC 2047 for non-ASCII subjects.
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=`;
}

/** A complete raw MIME reply, ready for message.reply(). */
export function buildReplyMime({ from, to, subject, inReplyTo, text, now = new Date(), id = crypto.randomUUID() }) {
  const domain = from.split('@')[1] || 'localhost';
  const subj = /^re:/i.test(subject || '') ? subject : `Re: ${subject || 'Your photos'}`;
  const headers = [
    `From: Family Photos <${from}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subj)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}@${domain}>`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-replied',
  ];
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/.{76}/g, '$&\r\n');
  return `${headers.join('\r\n')}\r\n\r\n${b64}\r\n`;
}
