/** The driving surface of the roads against the drawn road meshes, on synthetic data at fictional coordinates only. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import type { Mesh as BuildMesh } from '../../tools/house/mesh.ts';
import { roadCentrelines, roadMesh } from '../../tools/map/road-mesh.ts';
import { buildRoadNetwork } from '../../tools/map/road-network.ts';
import type { RoadLine } from '../../tools/map/roads.ts';
import { Driving } from './drive.ts';
import { createRoadMaterials, prepareRoadMesh, roadTextureData } from './road-material.ts';
import { ROAD_BLEND, RoadNetwork } from './roadnet.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area = { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 };
const square = { minE: E - 250, minN: N - 250, maxE: E + 250, maxN: N + 250 };
const LIFT = 0.03;

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({
  kind: '6m Strasse',
  surface: 'paved',
  width: 7,
  carried: false,
  markings: 'centre-dashed-edges',
  axisOffset: 0,
  points: points.map(([de, dn, h]) => [E + de!, N + dn!, h ?? 500]).flat(),
  ...over,
});

/** Rolling terrain with a side slope, short bumps (2–3 m) and a 0.3 m step, in world x/z. */
const terrainWorld = (x: number, z: number): number => 500 + 3 * Math.sin(x / 40) + 0.04 * -z + 0.12 * Math.sin(x / 2.1) * Math.cos(z / 2.7) + (x > 40 ? 0.3 : 0);
const terrainLv95 = (e: number, n: number): number => terrainWorld(e - E, N - n);

const lines = [
  road([[-200, 0], [-60, 10], [0, 0]]),
  road([[0, 0], [90, -20], [200, 0]]),
  road([[0, 0], [10, 120]], { kind: '4m Strasse', width: 5, markings: 'none' }),
  road([[-150, -150], [-60, -110], [60, -150]], { kind: '3m Strasse', width: 3.4, markings: 'none' }),
];
const net = buildRoadNetwork(lines, area, { heightAt: terrainLv95 });
const file = roadCentrelines(net, square, origin).file;
const mesh = roadMesh(net, square, origin, { lift: LIFT }).mesh;

/** Height of the mesh at world (x, z): the triangles covering the point (more than one where the drawn roads overlap). */
function meshHeights(m: BuildMesh, x: number, z: number): number[] {
  const out: number[] = [];
  const P = m.positions;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => m.indices[t + k]! * 3) as [number, number, number];
    const d = (P[b + 2]! - P[c + 2]!) * (P[a]! - P[c]!) + (P[c]! - P[b]!) * (P[a + 2]! - P[c + 2]!);
    if (Math.abs(d) < 1e-12) continue;
    const w0 = ((P[b + 2]! - P[c + 2]!) * (x - P[c]!) + (P[c]! - P[b]!) * (z - P[c + 2]!)) / d;
    const w1 = ((P[c + 2]! - P[a + 2]!) * (x - P[c]!) + (P[a]! - P[c]!) * (z - P[c + 2]!)) / d;
    const w2 = 1 - w0 - w1;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    out.push(w0 * P[a + 1]! + w1 * P[b + 1]! + w2 * P[c + 1]!);
  }
  return out;
}

