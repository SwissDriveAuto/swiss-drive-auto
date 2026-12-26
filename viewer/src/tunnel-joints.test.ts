/** Tunnel tubes that meet: one open space, no wall across it, no gap in it, and what is drawn is what stops. Made-up geometry. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { TUNNELS_FORMAT, tubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import { ROAD_LINES_FORMAT, type RoadCentreline, type RoadLinesFile } from '../../tools/map/types.ts';
import { GROUND_SIZE, type GroundTile } from '../../tools/map/world/ground-format.ts';
import { RoadNetwork } from './roadnet.ts';
import { drawnRoof, joinTubes, openEnd } from './tunnel-joints.ts';
import { portalGeometry, tubeGeometry } from './tunnel-mesh.ts';
import { TREE_BUDGETS, TreeLayer, type TreeSource } from './trees.ts';
import { Tunnels } from './tunnels.ts';

const DECK = 500;
type Arm = { w: number; deg: number; roof?: number; length?: number; into?: boolean };
/** A tunnel line from the node at the origin, `deg` clockwise from north (`into`: digitised towards the node). */
function arm({ w, deg, roof, length = 80, into = false }: Arm): RoadCentreline {
  const [x, z] = [Math.sin((deg * Math.PI) / 180) * length, -Math.cos((deg * Math.PI) / 180) * length];
  return { kind: 'Zufahrt', surface: 'paved', width: w, carried: false, tunnel: roof ? { roof } : {}, points: into ? [x, DECK, z, 0, DECK, 0] : [0, DECK, 0, x, DECK, z], profile: [0, DECK, 0, length, DECK, 0], shoulder: 0.4, endOffsets: [null, null] };
}
const fileOf = (lines: RoadCentreline[]) => ({ format: ROAD_LINES_FORMAT, version: 1, lines }) as unknown as RoadLinesFile;

function world(arms: Arm[], portals: TunnelPortal[] = [], open: RoadCentreline[] = []) {
  const file = fileOf([...arms.map(arm), ...open]);
  const roads = RoadNetwork.fromFile(file);
  const tunnels = new Tunnels(roads);
  tunnels.setPortals([{ format: TUNNELS_FORMAT, version: 1, portals, lines: arms.length, length: 0 }]);
  tunnels.addTile('t', file);
  tunnels.update([{ x: 0, z: 0 }]);
  const g = tubeGeometry(joinTubes(file.lines))!;
  const mesh = new Mesh(g, new MeshBasicMaterial({ side: DoubleSide }));
  mesh.updateMatrixWorld();
  return { roads, tunnels, mesh, walls: tunnels.collision() };
}
const NODES: [string, Arm[]][] = [
  ['two ramps into a wide tube, both off to one side', [{ w: 9, deg: -44 }, { w: 6, deg: 145, into: true }, { w: 6, deg: 171, into: true }]],
  ['two ramps, one on each side', [{ w: 9, deg: 0 }, { w: 6, deg: 165 }, { w: 6, deg: 200, into: true }]],
  ['a road with two paths off it', [{ w: 6, deg: 0 }, { w: 2.2, deg: 90 }, { w: 2.2, deg: 260 }]],
  ['a tunnel for both directions that splits into two bores', [{ w: 9, deg: 180 }, { w: 7, deg: 10 }, { w: 7, deg: 350, into: true }]],
  ['a crossing', [{ w: 3.4, deg: 5 }, { w: 2.2, deg: 95 }, { w: 3.4, deg: 185 }, { w: 2.2, deg: 275, into: true }]],
  ['a sharp bend of unequal tubes', [{ w: 7, deg: 0 }, { w: 4, deg: 130 }]],
  ['a flat box beside arches', [{ w: 5, deg: 0, roof: 2.4 }, { w: 6, deg: 170 }, { w: 3.4, deg: 215 }]],
  ['flat boxes of unequal height', [{ w: 5, deg: 0, roof: 3 }, { w: 3.4, deg: 175, roof: 2.2 }, { w: 3.4, deg: 90, roof: 2.6 }]],
  ['a wide and a narrow tube, both drawn to the node', [{ w: 7, deg: 180, into: true }, { w: 3, deg: 0, into: true }]],
];
const height = (a: Arm) => tubeSection(a.w, 0.4, a.roof).height;

