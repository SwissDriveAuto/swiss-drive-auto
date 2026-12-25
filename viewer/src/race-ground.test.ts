import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoadCentreline, RoadLinesFile, RoadSurface } from '../../tools/map/types.ts';
import { looseShare } from './race-ground.ts';
import { newRace, type RaceDoc } from './race-model.ts';

const road = (surface: RoadSurface, x: number, x2: number, z = 0): RoadCentreline => ({ kind: '4m Strasse', surface, width: 4, carried: false, points: [x, 0, z, x2, 0, z] });
const file = (...lines: RoadCentreline[]) => [{ lines } as RoadLinesFile];
const gate = (x: number, z = 0) => ({ x, z, yaw: -Math.PI / 2 });
/** East from (0, 0) to a finish at `x`. */
const race = (x: number, more: Partial<RaceDoc> = {}): RaceDoc => ({ ...newRace('Sample', { format: 'test', version: 1, data: '' }), start: gate(0), finish: gate(x), ...more });
const straight = () => undefined;

describe('the ground of a race', () => {
  it('a paved road is none of it; half a track is half', async () => {
    assert.equal(await looseShare(race(1000), straight, async () => file(road('paved', 0, 1000))), 0);
    assert.equal(await looseShare(race(1000), straight, async () => file(road('paved', 0, 500), road('track', 500, 1000))), 0.5);
    assert.equal(await looseShare(race(1000), straight, async () => file(road('track', 0, 1000), road('paved', 0, 1000, 2))), 0, 'beside each other: the paved one');
  });

  it('a way without a road is open ground, but not a gap in the drawn roads of a route', async () => {
    const files = async () => file(road('paved', 0, 750));
    assert.equal(await looseShare(race(1000), straight, files), 0.25);
    assert.equal(await looseShare(race(1000), () => [0, 0, 0, 1000, 0, 0], files), 0);
    // the nearest road is far beside the gates: the way to it and back is no route
    assert.equal(await looseShare(race(100), () => [50, 0, 300], async () => file(road('paved', 0, 100, 300))) > 0.9, true);
  });

  it('counts one lap, and only what is on the map', async () => {
    const asked: number[] = [];
    const circuit = race(0, { kind: 'circuit', laps: 5, checkpoints: [gate(400)] });
    const share = await looseShare(circuit, straight, async (x) => (asked.push(x), x < 200 ? file(road('path', 0, 200)) : undefined));
    assert.equal(share, 1);
    assert.equal(asked.length, 32);
    assert.equal(await looseShare(circuit, straight, async () => undefined), 0);
    assert.equal(await looseShare(circuit, straight, async () => []), 1, 'a part of the map without any road');
  });
});