describe('road driving surface', () => {
  it('puts the car on the drawn road: the ground equals the mesh within a few centimetres', () => {
    const roads = RoadNetwork.fromFile(file);
    assert.ok(roads.hasProfiles);
    let worst = 0;
    let checked = 0;
    for (const l of file.lines) {
      const p = l.points;
      for (let i = 3; i < p.length; i += 3) {
        const dx = p[i]! - p[i - 3]!;
        const dz = p[i + 2]! - p[i - 1]!;
        const len = Math.hypot(dx, dz);
        for (let t = 0.05; t < 1; t += 0.1)
          for (const u of [-0.9, -0.5, 0, 0.4, 0.95]) {
            const off = (u * l.width) / 2;
            // left of (dx, dz) in x east, z south
            const x = p[i - 3]! + dx * t + (dz / len) * off;
            const z = p[i - 1]! + dz * t - (dx / len) * off;
            const drawn = meshHeights(mesh, x, z);
            if (!drawn.length) continue;
            const ground = roads.groundAt(x, z, 1e4, terrainWorld(x, z))!;
            worst = Math.max(worst, Math.min(...drawn.map((y) => Math.abs(y - LIFT - ground))));
            checked++;
          }
      }
    }
    assert.ok(checked > 300, `${checked} points`);
    assert.ok(worst < 0.04, `the car's ground is ${worst.toFixed(3)} m off the drawn road`);
  });

  it('blends from the road into the terrain beside it', () => {
    const roads = RoadNetwork.fromFile(file);
    const l = file.lines.find((x) => x.kind === '3m Strasse')!;
    const [x, z] = [l.points[3]!, l.points[5]!];
    const ext = l.width / 2 + l.shoulder!;
    // the line runs about east-south-east here; north of it is −z
    const at = (d: number) => roads.groundAt(x, z - d, 1e4, terrainWorld(x, z - d))!;
    assert.ok(Math.abs(at(ext + ROAD_BLEND + 0.5) - terrainWorld(x, z - ext - ROAD_BLEND - 0.5)) < 1e-9, 'the terrain beyond the blend');
    const mid = at(ext + ROAD_BLEND / 2);
    const lo = Math.min(at(ext), terrainWorld(x, z - ext - ROAD_BLEND / 2));
    const hi = Math.max(at(ext), terrainWorld(x, z - ext - ROAD_BLEND / 2));
    assert.ok(mid >= lo - 0.05 && mid <= hi + 0.05, 'in between at half the blend');
    // where the terrain is too steep to stand on, the road still carries the car, the blend does not
    assert.ok(Math.abs(roads.groundAt(x, z, 1e4, undefined)! - roads.groundAt(x, z, 1e4, terrainWorld(x, z))!) < 1e-9, 'on the road without terrain');
    assert.equal(roads.groundAt(x, z - ext - ROAD_BLEND / 2, 1e4, undefined), undefined, 'no ground in the blend without terrain');
  });

  it('runs from a road onto a descending bridge deck without a level step at the abutment', () => {
    const line = (x0: number, x1: number, h0: number, h1: number, carried: boolean) => ({
      kind: '4m Strasse',
      surface: 'paved' as const,
      width: 5,
      carried,
      points: [x0, h0, 0, x1, h1, 0],
      profile: [0, h0, 0, x1 - x0, h1, 0],
      shoulder: 0.45,
    });
    // down at 10 %: 20 m of road, then 20 m of bridge, then road again
    const roads = new RoadNetwork([line(0, 20, 500, 498, false), line(20, 40, 498, 496, true), line(40, 60, 496, 494, false)]);
    for (let x = 1; x < 59; x += 0.5) {
      const y = roads.groundAt(x, 0.5, 1e4, 480)!;
      assert.ok(Math.abs(y - (500 - 0.1 * x)) < 1e-6, `at ${x} m the ground is on the 10 % grade (${y.toFixed(3)})`);
    }
    // a dead end still reaches past its end (the drawn round cap)
    assert.ok(Math.abs(roads.groundAt(61, 0, 1e4, 480)! - 494) < 1e-6);
  });

  it('keeps the car on a bridge deck that leaves a tunnel mouth under higher ground', () => {
    // a deck at 500 m running out of a hillside whose terrain is 5 m above it at the mouth
    const roads = new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: true, points: [0, 500, 0, 40, 500, 0], profile: [0, 500, 0, 40, 500, 0], shoulder: 0.45 }]);
    assert.equal(roads.groundAt(2, 0, 500, 505), 500, 'the deck at the wheels, not the hillside above');
    assert.equal(roads.groundAt(2, 0, 505, 505), 505, 'a car up on the hillside stays on it');
  });

  it('rides smoothly over a 0.3 m step and short bumps that shake the car on the raw terrain', () => {
    const run = (roads: RoadNetwork) => {
      const d = new Driving({ roads, terrainHeightAt: terrainWorld, obstacles: { pushOut: () => undefined } });
      const v = d.vehicle;
      // on the east road, heading east from just past the junction at about 90 km/h
      v.place(12, 1, -Math.PI / 2, terrainWorld(12, 1) + 0.3);
      v.vx = 25;
      const ys: number[] = [];
      let airborne = 0;
      for (let i = 0; i < 120 * 8 && v.position.x < 180; i++) {
        v.update(1 / 120, { throttle: 0.5, steer: 0, handbrake: false });
        // keep to the road: turn the heading towards the centreline 12 m ahead
        const ahead = roads.nearest(v.position.x - Math.sin(v.yaw) * 12, v.position.z - Math.cos(v.yaw) * 12, 50, v.yaw)!;
        const want = Math.atan2(-(ahead.x - v.position.x), -(ahead.z - v.position.z));
        v.yaw += Math.max(-0.01, Math.min(0.01, Math.atan2(Math.sin(want - v.yaw), Math.cos(want - v.yaw))));
        if (!v.grounded) airborne++;
        ys.push(v.position.y);
      }
      // vertical acceleration over 50 ms (an accelerometer with a little low-pass)
      const k = 6;
      let peak = 0;
      for (let i = k; i + k < ys.length; i++) peak = Math.max(peak, Math.abs(ys[i + k]! - 2 * ys[i]! + ys[i - k]!) / (k / 120) ** 2);
      return { airborne, peak, x: v.position.x };
    };
    const smooth = run(RoadNetwork.fromFile(file));
    const raw = run(new RoadNetwork(file.lines.map(({ profile: _p, shoulder: _s, ...rest }) => rest)));
    assert.ok(smooth.x > 170 && raw.x > 170, `both runs cover the stretch (${smooth.x.toFixed(0)}, ${raw.x.toFixed(0)} m)`);
    assert.equal(smooth.airborne, 0, 'never leaves the ground on the profile');
    assert.ok(smooth.peak < 5, `peak vertical acceleration on the profile ${smooth.peak.toFixed(1)} m/s²`);
    assert.ok(raw.peak > 5 * smooth.peak, `on the raw terrain ${raw.peak.toFixed(1)} m/s²`);
  });

  it('keeps the old behaviour for packages without driving profiles', () => {
    const old = file.lines.map(({ profile: _p, shoulder: _s, ...rest }) => rest);
    old.push({ kind: '6m Strasse', surface: 'paved', width: 7, carried: true, points: [-100, 520, 100, 100, 520, 100] });
    const roads = new RoadNetwork(old);
    assert.equal(roads.hasProfiles, false);
    assert.equal(roads.groundAt(50, -5, 1e4, 501.25), 501.25, 'the terrain');
    assert.equal(roads.groundAt(0, 100, 519, 505), 520, 'a bridge deck within reach');
    assert.equal(roads.groundAt(0, 100, 505, 505), 505, 'not a deck far above');
  });

  it('textures road meshes that carry road coordinates and keeps plain colours for older ones', () => {
    const mats = createRoadMaterials(4);
    const geometry = (withUvs: boolean) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, -1]), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(9), 3));
      if (withUvs) {
        g.setAttribute('uv', new BufferAttribute(new Float32Array([3, 0, -3, 0, 3, 1]), 2));
        g.setAttribute('uv1', new BufferAttribute(new Float32Array([2.5, 4, 2.5, 4, 2.5, 4]), 2));
      }
      return g;
    };
    const fresh = new Mesh(geometry(true), new MeshBasicMaterial());
    assert.equal(prepareRoadMesh(fresh, mats), true);
    assert.ok(fresh.material instanceof MeshStandardMaterial, 'a lit, standard material');
    assert.ok(fresh.geometry.getAttribute('vtRoadUv') && fresh.geometry.getAttribute('vtRoadStyle') && fresh.geometry.getAttribute('normal'));
    assert.equal(fresh.receiveShadow, true);
    const old = new Mesh(geometry(false), new MeshBasicMaterial());
    assert.equal(prepareRoadMesh(old, mats), false);
    assert.equal(old.material, mats.plain);
    mats.dispose();
  });

  it('makes a small tiling road texture', () => {
    const size = 64;
    const data = roadTextureData(size);
    assert.equal(data.length, size * size * 4);
    for (let ch = 0; ch < 4; ch++) {
      let sum = 0;
      for (let i = ch; i < data.length; i += 4) sum += data[i]!;
      const mean = sum / (size * size) / 255;
      assert.ok(mean > 0.3 && mean < 0.7, `channel ${ch} mean ${mean.toFixed(2)}`);
    }
    // the last column runs on into the first about as smoothly as neighbouring columns do (macro channel)
    const step = (a: number, b: number) => {
      let s = 0;
      for (let y = 0; y < size; y++) s += Math.abs(data[(y * size + a) * 4 + 3]! - data[(y * size + b) * 4 + 3]!);
      return s / size;
    };
    assert.ok(step(size - 1, 0) < 2 * step(size / 2, size / 2 + 1) + 2);
  });
});

