import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRoofNodes } from './build.ts';
import { signedArea } from './geometry.ts';
import { roofFaces, roofPartHeight, roofUnderside } from './roof.ts';
import { clone, loadSamplePlan } from './test-helpers.ts';
import type { RoofPart, SlopedRoof, Vec2 } from './types.ts';
import { validatePlan } from './validate.ts';

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≈ ${b}`);
const RECT: Vec2[] = [[0, 0], [8, 0], [8, 6], [0, 6]];
const hip: SlopedRoof = { type: 'sloped', id: 'hip', outline: RECT, eaveHeight: 2, ridgeHeight: 5 };
const areaOf = (parts: RoofPart[]) => roofFaces(parts).map((faces) => faces.reduce((s, f) => s + Math.abs(signedArea(f.outline)), 0));

describe('sloped roof parts', () => {
  it('rises from every edge of a hipped roof to the ridge', () => {
    near(roofPartHeight(hip, 4, 0), 2);
    near(roofPartHeight(hip, 0, 3), 2);
    near(roofPartHeight(hip, 3, 3), 5); // the ridge runs from x = 3 to x = 5
    near(roofPartHeight(hip, 5, 3), 5);
    near(roofPartHeight(hip, 1, 3), 3);
    near(roofPartHeight(hip, 4, 1), 3);
    near(roofPartHeight({ ...hip, outline: [...RECT].reverse() }, 1, 3), 3);
  });

  it('makes the same roof as a gable part when two edges are gables', () => {
    const own: SlopedRoof = { ...hip, gables: [1, 3] };
    const gable: RoofPart = { type: 'gable', id: 'g', min: [0, 0], max: [8, 6], ridgeAxis: 'x', eaveHeight: 2, ridgeHeight: 5 };
    for (const [x, z] of [[0, 0], [0.5, 3], [4, 1], [7, 5]] as Vec2[]) near(roofPartHeight(own, x, z), roofPartHeight(gable, x, z));
  });

  it('works at any angle, with one slope, and flat', () => {
    const [c, s] = [Math.cos(0.5), Math.sin(0.5)];
    const turn = ([x, z]: Vec2): Vec2 => [x * c - z * s, x * s + z * c];
    const turned: SlopedRoof = { ...hip, outline: RECT.map(turn), gables: [1, 3] };
    near(roofPartHeight(turned, ...turn([4, 1])), 3);
    near(roofPartHeight({ ...hip, gables: [1, 2, 3] }, 4, 6), 5);
    near(roofPartHeight({ ...hip, gables: [1, 2, 3] }, 4, 3), 3.5);
    near(roofPartHeight({ ...hip, eaveHeight: 3, ridgeHeight: 3 }, 1, 1), 3);
    near(areaOf([{ ...hip, eaveHeight: 3, ridgeHeight: 3 }])[0]!, 48);
  });

  it('continues the slopes into the overhang', () => {
    near(roofPartHeight({ ...hip, overhang: 0.5 }, 4, -0.5), 1.5);
    near(areaOf([{ ...hip, overhang: 0.5 }])[0]!, 9 * 7);
  });

  it('refuses outlines with inner corners and roofs without a slope', () => {
    const errors = (part: SlopedRoof) => {
      const plan = clone(loadSamplePlan());
      plan.roof!.parts.push(part);
      return validatePlan(plan).errors.map((e) => e.message).join();
    };
    assert.equal(errors({ ...hip, eaveHeight: 2.45, ridgeHeight: 4 }), '');
    assert.match(errors({ ...hip, outline: [[0, 0], [8, 0], [8, 6], [4, 6], [4, 3], [0, 3]] }), /without inner corners/);
    assert.match(errors({ ...hip, gables: [0, 1, 2, 3] }), /at least one edge/);
    assert.match(errors({ ...hip, gables: [4] }), /does not have/);
    assert.match(errors({ ...hip, ridgeHeight: 1 }), /below its eaves/);
  });
});

describe('roof parts that meet', () => {
  // a wing over x 2 to 6 that runs out of the main roof, with a lower ridge
  const main: RoofPart = { type: 'gable', id: 'main', min: [0, 0], max: [8, 6], ridgeAxis: 'x', eaveHeight: 2, ridgeHeight: 5 };
  const wing: RoofPart = { type: 'gable', id: 'wing', min: [2, 3], max: [6, 10], ridgeAxis: 'z', eaveHeight: 2, ridgeHeight: 4 };

  it('covers every point once, with the higher part', () => {
    const faces = roofFaces([main, wing]);
    near(areaOf([main, wing]).reduce((a, b) => a + b), 48 + 4 * 4);
    const plan = clone(loadSamplePlan());
    plan.roof!.parts = [main, wing];
    for (const f of faces.flat()) {
      const n = f.outline.length;
      const c: Vec2 = [f.outline.reduce((s, p) => s + p[0], 0) / n, f.outline.reduce((s, p) => s + p[1], 0) / n];
      near(f.height(c), roofUnderside(plan, c)! - 2.8, 1e-5);
    }
  });

  it('keeps one of two equal parts and a lower roof under an overhang', () => {
    assert.deepEqual(areaOf([main, { ...main, id: 'again' }]).map((a) => Math.round(a)), [48, 0]);
    const low: RoofPart = { type: 'lean-to', id: 'low', min: [0, 6], max: [8, 8], lowSide: '+z', lowHeight: 0.5, highHeight: 1 };
    near(areaOf([{ ...main, overhang: 0.5 }, low])[1]!, 16);
  });

  it('builds the sides only at the edge of the roof', () => {
    const plan = clone(loadSamplePlan());
    plan.roof!.parts = [main, wing];
    const top = buildRoofNodes(plan).find((n) => n.name === 'roof/wing/top')!.mesh!;
    for (let i = 0; i < top.indices.length; i += 3) {
      const ids = [0, 1, 2].map((k) => top.indices[i + k]!);
      if (Math.abs(top.normals[ids[0]! * 3 + 1]!) > 0.01) continue;
      const [xs, zs] = [0, 2].map((k) => ids.map((v) => top.positions[v * 3 + k]!));
      assert.ok(xs!.every((x) => Math.abs(x - 2) < 1e-5) || xs!.every((x) => Math.abs(x - 6) < 1e-5) || zs!.every((z) => Math.abs(z - 10) < 1e-5));
    }
  });
});
