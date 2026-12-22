// Which admin tools a family login can use too (everyone reviews and tags the same way).
// Admin tools that everyone signed in may also use: reviewing, tagging, captions, dates and deleting.
// Teaching face recognition, the Trash, senders, backup, merges and family settings stay admin only.
export const FAMILY_ADMIN_ROUTES = [
  ['GET', /^\/pending$/], ['GET', /^\/undated$/], ['GET', /^\/reviewed$/], ['POST', /^\/dates$/], ['POST', /^\/redate$/],
  ['POST', /^\/bulk$/], ['POST', /^\/bulk-delete$/],
  ['PUT', /^\/photos\/[\w-]+\/(thumb|tile)$/], ['GET', /^\/tiles$/], ['POST', /^\/photos\/[\w-]+\/people$/],
  ['GET', /^\/photos\/[\w-]+\/(faces|pets)$/], ['POST', /^\/photos\/[\w-]+\/(faces|pets)$/],
  ['PATCH', /^\/photos\/[\w-]+$/], ['DELETE', /^\/photos\/[\w-]+$/],
  ['GET', /^\/heic$/], ['GET', /^\/people$/],
  // Background checks of new photos (src/photo-checks.js): any signed-in browser can help.
  ['GET', /^\/checks$/], ['POST', /^\/checks\/(claim|release)$/], ['GET', /^\/checks\/reguess$/], ['POST', /^\/checks\/reguess$/], ['GET', /^\/photos\/[\w-]+\/check$/], ['PUT', /^\/photos\/[\w-]+\/check$/],
  ['GET', /^\/pets\/recrop$/], ['POST', /^\/pets\/recrop$/], // redoing dog and cat data (migration 0055)
  ['GET', /^\/pets\/recheck$/], ['POST', /^\/pets\/recheck\/[\w-]+$/], // second look for dogs and cats (migration 0057)
  ['POST', /^\/people$/],          // new people only, without face recognition (see admin())
  ['POST', /^\/trash\/restore$/],  // "Undo" right after deleting (see admin())
];
// How long after deleting a photo anyone can still press Undo. After that only the admin can restore it.
export const FAMILY_UNDO_MINUTES = 15;

/** True when a family (non-admin) login may use this /api/admin route. */
export function familyMayUse(method, path) {
  return FAMILY_ADMIN_ROUTES.some(([m, re]) => m === method && re.test(path));
}