describe('road tiles (world packages)', () => {
  const west = { minE: E - 250, minN: N - 250, maxE: E, maxN: N + 250 };
  const east = { minE: E, minN: N - 250, maxE: E + 250, maxN: N + 250 };
  const westFile = roadCentrelines(net, west, origin).file;
  const eastFile = roadCentrelines(net, east, origin).file;
  const whole = RoadNetwork.fromFile(file);

  it('drives across a tile edge (and a junction on it) as on the whole network', () => {
    const tiled = new RoadNetwork();
    tiled.addTile('w', westFile);
    tiled.addTile('e', eastFile);
    let worst = 0;
    let checked = 0;
    for (const l of file.lines) {
      const p = l.points;
      for (let i = 3; i < p.length; i += 3)
        for (let t = 0; t < 1; t += 0.05) {
          const x = p[i - 3]! + (p[i]! - p[i - 3]!) * t;
          const z = p[i - 1]! + (p[i + 2]! - p[i - 1]!) * t;
          const a = whole.groundAt(x, z, 1e4, terrainWorld(x, z))!;
          const b = tiled.groundAt(x, z, 1e4, terrainWorld(x, z))!;
          worst = Math.max(worst, Math.abs(a - b));
          checked++;
        }
    }
    assert.ok(checked > 100);
    assert.ok(worst < 0.03, `tiled ground differs by ${worst.toFixed(3)} m`);
    // just either side of the edge
    for (const x of [-0.5, 0.5, -3, 3]) {
      const a = whole.groundAt(x, 0.2, 1e4, terrainWorld(x, 0.2))!;
      const b = tiled.groundAt(x, 0.2, 1e4, terrainWorld(x, 0.2))!;
      assert.ok(Math.abs(a - b) < 0.03, `at x ${x}: ${a} vs ${b}`);
    }
  });

  it('finds the nearest road across tiles, and forgets an unloaded tile', () => {
    const tiled = new RoadNetwork();
    tiled.addTile('w', westFile);
    const before = tiled.segmentCount;
    assert.ok(tiled.nearest(150, 5, 30) === undefined, 'the east tile is not loaded');
    tiled.addTile('e', eastFile);
    const hit = tiled.nearest(150, 5, 30)!;
    assert.ok(hit && hit.x > 0);
    tiled.removeTile('e');
    assert.equal(tiled.segmentCount, before);
    assert.equal(tiled.nearest(150, 5, 30), undefined);
    assert.ok(tiled.nearest(-150, 5, 30));
    // loading it again gives the same answer (no stale entries)
    tiled.addTile('e', eastFile);
    assert.deepEqual(tiled.nearest(150, 5, 30)!.x, hit.x);
    assert.deepEqual(tiled.tileIds.sort(), ['e', 'w']);
  });

});

