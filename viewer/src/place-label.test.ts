/** Destination labels, with invented streets and places at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAddressTiles, type AddressInput } from '../../tools/map/world/address.ts';
import type { AddressManifest } from '../../tools/map/world/address-format.ts';
import { AddressTiles, decodeAddressTile, type AddressTile } from './location.ts';
import { jsonBytes } from './test-source.ts';
import { localityAt, namedLabel, pointFallback, pointLabel, resolvePlaceLabel, townNear } from './place-label.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E + 500, n0: N + 500 };
const w = (e: number, n: number) => ({ x: e - origin.e0, z: origin.n0 - n });

const input: AddressInput = {
  addresses: [
    { street: 'Invented Lane', number: '3', place: '9999 Testville', e: E + 200, n: N + 515 },
    { street: 'Invented Lane', number: '5', place: '9999 Testville', e: E + 260, n: N + 515 },
  ],
  roads: [
    { cls: 'road4', name: 'Invented Lane', area: 'Testville', points: [E + 100, N + 500, 400, E + 900, N + 500, 400] },
    { cls: 'road6', ref: '12', points: [E + 100, N + 300, 400, E + 900, N + 300, 400] },
  ],
  exits: [],
  localities: [{ name: 'Testville', ring: [[E + 150, N + 450], [E + 950, N + 450], [E + 950, N + 950], [E + 150, N + 950]] }],
};
const built = buildAddressTiles(input, { originE: E, originN: N + 1000, size: 1000 }, { minE: E, minN: N, maxE: E + 1000, maxN: N + 1000 }, origin);
const tiles: AddressTile[] = [...built.values()].map((t) => decodeAddressTile(JSON.parse(JSON.stringify(t.tile))));
const at = (e: number, n: number, fallback?: string) => {
  const p = w(e, n);
  return pointLabel(tiles, p.x, p.z, fallback);
};

describe('destination label of a clicked point', () => {
  it('the address of the building clicked: street, number, postcode and locality', () => {
    assert.equal(at(E + 262, N + 518), 'Invented Lane 5, 9999 Testville');
    assert.equal(at(E + 198, N + 520), 'Invented Lane 3, 9999 Testville');
  });

  it('on a street with no house near: the street and the locality', () => {
    assert.equal(at(E + 800, N + 503), 'Invented Lane, Testville');
  });

  it('elsewhere in a settlement: the locality', () => {
    assert.equal(at(E + 600, N + 700), 'Testville');
  });

  it('a numbered road outside the settlements: its number', () => {
    assert.equal(at(E + 500, N + 303), 'Road 12');
  });

  it('nothing known: a neutral text, never coordinates', () => {
    assert.equal(at(E + 500, N + 200), pointFallback());
    assert.equal(at(E + 500, N + 200, 'Near Somewhere'), 'Near Somewhere');
    assert.equal(pointLabel([], 0, 0), 'Point on the map');
  });
});

describe('named places', () => {
  it('keep their name and get the locality when they do not name it', () => {
    assert.equal(namedLabel('Old Mill', 'Testville'), 'Old Mill, Testville');
    assert.equal(namedLabel('Testville station', 'Testville'), 'Testville station');
    assert.equal(namedLabel('Old Mill', ''), 'Old Mill');
    assert.equal(namedLabel('Station, Testville (XY)', 'Testville XY'), 'Station, Testville (XY)');
    assert.equal(namedLabel('Ecole de Testvillé', 'Testville'), 'Ecole de Testvillé');
    const p = w(E + 600, N + 700);
    assert.equal(localityAt(tiles, p.x, p.z), 'Testville');
  });

  it('wait for a tile that is not loaded yet', async () => {
    const manifest: AddressManifest = { files: 'nav/address/{x}_{y}.json', size: 1000, originX: E - origin.e0, originZ: origin.n0 - (N + 1000), tiles: [[0, 0]], counts: { addresses: 0, roads: 0, exits: 0, localities: 0 } };
    let fetches = 0;
    const loader = new AddressTiles(manifest, {
      fetch: async () => {
        fetches++;
        await new Promise((r) => setTimeout(r, 5));
        return jsonBytes(built.get('0_0')!.tile);
      },
    });
    const p = w(E + 262, N + 518);
    assert.equal(loader.near(p.x, p.z, 100).length, 0, 'not loaded yet');
    assert.equal(await resolvePlaceLabel(loader, p.x, p.z, { point: pointFallback() }), 'Invented Lane 5, 9999 Testville');
    assert.equal(await resolvePlaceLabel(loader, p.x, p.z, { named: 'Old Mill' }), 'Old Mill, Testville');
    assert.equal(fetches, 1);
  });
});

describe('the town a race is named after', () => {
  it('the settlement the point is in', () => {
    const p = w(E + 600, N + 700);
    assert.equal(townNear(tiles, p.x, p.z), 'Testville');
  });

  it('else the nearest settlement within reach', () => {
    const p = w(E + 500, N + 200);
    assert.equal(townNear(tiles, p.x, p.z), 'Testville');
    assert.equal(townNear(tiles, p.x, p.z, 100), '');
  });
});
