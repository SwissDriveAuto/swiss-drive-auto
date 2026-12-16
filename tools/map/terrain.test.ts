import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Grid } from './raster.ts';
import { DEFAULT_LODS, planChunks, TerrainPosts, terrainMesh, toWorld } from './terrain.ts';

const plane = (e: number, n: number) => 100 + 0.1 * (e - 2600000) - 0.05 * (n - 1200000);
function planeGrid(minE: number, maxN: number, res: number, size: number): Grid {
  const data = new Float32Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) data[r * size + c] = plane(minE + (c + 0.5) * res, maxN - (r + 0.5) * res);
  return { minE, maxN, res, width: size, height: size, bands: 1, data };
}

describe('terrain', () => {
  it('maps LV95 to the world frame of spec §4.1', () => {
    assert.deepEqual(toWorld({ e0: 2600000, n0: 1200000 }, 2600010, 1200020, 450), [10, 450, -20]);
  });

  it('splits a 3 km square into 36 chunks with three detail rings', () => {
    const square = { minE: 2598500, minN: 1198500, maxE: 2601500, maxN: 1201500 };
    const chunks = planChunks(square, { e: 2600000, n: 1200000 }, 500);
    assert.equal(chunks.length, 36);
    const count = (s: number) => chunks.filter((c) => c.lod.spacing === s).length;
    assert.deepEqual([count(2), count(4), count(8)], [4, 12, 20]);
    assert.equal(chunks[0]!.id, '0_0');
    assert.equal(chunks[0]!.rect.maxN, square.maxN, 'row 0 is in the north');
    assert.equal(DEFAULT_LODS.length, 3);
  });

  it('builds a grid with texture coordinates, upward faces and a skirt', () => {
    const rect = { minE: 2600000, minN: 1200000, maxE: 2600100, maxN: 1200100 };
    const grid = planeGrid(2599980, 1200120, 10, 15);
    const origin = { e0: 2600000, n0: 1200000 };
    const mesh = terrainMesh(new TerrainPosts(rect, 10, grid), origin, { skirt: 5 });
    const posts = 11 * 11;
    const border = 4 * 10;
    assert.equal(mesh.positions.length / 3, posts + border);
    assert.equal(mesh.uvs.length / 2, posts + border);
    assert.equal(mesh.triangleCount, 10 * 10 * 2 + border * 2);
    // first post: north-west corner, UV (0, 0), height of the plane there
    assert.deepEqual(mesh.positions.slice(0, 3), [0, plane(2600000, 1200100), -100]);
    assert.deepEqual(mesh.uvs.slice(0, 2), [0, 0]);
    // the grid triangles face up
    for (let t = 0; t < 200; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[t * 3 + k]! * 3);
      const p = (i: number) => mesh.positions.slice(i, i + 3);
      const [pa, pb, pc] = [p(a!), p(b!), p(c!)];
      const u = [pb[0]! - pa[0]!, pb[1]! - pa[1]!, pb[2]! - pa[2]!];
      const v = [pc[0]! - pa[0]!, pc[1]! - pa[1]!, pc[2]! - pa[2]!];
      assert.ok(u[2]! * v[0]! - u[0]! * v[2]! > 0, `triangle ${t} faces down`);
    }
    // skirt vertices hang 5 m below the edge
    assert.ok(Math.abs(mesh.positions[posts * 3 + 1]! - (plane(2600000, 1200100) - 5)) < 1e-9);
  });

  it('interpolates the posts exactly as the mesh triangulates them', () => {
    const rect = { minE: 2600000, minN: 1200000, maxE: 2600020, maxN: 1200020 };
    // a bumpy grid: the two triangles of a cell differ from bilinear interpolation
    const grid: Grid = { minE: 2599995, maxN: 1200025, res: 10, width: 4, height: 4, bands: 1, data: new Float32Array([0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0]) };
    const posts = new TerrainPosts(rect, 10, grid);
    const origin = { e0: 2600000, n0: 1200000 };
    const mesh = terrainMesh(posts, origin, { skirt: 0 });
    // every point inside a mesh triangle has the triangle's plane height
    for (let t = 0; t < mesh.triangleCount; t++) {
      const p = [0, 1, 2].map((k) => mesh.positions.slice(mesh.indices[t * 3 + k]! * 3, mesh.indices[t * 3 + k]! * 3 + 3));
      for (const [wa, wb] of [[0.2, 0.3], [0.5, 0.25], [0.1, 0.8]] as const) {
        const wc = 1 - wa - wb;
        const x = p[0]![0]! * wa + p[1]![0]! * wb + p[2]![0]! * wc;
        const y = p[0]![1]! * wa + p[1]![1]! * wb + p[2]![1]! * wc;
        const z = p[0]![2]! * wa + p[1]![2]! * wb + p[2]![2]! * wc;
        assert.ok(Math.abs(posts.heightAt(x + origin.e0, origin.n0 - z) - y) < 1e-9, `triangle ${t}`);
      }
    }
    assert.equal(posts.heightAt(2599000, 1201000), posts.height(0, 0), 'clamped to the chunk');
  });
});
