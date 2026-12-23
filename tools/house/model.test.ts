import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultWallHeight, levelMap, stairRise, wallEnds, wallFrame, wallPoint, wallTopAt, wallTopProfile } from './model.ts';
import { roofPartHeight, roofUnderside } from './roof.ts';
import { clone, loadSamplePlan } from './test-helpers.ts';
import type { LeanToRoof, Plan, Vec2 } from './types.ts';

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${a} ≈ ${b}`);

describe('model', () => {
  const plan = loadSamplePlan();
  const levels = levelMap(plan);

  it('defaults wall height to the underside of the next slab, or the ceiling on the top level', () => {
    near(defaultWallHeight(plan, levels.get('L0')!), 2.8 - 0.25);
    near(defaultWallHeight(plan, levels.get('L1')!), 2.4);
  });

  it('computes gable heights, continuing the slope into the overhang', () => {
    const gable = plan.roof!.parts[0]!;
    near(roofPartHeight(gable, 4, 3), 4.3); // ridge
    near(roofPartHeight(gable, 4, -0.15), 2.45); // eave
    assert.ok(roofPartHeight(gable, 4, -0.65) < 2.45);
    near(roofUnderside(plan, [4, 3])!, 2.8 + 4.3);
    assert.equal(roofUnderside(plan, [20, 3]), undefined);
  });

  it('computes lean-to heights for each low side', () => {
    const lean: LeanToRoof = { type: 'lean-to', id: 'l', min: [0, 0], max: [2, 4], lowSide: '-x', lowHeight: 2, highHeight: 3 };
    near(roofPartHeight(lean, 0, 1), 2);
    near(roofPartHeight(lean, 2, 1), 3);
    near(roofPartHeight({ ...lean, lowSide: '+z' }, 1, 4), 2);
    near(roofPartHeight({ ...lean, lowSide: '+z' }, 1, 0), 3);
  });

  it('clips gable walls to the roof, with an exact peak under the ridge', () => {
    const gableWall = plan.walls.find((w) => w.id === 'L1-w2')!; // x = 8, z 0..6
    const l1 = levels.get('L1')!;
    const profile = wallTopProfile(plan, gableWall, l1, 0, 0, 6);
    const peak = profile.reduce((a, b) => (b.top > a.top ? b : a));
    near(peak.u, 3);
    near(peak.top, 4.3);
    // an inner wall stays at its own height
    near(wallTopAt(plan, plan.walls.find((w) => w.id === 'L1-w5')!, l1, [5, 3]), 2.4);
  });

  /** A level with walls given as [start, end, thickness]. */
  const withWalls = (...walls: [Vec2, Vec2, number][]): Plan => ({ ...clone(plan), roof: undefined, stairs: [], openings: [], walls: walls.map(([start, end, thickness], i) => ({ id: `w${i}`, level: 'L0', start, end, thickness })) });
  /** The plan points where the left and right face of a wall start and end. */
  const corners = (p: Plan, i: number): Vec2[] => {
    const f = wallFrame(p.walls[i]!);
    const h = p.walls[i]!.thickness / 2;
    return wallEnds(p, p.walls[i]!).flatMap((e) => [wallPoint(f, e.left, h), wallPoint(f, e.right, -h)]);
  };
  const same = (a: Vec2, b: Vec2) => {
    near(a[0], b[0], 1e-6);
    near(a[1], b[1], 1e-6);
  };

  it('mitres corners, also of walls with other thicknesses and angles', () => {
    // right along z = 0, then down: left is the outside
    const square = withWalls([[0, 0], [4, 0], 0.3], [[4, 0], [4, 3], 0.2]);
    const [, , outer, inner] = corners(square, 0) as [Vec2, Vec2, Vec2, Vec2];
    same(outer, [4.1, -0.15]);
    same(inner, [3.9, 0.15]);
    const skew = withWalls([[0, 0], [4, 0], 0.3], [[6, 2], [4, 0], 0.2]);
    const a = corners(skew, 0);
    const b = corners(skew, 1);
    // both walls end on the same two points
    same(a[2]!, b[3]!);
    same(a[3]!, b[2]!);
  });

  it('mitres corners that were drawn a little off', () => {
    const p = withWalls([[0, 0], [4.05, 0], 0.3], [[4, 0.04], [4, 3], 0.2]);
    same(corners(p, 0)[2]!, [4.1, -0.15]);
    same(corners(p, 1)[0]!, [4.1, -0.15]);
  });

  it('stops a wall at the face of the wall it runs into', () => {
    for (const z of [0, 0.15]) {
      const p = withWalls([[0, 0], [8, 0], 0.3], [[5, z], [5, 4], 0.12]);
      same(corners(p, 1)[0]!, [5.06, 0.15]);
      same(corners(p, 1)[1]!, [4.94, 0.15]);
      const [s, e] = wallEnds(p, p.walls[0]!);
      assert.deepEqual([s.left, s.right, e.left, e.right], [0, 0, 8, 8], 'the long wall is not cut');
    }
  });

  it('goes straight on, and shares a point where three walls meet', () => {
    const straight = withWalls([[0, 0], [4, 0], 0.3], [[4, 0], [8, 0], 0.3]);
    same(corners(straight, 0)[2]!, [4, -0.15]);
    const star = withWalls([[0, 0], [4, 0], 0.3], [[4, 0], [8, 0], 0.3], [[4, 0], [4, 3], 0.2]);
    same(corners(star, 0)[3]!, [3.9, 0.15]);
    same(corners(star, 1)[1]!, [4.1, 0.15]);
    same(corners(star, 2)[0]!, [4.1, 0.15]);
    same(corners(star, 2)[1]!, [3.9, 0.15]);
    assert.equal(wallEnds(star, star.walls[2]!)[0].middle, 0);
  });

  it('sums the rise of a stair', () => {
    near(stairRise(plan.stairs![0]!), 2.8, 1e-9);
    const p: Plan = clone(plan);
    p.stairs![0]!.parts.pop();
    near(stairRise(p.stairs![0]!), 12 * 0.175, 1e-9);
  });
});
