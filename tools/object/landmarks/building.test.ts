import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error: a script without types
import { Landmark } from './building.mjs';

type Point = [number, number, number];

/** A wall 20 m long from west to east: a parapet 0.5 m thick and 7 m high on its south side, a walk at 5 m behind it. */
function wall() {
  const m = new Landmark([0, 0]);
  const quad = (a: Point, b: Point, c: Point, d: Point, normal: Point) => [{ points: [a, b, c], normal }, { points: [a, c, d], normal }];
  m.bodies.set('ID_WALL', [
    ...quad([0, 0, 0], [20, 0, 0], [20, 0, 7], [0, 0, 7], [0, -1, 0]),
    ...quad([0, 0, 7], [20, 0, 7], [20, 0.5, 7], [0, 0.5, 7], [0, 0, 1]),
    ...quad([20, 0.5, 5], [0, 0.5, 5], [0, 0.5, 7], [20, 0.5, 7], [0, 1, 0]),
    ...quad([0, 0.5, 5], [20, 0.5, 5], [20, 2, 5], [0, 2, 5], [0, 0, 1]),
    ...quad([20, 2, 0], [0, 2, 0], [0, 2, 5], [20, 2, 5], [0, 1, 0]),
  ]);
  return m;
}
const heights = (m: { surfaces: Map<string, { points: Point[] }[]> }) => m.surfaces.get('stone')!.flatMap((t) => t.points);

test('the parapet of a wall is its outer edge, from left to right from outside', () => {
  const lines = wall().parapets('WALL');
  assert.deepEqual(lines, [{ points: [[0, 0, 7], [20, 0, 7]], free: false }]);
});

test('a parapet gets lower with its inner edge, the walk stays', () => {
  const m = wall();
  m.lower('WALL', m.parapets('WALL'), 1.2);
  const tops = new Set(m.faces('WALL').flatMap((f: { points: Point[] }) => f.points.map((p) => p[2])));
  assert.deepEqual([...tops].sort(), [0, 5, 5.8]);
});

test('merlons stand along the line and an overhang stands out to the outside', () => {
  const m = wall();
  m.battlements([[0, 0, 7], [20, 0, 7]], { height: 1.2, swallow: false, colour: 0 });
  const merlons = heights(m);
  assert.ok(Math.abs(Math.max(...merlons.map((p) => p[2])) - 8.2) < 1e-6);
  assert.ok(merlons.every((p) => p[0] > -1e-6 && p[0] < 20 + 1e-6 && p[1] > -1e-6 && p[1] < 0.45 + 1e-6));
  const over = wall();
  const front = over.overhang([[0, 0, 7], [20, 0, 7]], { out: 0.4, under: 1, colour: 0 });
  assert.deepEqual(front.map((p: Point) => p.map((v) => Math.round(v * 100) / 100)), [[0, -0.4, 7], [20, -0.4, 7]]);
  assert.ok(heights(over).every((p) => p[1] > -0.4 - 1e-6 && p[1] < 1e-6));
});
