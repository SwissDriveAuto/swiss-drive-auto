import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roadStrokes, type MapRoads } from './minimap-roads.ts';
import type { Segment } from './roadnet.ts';

type Piece = [ax: number, az: number, bx: number, bz: number, surface?: Segment['surface'], half?: number];
const roads = (...pieces: Piece[]): MapRoads => ({
  forEachNear: (_x, _z, _r, fn) => pieces.forEach(([ax, az, bx, bz, surface = 'paved', half = 3]) => fn({ ax, az, bx, bz, surface, half } as Segment)),
});

test('pieces of a road that follow one another are one line, in pixels from the north-west corner', () => {
  const [stroke, ...more] = roadStrokes(roads([0, 0, 10, 0], [10, 0, 20, 5], [50, 50, 60, 50]), { x: 0, z: 0 }, 100, 2, 1, 260);
  assert.deepEqual(more, []);
  assert.deepEqual(stroke!.lines, [[200, 200, 220, 200, 240, 210], [300, 300, 320, 300]]);
  assert.equal(stroke!.width, 12);
});

test('thousands of pieces are drawn in a few strokes', () => {
  const many: Piece[] = Array.from({ length: 5000 }, (_, i) => [i, i % 70, i + 1, i % 70, i % 5 ? 'paved' : 'track', 1 + (i % 7) * 0.31]);
  const strokes = roadStrokes(roads(...many), { x: 0, z: 0 }, 1800, 0.17, 2, 1200);
  assert.ok(strokes.length < 10, `${strokes.length} strokes`);
  assert.equal(strokes.reduce((n, s) => n + s.lines.reduce((k, l) => k + l.length / 2 - 1, 0), 0), 5000);
});

test('streets lie over tracks and paths, and wide ones over narrow ones', () => {
  const strokes = roadStrokes(roads([0, 0, 1, 0, 'paved', 8], [0, 0, 1, 0, 'path'], [0, 0, 1, 0, 'paved', 3], [0, 0, 1, 0, 'track']), { x: 0, z: 0 }, 100, 1, 2, 260);
  assert.deepEqual(strokes.map((s) => `${s.surface} ${s.width}`), ['path 6', 'track 6', 'paved 6', 'paved 16']);
});

test('from high up there are no paths, and every road can still be seen', () => {
  const strokes = roadStrokes(roads([0, 0, 1, 0, 'path'], [0, 0, 1, 0, 'paved', 1]), { x: 0, z: 0 }, 1800, 0.05, 2, 1200);
  assert.deepEqual(strokes.map((s) => [s.surface, s.width]), [['paved', 2]]);
});
