import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wgs84ToLv95 } from '../../tools/lib/lv95.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { inSwitzerland, lv95InSwitzerland } from './in-switzerland.ts';

// round latitudes and longitudes, no real place meant
const INSIDE: Record<string, [number, number]> = { middle: [47, 8], west: [46.6, 6.7], south: [46.5, 8.7], east: [46.7, 10], Liechtenstein: [47.15, 9.55] };
const NEIGHBOURS: Record<string, [number, number]> = { France: [47, 6], Italy: [45.5, 9], Germany: [48, 8], Austria: [47.25, 10], 'the German enclave': [47.697, 8.69] };
const FAR: Record<string, [number, number]> = { 'British Isles': [52, 0], Baltic: [55, 25], Australia: [-34, 151], 'zero point': [0, 0] };

test('Switzerland and Liechtenstein are inside, their neighbours and the enclaves outside', () => {
  for (const [places, want] of [[INSIDE, true], [NEIGHBOURS, false]] as const)
    for (const [name, [lat, lon]] of Object.entries(places)) {
      const { e, n } = wgs84ToLv95({ lat, lon });
      assert.equal(lv95InSwitzerland(e, n), want, name);
    }
});

test('a world in its own local frame knows it too, wherever it is', () => {
  const origin = { e0: 5500000, n0: 5200000 };
  for (const [places, want] of [[INSIDE, true], [NEIGHBOURS, false], [FAR, false]] as const)
    for (const [name, [lat0, lon0]] of Object.entries(places)) assert.equal(inSwitzerland(origin, { kind: 'tmerc', lat0, lon0, ...origin } satisfies LocalFrame)(0, 0), want, name);
});

test('one world across the border has both sides (x east, z south)', () => {
  const at = wgs84ToLv95({ lat: 47.15, lon: 9.55 });
  const inside = inSwitzerland({ e0: at.e, n0: at.n });
  assert.ok(inside(0, 0));
  assert.ok(!inside(10000, 0), 'Austria, 10 km to the east');
  assert.ok(inside(-10000, 0), 'Switzerland, over the line between the two countries');
});
