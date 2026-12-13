import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BufferAttribute, BufferGeometry } from 'three';
import { signedArea, type Vec3 } from '../../tools/house/geometry.ts';
import { clone, loadSamplePlan } from '../../tools/house/test-helpers.ts';
import type { Vec2 } from '../../tools/house/types.ts';
import {
  clipOutside,
  convexHull,
  cutGeometry,
  FLOOR_CLEARANCE,
  groundFloorHeight,
  groundStats,
  houseFootprint,
  insetConvex,
  insideConvex,
  plinthGeometry,
  samplePolygon,
} from './footprint.ts';

const square: Vec2[] = [
  [0, 0],
  [10, 0],
  [10, 8],
  [0, 8],
];
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
const triArea = (t: readonly Vec3[]) => Math.abs(signedArea(t.map((p): Vec2 => [p[0], p[2]])));

describe('house footprint', () => {
  it('is the convex hull of the lowest level, with positive area', () => {
    const h = convexHull([[0, 0], [4, 0], [4, 3], [0, 3], [2, 1], [2, 0]]);
    assert.equal(h.length, 4);
    assert.ok(signedArea(h) > 0);
    const fp = houseFootprint(loadSamplePlan())!;
    // the sample's ground-floor slab is its outer wall rectangle
    assert.equal(fp.floor, 0);
    assert.equal(fp.slab, 0.25);
    assert.ok(near(signedArea(fp.outline), 8.3 * 6.3, 1e-9));
  });

  it('falls back to the wall corners without a slab', () => {
    const plan = clone(loadSamplePlan());
    plan.slabs = [];
    const fp = houseFootprint(plan)!;
    // the outer wall rectangles, without the corner squares the slab adds
    assert.ok(near(signedArea(fp.outline), 8.3 * 6.3, 0.1), `${signedArea(fp.outline)}`);
  });

  it('finds the front of the exterior doors of the lowest level, outside the house', () => {
    const plan = clone(loadSamplePlan());
    const fp = houseFootprint(plan)!;
    const lowest = plan.levels[0]!.id;
    const exterior = plan.openings.filter((o) => o.type === 'door' && plan.walls.find((w) => w.id === o.wall)?.level === lowest);
    assert.ok(fp.doors.length >= 1 && fp.doors.length <= exterior.length, `${fp.doors.length} door(s)`);
    for (const d of fp.doors) assert.ok(!insideConvex(d, fp.outline), 'in front of the door, outside');
    plan.openings = plan.openings.filter((o) => o.type !== 'door');
    assert.deepEqual(houseFootprint(plan)!.doors, []);
  });

  it('insets a convex ring on every edge', () => {
    const r = insetConvex(square, 0.5);
    assert.deepEqual(
      r.map((p) => p.map((v) => Math.round(v * 1e9) / 1e9)),
      [
        [0.5, 0.5],
        [9.5, 0.5],
        [9.5, 7.5],
        [0.5, 7.5],
      ],
    );
  });

  it('samples the outline and the inside', () => {
    const pts = samplePolygon(square, 1);
    assert.ok(pts.every((p) => p[0] >= 0 && p[0] <= 10 && p[1] >= 0 && p[1] <= 8));
    assert.ok(pts.some((p) => p[0] === 0 && p[1] === 0) && pts.some((p) => p[0] === 10 && p[1] === 8), 'corners');
    assert.ok(pts.length >= 36 + 80, `${pts.length} samples`);
  });

  it('sets the ground floor at the median ground, or level with the highest door front', () => {
    const under = groundStats([3, 1, 2, 5, 4])!;
    assert.deepEqual(under, { min: 1, median: 3, max: 5 });
    assert.equal(groundStats([1, 2, 3, 4])!.median, 2.5);
    assert.equal(groundStats([]), undefined);
    assert.equal(groundFloorHeight(under, []), 3 + FLOOR_CLEARANCE);
    assert.equal(groundFloorHeight(under, [1.5, 2]), 2 + FLOOR_CLEARANCE);
  });

  it('builds a plinth whose sides face outwards and whose top faces up', () => {
    const g = plinthGeometry(square, 0, -2);
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    let tops = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      if (near(nor.getY(i), 1)) {
        tops++;
        continue;
      }
      // outwards: away from the centre (5, 4)
      assert.ok(nor.getX(i) * (cx - 5) + nor.getZ(i) * (cz - 4) > 0, `side face ${i / 3} faces out`);
      assert.ok(near(nor.getY(i), 0));
    }
    assert.equal(tops, 2);
  });

  it('cuts the part of a triangle inside the outline and keeps the rest', () => {
    const tri: Vec3[] = [
      [-5, 1, 4],
      [5, 2, -6],
      [5, 3, 14],
    ];
    const pieces = clipOutside(tri, square);
    const kept = pieces.reduce((s, p) => s + Math.abs(signedArea(p.map((q): Vec2 => [q[0], q[2]]))), 0);
    // the triangle's part inside the square: x 0..5, z from the edges (z between 4 − (x+5) and 4 + (x+5)) clipped to 0..8
    let inside = 0;
    const n = 2000;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const x = (i + 0.5) * (5 / n);
        const z = (j + 0.5) * (8 / n);
        if (Math.abs(z - 4) <= x + 5) inside += (5 / n) * (8 / n);
      }
    assert.ok(near(kept + inside, triArea(tri), 0.05), `kept ${kept.toFixed(3)} + inside ${inside.toFixed(3)} = ${triArea(tri)}`);
    for (const p of pieces) for (const q of p) assert.ok(!insideConvex([q[0], q[2]], insetConvex(square, 1e-6)), 'no kept point strictly inside');
    // heights are interpolated on the plane of the triangle
    for (const p of pieces) for (const q of p) assert.ok(near(q[1], 1.55 + 0.15 * q[0] + 0.05 * q[2], 1e-9), `height ${q[1]}`);
    assert.deepEqual(clipOutside([[20, 0, 0], [30, 0, 0], [20, 0, 10]], square).length, 1, 'away: kept whole');
    assert.deepEqual(clipOutside([[1, 0, 1], [3, 0, 1], [1, 0, 3]], square), [], 'inside: dropped');
  });

  it('cuts an indexed ground geometry along the outline', () => {
    // a 20 × 20 m flat grid of 2 m cells around the square
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) pos.push(-5 + i * 2, 7, -6 + j * 2);
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < 10; j++) {
        const a = i * 11 + j;
        idx.push(a, a + 1, a + 12, a, a + 12, a + 11);
      }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    const cut = cutGeometry(g, square);
    const p = cut.getAttribute('position');
    let area = 0;
    for (let i = 0; i < p.count; i += 3) area += triArea([0, 1, 2].map((k): Vec3 => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]));
    assert.ok(near(area, 400 - 80, 1e-3), `area left ${area}`);
  });
});
