/** Place search on an invented index. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLACE_KINDS, PLACES_FORMAT, type Place } from '../../tools/map/world/nav-format.ts';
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

  it('finds the nearest of the places with exactly a name, one without a map last', () => {
    const same = new PlaceIndex(
      checkPlaces({ format: PLACES_FORMAT, version: 1, places: [['Zürn', k('locality'), 0, 0, 1], ['Zürn', k('stop'), 900, 0, 0, 'Alpha Town'], ['Zürnau', k('town'), 500, 0, 5]] }),
      undefined,
      { file: checkPlaces({ format: PLACES_FORMAT, version: 1, places: [['Zürn', k('town'), 9000, 0, 3], ['Fernau', k('town'), 9500, 0, 3]] }), reaches: () => false },
    );
    assert.equal(same.named('zurn', { x: 100, z: 0 })?.x, 0);
    assert.equal(same.named(' ZÜRN ', { x: 600, z: 0 })?.x, 900);
    assert.equal(same.named('Zürn', { x: 9000, z: 0 })?.x, 900);
    assert.equal(same.named('Fernau', { x: 0, z: 0 })?.noMap, true);
    for (const text of ['Zür', 'Zürn West', '', '…', '()']) assert.equal(same.named(text, { x: 0, z: 0 }), undefined, text);
  });

  it('keeps the area of a street and gives nothing for an empty query', () => {
    assert.equal(index.search('via del')[0]!.area, 'Alpha Town');
    assert.deepEqual(names('  '), []);
    assert.throws(() => checkPlaces({ format: 'other' }));
  });
});

describe('country places', () => {
  const town = PLACE_KINDS.indexOf('town');
  const locality = PLACE_KINDS.indexOf('locality');
  const file = (places: Place[]) => ({ format: PLACES_FORMAT, version: 1 as const, places });
  const loaded = file([['Eckdorf', locality, 100, 100, 3]]);
  const country = file([
    // the same place as the loaded one, a municipality 300 m away: listed once
    ['Eckdorf', town, 400, 100, 4],
    // reachable (the world can open its block): a teleport target
    ['Nordeck', town, 30000, 0, 5],
    // nowhere the world reaches: found, no map
    ['Fernwald', town, -90000, 0, 8],
  ]);

  it('adds the country places the map does not list: reachable ones far, the rest without a map', () => {
    const index = new PlaceIndex(loaded, undefined, { file: country, reaches: (x) => x > 0 });
    assert.deepEqual(
      index.places.map((p) => [p.name, !!p.far, !!p.noMap]),
      [
        ['Eckdorf', false, false],
        ['Nordeck', true, false],
        ['Fernwald', false, true],
      ],
    );
    assert.equal(index.search('fernwald')[0]?.noMap, true);
  });

  it('without reaches, every country place beyond the loaded index has no map', () => {
    const index = new PlaceIndex(loaded, undefined, { file: country });
    assert.deepEqual(index.places.filter((p) => p.noMap).map((p) => p.name), ['Nordeck', 'Fernwald']);
  });
});
