import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CATEGORIES, lineType, optionsOf, partsOf, plotType, searchObjects, type PlotType } from './object-catalog.ts';
import { PATIO } from './object-patio-types.ts';

const types = PATIO.types.filter((t): t is PlotType => 'presets' in t);
const triangles = (type: PlotType, size: PlotType['presets'][number]): number => (partsOf(type, size, undefined).standing ?? []).reduce((n, { geometry, feet }) => n + (feet.length * (geometry.index?.count ?? geometry.getAttribute('position').count)) / 3, 0);

describe('garden and patio', () => {
  it('has things that stand in the ground, fit their size and are light to draw', () => {
    for (const type of types.filter((t) => t.id !== 'terrace'))
      for (const size of type.presets) {
        for (const { geometry } of partsOf(type, size, undefined).standing!) {
          geometry.computeBoundingBox();
          const { min, max } = geometry.boundingBox!;
          assert.ok(geometry.getAttribute('position').array.every(Number.isFinite), type.id);
          assert.ok(max.y > 0.2 && max.y < 4.5, `${type.id}: ${max.y}`);
          assert.ok(max.x - min.x <= size[0] * 1.25 && max.z - min.z <= size[1] * 1.25, `${type.id} ${size}: ${max.x - min.x} × ${max.z - min.z}`);
        }
        const lowest = Math.min(...partsOf(type, size, undefined).standing!.map((p) => p.geometry.boundingBox!.min.y));
        assert.ok(lowest <= -0.15, `${type.id} hangs over a slope: ${lowest}`);
        assert.ok(triangles(type, size) < 3000, `${type.id} ${size}: ${triangles(type, size)}`);
      }
  });

  it('has a terrace that stays inside its size, with few areas also when it is large', () => {
    const terrace = plotType('terrace')!;
    for (const surface of ['slabs', 'boards', 'gravel'])
      for (const size of [[1, 1], [8, 6], [40, 40]] as const) {
        const { ground } = partsOf(terrace, size, { surface });
        assert.ok(ground!.length >= 1 && ground!.length < 100, `${surface} ${size}: ${ground!.length}`);
        for (const { ring } of ground!) for (const [x, z] of ring) assert.ok(Math.abs(x) <= size[0] / 2 && Math.abs(z) <= size[1] / 2);
      }
  });

  it('has groups of things that exist, with sizes and options that they have', () => {
    const groups = CATEGORIES.flatMap((c) => c.groups ?? []);
    assert.deepEqual(groups.map((g) => g.id), ['patio', 'pool-garden']);
    for (const { id, of } of groups) {
      assert.ok(of.length > 5 && of.length < 40, id);
      for (const t of of) {
        const type = t.kind === 'line' ? lineType(t.type) : plotType(t.type);
        assert.ok(type, `${id}: ${t.type}`);
        if (t.options) assert.deepEqual({ ...optionsOf(type, t.options), ...t.options }, optionsOf(type, t.options), `${id}: ${t.type}`);
      }
    }
  });

  it('is found by the name of a group', () => {
    const found = searchObjects('pool-garden', (key) => (key === 'edit.object.ready.poolGarden' ? 'pool-garden' : 'x'));
    assert.deepEqual(found.map((c) => [c.id, c.types.length, c.groups?.length]), [['patio', 0, 1]]);
  });
});
