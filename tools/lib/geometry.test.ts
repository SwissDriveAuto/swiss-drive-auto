import assert from 'node:assert/strict';
import { test } from 'node:test';
import { polygonIntersectsRect, rectsOverlap, rectToWgs84Bbox, wgs84BboxToRect, type MultiPolygon, type Rect } from './geometry.ts';

const rect = (minE: number, minN: number, maxE: number, maxN: number): Rect => ({ minE, minN, maxE, maxN });

// L-shaped polygon: 0..3000 x 0..1000 plus 0..1000 x 1000..3000, with a hole at 200..800 x 200..800.
const L: MultiPolygon = [
  [
    [
      [0, 0],
      [3000, 0],
      [3000, 1000],
      [1000, 1000],
      [1000, 3000],
      [0, 3000],
      [0, 0],
    ],
    [
      [200, 200],
      [800, 200],
      [800, 800],
      [200, 800],
      [200, 200],
    ],
  ],
];

test('rectsOverlap ignores touching edges', () => {
  assert.equal(rectsOverlap(rect(0, 0, 1, 1), rect(1, 0, 2, 1)), false);
  assert.equal(rectsOverlap(rect(0, 0, 1, 1), rect(0.5, 0.5, 2, 2)), true);
});

test('polygonIntersectsRect', () => {
  assert.equal(polygonIntersectsRect(L, rect(1500, 200, 1800, 800)), true, 'inside the long arm');
  assert.equal(polygonIntersectsRect(L, rect(2000, 2000, 2500, 2500)), false, 'in the concave corner');
  assert.equal(polygonIntersectsRect(L, rect(300, 300, 700, 700)), false, 'inside the hole');
  assert.equal(polygonIntersectsRect(L, rect(3000, 0, 4000, 1000)), false, 'only touching the edge');
  assert.equal(polygonIntersectsRect(L, rect(-100, 1500, 2000, 1600)), true, 'crossing with no vertex inside');
  assert.equal(polygonIntersectsRect(L, rect(-1000, -1000, 5000, 5000)), true, 'containing the polygon');
});

test('polygonIntersectsRect handles grid-aligned shapes that share edges', () => {
  const square: MultiPolygon = [[[[500, 0], [1500, 0], [1500, 1000], [500, 1000], [500, 0]]]];
  assert.equal(polygonIntersectsRect(square, rect(0, 0, 1000, 1000)), true);
  assert.equal(polygonIntersectsRect(square, rect(1000, 0, 2000, 1000)), true);
  assert.equal(polygonIntersectsRect(square, rect(1500, 0, 2500, 1000)), false);
  assert.equal(polygonIntersectsRect(square, rect(0, 1000, 1000, 2000)), false);
});

test('bbox conversions cover the input', () => {
  const r = rect(2600000, 1200000, 2601000, 1201000);
  const back = wgs84BboxToRect(rectToWgs84Bbox(r, 0));
  assert.ok(back.minE <= r.minE + 2 && back.maxE >= r.maxE - 2);
  assert.ok(back.minN <= r.minN + 2 && back.maxN >= r.maxN - 2);
});
