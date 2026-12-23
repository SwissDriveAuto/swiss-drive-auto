import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { wallFaces } from './wall-faces.ts';
import type { P2 } from './wall-rings.ts';

const line = (...points: number[]): P2[] => Array.from({ length: points.length / 2 }, (_, i) => [2600000 + points[i * 2]!, 1200000 + points[i * 2 + 1]!]);
const size = (ring: readonly (readonly [number, number])[]): number => Math.abs(ring.slice(1).reduce((s, p, i) => s + (ring[i]![0] - 2600000) * (p[1] - 1200000) - (p[0] - 2600000) * (ring[i]![1] - 1200000), 0)) / 2;
const total = (r: ReturnType<typeof wallFaces>): number => r.areas.reduce((s, a) => s + size(a[0]!) - a.slice(1).reduce((t, h) => t + size(h), 0), 0);
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 0.02, `${a}, not ${b}`);

describe('the walls that the survey has as lines', () => {
  it('are the edges of a wall: drawn as one line, or side by side', () => {
    const one = wallFaces([line(0, 0, 20, 0, 20, 0.4, 0, 0.4, 0, 0)]);
    assert.deepEqual([one.areas.length, one.lines.length], [1, 0]);
    near(total(one), 8);
    const four = wallFaces([line(0, 0, 20, 0), line(20, 0.4, 20, 0), line(0, 0.4, 20, 0.4), line(0, 0, 0, 0.4)]);
    assert.deepEqual([four.areas.length, four.lines.length], [1, 0]);
    near(total(four), 8);
  });

  it('may be open where the wall meets a house', () => {
    const r = wallFaces([line(0, 0, 20, 0), line(20, 0, 20, 0.4, 0.3, 0.4)]);
    assert.deepEqual([r.areas.length, r.lines.length], [1, 0]);
    assert.ok(total(r) > 7.8 && total(r) <= 8, `${total(r)}`);
  });

  it('may begin on the middle of another line', () => {
    // a wall along x, and one that leaves it to the north
    const r = wallFaces([line(0, 0, 20, 0, 20, 0.4), line(20, 0.4, 0, 0.4), line(0, 0.4, 0, 0), line(8, 0.4, 8, 9, 8.4, 9, 8.4, 0.4)]);
    assert.equal(r.lines.length, 0);
    near(total(r), 8 + 0.4 * 8.6);
  });

  it('go around a yard', () => {
    const r = wallFaces([line(0, 0, 30, 0, 30, 30), line(30, 30, 0, 30, 0, 0), line(0.4, 0.4, 29.6, 0.4, 29.6, 29.6), line(29.6, 29.6, 0.4, 29.6, 0.4, 0.4)]);
    assert.equal(r.areas.length, 1);
    near(total(r), 900 - 29.2 ** 2);
    assert.equal(r.lines.length, 0);
  });

  it('are found where both sides go on', () => {
    // both ends open, far from each other: 40 cm apart, but with a third line in the way at one end
    const r = wallFaces([line(0, 0, 10, 0, 20, 5), line(0, 0.4, 9.9, 0.4, 19.8, 5.35), line(-0.6, -3, -0.6, 3)]);
    assert.ok(total(r) > 7.5 && total(r) < 9.5, `${total(r)}`);
  });

  it('stay lines when they enclose nothing narrow', () => {
    const lines = [line(0, 0, 10, 0, 10, 8), line(10, 8, 0, 8, 0, 0), line(40, 0, 50, 0)];
    const r = wallFaces(lines);
    assert.equal(r.areas.length, 0);
    assert.deepEqual(r.lines, lines);
  });
});
