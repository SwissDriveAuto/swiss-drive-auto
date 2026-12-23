import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clone, loadSampleManifest, loadSamplePlan } from './test-helpers.ts';
import type { Plan } from './types.ts';
import { validatePlan } from './validate.ts';

const errorsOf = (plan: unknown) => validatePlan(plan).errors.map((e) => e.message);

describe('validate', () => {
  it('accepts the sample house', () => {
    const r = validatePlan(loadSamplePlan(), loadSampleManifest());
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.warnings, []);
  });

  it('reports schema errors', () => {
    const plan = clone(loadSamplePlan()) as unknown as Record<string, unknown>;
    (plan.walls as Record<string, unknown>[])[0]!.thickness = -1;
    plan.extra = true;
    const errs = errorsOf(plan);
    assert.ok(errs.some((m) => m.startsWith('schema:')));
  });

  it('checks the optional height offset of the manifest', () => {
    const manifest = clone(loadSampleManifest());
    manifest.anchor.height_offset = 0.4;
    assert.deepEqual(validatePlan(loadSamplePlan(), manifest).errors, []);
    manifest.anchor.height_offset = 4;
    const r = validatePlan(loadSamplePlan(), manifest);
    assert.deepEqual(r.errors, []);
    assert.ok(r.warnings.some((w) => w.path === 'manifest.anchor.height_offset'));
    (manifest.anchor as Record<string, unknown>).height_offset = 'up';
    assert.ok(validatePlan(loadSamplePlan(), manifest).errors.some((e) => e.message.startsWith('schema:')));
    manifest.anchor.height_offset = 25;
    assert.ok(validatePlan(loadSamplePlan(), manifest).errors.some((e) => e.message.startsWith('schema:')));
  });

  it('reports unknown references and duplicate ids', () => {
    const plan: Plan = clone(loadSamplePlan());
    plan.openings[0]!.wall = 'nope';
    plan.walls[1]!.id = plan.walls[0]!.id;
    plan.stairs![0]!.toLevel = 'L9';
    const errs = errorsOf(plan);
    assert.ok(errs.some((m) => m.includes('unknown wall "nope"')));
    assert.ok(errs.some((m) => m.includes('duplicate id')));
    assert.ok(errs.some((m) => m.includes('unknown level "L9"')));
  });

  it('reports zero-length walls', () => {
    const plan: Plan = clone(loadSamplePlan());
    plan.walls[0]!.end = [...plan.walls[0]!.start];
    assert.ok(errorsOf(plan).some((m) => m.includes('zero length')));
  });

  it('reports openings outside their wall', () => {
    const plan: Plan = clone(loadSamplePlan());
    const o = plan.openings.find((o) => o.id === 'L0-o4')!;
    o.offset = 7.9; // runs past the end of the 8 m wall
    const tall = plan.openings.find((o) => o.id === 'L0-o5')!;
    tall.height = 2; // sill 0.9 + 2 > 2.55 wall height
    const errs = errorsOf(plan);
    assert.ok(errs.some((m) => m.includes('"L0-o4"') && m.includes('past the ends')));
    assert.ok(errs.some((m) => m.includes('"L0-o5"') && m.includes('above the top')));
  });

  it('checks that each stair rises exactly to its upper level', () => {
    const plan: Plan = clone(loadSamplePlan());
    plan.stairs![0]!.riserHeight = 0.17;
    assert.ok(errorsOf(plan).some((m) => m.includes('rises 2.720 m but the levels differ by 2.800 m')));
  });

  it('checks slab holes lie inside the slab', () => {
    const plan: Plan = clone(loadSamplePlan());
    plan.slabs[1]!.holes![0]!.outline[0] = [20, 20];
    assert.ok(errorsOf(plan).some((m) => m.includes('not inside the outline')));
  });

  it('checks roof parts', () => {
    const plan: Plan = clone(loadSamplePlan());
    const part = plan.roof!.parts[0]!;
    if (part.type === 'gable') part.ridgeHeight = 1;
    assert.ok(errorsOf(plan).some((m) => m.includes('ridge below its eaves')));
  });

  it('warns of openings in a corner or a joint, twin walls and roofs below their floor', () => {
    const warnings = (change: (p: Plan) => void) => {
      const plan: Plan = clone(loadSamplePlan());
      change(plan);
      const r = validatePlan(plan);
      assert.deepEqual(r.errors, []);
      return r.warnings.map((w) => w.message).join('\n');
    };
    const south = (p: Plan) => p.openings.find((o) => o.id === 'L0-o4')!;
    assert.match(warnings((p) => (south(p).offset = 0.76)), /reaches into a corner/);
    const inner = (p: Plan) => p.walls.push({ id: 'inner', level: 'L0', start: [2.5, 0], end: [2.5, 2], thickness: 0.1 });
    assert.match(warnings(inner), /"L0-o4" lies where wall "inner" runs into/);
    assert.match(
      warnings((p) => {
        const w = p.walls[0]!;
        p.walls.push({ ...w, id: 'twin', start: w.end, end: w.start });
      }),
      /between the same two points/,
    );
    assert.match(warnings((p) => p.roof!.parts.push({ type: 'sloped', id: 'porch', outline: [[2, -2], [5, -2], [5, 0], [2, 0]], eaveHeight: -0.5, ridgeHeight: -0.3 })), /starts 0.50 m below the floor/);
  });
});