describe('tunnel tubes that meet', () => {
  for (const [name, arms] of NODES) {
    it(`leaves ${name} open, and nothing else`, () => {
      const { mesh } = world(arms);
      const ray = new Raycaster();
      // along each tube to the node, across half its width: nothing in the way
      for (const a of arms) {
        const [dx, dz] = [Math.sin((a.deg * Math.PI) / 180), -Math.cos((a.deg * Math.PI) / 180)];
        for (const u of [-0.8, 0, 0.8])
          for (const h of [0.3, 1.5]) {
            ray.set(new Vector3(dx * 20 - dz * u, DECK + h, dz * 20 + dx * u), new Vector3(-dx, 0, -dz));
            ray.far = 20;
            assert.deepEqual(ray.intersectObject(mesh).map((q) => q.distance.toFixed(2)), [], `${a.w} m tube at ${a.deg}°, ${u} m beside, ${h} m high`);
          }
      }
      // from the node every other look ends at a wall
      ray.far = 200;
      for (let yaw = 0.5; yaw < 360; yaw += 3)
        for (let pitch = -60; pitch <= 80; pitch += 5) {
          const [y, p] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
          const d = new Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
          if (Math.abs(pitch) < 8 && arms.some((a) => Math.abs(((yaw - a.deg + 540) % 360) - 180) < 8)) continue;
          ray.set(new Vector3(0, DECK + 1.2, 0), d);
          assert.ok(ray.intersectObject(mesh).length, `closed at yaw ${yaw}, pitch ${pitch}`);
        }
    });

    it(`holds who walks about in ${name}`, () => {
      const { walls, roads, mesh } = world(arms);
      const ray = new Raycaster();
      const r = 0.3;
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const reached = new Set<number>();
      for (let run = 0; run < 60; run++) {
        let [x, z] = [0, 0];
        let yaw = rnd() * 7;
        for (let k = 0; k < 150; k++) {
          const from = new Vector3(x, DECK + 0.6, z);
          x += Math.sin(yaw) * 0.12;
          z -= Math.cos(yaw) * 0.12;
          for (let i = 0; i < 4; i++) {
            const q = walls.pushOut(new Vector3(x, DECK + r, z), new Vector3(x, DECK + 1.4, z), r);
            if (!q) break;
            x += q.x;
            z += q.z;
            if (i === 0) yaw += rnd() - 0.4;
          }
          const step = new Vector3(x, DECK + 0.6, z).sub(from);
          ray.far = step.length();
          if (ray.far > 1e-6) {
            ray.set(from, step.normalize());
            assert.equal(ray.intersectObject(mesh).length, 0, `through a drawn wall at ${x.toFixed(2)}, ${z.toFixed(2)}`);
          }
          assert.equal(roads.groundAt(x, z, DECK, DECK + 40), DECK, `on the deck at ${x.toFixed(2)}, ${z.toFixed(2)}`);
          arms.forEach((a, i) => {
            if ((x * Math.sin((a.deg * Math.PI) / 180) - z * Math.cos((a.deg * Math.PI) / 180)) > 6) reached.add(i);
          });
        }
      }
      assert.equal(reached.size, arms.length, 'every tube can be reached');
    });
  }

  it('has no edge beside the road where a tunnel splits into two narrower bores', () => {
    const { walls, mesh } = world([{ w: 9, deg: 180 }, { w: 7, deg: 10 }, { w: 7, deg: 350, into: true }]);
    // along the walls of the wide tube, past the node and on beside the bores that lead away
    const side = tubeSection(9, 0.4).halfWidth - 0.95;
    for (const u of [-side, side]) {
      for (let z = 20; z > -14; z -= 0.5) assert.equal(walls.pushOut(new Vector3(u, DECK + 0.95, z), new Vector3(u, DECK + 0.95, z), 0.9), undefined, `${u} m beside, ${z} m`);
      const ray = new Raycaster(new Vector3(u, DECK + 1, 20), new Vector3(0, 0, -1), 0, 34);
      assert.equal(ray.intersectObject(mesh).length, 0);
    }
  });

  it('does not close a mouth where two tubes and an open road meet', () => {
    const open: RoadCentreline = { ...arm({ w: 6, deg: 180 }), points: [0, DECK, 0, 0, DECK, 60] };
    delete open.tunnel;
    const lines = [arm({ w: 6, deg: 0 }), arm({ w: 3, deg: 60 }), open];
    assert.ok(joinTubes(lines).every((t) => !t.joint[0] && !t.joint[1]));
  });
  it('has low ceilings where its arms have them', () => assert.ok(height({ w: 5, deg: 0, roof: 2.4 }) < height({ w: 5, deg: 0 })));
});

