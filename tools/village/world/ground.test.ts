import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ClassRaster, offsetLine, widenRect } from './ground.ts';
import { decodeGround, encodeGround, GROUND_CHANNELS, groundShare } from './ground-format.ts';

const E = 2600000;
const N = 1200000;
const rect = { minE: E, minN: N, maxE: E + 100, maxN: N + 100 };
const ring = (e0: number, n0: number, e1: number, n1: number) => [E + e0, N + n0, E + e1, N + n0, E + e1, N + n1, E + e0, N + n1, E + e0, N + n0];

describe('ground raster', () => {
  it('fills polygons by area, with holes, at the right place (row 0 at the north)', () => {
    const r = new ClassRaster(rect, 100);
    r.fillPolygon([ring(10, 10, 60, 60), ring(20, 20, 30, 30)], 'forest');
    const forest = r.data.filter((v) => v === 1).length;
    assert.equal(forest, 50 * 50 - 10 * 10);
    // the sample at E+15, N+55 lies in row 44 (from the north), column 15
    assert.equal(r.data[44 * 100 + 15], 1);
    assert.equal(r.data[(100 - 25) * 100 + 25], 0, 'the hole');
  });

  it('gives each image pixel the share of its samples, and strokes lines at their width', () => {
    const r = new ClassRaster(rect, 100);
    r.fillPolygon([ring(0, 0, 50, 100)], 'water');
    // a 2 m wide road along N + 75, from E + 60 to E + 90
    r.strokeLine([E + 60, N + 75, 0, E + 90, N + 75, 0], 3, 2, 'asphalt');
    const { a, b } = r.shares(4);
    const tile = { size: 25, a, b, trees: new Uint16Array() };
    assert.equal(groundShare(tile, 'water', 5, 5), 1);
    assert.equal(groundShare(tile, 'water', 20, 5), 0);
    // pixel (18, 6) covers E+72…76, N+72…76: the road covers N+74…76, half of it
    assert.ok(Math.abs(groundShare(tile, 'asphalt', 18, 6) - 0.5) < 0.01);
    assert.equal(GROUND_CHANNELS.length, 8);
  });

  it('round-trips a ground file', () => {
    const size = 4;
    const a = Uint8Array.from({ length: size * size * 4 }, (_, i) => i);
    const b = Uint8Array.from({ length: size * size * 4 }, (_, i) => 255 - i);
    const trees = Uint16Array.from([1, 2, 65535, 0]);
    const back = decodeGround(encodeGround({ size, a, b, trees }));
    assert.deepEqual(back, { size, a, b, trees });
    assert.throws(() => decodeGround(new Uint8Array(20)), /not a ground file/);
  });

  it('widens building rectangles and moves lines to their right', () => {
    const w = widenRect([0, 0, 10, 0, 10, 5, 0, 5], 2);
    assert.deepEqual(w.map((v) => Math.round(v * 1000) / 1000), [-2, -2, 12, -2, 12, 7, -2, 7]);
    // heading north: the right is east
    assert.deepEqual(offsetLine([0, 0, 1, 0, 10, 1], 3), [3, 0, 1, 3, 10, 1]);
  });
});
