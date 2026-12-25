import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { BendShrubs, HIGHEST, plantCell, SHRUB_REACH, shrubGeometry, SHRUBS_BY_QUALITY, STEEP, STRIDE, tallest, TREE_LINE, VERGE, type ShrubGround } from './bend-shrubs.ts';
import { detailLevel } from './graphics.ts';
import { RoadNetwork, type Segment } from './roadnet.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';

const HALF = 3;
/** A paved road through these places (x, z), at height 0. */
const road = (points: readonly (readonly [number, number])[], over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '6m Strasse', width: 2 * HALF, surface: 'paved', points: points.flatMap(([x, z]) => [x, 0, z]), ...over }) as RoadCentreline;
/** From the south to the east round (R, 0), with a radius of R m and 150 m of straight road before and after. */
const R = 40;
const bend = road([[0, 150], ...Array.from({ length: 13 }, (_, i): [number, number] => [R - R * Math.cos((i / 12) * (Math.PI / 2)), -R * Math.sin((i / 12) * (Math.PI / 2))]), [R + 150, -R]]);
const segmentsOf = (net: RoadNetwork, x = 0, z = 0, r = 400): Segment[] => {
  const out: Segment[] = [];
  net.forEachNear(x, z, r, (s) => void out.push(s));
  return out;
};
const NOWHERE = { e0: 0, n0: 0 };
const BOX = { minX: -60, maxX: 200, minZ: -110, maxZ: 160 };
/** Meadow, with the room to the nearest road as the clearance plane has it. */
const meadow = (segments: readonly Segment[], over: Partial<ShrubGround> = {}) => (x: number, z: number): ShrubGround => ({ green: 1, clear: Math.min(...segments.map((s) => RoadNetwork.project(s, x, z).distance - s.half)), y: 500, ...over });
const listed = (a: Float32Array) => Array.from({ length: a.length / STRIDE }, (_, i) => ({ x: a[i * STRIDE]!, y: a[i * STRIDE + 1]!, z: a[i * STRIDE + 2]!, height: a[i * STRIDE + 3]! }));
const plant = (lines: readonly RoadCentreline[], over?: Partial<ShrubGround>) => {
  const segments = segmentsOf(new RoadNetwork(lines));
  return listed(plantCell(BOX, segments, meadow(segments, over), NOWHERE));
};

test('shrubs stand at the outside of a bend, not at its inside nor beside the straight road, and always the same ones', () => {
  const all = plant([bend]);
  assert.ok(all.length > 20, `${all.length} shrubs`);
  for (const s of all) {
    // the bend turns about (R, 0)
    assert.ok(s.x < 0 || s.z < -R || Math.hypot(s.x - R, s.z) > R + HALF, `${s.x}, ${s.z} is at the outside`);
    assert.ok(s.z < 45 && s.x < R + 45, `${s.x}, ${s.z} is at the bend`);
  }
  assert.deepEqual(plant([bend]), all);
  assert.equal(plant([road([[0, 200], [0, -200]])]).length, 0);
});

test('they keep off the road, are lower the nearer they are to it, and never as high as the eye of the chase camera', () => {
  const segments = segmentsOf(new RoadNetwork([bend]));
  const ground = meadow(segments);
  for (const s of plant([bend])) {
    const { clear } = ground(s.x, s.z);
    assert.ok(clear >= VERGE.min - 1e-3 && clear <= VERGE.max + 1e-3, `${clear} m from the road`);
    assert.ok(s.height > 0.3 && s.height <= tallest(clear, 500) + 1e-3 && s.height <= HIGHEST + 1e-6);
  }
  assert.ok(tallest(VERGE.min, 500) < 1.1 && HIGHEST < 2.2);
});

test('no line of sight along the bend crosses one', () => {
  const all = plant([bend]);
  const points: [number, number][] = [];
  for (let i = 0; i + 2 < bend.points.length; i += 3) points.push([bend.points[i]!, bend.points[i + 2]!]);
  const near = points.filter(([x, z]) => Math.hypot(x, z) < 90);
  // from the middle of the road to every place of the road ahead
  for (const [ax, az] of near)
    for (const [bx, bz] of near)
      for (const s of all) {
        const l2 = (bx - ax) ** 2 + (bz - az) ** 2;
        const t = l2 ? Math.min(1, Math.max(0, ((s.x - ax) * (bx - ax) + (s.z - az) * (bz - az)) / l2)) : 0;
        assert.ok(Math.hypot(s.x - ax - t * (bx - ax), s.z - az - t * (bz - az)) > HALF);
      }
});

test('none where another road comes to that side: a junction and the next bend stay in view', () => {
  const alone = plant([bend]).filter((s) => s.z < 0);
  assert.ok(alone.length > 5);
  const side = road([[R * 0.3, -R * 0.72], [-60, -100]]);
  assert.equal(plant([bend, side]).filter((s) => Math.hypot(s.x - R * 0.3, s.z + R * 0.72) < 20).length, 0);
});

test('none on rock, on paving, near a building, on a steep bank or above the tree line, and lower on the way there', () => {
  const all = plant([bend]);
  assert.equal(plant([bend], { green: 0.3 }).length, 0);
  assert.equal(plant([bend], { clear: 1 }).length, 0);
  assert.equal(plant([bend], { y: TREE_LINE.to + 1 }).length, 0);
  assert.ok(tallest(10, TREE_LINE.to) < 0.6 * tallest(10, 500));
  const segments = segmentsOf(new RoadNetwork([bend]));
  assert.equal(plantCell(BOX, segments, () => undefined, NOWHERE).length, 0);
  // a bank, and a gentle slope
  const on = (rise: number) => plantCell(BOX, segments, (x, z) => ({ ...meadow(segments)(x, z), y: 500 + rise * x }), NOWHERE).length;
  assert.equal(on(STEEP + 0.05), 0);
  assert.equal(on(0.2), all.length * STRIDE);
});

