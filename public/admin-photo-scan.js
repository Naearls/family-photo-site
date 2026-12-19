// Admin › Photo scanning priorities (/admin/photo-search): how many photos the site still has
// to look at for spotted labels. The looking itself happens on its own (photo-helper.js, label-scan.js).
import { $, api } from './admin-common.js';

api('/api/labels/pending?limit=1&total=1').then(({ left, total }) => {
  $('scan-status').textContent = left
    ? `${left} of ${total} photos and videos are still to be looked at; that happens in the background on any computer with the site open.`
    : `All ${total} photos and videos have been looked at.`;
}).catch(() => {});
