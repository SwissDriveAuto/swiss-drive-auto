/** Place search on an invented index. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLACE_KINDS, PLACES_FORMAT, type Place } from '../../tools/village/world/nav-format.ts';
import { checkPlaces, PlaceIndex } from './places.ts';

const k = (kind: (typeof PLACE_KINDS)[number]) => PLACE_KINDS.indexOf(kind);
const places: Place[] = [
  ['Alpha Town', k('town'), 0, 0, 5],
  ['Alpha Town Station', k('station'), 10, 0, 0],
  ['Via del Prato', k('street'), 100, 0, 800, 'Alpha Town'],
  ['Prato Basso', k('locality'), 500, 0, 2],
  ['Église Saint-Bénin', k('stop'), 900, 0, 0],
  ['Upper Alphaville', k('locality'), 2000, 0, 1],
];
const index = new PlaceIndex(checkPlaces({ format: PLACES_FORMAT, version: 1, places }));
const names = (q: string, near?: { x: number; z: number }) => index.search(q, 10, near).map((p) => p.name);

describe('place search', () => {
  it('puts whole names and name prefixes before word prefixes and other matches', () => {
    assert.deepEqual(names('alpha'), ['Alpha Town', 'Alpha Town Station', 'Upper Alphaville']);
    assert.deepEqual(names('prato'), ['Prato Basso', 'Via del Prato']);
    assert.deepEqual(names('lphav'), ['Upper Alphaville']);
  });

  it('ignores case, accents and punctuation', () => {
    assert.deepEqual(names('eglise saint benin'), ['Église Saint-Bénin']);
    assert.deepEqual(names('SAINT-BÉ'), ['Église Saint-Bénin']);
  });

  it('keeps the area of a street and gives nothing for an empty query', () => {
    assert.equal(index.search('via del')[0]!.area, 'Alpha Town');
    assert.deepEqual(names('  '), []);
    assert.throws(() => checkPlaces({ format: 'other' }));
  });
});
