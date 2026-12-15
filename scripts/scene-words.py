# Makes public/scene-words.js: the phrases the in-browser picture model (MobileCLIP-S0, public/scenes.js)
# compares each photo with, already turned into numbers, so browsers only need the small picture half of
# the model and never the 170 MB text half.
#
# Only needed when the phrases below change (then raise LABELS_VERSION in public/labels.js so every photo
# is looked at again). Run from the repository folder:
#   python3 -m venv /tmp/sw && /tmp/sw/bin/pip install onnxruntime tokenizers numpy
#   /tmp/sw/bin/python scripts/scene-words.py
# It downloads the model's text half and word list from Hugging Face (the same pinned version as
# scripts/vendor.mjs) into /tmp/scene-words-model.
import base64, hashlib, json, os, urllib.request
import numpy as np, onnxruntime as ort
from tokenizers import Tokenizer

REPO = 'https://huggingface.co/Xenova/mobileclip_s0/resolve/757d59c9c6870a76a4b0306f05f5061bca15c39f/'
FILES = {'tokenizer.json': None, 'onnx/text_model.onnx': 'f6e9bd5742bfc515889e901634d8a2ff2a57fab8564e4ad3760e800b1a51b77c'}

# What to look for. Each label is found through a few phrases (a photo matching any of them counts).
LABELS = {
  'playground': ['a photo of a playground', 'a photo of a child on a playground slide', 'a photo of a child on a swing',
                 'a photo of a jungle gym', 'a photo of a child on a seesaw', 'a photo of playground equipment in a park',
                 'a photo of an indoor play area with a ball pit'],
  'artwork': ["a photo of a child's drawing", 'a photo of a kid holding up a drawing they made', 'a photo of crayon art on paper',
              "a photo of a child's painting", 'a photo of a hand-drawn picture'],
}
# Everything else a family photo might be. A label only counts when its phrases fit the photo far better
# than all of these, which keeps parks, classrooms, posters and signs from being called the above.
OTHER = ['a photo of a park', 'a photo of a backyard', 'a photo of a lawn', 'a photo of a beach', 'a photo of a kitchen',
  'a photo of a living room', 'a photo of a classroom', 'a photo of an amusement park', 'a photo of a toy room',
  'a photo of a bedroom', 'a photo of a swimming pool', 'a photo of a child', 'a photo of a toddler', 'a photo of a family',
  'a photo of a baby', 'a photo of a dog', 'a photo of food', 'a photo of a poster', 'a photo of a sign',
  'a photo of a person holding a sign', 'a photo of a book', 'a photo of a coloring book', 'a photo of a worksheet',
  'a photo of a painting in a museum', 'a photo of a street', 'a photo of a city', 'a photo of a sports game',
  'a photo of a picnic', 'a photo of a forest', 'a photo of a building', 'a photo of a car', 'a photo of people',
  'a photo of a birthday party', 'a photo of a restaurant', 'a photo of a bathroom', 'a photo of a store',
  'a photo of a field', 'a photo of snow', 'a photo of a document', 'a photo of a whiteboard', 'a photo of a computer',
  'a photo of a cat', 'a photo of a train', 'a photo of an airplane', 'a photo of a horse', 'a photo of a boat',
  'a photo of a skatepark', 'a photo of a water park', 'a photo of a fence', 'a photo of a toy', 'a photo of a park bench',
  'a photo of a zoo', 'a photo of animals at the zoo', 'a photo of a skateboarder', 'a photo of a cake',
  'a photo of a garden', 'a photo of trees', 'a photo of a sculpture']

DIR = '/tmp/scene-words-model/'
for f, sha in FILES.items():
    path = DIR + f
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        urllib.request.urlretrieve(REPO + f, path + '.part')
        os.rename(path + '.part', path)
    if sha and hashlib.sha256(open(path, 'rb').read()).hexdigest() != sha:
        raise SystemExit(f'{f} is not the expected file')

tok = Tokenizer.from_file(DIR + 'tokenizer.json')
model = ort.InferenceSession(DIR + 'onnx/text_model.onnx')
phrases = [(label, p) for label, ps in LABELS.items() for p in ps] + [('', p) for p in OTHER]
ids = [tok.encode(p).ids[:77] for _, p in phrases]
ids = np.array([i + [0] * (77 - len(i)) for i in ids], dtype=np.int64)
vec = model.run(None, {'input_ids': ids})[0]
vec /= np.linalg.norm(vec, axis=1, keepdims=True)
# Stored as whole numbers from -127 to 127 (one scale per phrase): a quarter of the size, same results.
scale = np.abs(vec).max(axis=1) / 127
q = np.round(vec / scale[:, None]).astype(np.int8)

out = '''// Made by scripts/scene-words.py: don't edit by hand. The phrases public/scenes.js compares each photo
// with (MobileCLIP-S0 text side), as 512 numbers each, stored as signed bytes times a scale.
export const SCENE_PHRASES = %s;
export const SCENE_SCALES = %s;
export const SCENE_VECTORS = '%s';
''' % (json.dumps([[l, p] for l, p in phrases], indent=0).replace('\n', ' ').replace('[ ', '[').replace(' ]', ']'),
       json.dumps([float('%.6g' % s) for s in scale]),
       base64.b64encode(q.tobytes()).decode())
open(os.path.join(os.path.dirname(__file__), '..', 'public', 'scene-words.js'), 'w').write(out)
print(f'{len(phrases)} phrases written to public/scene-words.js')
