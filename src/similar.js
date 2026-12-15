// "Similar words" for search, so a search finds what people meant rather than only the exact word typed:
//   word forms     hug, hugs, hugging, hugged      dog, dogs, doggy
//   related words  pool, swim, swimming           christmas, xmas
//   categories     pets finds dog, cat, puppy… (one way: "dog" doesn't find every pet, nor "#pets" photos of cats)
// All of it is worked out here, for free; nothing leaves the site. The search box's "Exact match only" turns it off.

// Words that mean much the same thing. Every word in a group finds the others.
export const RELATED = [
  ['pool', 'swim', 'swimming', 'swimmer', 'swimsuit', 'swimming pool'],
  ['hug', 'cuddle', 'snuggle'],
  ['kiss', 'smooch'],
  ['baby', 'infant', 'newborn'],
  ['birthday', 'bday'],
  ['christmas', 'xmas'],
  ['halloween', 'trick or treat', 'trick or treating'],
  ['vacation', 'holiday', 'trip'],
  ['grandma', 'grandmother', 'granny', 'nana'],
  ['grandpa', 'grandfather', 'granddad', 'gramps'],
  ['mom', 'mother', 'mommy', 'mum'],
  ['dad', 'father', 'daddy'],
  ['beach', 'ocean', 'seaside', 'shore', 'sea'],
  ['snow', 'snowy', 'snowman', 'sledding', 'sled'],
  ['hike', 'trail'],
  ['camping', 'tent', 'campfire'],
  ['bike', 'bicycle', 'cycling'],
  ['sleep', 'asleep', 'nap'],
  ['bath', 'bathtime', 'bathtub'],
  ['park', 'playground'],
  ['playground', 'jungle gym', 'monkey bars', 'swings', 'seesaw'],
  ['artwork', 'art', 'drawing', 'painting', 'coloring'],
  ['smile', 'grin'],
  ['laugh', 'giggle'],
  ['funny', 'silly', 'goofy'],
  ['graduation', 'graduate', 'grad'],
  ['wedding', 'bride', 'groom'],
  ['school', 'class', 'classroom'],
  ['puppy', 'pup', 'doggy'],
  ['kitten', 'kitty'],
  ['picnic', 'bbq', 'barbecue', 'cookout'],
  ['plane', 'airplane', 'airport'],
];

// Broad words and the narrower things they cover. Searching the broad word finds all of them.
export const CATEGORIES = {
  pet: ['dog', 'puppy', 'cat', 'kitten', 'hamster', 'guinea pig', 'rabbit', 'bunny', 'goldfish', 'parrot'],
  animal: ['dog', 'puppy', 'cat', 'kitten', 'bird', 'horse', 'cow', 'sheep', 'pig', 'goat', 'duck', 'chicken', 'rabbit', 'bunny', 'deer', 'fish', 'elephant', 'giraffe', 'zebra', 'bear', 'lion', 'tiger', 'monkey', 'zoo', 'farm'],
  dog: ['puppy', 'pup', 'doggy', 'retriever', 'labrador', 'poodle', 'beagle', 'terrier', 'spaniel', 'collie', 'shepherd', 'husky', 'corgi', 'pug', 'dachshund', 'bulldog'],
  cat: ['kitten', 'kitty', 'tabby'],
  sport: ['soccer', 'baseball', 'softball', 'basketball', 'football', 'hockey', 'tennis', 'golf', 'swimming', 'gymnastics', 'volleyball', 'lacrosse', 'skiing', 'skating', 'karate', 'dance', 'game'],
  holiday: ['christmas', 'xmas', 'halloween', 'thanksgiving', 'easter', 'hanukkah', 'new year', 'fourth of july', 'valentine'],
  food: ['cake', 'cupcake', 'pizza', 'ice cream', 'cookie', 'pancake', 'dinner', 'lunch', 'breakfast', 'picnic', 'bbq', 'sandwich', 'fruit'],
  vehicle: ['car', 'truck', 'bus', 'train', 'boat', 'plane', 'airplane', 'tractor', 'bike', 'bicycle', 'motorcycle'],
  flower: ['rose', 'daisy', 'sunflower', 'tulip', 'lily', 'bouquet'],
  toy: ['lego', 'doll', 'teddy', 'teddy bear', 'stuffed animal', 'ball', 'blocks', 'puzzle'],
  music: ['piano', 'guitar', 'violin', 'drum', 'singing', 'concert', 'recital'],
  water: ['pool', 'swimming', 'beach', 'lake', 'river', 'ocean', 'sprinkler', 'splash pad'],
};

