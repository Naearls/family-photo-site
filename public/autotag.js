// Suggested tags for a photo, worked out in the admin's browser: what the picture looks like (the same
// picture models used for pets, see pets.js), what's in it (a cake, a surfboard), and its date (holidays,
// birthdays, the season). Nothing is sent anywhere; suggestions are only added when someone taps them.

/** ImageNet classes (as numbered by the MobileNet model, 0 = background) that suggest each tag. */
export const SCENES = {
  'beach': [979, 978], // seashore, sandbar
  'lake': [976], // lakeside
  'swimming': [843, 639, 640, 446, 434], // swimming trunks, maillot, maillot, bikini, bathing cap
  'boating': [473, 694, 815, 915, 781, 485], // canoe, paddle, speedboat, yawl, schooner, catamaran
  'snow': [971, 796, 803, 538, 451, 804, 797], // alp, ski, snowmobile, dogsled, bobsled, snowplow, ski mask
  'skiing': [796], // ski
  'mountains': [971, 980, 973, 981], // alp, valley, cliff, volcano
  'camping': [673, 798], // mountain tent, sleeping bag
  'halloween': [608], // jack-o'-lantern
  'christmas': [497], // Christmas stocking
  'balloons': [418], // balloon
  'amusement park': [477, 574], // carousel, go-kart
  'graduation': [668, 401], // mortarboard, academic gown
  'wedding': [983], // groom
  'music': [403, 547, 580, 890, 542, 421, 487, 594, 777, 876, 514, 559], // guitars, piano, violin, drum, banjo, cello, harmonica, sax, trombone, cornet, flute
  'baby': [517, 521, 432], // cradle, crib, bassinet
  'soccer': [806], // soccer ball
  'basketball': [431], // basketball
  'baseball': [430, 982], // baseball, ballplayer
  'football': [561], // football helmet
  'golf': [575], // golf ball
  'hockey': [747], // puck
  'volleyball': [891], // volleyball
  'playground': [844], // swing
  'farm': [426, 867, 959], // barn, tractor, hay
  'zoo': [292, 293, 341, 387, 386, 389, 367, 366, 345, 294, 295, 297, 131, 146], // lion, tiger, zebra, elephants, panda, gorilla, orangutan, hippo, cheetah, bears, flamingo, penguin
  'aquarium': [974], // coral reef
  'snorkeling': [802, 984], // snorkel, scuba diver
  'bike ride': [672, 871, 445], // mountain bike, tricycle, tandem bicycle
  'pizza': [964], // pizza
  'ice cream': [929], // ice cream
};
const SCENE_MIN = 0.3; // chance the picture shows it (added up over the classes for a tag)

/** COCO detector classes (numbered from 0) that suggest a tag when one is clearly in the picture. */
const OBJECTS = {
  60: 'cake', 41: 'surfing', 34: 'skiing', 35: 'snowboarding', 37: 'kite', 18: 'horses', 8: 'boating',
  1: 'bike ride', 40: 'skateboarding', 42: 'tennis', 39: 'baseball', 38: 'baseball',
};
const OBJECT_MIN = 0.65;

/** Other ways a family might already have written a suggested tag; an existing one is used instead. */
const SAME_AS = {
  'beach': ['the beach', 'beach day', 'seaside', 'ocean'],
  'christmas': ['xmas', 'christmas day', 'christmas morning'],
  "christmas eve": ['xmas eve'],
  '4th of july': ['fourth of july', 'july 4th', 'july 4', 'independence day'],
  "new year's day": ["new year's", 'new year', 'new years'],
  "new year's eve": ['nye'],
  "valentine's day": ['valentines', 'valentine'],
  "mother's day": ['mothers day'],
  "father's day": ['fathers day'],
  'fall': ['autumn'],
  'bike ride': ['biking', 'bike', 'bikes', 'cycling'],
  'mountains': ['mountain', 'hiking'],
  'snow': ['snow day', 'snowy'],
  'swimming': ['swim', 'pool', 'swimming pool'],
  'boating': ['boat', 'boats'],
  'camping': ['camp'],
  'zoo': ['the zoo'],
  'birthday': ['bday', 'birthday party'],
  'cake': ['birthday cake'],
};

