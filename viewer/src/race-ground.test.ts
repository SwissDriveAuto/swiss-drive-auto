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
  it('a road, a track and a path are none of it', async () => {
    assert.equal(await looseShare(race(1000), straight, async () => file(road('paved', 0, 1000))), 0);
    assert.equal(await looseShare(race(1000), straight, async () => file(road('paved', 0, 500), road('track', 500, 750), road('path', 750, 1000))), 0);
  });

  it('a way without a road is open ground, but not a gap in the drawn roads of a route', async () => {
    const files = async () => file(road('paved', 0, 750));
    assert.equal(await looseShare(race(1000), straight, files), 0.25);
    assert.equal(await looseShare(race(1000), () => [0, 0, 0, 1000, 0, 0], files), 0);
    // the nearest road is far beside the gates: nobody takes it
    assert.equal(await looseShare(race(100), () => [0, 300, 0, 100, 300, 0], async () => file(road('paved', 0, 100, 300))), 1);
  });

  it('a square or a car park beside the roads is none of it, and is asked for only where no road is', async () => {
    const asked: number[] = [];
    const hardAt = async (x: number) => (asked.push(x), x < 900 ? 'paved' : undefined);
    assert.equal(await looseShare(race(1000), straight, async () => file(road('track', 0, 500)), hardAt), 0.1);
    assert.ok(asked.length === 20 && asked.every((x) => x > 500), asked.join());
  });

  it('counts one lap, and only what is on the map', async () => {
    const asked: number[] = [];
    const circuit = race(0, { kind: 'circuit', laps: 5, checkpoints: [gate(400)] });
    const share = await looseShare(circuit, straight, async (x) => (asked.push(x), x < 200 ? [] : undefined));
    assert.equal(share, 1);
    assert.equal(asked.length, 32);
    assert.equal(await looseShare(circuit, straight, async () => undefined), 0);
    assert.equal(await looseShare(circuit, straight, async () => []), 1, 'a part of the map without any road');
  });
});