test('a track and a tunnel have none', () => {
  assert.equal(plant([{ ...bend, width: 3 }]).length, 0);
});

test('the same shrubs stand there wherever the scene begins', () => {
  // (a scene that begins 1000 m east and 500 m north of the other)
  const here = plant([bend]);
  const moved = { ...bend, points: bend.points.map((v, i) => (i % 3 === 0 ? v - 1000 : i % 3 === 2 ? v + 500 : v)) } as RoadCentreline;
  const segments = segmentsOf(new RoadNetwork([moved]), -1000, 500);
  const there = listed(plantCell({ minX: BOX.minX - 1000, maxX: BOX.maxX - 1000, minZ: BOX.minZ + 500, maxZ: BOX.maxZ + 500 }, segments, meadow(segments), { e0: 1000, n0: 500 }));
  assert.equal(there.length, here.length);
  for (const [i, s] of there.entries()) assert.ok(Math.hypot(s.x + 1000 - here[i]!.x, s.z - 500 - here[i]!.z) < 0.01);
});

test('they are planted in reach of the camera by level, a little per frame, and gone when it is far or the level is off', () => {
  const net = new RoadNetwork([bend]);
  const segments = segmentsOf(net);
  const src = { roads: net, ground: meadow(segments), version: () => 1, origin: NOWHERE };
  const shrubs = new BendShrubs({ value: 0 });
  const eye = new Vector3(0, 502, 0);
  shrubs.update(eye, 'high', src, 0);
  assert.ok(shrubs.planting);
  shrubs.update(eye, 'high', src, 60_000);
  assert.ok(!shrubs.planting && shrubs.count > 20);
  const box = { minX: -240, maxX: 240, minZ: -240, maxZ: 240 };
  assert.equal(shrubs.count, plantCell(box, segments, src.ground, NOWHERE).length / STRIDE, 'every shrub once, whatever the cells');
  shrubs.update(new Vector3(2000, 502, 0), 'high', src, 60_000);
  assert.equal(shrubs.count, 0);
  shrubs.update(eye, 'low', src, 60_000);
  assert.ok(shrubs.count > 0);
  shrubs.update(eye, 'off', src, 60_000);
  assert.equal(shrubs.count, 0);
  assert.equal(detailLevel(0, 'lowest', false, SHRUBS_BY_QUALITY), 'off');
  assert.ok(SHRUB_REACH.low < SHRUB_REACH.medium && SHRUB_REACH.medium < SHRUB_REACH.high);
  shrubs.dispose();
});

test('a road driven again plants nothing, and ground that changed far away is planted again on the return', () => {
  const net = new RoadNetwork([bend]);
  const flat = meadow(segmentsOf(net));
  let [asked, lift, version] = [0, 0, 1];
  const ground = (x: number, z: number): ShrubGround | undefined => {
    asked++;
    const g = flat(x, z);
    return g && { ...g, y: g.y + lift };
  };
  const src = { roads: net, ground, version: () => version, origin: NOWHERE };
  const shrubs = new BendShrubs({ value: 0 });
  const heights = (): number[] => {
    const a = shrubs.mesh.geometry.getAttribute('vtShrub');
    return Array.from({ length: shrubs.count }, (_, i) => a.getY(i));
  };
  const [near, far] = [new Vector3(0, 502, 0), new Vector3(2000, 502, 0)];
  shrubs.update(near, 'high', src, 60_000);
  const [first, count] = [asked, shrubs.count];
  assert.ok(first > 0 && count > 20);
  shrubs.update(far, 'high', src, 60_000);
  assert.equal(shrubs.count, 0);
  shrubs.update(near, 'high', src, 60_000);
  assert.equal(shrubs.count, count);
  assert.equal(asked, first, 'nothing planted again');
  const low = Math.max(...heights());
  shrubs.update(far, 'high', src, 60_000);
  lift = 100;
  shrubs.groundChanged({ minX: 5000, maxX: 5100, minZ: 0, maxZ: 100 });
  shrubs.update(near, 'high', src, 60_000);
  assert.equal(asked, first, 'other ground changed');
  shrubs.update(far, 'high', src, 60_000);
  shrubs.groundChanged({ minX: -500, maxX: 500, minZ: -500, maxZ: 500 });
  shrubs.update(near, 'high', src, 60_000);
  assert.ok(asked > first && Math.min(...heights()) > low);
  // (in reach too, without a step of the camera)
  lift = 0;
  shrubs.groundChanged();
  shrubs.update(near, 'high', src, 60_000);
  assert.ok(Math.max(...heights()) <= low);
  const before = asked;
  version++;
  shrubs.update(near, 'high', src, 60_000);
  assert.ok(asked > before, 'the roads changed');
  shrubs.dispose();
});

test('a shrub is about one unit high and wide', () => {
  const p = shrubGeometry().getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    assert.ok(p.getY(i) > -0.1 && p.getY(i) < 1);
    assert.ok(Math.hypot(p.getX(i), p.getZ(i)) < 0.8);
  }
});

test('nothing that a race depends on knows them: only the world draws them', () => {
  for (const file of ['obstacles.ts', 'trees.ts', 'street-life.ts', 'race-build.ts', 'collider.ts', 'drive.ts', 'race.ts'])
    assert.ok(!readFileSync(new URL(file, import.meta.url), 'utf8').includes('bend-shrubs'), file);
});
