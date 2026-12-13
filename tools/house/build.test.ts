import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildHouse, flightProfile } from './build.ts';
import { cross3, dot3, pointInPolygon, sub3, type Vec3 } from './geometry.ts';
import { readGlbInfo, writeGlb, type SceneNode } from './gltf.ts';
import type { Mesh } from './mesh.ts';
import { loadSamplePlan } from './test-helpers.ts';
import type { Vec2 } from './types.ts';

const plan = loadSamplePlan();
const house = buildHouse(plan);

function flatten(n: SceneNode): SceneNode[] {
  return [n, ...(n.children ?? []).flatMap(flatten)];
}
const levelNodes = (i: number) => flatten(house.levels[i]!.root);
const meshOf = (nodes: SceneNode[], name: string): Mesh => {
  const n = nodes.find((x) => x.name === name);
  assert.ok(n?.mesh, `node ${name} exists`);
  return n.mesh;
};

function triangles(m: Mesh): { a: Vec3; b: Vec3; c: Vec3; n: Vec3 }[] {
  const out = [];
  const v = (i: number): Vec3 => [m.positions[3 * i]!, m.positions[3 * i + 1]!, m.positions[3 * i + 2]!];
  for (let i = 0; i < m.indices.length; i += 3) {
    const ia = m.indices[i]!;
    out.push({ a: v(ia), b: v(m.indices[i + 1]!), c: v(m.indices[i + 2]!), n: [m.normals[3 * ia]!, m.normals[3 * ia + 1]!, m.normals[3 * ia + 2]!] as Vec3 });
  }
  return out;
}
const centroid = (t: { a: Vec3; b: Vec3; c: Vec3 }): Vec3 => [(t.a[0] + t.b[0] + t.c[0]) / 3, (t.a[1] + t.b[1] + t.c[1]) / 3, (t.a[2] + t.b[2] + t.c[2]) / 3];

describe('build', () => {
  it('makes one root per level and a roof', () => {
    assert.deepEqual(
      house.levels.map((l) => l.root.name),
      ['level/L0', 'level/L1'],
    );
    assert.equal(house.roof?.name, 'roof/roof');
  });

  it('names every wall side, floor, ceiling, stair part and roof surface', () => {
    const names = new Set([...levelNodes(0), ...levelNodes(1), ...flatten(house.roof!)].map((n) => n.name));
    for (const w of plan.walls) for (const side of ['left', 'right', 'edges']) assert.ok(names.has(`wall/${w.id}/${side}`), `wall/${w.id}/${side}`);
    for (const n of ['floor/L0-slab', 'floor/L1-slab', 'slab/L1-slab/underside', 'slab/L1-slab/edge', 'ceiling/L0', 'ceiling/L1']) assert.ok(names.has(n), n);
    for (const p of plan.stairs![0]!.parts) assert.ok(names.has(`stair/main-stair/${p.id}`));
    assert.ok(names.has('roof/roof-main/top') && names.has('roof/roof-main/underside'));
  });

  it('winds every triangle counter-clockwise around its normal', () => {
    const all = [...levelNodes(0), ...levelNodes(1), ...flatten(house.roof!)].filter((n) => n.mesh);
    let count = 0;
    for (const n of all) {
      for (const t of triangles(n.mesh!)) {
        const geo = cross3(sub3(t.b, t.a), sub3(t.c, t.a));
        assert.ok(dot3(geo, t.n) > 0, `${n.name}: winding matches normal`);
        count++;
      }
    }
    assert.ok(count > 1000);
  });

  it('puts wall sides on the correct side of the wall', () => {
    const left = meshOf(levelNodes(0), 'wall/L0-w1/left'); // wall along +x at z = 0: left is −z
    for (const t of triangles(left)) {
      assert.deepEqual(t.n.map((v) => Math.round(v) + 0), [0, 0, -1]);
      assert.ok(Math.abs(centroid(t)[2] + 0.15) < 1e-9);
    }
  });

  it('cuts openings out of wall faces', () => {
    // window L0-o4 on wall L0-w1: centre 2.5 m from (0, 0) along +x, 1.5 wide, sill 0.9, 1.3 high
    for (const side of ['left', 'right']) {
      for (const t of triangles(meshOf(levelNodes(0), `wall/L0-w1/${side}`))) {
        const c = centroid(t);
        assert.ok(!(c[0] > 1.75 && c[0] < 3.25 && c[1] > 0.9 && c[1] < 2.2), `no ${side} face inside the window`);
      }
    }
  });

  it('cuts the stair hole out of the upper floor and the ceiling below', () => {
    const hole = plan.slabs[1]!.holes![0]!.outline as Vec2[];
    for (const name of ['floor/L1-slab']) {
      for (const t of triangles(meshOf(levelNodes(1), name))) assert.ok(!pointInPolygon([centroid(t)[0], centroid(t)[2]], hole), `${name} has no triangle in the hole`);
    }
    for (const t of triangles(meshOf(levelNodes(0), 'ceiling/L0'))) assert.ok(!pointInPolygon([centroid(t)[0], centroid(t)[2]], hole));
  });

  it('builds stairs whose top reaches the upper floor', () => {
    const upper = meshOf(levelNodes(0), 'stair/main-stair/main-stair-upper').bounds();
    assert.ok(Math.abs(upper.max[1] - 2.8) < 1e-9);
    const lower = meshOf(levelNodes(0), 'stair/main-stair/main-stair-lower').bounds();
    assert.ok(Math.abs(lower.min[1]) < 1e-9);
  });

  it('draws a stepped flight profile', () => {
    assert.deepEqual(flightProfile(2, 0.2, 0.25), [
      [0, 0],
      [0, 0.2],
      [0.25, 0.2],
      [0.25, 0.4],
      [0.5, 0.4],
      [0.5, 0.2],
      [0.25, 0],
    ]);
  });

  it('writes GLBs with one material per mesh node and bounding boxes matching the plan', () => {
    const glb0 = readGlbInfo(writeGlb([house.levels[0]!.root]));
    const meshNodes = glb0.json.nodes.filter((n) => n.mesh !== undefined);
    assert.equal(glb0.json.materials.length, meshNodes.length);
    assert.deepEqual(
      glb0.json.materials.map((m) => m.name),
      meshNodes.map((n) => n.name),
    );
    const r = (v: number[]) => v.map((x) => Math.round(x * 100) / 100);
    assert.deepEqual(r(glb0.min), [-0.15, -0.25, -0.15]); // slab bottom at −0.25
    assert.deepEqual(r(glb0.max), [8.15, 2.8, 6.15]); // stair top reaches level 1
    const glb1 = readGlbInfo(writeGlb([house.levels[1]!.root]));
    assert.deepEqual(r(glb1.min), [-0.15, 2.55, -0.15]);
    assert.deepEqual(r(glb1.max), [8.15, 7.1, 6.15]); // gable walls up to the ridge underside
    const roof = readGlbInfo(writeGlb([house.roof!]));
    assert.deepEqual(r(roof.max), [8.45, 7.35, 6.65]);
  });
});