// Words to leave as they are (stripping an "s" or "ing" would turn them into a different word).
const KEEP = new Set(['bus', 'gas', 'glass', 'grass', 'dress', 'class', 'christmas', 'xmas', 'news', 'lens', 'yes', 'this', 'his', 'is', 'us', 'was', 'has', 'kids', 'spring', 'swing', 'string', 'ring', 'king', 'wing', 'thing', 'sing', 'evening', 'morning', 'wedding', 'ceiling', 'pudding', 'during', 'nothing', 'something', 'everything', 'thanksgiving', 'bed', 'red', 'sled', 'shed', 'need', 'seed', 'feed', 'speed', 'weed']);

/** A word cut down to its root, so word forms meet: hugs/hugging/hugged → hug, puppies → puppy (hiking → hik; see wordForms). */
export function stem(word) {
  let w = String(word || '').toLowerCase();
  if (w.length < 4 || KEEP.has(w)) return w;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (/(sses|ches|shes|xes|zes)$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (KEEP.has(w)) return w;
  if (w.endsWith('ing') && w.length - 3 >= 3) w = undouble(w.slice(0, -3));
  else if (w.endsWith('ed') && w.length - 2 >= 3 && !w.endsWith('eed')) w = undouble(w.slice(0, -2));
  return w;
}
const undouble = (w) => (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz|ff)$/.test(w) ? w.slice(0, -1) : w);
const stemPhrase = (p) => p.split(' ').map(stem).join(' ');

/** Every likely written form of one word (or of the last word of a phrase), for matching whole words in text. */
export function wordForms(phrase) {
  const p = String(phrase || '').toLowerCase().trim();
  const words = p.split(' ');
  const last = words.pop();
  const head = words.length ? words.join(' ') + ' ' : '';
  const forms = new Set([last]);
  if (last.length >= 3 && !KEEP.has(last)) {
    // The plain word: "hugs" → hug, "hugging" → hug, "hiking" → hike, "puppies" → puppy.
    const root = stem(last);
    const bases = new Set([root]);
    if (/(ing|ed)$/.test(last) && !/(ing|ed)$/.test(root) && last.replace(/(ing|ed)$/, '') === root) bases.add(root + 'e');
    for (const b of bases) {
      if (b.length < 2) continue;
      forms.add(b);
      if (b.endsWith('y') && !/[aeiou]y$/.test(b)) forms.add(b.slice(0, -1) + 'ies');
      else forms.add(/(s|x|z|ch|sh)$/.test(b) ? b + 'es' : b + 's');
      if (b.endsWith('e')) { forms.add(b.slice(0, -1) + 'ing'); forms.add(b + 'd'); continue; }
      // hug → hugging, but cook → cooking.
      const x = /[^aeiou][aeiou][b-df-hj-np-tv]$/.test(b) && b.length <= 4 ? b + b.slice(-1) : b;
      forms.add(x + 'ing'); forms.add(x + 'ed');
    }
  }
  return [...forms].filter((f) => f.length > 1).map((f) => head + f);
}

const relatedIndex = new Map();
for (const group of RELATED) for (const w of group) {
  const k = stemPhrase(w);
  relatedIndex.set(k, [...new Set([...(relatedIndex.get(k) || []), ...group])]);
}
const categoryIndex = new Map(Object.entries(CATEGORIES).map(([k, list]) => [stemPhrase(k), list]));

/**
 * What a search for `term` should also find: { words: [...] } with the term itself first, then related words
 * and things in its category. `knownTags` (the site's tags) adds tags that are a form of any of them,
 * e.g. "hugging" when someone searched "hugs". `pets` is true when the term means pets (so pets the family
 * added, like Biscuit the dog, count too).
 */
export function similarTo(term, knownTags = []) {
  const t = String(term || '').toLowerCase().replace(/^[#@~]/, '').trim();
  const words = new Set([t]);
  const addRelated = (w) => { for (const r of relatedIndex.get(stemPhrase(w)) || []) words.add(r); };
  addRelated(t);
  const cat = categoryIndex.get(stemPhrase(t));
  if (cat) for (const c of cat) { words.add(c); addRelated(c); }
  // Tags already on the site that are another form of one of these words.
  const stems = new Set([...words].map(stemPhrase));
  const forms = new Set([...words].flatMap(wordForms));
  const tags = knownTags.filter((k) => { k = String(k).toLowerCase(); return forms.has(k) || stems.has(stemPhrase(k)); });
  return { words: [...words], tags, pets: stemPhrase(t) === 'pet' };
}

/** All the whole-word forms to look for in captions, tags and spotted labels. */
export function formsFor(similar) {
  const out = new Set();
  for (const w of similar.words) for (const f of wordForms(w)) out.add(f);
  for (const t of similar.tags) out.add(String(t).toLowerCase());
  return [...out];
}
