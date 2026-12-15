/** The terrain tile format of world packages (version 2): heights only, the mesh made from the post count. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeTerrain, encodeTerrain, skirtBorder, terrainIndices, terrainPositions, terrainUvs } from './terrain-format.ts';

describe('terrain format', () => {
  it('round-trips heights within half a step', () => {
    const n = 20;
    const heights = Array.from({ length: (n + 1) ** 2 }, (_, k) => 300 + 40 * Math.sin(k / 7) + (k % (n + 1)) * 0.37);
    const t = decodeTerrain(encodeTerrain({ n, skirt: 24, heights }));
    assert.equal(t.n, n);
    assert.equal(t.skirt, 24);
    const step = (Math.max(...heights) - Math.min(...heights)) / 65535;
    heights.forEach((h, k) => assert.ok(Math.abs(t.heights[k]! - h) <= step / 2 + 1e-4, `${t.heights[k]} vs ${h}`));
  });

  it('keeps a shortened skirt per border post (version 2), rounded down to a 255th', () => {
    const n = 4;
    const skirts = Array.from({ length: 4 * n }, (_, k) => (k === 3 ? 0 : k === 5 ? 7.3 : 20));
    const t = decodeTerrain(encodeTerrain({ n, skirt: 20, heights: new Array(25).fill(500), skirts }));
    assert.ok(t.skirts);
    assert.equal(t.skirts[3], 0);
    assert.ok(t.skirts[5]! <= 7.3 && t.skirts[5]! > 7.3 - 20 / 255);
    assert.equal(t.skirts[0], 20);
    const pos = terrainPositions(t, { minX: 0, maxX: 4, minZ: 0, maxZ: 4 });
    assert.equal(pos[(25 + 3) * 3 + 1], 500);
    // full skirts everywhere: version 1, no depths
    assert.equal(decodeTerrain(encodeTerrain({ n, skirt: 20, heights: new Array(25).fill(500), skirts: new Array(16).fill(20) })).skirts, undefined);
  });

  it('keeps a flat tile flat', () => {
    const t = decodeTerrain(encodeTerrain({ n: 2, skirt: 20, heights: new Array(9).fill(512.25) }));
    assert.ok(t.heights.every((h) => Math.abs(h - 512.25) < 1e-3));
  });

  it('makes the mesh of the posts and the skirt, as the version 1 GLBs had it', () => {
    const n = 4;
    const t = { n, skirt: 10, heights: new Float32Array(25).map((_, k) => k) };
    const box = { minX: 100, maxX: 200, minZ: -50, maxZ: 50 };
    const pos = terrainPositions(t, box);
    const border = skirtBorder(n);
    assert.equal(border.length, 4 * n);
    assert.equal(pos.length, (25 + border.length) * 3);
    // post (i, j) = (4, 1): east edge, one row south of the north edge
    assert.deepEqual([...pos.subarray((1 * 5 + 4) * 3, (1 * 5 + 4) * 3 + 3)], [200, 9, -25]);
    // the first skirt vertex hangs under the north-west post
    assert.deepEqual([...pos.subarray(25 * 3, 25 * 3 + 3)], [100, -10, -50]);
    const uv = terrainUvs(n);
    assert.deepEqual([...uv.subarray(9 * 2, 9 * 2 + 2)], [1, 0.25]);
    const idx = terrainIndices(n);
    assert.equal(idx.length, n * n * 6 + border.length * 6);
    assert.ok(idx instanceof Uint16Array);
    assert.ok([...idx].every((i) => i < 25 + border.length));
    // the first cell's triangles turn counter-clockwise seen from above (x east, z south): (0,0) (0,1) (1,0)
    assert.deepEqual([...idx.subarray(0, 3)], [0, 5, 1]);
  });
});
