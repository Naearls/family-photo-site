import { describe, it, expect } from 'vitest';
import { matchPets } from '../public/pets.js';

const v = (a, b) => Array.from({ length: 1280 }, (_, i) => (i === 0 ? a : i === 1 ? b : 0));

describe('each pet on one animal per photo', () => {
  const rex = { id: 1, name: 'Rex', pet: 1, descriptors: [v(1, 0)] };
  const tom = { id: 2, name: 'Tom', pet: 1, descriptors: [v(0, 1)] };

  it('gives a pet to the most alike animal only', () => {
    const r = matchPets([rex, tom], [v(1, 0.3), v(1, 0.05)]);
    expect(r.map((m) => m?.person.name ?? null)).toEqual([null, 'Rex']);
  });

  it('leaves out pets already marked and animals already named', () => {
    const r = matchPets([rex, tom], [v(1, 0.05), v(1, 0.1)], { taken: [1], skip: [true, false] });
    expect(r).toEqual([null, null]);
  });
});