describe('plants at a tunnel', () => {
  it('keep out of an opening that bends away from its portal, and grow on the hill over the tunnel', () => {
    const roads = new RoadNetwork([{ ...arm({ w: 6, deg: 0 }), points: [0, 300, 0, 0, 300, -10, 30, 300, -40], profile: [0, 300, 0, 52, 300, 0] }]);
    const tunnels = new Tunnels(roads, (x) => (x > 20 ? 320 : 302));
    const portal: TunnelPortal = { x: 0, y: 300, z: 0, dx: 0, dz: -1, grade: 0, width: 6, shoulder: 0.4, open: 25, openings: [[0, -5, 0, -1, 6, 4.5, 300, 0, 1.5, 6], [8, -18, 0.7071, -0.7071, 12, 4.5, 300, 0, 1.5, 6]] };
    tunnels.setPortals([{ format: TUNNELS_FORMAT, version: 1, portals: [portal], lines: 1, length: 52 }]);
    assert.ok(tunnels.blocked(12, -22), 'in the bend');
    assert.ok(tunnels.blocked(18, -28), 'where the ground is lower than the roof further in');
    assert.ok(!tunnels.blocked(25, -35), 'not on the hill over it');
    assert.ok(!tunnels.blocked(12, -5), 'not beside it');
  });
});

describe('the ground at a node close to a mouth', () => {
  it('is opened in the tubes behind the node as far as it runs through them', () => {
    // a mouth at z = 10, 10 m before the node; behind it a wide tube north, where the hill climbs over the roof at z = -20, and a branch east under the hill
    const ground = (x: number, z: number) => (x > 6 ? DECK + 30 : DECK + 3 + Math.max(0, -z - 10));
    const lines: RoadCentreline[] = [{ ...arm({ w: 6, deg: 180, length: 10, into: true }) }, arm({ w: 9, deg: 0 }), arm({ w: 4, deg: 80 })];
    const p: TunnelPortal = { x: 0, y: DECK, z: 10, dx: 0, dz: -1, grade: 0, width: 6, shoulder: 0.4, open: 10, openings: [[0, 6.5, 0, -1, 6.5, 5, DECK, 0, 1.5, 6]] };
    const file = fileOf(lines);
    const tunnels = new Tunnels(RoadNetwork.fromFile(file), ground);
    tunnels.setPortals([{ format: TUNNELS_FORMAT, version: 1, portals: [p], lines: 3, length: 170 }]);
    tunnels.addTile('t', file);
    tunnels.update([{ x: 0, z: 20 }]);
    const hidden = (x: number, z: number) => tunnels.hidesTerrain(x, ground(x, z), z);
    for (const z of [5, 0, -5, -10]) for (const x of [-5, 0, 5]) assert.ok(z > 0 && x ? true : hidden(x, z), `open at ${x}, ${z}`);
    assert.ok(!hidden(0, -30), 'not where the ground is over the roof');
    assert.ok(!hidden(20, -3), 'nor over the branch under the hill');
    assert.ok(!hidden(9, -5), 'nor beside the tube');
  });
});

describe('the ground over a tunnel', () => {
  it('is opened far from the mouths where a valley lies lower than the roof', () => {
    // no mouth near; the valley crosses the tunnel 400 m from its start
    const ground = (_x: number, z: number) => DECK + Math.min(40, 2 + Math.abs(z + 400) / 5);
    const file = fileOf([arm({ w: 9, deg: 0, length: 900 })]);
    const tunnels = new Tunnels(RoadNetwork.fromFile(file), ground);
    tunnels.addTile('t', file);
    tunnels.update([{ x: 0, z: -380 }]);
    tunnels.update([{ x: 0, z: -380 }]);
    const hidden = (x: number, z: number) => tunnels.hidesTerrain(x, ground(x, z), z);
    const { height } = tubeSection(9, 0.4);
    for (let z = -400 - 5 * (height - 2.3); z < -400 + 5 * (height - 2.3); z += 1) assert.ok(hidden(0, z), `open at ${z}`);
    for (const z of [-340, -460, -100, -800]) assert.ok(!hidden(0, z), `under the hill at ${z}`);
    assert.ok(!hidden(8, -400), 'nor beside the tube');
  });
});

