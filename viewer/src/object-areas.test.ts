import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { areaPlots, countIn, type Fill } from './object-area.ts';
import { AREA_OBJECTS, areaProblem, asArea, asLine, asPlaced, checkObjects, LINE_LIMITS, OBJECTS_FORMAT, type ObjectItem, type ObjectsDoc, type PlacedArea } from './object-doc.ts';
import { ObjectLayer } from './object-layer.ts';
import type { Point } from './object-line.ts';
import { inRing } from './object-plot.ts';
import { ObjectScene } from './object-scene.ts';
import { MemoryUserStore } from './user-store.ts';

// an invented park: no real place
const ORIGIN = { e0: 2_600_000, n0: 1_200_000 };
const area = (id: string, more: Partial<PlacedArea> = {}): PlacedArea => ({ id, kind: 'area', type: 'bench', points: [[2_600_000, 1_200_000], [2_600_040, 1_200_000], [2_600_040, 1_199_970], [2_600_000, 1_199_970]], every: 5, heading: 0, size: [1.8, 0.6], seed: 7, ...more });
const doc = (items: unknown[]): unknown => ({ format: OBJECTS_FORMAT, version: 1, id: 'lv95', revision: 'r-1', items });
const SQUARE: Point[] = [[0, 0], [40, 0], [40, 30], [0, 30]];
const even: Fill = { every: 5, size: [1.8, 0.6], heading: 0, scatter: 0, seed: 7 };

describe('the areas of the document', () => {
  it('reads them, and keeps those that make no sense without drawing them', () => {
    const good = [area('a-1'), area('a-2', { scatter: 0.4, name: 'Invented park', options: { colour: 'octarine' } }), area('a-3', { type: 'later-tree', size: undefined })];
    assert.deepEqual(good.map((a) => asArea(a)), good);
    assert.ok(good.every((a) => !asLine(a) && !asPlaced(a)));
    const many = Array.from({ length: LINE_LIMITS.points + 1 }, (_, i) => [i, i * i]);
    const bad: object[] = [
      { points: undefined }, { points: [[1, 2], [3, 4]] }, { points: [[1, 2], [3, 4], [5]] }, { points: many }, { points: [[0, 0], [3000, 0], [0, 1]] }, { every: undefined }, { every: 0 }, { every: 0.3 },
      { heading: undefined }, { heading: 'north' }, { size: [1] }, { scatter: 2 }, { scatter: -0.1 }, { seed: 1.5 }, { seed: 'x' }, { options: [] }, { name: 4 }, { type: 5 },
    ];
    const items = bad.map((b, i) => ({ ...area(`a-${i}`), ...b })) as ObjectItem[];
    items.forEach((item, i) => assert.equal(asArea(item), undefined, JSON.stringify(bad[i])));
    assert.equal(checkObjects(doc(items)).items.length, bad.length);
  });

  it('says which limit an area goes over', () => {
    const square = (side: number): PlacedArea['points'] => [[0, 0], [side, 0], [side, side], [0, side]];
    assert.equal(areaProblem({ points: square(44), every: 1, heading: 0 }), undefined);
    assert.equal(areaProblem({ points: square(45), every: 1, heading: 0 }), 'objects');
    assert.equal(areaProblem({ points: square(LINE_LIMITS.length / 4 + 1), every: 100, heading: 0 }), 'length');
  });

  it('come back from the store as they were saved, and an older game keeps what it does not know', async () => {
    const store = new MemoryUserStore();
    const strange = { id: 'g-1', kind: 'later-group', of: ['a-1'] };
    await store.put('objects', 'lv95', doc([strange]));
    const a = await ObjectLayer.open({ store });
    a.add(area('a-1'));
    a.update('a-1', { scatter: 0.5 });
    await a.settled();
    const b = await ObjectLayer.open({ store });
    assert.deepEqual((await store.get<ObjectsDoc>('objects', 'lv95'))!.items, [strange, area('a-1', { scatter: 0.5 })]);
    assert.deepEqual([b.areas.length, b.lines.length, b.objects.length], [1, 0, 0]);
  });
});

