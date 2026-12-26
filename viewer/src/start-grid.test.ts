import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Place } from './split-place.ts';
import { startGrid } from './start-grid.ts';

/** An invented straight road north along x = `middle`. */
const road = (half: number, middle = 0, free: (p: Place) => boolean = () => true) => ({
  road: (x: number, z: number) => ({ x: middle, z, yaw: 0, distance: Math.abs(x - middle), half }),
  ground: () => 0,
  free,
});
const START = { x: 0, z: 0, yaw: 0 };
const round = (p: { x: number; z: number }) => [p.x, p.z].map((v) => Math.round(v * 100) / 100 + 0);

describe('the places at the start', () => {
  it('two are side by side on the line of a usual road, the first one on the left', () => {
    assert.deepEqual(startGrid(START, 2, road(3)).map(round), [[-1.5, 0], [1.5, 0]]);
  });

  it('two are one behind the other on a narrow road', () => {
    assert.deepEqual(startGrid(START, 2, road(2)).map(round), [[0, 0], [0, 8]]);
  });

  it('two are never in the same place, also where the road ends just behind the line', () => {
    const w = road(2);
    const ends = { ...w, road: (_x: number, z: number) => ({ x: 0, z: Math.min(z, 1), yaw: 0, distance: Math.max(0, z - 1), half: 2 }) };
    assert.deepEqual(startGrid(START, 2, ends).map(round), [[0, 0], [0, 8]]);
  });

  it('four fill the line and then the rows', () => {
    assert.deepEqual(startGrid(START, 4, road(3)).map(round), [[-1.5, 0], [1.5, 0], [-1.5, 8], [1.5, 8]]);
    assert.deepEqual(startGrid(START, 4, road(6)).map(round), [[-4.5, 0], [-1.5, 0], [1.5, 0], [4.5, 0]]);
  });

  it('all stay on the road when the start is at its edge', () => {
    const places = startGrid(START, 4, road(4, -2.5));
    assert.ok(places.every((p) => Math.abs(p.x + 2.5) <= 3.1 + 1e-9), JSON.stringify(places));
  });

  it('off the road all stand on the line', () => {
    assert.deepEqual(startGrid(START, 4, { ...road(3), road: () => undefined }).map(round), [[-4.5, 0], [-1.5, 0], [1.5, 0], [4.5, 0]]);
  });

  it('turn with the start, and with the road behind it', () => {
    const places = startGrid({ x: 0, z: 0, yaw: Math.PI / 2 }, 2, { ...road(3), road: () => undefined });
    // to the west: the left is the south
    assert.deepEqual(places.map(round), [[0, 1.5], [0, -1.5]]);
  });

  it('leave out a place where something stands, but always give a place to everybody', () => {
    assert.deepEqual(startGrid(START, 2, road(3, 0, (p) => p.x < 0 || p.z > 1)).map(round), [[-1.5, 0], [-1.5, 8]]);
    assert.equal(startGrid(START, 4, road(3, 0, () => false)).length, 4);
  });
});
