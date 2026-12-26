import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newRace, type RaceDoc } from './race-model.ts';
import { racePlaces, settlementsOf, type Settlement } from './race-places-at.ts';

/** Public places, LV95. */
const AT = {
  bern: [2_600_000, 1_199_800],
  thun: [2_614_600, 1_178_500],
  vaduz: [2_758_000, 1_223_000],
  lakeOfZurich: [2_686_600, 1_237_700],
  italy: [2_680_000, 1_060_000],
} as const;
type Place = readonly [e: number, n: number];

function race(kind: RaceDoc['kind'], start: Place, checkpoints: readonly Place[], finish?: Place): RaceDoc {
  const origin = { e0: 2_600_000, n0: 1_200_000 };
  const pose = ([e, n]: Place) => ({ x: e - origin.e0, z: origin.n0 - n, yaw: 0 });
  const r = newRace('Made up', { format: 'yourmap-world', version: 2, origin, data: 'invented 2026' }, new Date('2026-01-01T00:00:00Z'), () => 0.5);
  return { ...r, kind, start: pose(start), checkpoints: checkpoints.map(pose), ...(finish ? { finish: pose(finish) } : {}) };
}
const near = ([e, n]: Place, de: number, dn = 0): Place => [e + de, n + dn];
const settlement = (name: string, [e, n]: Place, rank = 3): Settlement => ({ name, e, n, rank });

const BERN = { town: 'Bern', canton: 'BE', country: 'CH' };
const THUN = { town: 'Thun', canton: 'BE', country: 'CH' };

describe('the places of a race', () => {
  it('a sprint: start, finish, and each town with a gate once, in their order', () => {
    const r = race('sprint', AT.bern, [near(AT.bern, 50), AT.thun, near(AT.thun, 50)], AT.bern);
    assert.deepEqual(racePlaces(r, []), { start: BERN, gates: [BERN, THUN], finish: BERN });
  });

  it('no town is guessed between two gates', () => {
    assert.deepEqual(racePlaces(race('sprint', AT.bern, [], AT.vaduz), [])!.gates, [BERN, { town: 'Vaduz', country: 'LI' }]);
  });

  it('a circuit has the town farthest from its start; none when that is its own', () => {
    assert.deepEqual(racePlaces(race('circuit', AT.bern, [near(AT.bern, 60), AT.thun, near(AT.bern, -60)]), []), { start: BERN, gates: [BERN, THUN], farthest: THUN });
    assert.deepEqual(racePlaces(race('circuit', AT.bern, [near(AT.bern, 60), near(AT.bern, -60)]), []), { start: BERN, gates: [BERN] });
  });

  it('on a lake there is the country and no town, also with a town near', () => {
    assert.deepEqual(racePlaces(race('sprint', AT.lakeOfZurich, [], AT.bern), [settlement('Beside the lake', near(AT.lakeOfZurich, 1500), 5)])!.start, { country: 'CH' });
  });

  it('abroad: the nearest town within 3 km and the country; no hamlet as a town, and none of Switzerland', () => {
    const start = (...s: Settlement[]) => racePlaces(race('sprint', AT.italy, [], AT.bern), s)!.start;
    assert.deepEqual(start(settlement('Far town', near(AT.italy, 2900)), settlement('Near town', near(AT.italy, 2000)), settlement('Hamlet', near(AT.italy, 1500), 1)), { town: 'Near town', country: 'IT' });
    assert.deepEqual(start(settlement('Too far', near(AT.italy, 3100))), { country: 'IT' });
  });

  it('the village at an end, only of the same municipality, and not when it has the name of the town', () => {
    const start = (...s: Settlement[]) => racePlaces(race('sprint', AT.bern, [], AT.thun), s)!.start;
    assert.deepEqual(start(settlement('Village', near(AT.bern, 300), 0), settlement('Bern', near(AT.bern, 400), 6)), { ...BERN, village: 'Village' });
    assert.deepEqual(start(settlement('Bern', near(AT.bern, 300), 6), settlement('Village', near(AT.bern, 400), 0)), BERN);
    assert.deepEqual(start(settlement('Too far', near(AT.bern, 1100), 0)), BERN);
  });

  it('a map with a frame of its own has no places', () => {
    const r = race('sprint', AT.bern, [], AT.thun);
    r.package = { ...r.package, origin: { e0: 0, n0: 0 } };
    assert.deepEqual(racePlaces(r, []), { start: {}, finish: {}, gates: [] });
  });

  it('the settlements of a places file are its towns and localities, in LV95', () => {
    const places: Parameters<typeof settlementsOf>[0]['places'] = [['Town', 0, 100, -200, 4], ['Locality', 1, 0, 0, 1], ['Station', 2, 0, 0, 0]];
    assert.deepEqual(settlementsOf({ origin: { e0: 2_600_000, n0: 1_200_000 }, places }), [{ name: 'Town', e: 2_600_100, n: 1_200_200, rank: 4 }, { name: 'Locality', e: 2_600_000, n: 1_200_000, rank: 1 }]);
    assert.deepEqual(settlementsOf({ places }), []);
  });
});