describe('objects in an area', () => {
  const at = (ring: readonly Point[], fill: Fill) => areaPlots(ring, fill, AREA_OBJECTS).map((p) => [p.x, p.z]);

  it('stand in even rows that are turned as they are', () => {
    const plots = areaPlots(SQUARE, even, AREA_OBJECTS);
    assert.equal(plots.length, 48);
    assert.deepEqual(plots[0], { x: 2.5, z: 2.5, heading: 0, size: [1.8, 0.6] });
    const turned = areaPlots(SQUARE, { ...even, heading: 30 }, AREA_OBJECTS);
    assert.ok(Math.abs(turned.length - 48) < 8);
    assert.ok(turned.every((p) => p.heading === 30 && inRing(SQUARE, p.x, p.z)));
    const [first, ...others] = turned;
    assert.ok(Math.abs(Math.min(...others.map((p) => Math.hypot(p.x - first!.x, p.z - first!.z))) - 5) < 1e-6);
  });

  it('stand only inside, also in an area with a bay, and whichever way it was drawn', () => {
    const bay: Point[] = [[0, 0], [60, 0], [60, 40], [40, 40], [40, 10], [20, 10], [20, 40], [0, 40]];
    for (const ring of [bay, [bay[0]!, ...bay.slice(1).reverse()]])
      for (const scatter of [0, 1]) {
        const plots = areaPlots(ring, { ...even, scatter }, AREA_OBJECTS);
        assert.equal(plots.length, 72);
        assert.ok(plots.every((p) => inRing(bay, p.x, p.z)));
      }
  });

  it('are in disorder, the same one each time, another one with another seed', () => {
    const loose = { ...even, scatter: 0.5 };
    assert.deepEqual(areaPlots(SQUARE, loose, AREA_OBJECTS), areaPlots(SQUARE, loose, AREA_OBJECTS));
    assert.notDeepEqual(at(SQUARE, loose), at(SQUARE, { ...loose, seed: 8 }));
    const plain = at(SQUARE, even);
    // never farther from its place than half of its way to the next one, at this disorder half of that
    at(SQUARE, loose).forEach(([x, z], i) => assert.ok(Math.abs(x! - plain[i]![0]!) <= 1.25 && Math.abs(z! - plain[i]![1]!) <= 1.25));
    // (saved areas must not change with a later version)
    const first = areaPlots(SQUARE, loose, 1)[0]!;
    assert.deepEqual([first.x, first.z, first.heading].map((v) => v.toFixed(3)), ['1.675', '3.089', '-40.130']);
  });

  it('stay where they are while another corner is pulled, and move with the area', () => {
    const loose = { ...even, scatter: 1 };
    const key = (list: (number | undefined)[][]) => new Set(list.map((p) => p.map((v) => v!.toFixed(3)).join()));
    // (away from the edges, where one that would stand outside stays in its middle)
    const before = at(SQUARE, loose).filter(([x, z]) => x! < 30 && z! < 20 && x! > 5 && z! > 5);
    const after = key(at([[0, 0], [70, 0], [40, 60], [0, 30]], loose));
    assert.ok(before.length > 8 && [...key(before)].every((p) => after.has(p)));
    const moved = at(SQUARE.map(([x, z]): Point => [x + 100, z - 50]), loose);
    at(SQUARE, loose).forEach(([x, z], i) => assert.ok(Math.abs(moved[i]![0]! - x! - 100) < 1e-6 && Math.abs(moved[i]![1]! - z! + 50) < 1e-6));
  });

  it('are counted at once in a long thin area across the grid', () => {
    const start = performance.now();
    assert.ok(countIn([[0, 0], [1700, 1650], [1700.4, 1650]], { every: 0.5, heading: 0 }, AREA_OBJECTS + 1) < AREA_OBJECTS);
    assert.ok(performance.now() - start < 300);
  });
});

describe('drawing areas', () => {
  it('stands each object on the ground, and draws none of a type that cannot fill an area', () => {
    const s = new ObjectScene(() => {});
    const on = (items: ObjectItem[]) => {
      s.set(items, ORIGIN);
      do s.update([new Vector3(20, 500, 15)], { drawnVersion: 1, terrainHeightAt: () => 500, drawnGround: () => [] });
      while (s.laying);
      return [s.count.objects, s.count.standing];
    };
    assert.deepEqual(on([area('a-1')]), [1, 48]);
    assert.deepEqual(on([area('a-1', { every: 10 })]), [1, 12]);
    assert.deepEqual(on([area('a-1', { type: 'football-pitch' }), area('a-2', { type: 'wooden-fence' }), area('a-3', { type: 'later-tree' })]), [0, 0]);
    s.dispose();
  });
});