describe('the ground where a tunnel splits', () => {
  it('is opened up to the walls of the wide tube that reaches on', () => {
    const file = fileOf([arm({ w: 9, deg: 180 }), arm({ w: 7, deg: 10 }), arm({ w: 7, deg: 350 })]);
    const tunnels = new Tunnels(RoadNetwork.fromFile(file), () => DECK + 2);
    tunnels.addTile('t', file);
    tunnels.update([{ x: 0, z: 0 }]);
    const [wide] = joinTubes(file.lines);
    const past = Math.max(...wide!.past);
    assert.ok(past > 2);
    for (let z = 10; z > 0.5 - past; z -= 0.5) for (const u of [-1, 1]) assert.ok(tunnels.hidesTerrain(u * wide!.sec.halfWidth * 0.98, DECK + 2, z), `open at ${u}, ${z}`);
  });
});

describe('a head wall', () => {
  it('has no slit around its mouth', () => {
    for (const roof of [undefined, 2.4])
      for (const width of [2.2, 6, 11]) {
        const p: TunnelPortal = { x: 0, y: 300, z: 0, dx: 0, dz: -1, grade: 0, width, shoulder: 0.45, open: 20, openings: [], ...(roof ? { roof } : {}) };
        const mesh = new Mesh(portalGeometry([p])!, new MeshBasicMaterial({ side: DoubleSide }));
        const sec = tubeSection(width, 0.45, roof);
        const ray = new Raycaster();
        // straight at the wall, a hair outside of the mouth's edge, and just inside of it
        for (let u = -sec.halfWidth - 0.6; u <= sec.halfWidth + 0.6; u += 0.013) {
          const edge = Math.abs(u) <= sec.halfWidth ? drawnRoof(sec)(u) : 0.02;
          ray.set(new Vector3(-u, 300 + edge + 0.02, 40), new Vector3(0, 0, -1));
          assert.ok(ray.intersectObject(mesh).length, `closed at ${u.toFixed(2)}, ${edge.toFixed(2)} m high (${width} m)`);
          if (Math.abs(u) > sec.halfWidth - 0.05) continue;
          ray.set(new Vector3(-u, 300 + edge - 0.08, 40), new Vector3(0, 0, -1));
          assert.equal(ray.intersectObject(mesh).length, 0, `open at ${u.toFixed(2)}, under ${edge.toFixed(2)} m (${width} m)`);
        }
      }
  });
});