describe('a junction on a bridge over a road', () => {
  // a street at 500 m under two bridges at 506 m that meet right over it
  const roads = RoadNetwork.fromFile({
    ...file,
    lines: [
      { kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [0, 500, 60, 0, 500, -60], profile: [0, 500, 0, 120, 500, 0], shoulder: 0.5 },
      { kind: '6m Strasse', surface: 'paved', width: 7, carried: true, points: [-60, 506, 0, -6, 506, 0], profile: [0, 506, 0, 54, 506, 0], shoulder: 0.5 },
      { kind: '6m Strasse', surface: 'paved', width: 7, carried: true, points: [6, 506, 0, 60, 506, 0], profile: [0, 506, 0, 54, 506, 0], shoulder: 0.5 },
    ],
    junctions: [{ points: [0, 506, 0, 6, 506, 5, 6, 506, -5, -6, 506, -5, -6, 506, 5] }],
  });

  it('leaves the car under the bridge on its own road', () => {
    for (let z = 20; z >= -20; z -= 0.5) assert.equal(roads.groundAt(0, z, 500, 499.9), 500, `at z ${z}`);
  });

  it('carries the car that drives on the bridge, and one put there from above', () => {
    for (let x = -20; x <= 20; x += 0.5) for (const near of [506, 1e4]) assert.equal(roads.groundAt(x, 0, near, 499.9), 506, `at x ${x}`);
  });

  it('gives the height on the bridge to who asks from the junction (race gates)', () => {
    assert.equal(roads.groundAt(0, 0, Math.max(499.9, roads.junctionAt(0, 0)!), 499.9), 506);
  });

  it('still lifts the car onto a junction that lies on higher ground', () => {
    assert.equal(roads.groundAt(0, 0, 500, 505.9), 506);
  });
});
