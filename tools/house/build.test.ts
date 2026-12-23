import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildHouse, flightProfile } from './build.ts';
import { cross3, dot3, pointInPolygon, sub3, type Vec3 } from './geometry.ts';
import { readGlbInfo, writeGlb, type SceneNode } from './gltf.ts';
import type { Mesh } from './mesh.ts';
import { buildOpeningNodes } from './openings.ts';
import { clone, loadSamplePlan } from './test-helpers.ts';
import type { Opening, Plan, Vec2 } from './types.ts';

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

  /** Area seen from above of the wall tops of a level (faces that look up at `y` or higher). */
  const topArea = (p: Plan, level: number, y: number): number =>
    buildHouse(p).levels[level]!.root.children!
      .filter((n) => n.extras?.kind === 'wall-edges')
      .flatMap((n) => triangles(n.mesh!))
      .filter((t) => t.n[1] > 0.1 && centroid(t)[1] > y)
      .reduce((sum, t) => sum + Math.abs((t.b[0] - t.a[0]) * (t.c[2] - t.a[2]) - (t.c[0] - t.a[0]) * (t.b[2] - t.a[2])) / 2, 0);

  it('joins walls without overlaps: their tops cover the plan once', () => {
    const inner = 5.7 * 0.12;
    assert.ok(Math.abs(topArea(plan, 0, 2.5) - (8.3 * 6.3 - 7.7 * 5.7 + inner)) < 1e-6);
    // under the gable roof too
    assert.ok(Math.abs(topArea(plan, 1, 5) - (8.3 * 6.3 - 7.7 * 5.7 + inner + 4.79 * 0.1)) < 1e-6);
  });

  it('closes the end of a wall above a lower one it joins', () => {
    const p = clone(plan);
    p.walls.find((w) => w.id === 'L0-w1')!.height = 1;
    p.openings = [];
    const ends = (id: string) => triangles(meshOf(flatten(buildHouse(p).levels[0]!.root), `wall/${id}/edges`)).filter((t) => Math.abs(t.n[1]) < 0.1);
    for (const id of ['L0-w2', 'L0-w4', 'L0-w5']) assert.deepEqual([Math.min(...ends(id).map((t) => Math.min(t.a[1], t.b[1], t.c[1]))), Math.max(...ends(id).map((t) => Math.max(t.a[1], t.b[1], t.c[1])))].map((v) => Math.round(v * 100) / 100), [1, 2.55], id);
    assert.equal(ends('L0-w3').length, 0, 'hidden ends are not built');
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

  /** The nodes of one opening, and where the free edge of a door leaf goes when it opens. */
  const fill = (id: string, change: Partial<Opening> = {}, p: Plan = plan) => {
    const o = { ...p.openings.find((x) => x.id === id)!, ...change };
    const wall = p.walls.find((w) => w.id === o.wall)!;
    return buildOpeningNodes(p, wall, p.levels.find((l) => l.id === wall.level)!, o);
  };
  const openEdge = (leaf: SceneNode): Vec2 => {
    const { min, max } = leaf.mesh!.bounds();
    const far = (k: number) => (Math.abs(min[k]!) > Math.abs(max[k]!) ? min[k]! : max[k]!);
    const [x, z, angle] = [far(0), far(2), (leaf.extras!.door as { angle: number }).angle];
    return [leaf.translation![0] + x * Math.cos(angle) + z * Math.sin(angle), leaf.translation![2] - x * Math.sin(angle) + z * Math.cos(angle)];
  };

  it('puts a frame and glass into a window, inside its opening', () => {
    const [frame, glass, ...rest] = fill('L0-o4');
    assert.deepEqual([frame!.name, glass!.name, rest.length], ['window/L0-o4/frame', 'window/L0-o4/glass', 0]);
    const b = frame!.mesh!.bounds();
    assert.deepEqual([...b.min, ...b.max].map((v) => Math.round(v * 1000) / 1000), [1.75, 0.9, -0.04, 3.25, 2.2, 0.04]);
    assert.ok(glass!.opacity! < 1);
    assert.equal(glass!.mesh!.triangleCount, 8, 'two panes, seen from both sides');
    assert.equal(fill('L0-o4', { leaves: 0 })[1]!.mesh!.triangleCount, 4);
    assert.notEqual(frame!.extras!.solid, false, 'a window stops the player');
  });

  it('hangs a door leaf on its hinge and opens it to its side, without stopping the player', () => {
    const [frame, leaf] = fill('L0-o1'); // in the south wall (z = 6), x 5.25 to 6.25, hinge at x = 5.25, opens into the house
    assert.equal(leaf!.name, 'door/L0-o1/leaf-1');
    assert.ok(Math.abs(leaf!.translation![0] - 5.3) < 0.01 && Math.abs(leaf!.translation![2] - 5.85) < 1e-9);
    const edge = openEdge(leaf!);
    assert.ok(edge[1] < 5.1 && Math.abs(edge[0] - 5.3) < 0.15, `open leaf ends at ${edge}`);
    for (const n of [frame!, leaf!, ...leaf!.children!]) assert.equal(n.extras!.solid, false);
    assert.ok(openEdge(fill('L0-o1', { opensTo: 'left' })[1]!)[1] > 6.9, 'to the outside');
    const other = openEdge(fill('L0-o1', { hinge: 'start' })[1]!);
    assert.ok(other[1] < 5.1 && Math.abs(other[0] - 6.2) < 0.15);
  });

  it('opens a door into the house when the plan does not say where to', () => {
    assert.ok(openEdge(fill('L0-o1', { opensTo: undefined, hinge: undefined })[1]!)[1] < 5.1);
  });

  it('makes double doors, bare door frames and glass doors', () => {
    const two = fill('L0-o1', { leaves: 2 }).slice(1);
    assert.equal(two.length, 2);
    for (const l of two) assert.ok(openEdge(l)[1] < 5.5);
    assert.equal(fill('L0-o1', { leaves: 0 }).length, 1);
    const glass = fill('L0-o4', { sill: 0, height: 2.1, leaves: 1 });
    assert.ok(glass[1]!.extras!.door && glass[1]!.children!.some((c) => c.opacity! < 1));
  });

  it('leaves openings empty when the plan says so', () => {
    assert.deepEqual(fill('L0-o1', { type: 'opening' }), []);
    const bare = { ...clone(plan), fillOpenings: false };
    const names = flatten(buildHouse(bare).levels[0]!.root).map((n) => n.name);
    assert.ok(!names.some((n) => /^(door|window)/.test(n)));
  });

  it('writes hinges as node positions and glass as see-through', () => {
    const { json } = readGlbInfo(writeGlb([house.levels[0]!.root]));
    const leaf = json.nodes.find((n) => n.name === 'door/L0-o1/leaf-1')!;
    assert.ok(Math.abs(leaf.translation![0]! - 5.3) < 0.01);
    assert.equal(json.materials.find((m) => m.name === 'window-glass/L0/1')!.alphaMode, 'BLEND');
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

  /** Distance along x or z that the handrail of a node covers near (x, z), at its top. */
  const railNear = (nodes: SceneNode[], name: string, p: Vec2): boolean =>
    triangles(meshOf(nodes, name)).some((t) => {
      const [xs, zs] = [0, 2].map((k) => [t.a[k]!, t.b[k]!, t.c[k]!]) as [number[], number[]];
      return p[0] > Math.min(...xs) - 0.05 && p[0] < Math.max(...xs) + 0.05 && p[1] > Math.min(...zs) - 0.05 && p[1] < Math.max(...zs) + 0.05;
    });

  it('puts a railing on the open side of the stair, not along the wall', () => {
    const rail = 'stair/main-stair/rail';
    assert.ok(railNear(levelNodes(0), rail, [6.93, 4]), 'open side of the lower flight');
    assert.ok(!railNear(levelNodes(0), rail, [7.77, 4]), 'the east wall is there');
    const b = meshOf(levelNodes(0), 'stair/main-stair/balusters').bounds();
    assert.ok(b.min[1] >= 0.17, 'balusters stand on the steps');
  });

  it('guards the stairwell in the upper floor, open where the stair arrives', () => {
    const rail = 'railing/L1-stairwell/rail';
    const near = (p: Vec2) => railNear(levelNodes(1), rail, p);
    assert.ok(near([6.5, 1.02]) && near([6.82, 3]) && near([7.4, 4.23]) && near([7.8, 4.23]), 'up to the wall');
    assert.ok(!near([5.87, 1.55]), 'the stair arrives here');
    assert.ok(!near([7.88, 3]), 'the east wall is there');
    assert.equal(meshOf(levelNodes(1), rail).bounds().max[1], 3.8);
  });

  it('puts railings around an open landing and leaves them out on request', () => {
    // away from all walls and far below the upper floor: rails on the free sides of the landing, none where the flights join
    const p = clone(plan);
    p.walls = p.walls.filter((w) => w.level === 'L1');
    p.openings = [];
    const stair = p.stairs![0]!;
    const [lower, , upper] = stair.parts;
    if (lower!.type === 'flight' && upper!.type === 'flight') [lower!.risers, upper!.risers] = [4, 12];
    const nodes = flatten(buildHouse(p).levels[0]!.root);
    const near = (q: Vec2) => railNear(nodes, 'stair/main-stair/rail', q);
    assert.ok(near([7.35, 1.13]) && near([7.77, 1.5]) && near([7.77, 4]));
    const y = 4 * 0.175;
    const onLanding = triangles(meshOf(nodes, 'stair/main-stair/balusters')).filter((t) => Math.min(t.a[1], t.b[1], t.c[1]) === y && centroid(t)[0] > 7 && centroid(t)[0] < 7.7);
    assert.ok(onLanding.length > 0 && !onLanding.some((t) => centroid(t)[2] > 1.96), 'open towards the lower flight');
    stair.railing = false;
    const bare = buildHouse(p);
    assert.ok(!bare.levels.flatMap((l) => flatten(l.root)).some((n) => n.extras?.kind === 'railing'));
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
    assert.deepEqual(r(glb0.max), [8.15, 2.96, 6.15]); // the handrail of the stair ends above level 1
    const glb1 = readGlbInfo(writeGlb([house.levels[1]!.root]));
    assert.deepEqual(r(glb1.min), [-0.15, 2.55, -0.15]);
    assert.deepEqual(r(glb1.max), [8.15, 7.1, 6.15]); // gable walls up to the ridge underside
    const roof = readGlbInfo(writeGlb([house.roof!]));
    assert.deepEqual(r(roof.max), [8.45, 7.35, 6.65]);
  });

  it('joins the frames and panes of a level that look the same into one node', () => {
    const p = clone(plan);
    const names = () => levelNodesOf(p).map((n) => n.name).filter((n) => /^(door|window)/.test(n));
    assert.equal(names().filter((n) => n.startsWith('window-glass/')).length, 1);
    assert.equal(names().filter((n) => n.startsWith('window-frame/')).length, 1);
    const leaves = names().filter((n) => /^door\/.*leaf-\d$/.test(n)).length;
    p.openings.filter((o) => o.type === 'window')[0]!.finish = { color: '#112233' };
    assert.equal(names().filter((n) => n.startsWith('window-frame/')).length, 2, 'another colour is another node');
    assert.equal(names().filter((n) => /^door\/.*leaf-\d$/.test(n)).length, leaves, 'leaves move, so each stays its own node');
    const { json } = readGlbInfo(writeGlb([buildHouse(p).levels[0]!.root]));
    assert.equal(json.nodes.find((n) => n.name === 'door-frame/L0/1')!.extras!.solid, false);
    assert.notEqual(json.nodes.find((n) => n.name === 'window-frame/L0/1')!.extras!.solid, false);
  });
  const levelNodesOf = (p: Plan) => flatten(buildHouse(p).levels[0]!.root);

  it('builds the same house from outlines that repeat their first point', () => {
    const size = (p: Plan) => {
      const h = buildHouse(p);
      return [...h.levels.map((l) => l.root), h.roof!].flatMap(flatten).map((n) => [n.name, n.mesh?.triangleCount]);
    };
    const open = clone(plan);
    open.roof!.parts = [{ type: 'sloped', id: 'r', outline: [[0, 0], [8, 0], [8, 6], [0, 6]], gables: [1, 3], eaveHeight: 2.45, ridgeHeight: 4 }];
    const closed = clone(open);
    const landing = closed.stairs![0]!.parts[1]!;
    const part = closed.roof!.parts[0]!;
    assert.ok(landing.type === 'landing' && part.type === 'sloped');
    for (const o of [closed.slabs[1]!, closed.slabs[1]!.holes![0]!, landing, part]) o.outline.push([...o.outline[0]!]);
    assert.deepEqual(size(closed), size(open));
    // a point repeated in the middle moves the numbers of the gables
    part.outline = [[0, 0], [8, 0], [8, 0], [8, 6], [0, 6]];
    part.gables = [2, 4];
    assert.deepEqual(size(closed), size(open));
  });

  it('closes the end of a wall that an opening of the next wall uncovers', () => {
    const p: Plan = { ...clone(plan), roof: undefined, stairs: [] };
    p.walls = [
      { id: 'a', level: 'L0', start: [0, 0], end: [5, 0], thickness: 0.3 },
      { id: 'b', level: 'L0', start: [5, 0], end: [5, 5], thickness: 0.3 },
      { id: 't', level: 'L0', start: [2, 0], end: [2, 4], thickness: 0.12 },
    ];
    const faces = (wall: string, offset: number) => {
      p.openings = [{ id: 'o', wall: 'a', type: 'opening', offset, width: 1, height: 2, sill: 0 }];
      const w = p.walls.find((x) => x.id === wall)!;
      const dir: Vec3 = [w.end[0] === w.start[0] ? 0 : 1, 0, w.end[0] === w.start[0] ? 1 : 0];
      return triangles(meshOf(levelNodesOf(p), `wall/${wall}/edges`)).filter((t) => dot3(t.n, dir) < -0.5 && Math.min(t.a[1], t.b[1], t.c[1]) < 0.1).length;
    };
    assert.equal(faces('b', 3.5), 0, 'free of the corner');
    assert.ok(faces('b', 4.5) > 0, 'up to the corner');
    assert.equal(faces('t', 3.5), 0);
    assert.ok(faces('t', 2) > 0, 'over the joint');
  });
});