const key = (t) => String(t).toLowerCase().replace(/['’]/g, '').replace(/[\s_-]+/g, ' ').trim().replace(/s\b/g, '');

/** The family's own spelling of `tag` if they already use it (or a same-meaning tag), otherwise `tag`. */
export function useExisting(tag, existing = []) {
  const keys = new Set([tag, ...(SAME_AS[tag] || [])].map(key));
  return existing.find((t) => keys.has(key(t))) || tag;
}

/** Tags suggested by what the picture looks like. `chances` is the scene model's output (1001 numbers). */
export function sceneTags(chances) {
  if (!chances) return [];
  return Object.entries(SCENES)
    .map(([tag, ids]) => [tag, ids.reduce((sum, i) => sum + (chances[i] || 0), 0)])
    .filter(([, score]) => score >= SCENE_MIN)
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);
}

/** Tags suggested by things the detector found ({ cls, score } from pets.js findObjects). */
export function objectTags(objects = []) {
  return [...new Set(objects.filter((o) => o.score >= OBJECT_MIN && OBJECTS[o.cls]).map((o) => OBJECTS[o.cls]))];
}

const nthWeekday = (y, m, weekday, n) => { // e.g. the 4th Thursday of November; m is 1–12
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
};
function easter(y) { // the Anonymous Gregorian method; returns [month, day]
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
}

/** Holidays on a day (US family calendar). */
export function holidays(y, m, d) {
  const list = [];
  if (m === 1 && d === 1) list.push("new year's day");
  if (m === 2 && d === 14) list.push("valentine's day");
  const [em, ed] = easter(y);
  if (m === em && d === ed) list.push('easter');
  if (m === 5 && d === nthWeekday(y, 5, 0, 2)) list.push("mother's day");
  if (m === 6 && d === nthWeekday(y, 6, 0, 3)) list.push("father's day");
  if (m === 7 && d === 4) list.push('4th of july');
  if (m === 10 && d === 31) list.push('halloween');
  if (m === 11 && d === nthWeekday(y, 11, 4, 4)) list.push('thanksgiving');
  if (m === 12 && d === 24) list.push('christmas eve');
  if (m === 12 && d === 25) list.push('christmas');
  if (m === 12 && d === 31) list.push("new year's eve");
  return list;
}

const SEASONS = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'fall', 'fall', 'fall', 'winter'];
const NEEDS_DATE = ['email', 'file', 'received']; // same as date-input.js: the photo's own date isn't known

/**
 * Tags suggested by when the photo was taken: holidays, "birthday" when someone on the photo was born
 * that day, and the season. Nothing when the date is only a guess (the day it was sent or uploaded).
 */
export function dateTags(photo, peopleOnPhoto = []) {
  if (!photo?.taken_at || NEEDS_DATE.includes(photo.taken_at_source) || photo.date_precision === 'year') return [];
  const [y, m, d] = photo.taken_at.slice(0, 10).split('-').map(Number);
  const tags = [];
  if (!photo.date_precision) {
    tags.push(...holidays(y, m, d));
    if (peopleOnPhoto.some((p) => p.birthday && p.birthday.slice(5, 10) === photo.taken_at.slice(5, 10))) tags.push('birthday');
  }
  tags.push(SEASONS[m - 1]);
  return tags;
}

/**
 * Everything suggested for a photo, in the family's own spelling where they already have the tag,
 * leaving out tags the photo already has.
 */
export function suggestTags({ chances = null, objects = [], extra = [], photo = null, peopleOnPhoto = [], existing = [], current = [] }) {
  const have = new Set(current.map(key));
  const out = [];
  for (const t of [...dateTags(photo, peopleOnPhoto).filter((t) => !SEASONS.includes(t)), ...objectTags(objects), ...sceneTags(chances), ...extra, ...dateTags(photo, peopleOnPhoto).filter((t) => SEASONS.includes(t))]) {
    const tag = useExisting(t, existing);
    if (!have.has(key(tag)) && !out.some((o) => key(o) === key(tag))) out.push(tag);
  }
  return out;
}
