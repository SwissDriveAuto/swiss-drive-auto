import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pieceArea, PieceIndex, piecesMeet, stripOf, trianglesOf, without, type Piece } from './convex.ts';

const square = (x: number, y: number, side: number): Piece => [[x, y], [x + side, y], [x + side, y + side], [x, y + side]];
const total = (pieces: readonly Piece[]): number => pieces.reduce((s, p) => s + pieceArea(p), 0);

test('a polygon with a hole in triangles, far from the origin', () => {
  const ring = (p: Piece): Piece => [...p, p[0]!].map(([x, y]) => [x + 2600000, y + 1200000]);
  assert.ok(Math.abs(total(trianglesOf([ring(square(0, 0, 10)), ring(square(4, 4, 2))])) - 96) < 1e-6);
});

test('what stays of a piece where another one lies, whichever way it turns', () => {
  const hole = square(4, 4, 2);
  for (const other of [hole, [...hole].reverse()]) {
    const rest = without(square(0, 0, 10), other);
    assert.ok(Math.abs(total(rest) - 96) < 1e-9);
    assert.ok(rest.every((p) => !piecesMeet(p, hole)));
  }
  assert.deepEqual(without(square(0, 0, 2), square(-1, -1, 5)), []);
  const apart = square(2, 0, 2);
  assert.deepEqual(without(square(0, 0, 2), apart), [square(0, 0, 2)], 'one that only touches');
});

test('an index of a place knows of a lake only what lies there', () => {
  const lake = square(-1e6, -1e6, 2e6);
  const index = new PieceIndex([lake], { minE: 0, minN: 0, maxE: 100, maxN: 100 });
  assert.deepEqual([index.near(square(50, 50, 5)), index.near(square(500, 50, 5))], [[lake], []]);
});

test('an index cuts by all that lie near', () => {
  const index = new PieceIndex([stripOf([-50, 5], [90, 5], 1), stripOf([5, -50], [5, 90], 1)]);
  assert.ok(Math.abs(total(index.cut(square(0, 0, 10))) - 64) < 1e-9);
  assert.deepEqual([index.meets(square(20, 4, 1)), index.meets(square(20, 20, 5))], [true, false]);
});
