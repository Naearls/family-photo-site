// Photo and file sharing services that "Add from a link" can read, beyond iCloud shared albums
// (src/icloud.js). Each service is one module with the same shape:
//
//   id      short name, the start of what link_imports remembers an item by (`${id}:${item.source}`)
//   name    what the family sees ("Google Photos")
//   match(url)                        -> link details, or null if the link isn't this service's
//   list(link, { fetchImpl, env })    -> { title, items: [{ source, name, video, size, date? }], utcDates? }
//   open(link, item, { fetchImpl, env }) -> { res | bytes, contentType, filename, size, date?, lat?, lon? }
//   grows(link, kind)                 -> true for an album or folder that can still be filling up: its link works
//                                        while photos are still uploading, and lists only the ones that made it so far.
//                                        The queue looks at those again (src/link-queue.js). Left out for WeTransfer,
//                                        which gives out its link only once everything is uploaded.
//
// item.source must be the same every time the same photo is listed, so pasting a link again later
// brings in only what's new. Anything to tell the person is thrown as a LinkError; its message is
// shown on the Upload page as it is.
//
// Except for Dropbox (src/link-services/dropbox.js, the official API), none of these services offer a way in for a shared link without signing in,
// so most modules read what the service's own web page reads. If a service changes that, the Upload
// page says the link couldn't be read; nothing else on the site is affected.
import googleDrive from './google-drive.js';
import googlePhotos from './google-photos.js';
import onedrive from './onedrive.js';
import wetransfer from './wetransfer.js';
import dropbox from './dropbox.js';

import { LinkError } from './common.js';

export { LinkError };

export const SERVICES = [dropbox, googleDrive, googlePhotos, onedrive, wetransfer];

/** The service a link belongs to: { service, link }, or null. */
export function findService(url) {
  for (const service of SERVICES) {
    const link = service.match(String(url || '').trim());
    if (link) return { service, link };
  }
  return null;
}
