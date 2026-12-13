import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Mesh } from '../house/mesh.ts';
import type { Vec3 } from '../house/geometry.ts';
import { addPolygon, buildingNode } from './buildings.ts';
import { parseMember } from './citygml.ts';
import { boxBuilding } from './test-helpers.ts';

describe('buildings', () => {
  it('triangulates a planar polygon with a hole along its normal', () => {
    const mesh = new Mesh();
    const outer: Vec3[] = [[0, 0, 0], [4, 0, 0], [4, 0, -4], [0, 0, -4]];
    const hole: Vec3[] = [[1, 0, -1], [3, 0, -1], [3, 0, -3], [1, 0, -3]];
    // east, then north (−z), then west: counter-clockwise on the map, so the polygon faces up
    const n = addPolygon(mesh, [outer, hole]);
    assert.ok(n && Math.abs(n[1] - 1) < 1e-9, `normal ${n}`);
    assert.equal(mesh.triangleCount, 8);
    for (let i = 1; i < mesh.normals.length; i += 3) assert.equal(mesh.normals[i], 1);
    assert.equal(addPolygon(new Mesh(), [[[0, 0, 0], [1, 0, 0], [2, 0, 0]]]), undefined, 'degenerate');
  });

  it('builds one node per building with walls, roof and the EGID in extras', () => {
    const b = parseMember(boxBuilding('A', 2600010, 1200010, 2600020, 1200020, 400, 408, 9000001))!;
    const built = buildingNode(b, { e0: 2600000, n0: 1200000 })!;
    assert.equal(built.node.name, 'building/A');
    assert.deepEqual(built.node.extras, { kind: 'building', id: 'A', egid: 9000001 });
    const [walls, roof] = built.node.children!;
    assert.equal(walls!.material, 'wall');
    assert.equal(roof!.material, 'roof');
    assert.equal(walls!.mesh!.triangleCount, 8);
    assert.equal(roof!.mesh!.triangleCount, 2, 'ground surface left out');
    // world frame: x = E − E0, y = H, z = −(N − N0); walls face outwards
    const bb = walls!.mesh!.bounds();
    assert.deepEqual(bb, { min: [10, 400, -20], max: [20, 408, -10] });
    for (let i = 1; i < roof!.mesh!.normals.length; i += 3) assert.equal(roof!.mesh!.normals[i], 1);
    const south = walls!.mesh!.normals.slice(0, 3);
    assert.deepEqual(south.map((v) => Math.round(v * 1e9) / 1e9 + 0), [0, 0, 1], 'south wall faces +z');
  });
});
