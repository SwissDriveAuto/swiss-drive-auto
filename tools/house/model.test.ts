import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultWallHeight, levelMap, stairRise, wallEnds, wallTopAt, wallTopProfile } from './model.ts';
import { roofPartHeight, roofUnderside } from './roof.ts';
import { clone, loadSamplePlan } from './test-helpers.ts';
import type { LeanToRoof, Plan } from './types.ts';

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

  it('extends walls at corners and hides ends inside other walls', () => {
    const [s, e] = wallEnds(plan, plan.walls.find((w) => w.id === 'L0-w1')!);
    near(s.extend, 0.15);
    near(e.extend, 0.15);
    const [inner] = wallEnds(plan, plan.walls.find((w) => w.id === 'L0-w5')!);
    assert.equal(inner.extend, 0);
    assert.equal(inner.covered, true);
  });

  it('sums the rise of a stair', () => {
    near(stairRise(plan.stairs![0]!), 2.8, 1e-9);
    const p: Plan = clone(plan);
    p.stairs![0]!.parts.pop();
    near(stairRise(p.stairs![0]!), 12 * 0.175, 1e-9);
  });
});
