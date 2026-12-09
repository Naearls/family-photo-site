// Which of a person's face samples to compare a photo with. Children's faces change a lot, so a photo is
// compared with faces from photos taken near its year when there are enough of those; otherwise with all.
// `person.sample_years[i]` is the year of `person.descriptors[i]` (null or missing when it isn't known).
import { NEEDS_DATE_SOURCES } from './date-input.js';

export const NEAR_YEARS = [1, 3]; // first within a year either side, then within three
export const MIN_NEAR = 3;        // fewer nearby samples than this and every sample is used

/** The year a photo was taken, or null when its date is only the day it was sent or added. */
export const photoYear = (p) => (p?.taken_at && !NEEDS_DATE_SOURCES.includes(p.taken_at_source)
  ? Number(String(p.taken_at).slice(0, 4)) || null : null);

/** The samples of `person` to compare a face from a photo taken in `year` with. */
export function samplesNear(person, year) {
  const all = person.descriptors || [];
  const years = person.sample_years || [];
  if (!year) return all;
  for (const span of NEAR_YEARS) {
    const near = all.filter((_, i) => years[i] != null && Math.abs(years[i] - year) <= span);
    if (near.length >= MIN_NEAR) return near;
  }
  return all;
}