describe('two tubes in one mouth', () => {
  const portal = (x: number, z: number, y = 300): TunnelPortal => ({ x, y, z, dx: 0, dz: -1, grade: 0, width: 6, shoulder: 0.45, open: 20, openings: [[x, z - 10, 0, -1, 13, 5, y, 0, 1.5, 7]] });
  const line = (x: number, z: number, y = 300): RoadCentreline => ({ kind: 'Einfahrt', surface: 'paved', width: 6, carried: false, tunnel: {}, points: [x, y, z, x, y, z - 60], profile: [0, y, 0, 60, y, 0], shoulder: 0.45 });
  const make = (y2 = 300) => {
    const file = fileOf([line(0, 0), line(4, -6, y2)]);
    const tunnels = new Tunnels(RoadNetwork.fromFile(file));
    tunnels.setPortals([{ format: TUNNELS_FORMAT, version: 1, portals: [portal(0, 0), portal(4, -6, y2)], lines: 2, length: 120 }]);
    tunnels.addTile('t', file);
    tunnels.update([{ x: 0, z: 0 }]);
    return tunnels;
  };
  const push = (t: Tunnels, x: number, z: number, y = 300) => t.collision().pushOut(new Vector3(x, y + 0.9, z), new Vector3(x, y + 1.9, z), 0.9);

  it('has no wall between them, and holds at the outer ones', () => {
    const t = make();
    for (const z of [-1, -2, -4, -5.9, -7, -20]) assert.equal(push(t, 4, z), undefined, `free at z ${z}`);
    const hw = tubeSection(6, 0.45).halfWidth;
    assert.ok(push(t, 4 + hw - 0.2, -2)!.x < 0);
    assert.ok(push(t, -hw + 0.2, -2)!.x > 0);
    assert.ok(push(t, 4 + hw - 0.2, -20)!.x < 0);
  });

  it('leaves the way into a mouth free of the head wall of a higher one beside it', () => {
    const t = make(302);
    assert.equal(t.portalCount, 2);
    // the higher mouth stands 6 m further in; the lower one's head wall reaches in front of it
    for (const z of [12, 8, 4, 3, 2, 0, -2, -5, -8, -12]) assert.equal(push(t, 4, z, 302), undefined, `free at z ${z}`);
    const heads: Mesh[] = [];
    t.root.traverse((o) => {
      if ((o as Mesh).isMesh) heads.push(o as Mesh);
    });
    const ray = new Raycaster(new Vector3(4, 303, 20), new Vector3(0, 0, -1), 0, 40);
    for (const m of heads) m.material = new MeshBasicMaterial({ side: DoubleSide });
    assert.deepEqual(ray.intersectObjects(heads).map((h) => h.point.z.toFixed(1)), [], 'and nothing is drawn there');
  });

  it('keeps the upper of two bores its own mouth', () => {
    const t = make(320);
    assert.equal(t.portalCount, 2);
    const hw = tubeSection(6, 0.45).halfWidth;
    assert.ok(push(t, 4 + hw - 0.2, -5, 320)!.x < 0, 'its collar holds');
  });
});

describe('a hair of a bend', () => {
  it('stops nobody where two tubes meet nearly straight', () => {
    const { walls } = world([{ w: 7, deg: 0 }, { w: 7, deg: 180.4 }, { w: 5, deg: 270 }]);
    for (let u = -3; u <= 3; u += 0.25) for (let z = -1.5; z <= 1.5; z += 0.01) assert.equal(walls.pushOut(new Vector3(u, DECK + 1.9, z), new Vector3(u, DECK + 1.9, z), 0.9), undefined, `at ${u}, ${z.toFixed(2)}`);
  });
});

describe('a tube between its nodes', () => {
  /** Drives a capsule along the line in steps of `step`, on the road's surface; returns the largest push. */
  const along = (line: RoadCentreline, deck: (s: number) => number, length: number) => {
    const file = fileOf([line]);
    const tunnels = new Tunnels(RoadNetwork.fromFile(file));
    tunnels.addTile('t', file);
    const walls = tunnels.collision();
    let most = 0;
    for (let s = 1; s < length; s += 0.25) {
      const y = deck(s);
      assert.ok(Math.abs(walls.groundAt(0, -s, y + 0.5, 1)! - y) < 0.05, `on the road ${s} m along`);
      const push = walls.pushOut(new Vector3(0, y + 0.65, -s), new Vector3(0, y + 1.5, -s), 0.3);
      most = Math.max(most, push ? Math.hypot(push.x, push.z) : 0);
    }
    return most;
  };
  it('follows the road where its height sags between two points of the line', () => {
    const line: RoadCentreline = { ...arm({ w: 2.2, deg: 0, length: 30 }), profile: [0, DECK, 0, 5, DECK - 1.2, 0, 20, DECK - 1.8, 0, 30, DECK, 0] };
    const deck = (s: number) => (s < 5 ? DECK - 0.24 * s : s < 20 ? DECK - 1.2 - 0.04 * (s - 5) : DECK - 1.8 + 0.18 * (s - 20));
    assert.equal(along(line, deck, 30), 0);
    // no more stations than the road needs
    const flat: RoadCentreline = { ...line, profile: [0, DECK, 0, 10, DECK + 0.005, 0, 20, DECK, 0, 30, DECK, 0] };
    assert.equal(joinTubes([flat])[0]!.stations.length, 2);
    assert.equal(joinTubes([line])[0]!.stations.length, 4);
  });
  for (const into of [false, true])
    it(`is open at the end where the next tile is not loaded (the line drawn ${into ? 'towards' : 'away from'} it)`, () => {
      const lines = [arm({ w: 6, deg: 0, into })];
      const [t] = joinTubes(lines);
      assert.ok(openEnd(t!, into ? 1 : 0)(0, 1), 'past the end');
      assert.ok(!openEnd(t!, into ? 1 : 0)(0, -1), 'not before it');
      const { walls } = world([{ w: 6, deg: 0, into }]);
      for (const z of [-2, -0.8, -0.4, 0]) assert.equal(walls.pushOut(new Vector3(0, DECK + 1.89, z), new Vector3(0, DECK + 1.9, z), 0.9), undefined, `at ${z} m`);
    });
});

