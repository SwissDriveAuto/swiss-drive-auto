import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROAD_LINES_FORMAT, type RoadCentreline, type RoadLinesFile } from '../../tools/map/types.ts';
import { partsOf, type PlotType } from './object-catalog.ts';
import type { ObjectItem } from './object-doc.ts';
import { GARDEN } from './object-garden-types.ts';
import { ObjectScene } from './object-scene.ts';
import { WorldStreamer } from './world-package.ts';
import { onRoad, roadUnder, spotsOf } from './object-roads.ts';

const types = GARDEN.types.filter((t): t is PlotType => 'presets' in t && !t.tree);
const ORIGIN = { e0: 1000, n0: 1000 };

describe('the things of a garden', () => {
  it('stand in the ground, fit their size and are light to draw', () => {
    for (const type of types)
      for (const size of type.presets) {
        let triangles = 0;
        for (const { geometry, feet } of partsOf(type, size, undefined).standing!) {
          geometry.computeBoundingBox();
          const { min, max } = geometry.boundingBox!;
          triangles += (feet.length * (geometry.index?.count ?? geometry.getAttribute('position').count)) / 3;
          assert.ok(geometry.getAttribute('position').array.every(Number.isFinite), type.id);
          assert.ok(min.y < 0.05 && max.y > 0.2, `${type.id}: ${min.y} … ${max.y}`);
          if (type.id !== 'flower-bed') assert.ok(max.x - min.x <= size[0] * 1.2 && max.z - min.z <= size[1] * 1.2, `${type.id}: ${max.x - min.x} × ${max.z - min.z}`);
          for (const { x, z } of feet) assert.ok(Math.abs(x) <= size[0] / 2 && Math.abs(z) <= size[1] / 2, type.id);
        }
        assert.ok(triangles < 12000, `${type.id} ${size}: ${triangles}`);
      }
  });

  it('have no hole between their triangles: corners that meet are moved alike', () => {
    for (const type of types.filter((t) => t.id !== 'flower-bed')) {
      const p = partsOf(type, type.presets[0], undefined).standing![0]!.geometry.getAttribute('position');
      const uses = new Map<string, number>();
      for (let i = 0; i < p.count; i++) {
        const k = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join(' ');
        uses.set(k, (uses.get(k) ?? 0) + 1);
      }
      assert.ok([...uses.values()].every((n) => n >= 5), type.id);
    }
  });
});

describe('planted trees', () => {
  it('are listed for the forest, as wide as their size, while the objects are shown', () => {
    const scene = new ObjectScene(() => {});
    const items = [
      { id: 'o-1', kind: 'object', type: 'conifer', at: [1010, 990], heading: 90, size: [6.6, 6.6] },
      { id: 'l-1', kind: 'line', type: 'tree', points: [[1000, 1000], [1040, 1000]], every: 10, size: [9.9, 9.9] },
    ] as unknown as ObjectItem[];
    scene.set(items, ORIGIN);
    assert.equal(scene.trees.length, 6);
    const [one, ...row] = scene.trees;
    assert.deepEqual([one!.x, one!.z, one!.species, one!.scale, one!.turn], [10, 10, 'conifer', 1, 1.5 * Math.PI]);
    assert.ok(row.every((t, i) => t.x === 10 * i && t.z === 0 && t.species === 'broadleaf' && t.scale === 1 && t.turn === undefined));
    const before = scene.trees;
    scene.set([...items], ORIGIN);
    assert.equal(scene.trees, before);
    scene.shown = false;
    assert.equal(scene.trees.length, 0);
  });
});

describe('what grows and the roads', () => {
  const line = (points: number[], more: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, points, ...more });
  const file = (...lines: RoadCentreline[]): RoadLinesFile => ({ format: ROAD_LINES_FORMAT, version: 1, lines });
  const hedge = (...points: [number, number][]) => spotsOf({ id: 'l-1', kind: 'line', type: 'hedge', points: points.map(([x, z]) => [1000 + x, 1000 - z]), height: 1.2 } as ObjectItem, ORIGIN);
  const road = file(line([0, 0, -50, 0, 0, 50]));

  it('finds a hedge that crosses a road, also far from its points, and one too near', () => {
    assert.ok(onRoad(hedge([-40, 0], [40, 5]), [road]));
    assert.ok(onRoad(hedge([3, -20], [3, 20]), [road]));
    assert.ok(!onRoad(hedge([4, -20], [4, 20]), [road]));
    assert.ok(!onRoad(hedge([-40, 60], [40, 60]), [road]));
  });

  it('leaves footpaths and tunnels out, and asks nothing of a bench', () => {
    const over = hedge([-10, 0], [10, 0]);
    assert.ok(!onRoad(over, [file(line([0, 0, -50, 0, 0, 50], { width: 1.5 }), line([0, 0, -50, 0, 0, 50], { tunnel: {} }))]));
    assert.deepEqual(spotsOf({ id: 'o-1', kind: 'object', type: 'bench', at: [1000, 1000], heading: 0, size: [1.8, 0.6] } as ObjectItem, ORIGIN), []);
  });

  it('asks for the roads all along a line, and looks at each file once', async () => {
    const asked: number[] = [];
    let looked = 0;
    const beside = { ...road, get lines() { return looked++, []; } };
    assert.equal(await roadUnder(hedge([0, 0], [100, 0]), async (x) => (asked.push(x), [beside])), false);
    assert.equal(looked, 1);
    asked.sort((a, b) => a - b);
    assert.ok(asked[0]! < 8 && asked.at(-1)! >= 92 && asked.every((x, i) => !i || x - asked[i - 1]! <= 16), String(asked));
  });

  it('knows a road as soon as its file is there, whatever becomes of the others', async () => {
    const way = hedge([-10, 0], [100, 0]);
    const never = new Promise<RoadLinesFile[]>(() => {});
    assert.equal(await roadUnder(way, (x) => (x < 0 ? Promise.resolve([road]) : never)), true);
    assert.equal(await roadUnder(way, async (x) => { if (x < 0) throw new Error('made up'); return x > 90 ? [road] : []; }), true);
    // of two files around one place, also when the first cannot be read: `roadLinesAt` rejects only after the other
    let late = (): void => {};
    const source = { fetch: async (name: string) => (name === 'gone.json' ? undefined : new Promise((done) => (late = () => done(new TextEncoder().encode(JSON.stringify(road)).buffer)))) };
    const box = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 };
    const world = { lineTiles: ['gone.json', 'late.json'].map((name) => ({ file: name, box })), lineFiles: new Map(), source } as unknown as InstanceType<typeof WorldStreamer>;
    const looking = roadUnder(hedge([-10, 0], [10, 0]), (x, z, look) => WorldStreamer.prototype.roadLinesAt.call(world, x, z, undefined, look));
    await new Promise((done) => setTimeout(done, 5));
    late();
    assert.equal(await looking, true);
    await assert.rejects(WorldStreamer.prototype.roadLinesAt.call(world, 0, 0));
    assert.equal(await roadUnder(way, (_x, _z, look) => (look(road), never)), true);
    assert.equal(await roadUnder(way, () => Promise.reject(new Error('made up'))), false);
  });
});