describe('a fork just before the edge of a road tile', () => {
  it('has no wall where the edge cuts its arms close to each other', () => {
    const line = (w: number, points: number[]): RoadCentreline => ({ ...arm({ w, deg: 0 }), points, profile: [0, DECK, 0, 1, DECK, 0], caps: [false, false] });
    const at = (x: number, z: number) => [x, DECK, z];
    const here = [line(9, [...at(0, 60), ...at(0, 2)]), line(6, [...at(0, 2), ...at(-0.1, 0)]), line(6, [...at(0, 2), ...at(0.1, 0)])];
    const next = [line(6, [...at(-0.1, 0), ...at(-3.1, -60)]), line(6, [...at(0.1, 0), ...at(3.1, -60)])];
    const roads = new RoadNetwork([]);
    const tunnels = new Tunnels(roads);
    [here, next].forEach((lines, i) => {
      roads.addTile(`${i}`, fileOf(lines));
      tunnels.addTile(`${i}`, fileOf(lines));
    });
    tunnels.update([{ x: 0, z: 0 }]);
    tunnels.root.updateMatrixWorld();
    tunnels.root.traverse((o) => o instanceof Mesh && (o.material = new MeshBasicMaterial({ side: DoubleSide })));
    const ray = new Raycaster(new Vector3(0, DECK + 1.5, 30), new Vector3(0, 0, -1), 0, 50);
    assert.deepEqual(ray.intersectObjects(tunnels.root.children).map((q) => q.point.z.toFixed(2)), []);
    for (let z = 5; z > -10; z -= 0.25) assert.equal(tunnels.collision().pushOut(new Vector3(0, DECK + 1.89, z), new Vector3(0, DECK + 1.9, z), 0.9), undefined, `at ${z} m`);
  });
});

describe('trees over a tunnel', () => {
  it('stand at the same places whether they or the tunnel came first', () => {
    const box = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 };
    const n = GROUND_SIZE;
    const ground: GroundTile = { size: n, a: new Uint8Array(n * n * 4).map((_, i) => (i % 4 ? 0 : 255)), b: new Uint8Array(n * n * 4), trees: new Uint16Array(0) };
    const forest: TreeSource = { cellsNear: () => [{ id: 'c', box, ground: [{ box, ground }], groundLevel: 5 }], heights: () => ({ at: () => DECK + 2, level: 5 }), levelOver: () => 5, version: () => 0 };
    const planted = (treesFirst: boolean) => {
      const roads = new RoadNetwork([]);
      const tunnels = new Tunnels(roads, () => DECK + 2);
      const file = fileOf([arm({ w: 9, deg: 0, length: 90 })]);
      const src: TreeSource = { ...forest, blocked: (x, z) => tunnels.blocked(x, z) };
      const layer = new TreeLayer();
      const show = (now: number) => layer.update({ eyes: [{ x: 0, z: 0, ahead: { x: 0, z: 0 } }], now }, TREE_BUDGETS.high, src);
      if (treesFirst) show(0);
      roads.addTile('t', file);
      tunnels.addTile('t', file);
      for (const g of tunnels.growth('t')) layer.replant(g.box, g.blocked);
      show(5000);
      show(10000);
      show(15000);
      const out: string[] = [];
      layer.trunksNear(0, 0, 150, (x, z) => void out.push(`${x.toFixed(2)} ${z.toFixed(2)}`));
      return { trunks: out.sort(), inside: out.filter((q) => tunnels.blocked(...(q.split(' ').map(Number) as [number, number]))) };
    };
    const [a, b] = [planted(true), planted(false)];
    assert.ok(b.trunks.length > 50);
    assert.deepEqual(b.inside, []);
    assert.deepEqual(a.trunks, b.trunks);
  });
});
