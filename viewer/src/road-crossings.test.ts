import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { checkRoads, type CrossingChange } from './road-changes.ts';
import { crossingChange, graphPlace, layCrossings, type PlacedCrossing } from './road-crossings.ts';
import { DesignLayer, layChanges } from './road-design.ts';
import type { Origin } from './road-place.ts';
import { RoadNetwork } from './roadnet.ts';
import { NavGraph } from './route.ts';
import { StreetObjects } from './street-objects.ts';
import { Vector3 } from 'three';
import { obstacleRules } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';
import { crossingsNear, furnish, StreetLife, type StreetGround, type StreetSource } from './street-life.ts';
import { MemoryUserStore } from './user-store.ts';

const origin: Origin = { e0: 0, n0: 0 };
const graph = (lines: GraphLine[], o = origin) => new NavGraph(buildGraph(lines, o));
/** A road from (x, north) to (x2, north2). */
const line = (x: number, n: number, x2: number, n2: number, more: Partial<GraphLine> = {}): GraphLine => ({ points: [x, n, 500, x2, n2, 500], cls: 'road6', flags: NAV_FLAG.car, ...more });
const plain = graph([line(0, 0, 200, 0)]);
const saved = (g = plain, at = 60, kind: CrossingChange['kind'] = 'crossing') => crossingChange(g, origin, { edge: 0, along: at }, kind);
const everywhere = () => true;

describe('a saved crossing', () => {
  it('is read again from the store as it was, also from another start block', async () => {
    const store = new MemoryUserStore();
    const layer = await DesignLayer.open({ store }, { origin });
    const changes = [saved(), saved(plain, 120, 'no-crossing')];
    assert.ok(await layer.save(changes));
    const o = { e0: 1000, n0: -500 };
    const again = await DesignLayer.open({ store }, { origin: o });
    assert.deepEqual(again.changes, changes);
    assert.deepEqual(layCrossings(plain, origin, again.changes).map((c) => [c.x, c.z, c.hidden]), [[60, 0, false], [120, 0, true]]);
    const there = layCrossings(graph([line(0, 0, 200, 0)], o), o, again.changes);
    assert.deepEqual(there.map((c) => [c.x + o.e0, o.n0 - c.z]), [[60, 0], [120, 0]]);
  });
  it('stays on a road that a rebuild split, turned round or moved a little, or drew in a new place', () => {
    const on = (...lines: GraphLine[]) => layCrossings(graph(lines), origin, [saved()]).map((c) => [Math.round(c.x), Math.round(-c.z) + 0]);
    assert.deepEqual(on(line(0, 0, 60, 0), line(60, 0, 200, 0), line(60, 0, 60, 80)).map(([x]) => Math.abs(x! - 60) <= 1), [true]);
    assert.deepEqual(on(line(200, 0, 0, 0)), [[60, 0]]);
    assert.deepEqual(on(line(0, 2, 200, 2)), [[60, 2]]);
    assert.deepEqual(on(line(0, 7, 200, 7)), [[60, 7]]);
  });
  it('is skipped and counted where its road is gone, and can be removed', async () => {
    const changes = [saved(), saved(plain, 120, 'no-crossing')];
    for (const other of [graph([line(0, 60, 200, 60)]), graph([line(60, -50, 60, 50)]), graph([line(0, 0, 200, 0, { flags: NAV_FLAG.foot, cls: 'path1' })])]) {
      assert.deepEqual(layCrossings(other, origin, changes.slice(0, 1)), []);
      assert.equal(layChanges(other, origin, changes.slice(0, 1), everywhere).gone.size, 1);
      assert.equal(layChanges(other, origin, changes, () => false).gone.size, 0, 'outside the loaded graph');
    }
    const layer = await DesignLayer.open({ store: new MemoryUserStore() }, { origin });
    await layer.save(changes);
    const half = graph([line(100, 0, 200, 0)]);
    assert.deepEqual(layer.without(layChanges(half, origin, layer.changes, everywhere).gone), changes.slice(1));
  });
  it('lies whole on its road, and on a one-way road with the traffic', () => {
    assert.deepEqual(layCrossings(plain, origin, [saved(plain, 0)]).map((c) => c.x), [2]);
    const short = graph([line(0, 0, 3, 0)]);
    assert.deepEqual(layCrossings(short, origin, [saved(short, 3)]).map((c) => c.x), [1.5]);
    const oneway = graph([line(200, 0, 0, 0, { flags: NAV_FLAG.car | NAV_FLAG.oneway })]);
    const [c] = layCrossings(oneway, origin, [saved(oneway, 50)]);
    assert.deepEqual([c!.x, Math.round(c!.dx), c!.oneway], [150, -1, true]);
  });
  it('is refused without a place', () => {
    const doc = { format: 'yourmap-roads', version: 2, id: 'lv95', revision: 'r-1', copied: [], changes: [{ id: 'c-1', kind: 'crossing' }] };
    assert.throws(() => checkRoads(doc), /changes\[0\]\.at/);
    assert.throws(() => checkRoads({ ...doc, changes: [{ id: 'c-1', kind: 'no-crossing', at: { line: [], cls: 'road6', flags: 1 } }] }), /changes\[0\]\.at\.line/);
  });
});

const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, points: [0, 500, 0, 200, 500, 0], ...over });
const paved = (): StreetGround => ({ paved: 1, clear: 5 });
/** One of the player at (x, z), along the x axis. */
const mine = (x: number, z = 0, more: Partial<PlacedCrossing> = {}): PlacedCrossing => ({ id: 'c-1', hidden: false, x, y: 500, z, dx: 1, dz: 0, oneway: false, ...more });

describe('a crossing on the drawn road', () => {
  const junction = { points: [100, 500, 0, 96, 500, -4, 96, 500, 4, 104, 500, 4, 104, 500, -4] };
  const roads = new RoadNetwork([street()], 32, [junction]);
  // (this origin gives the junction a guessed crossing on both sides)
  const src = { roads, ground: paved, origin: [...Array(200).keys()].map((e0) => ({ e0, n0: 0 })).find((o) => crossingsNear({ roads, ground: paved, origin: o }, 100, 0, 90).length === 2)! };
  const list = (crossings: PlacedCrossing[], mapped?: StreetObjects) => crossingsNear({ ...src, crossings, ...(mapped ? { mapped } : {}) }, 100, 0, 99).map((c) => [c.source, Math.round(c.x * 10) / 10]);
  const [west, east] = crossingsNear(src, 100, 0, 90).map((c) => Math.round(c.x * 10) / 10).sort((a, b) => a - b) as [number, number];

  it('goes from edge to edge of the road, and wins over a guessed one beside it, not over the one behind the junction', () => {
    const [c] = crossingsNear({ ...src, crossings: [mine(40)] }, 100, 0, 99);
    assert.equal(c!.source, 'player');
    const across = c!.bars.map((b) => b.z);
    assert.ok(Math.max(...across) > 2.4 && Math.max(...across) < 3 && Math.min(...across) < -2.4);
    assert.deepEqual(list([mine(west - 5)]), [['player', west - 5], ['guessed', east]]);
    assert.equal(list([mine(west - 20)]).length, 3);
  });
  it('lies before a junction, not on it', () => {
    const [[source, x]] = list([mine(99)]) as [[string, number]];
    assert.equal(source, 'player');
    assert.ok(Math.abs(x - 100) >= 5.5, String(x));
  });
  it('hides a guessed one and a mapped one, also when it moved a little', () => {
    assert.deepEqual(list([mine(west + 1.5, 0, { hidden: true })]), [['guessed', east]]);
    const mapped = new StreetObjects();
    const crossing: MapObject = { kind: 'crossing', osm: 'n1', x: 50, z: 0, heading: Math.PI / 2 };
    mapped.addTile('0', { minX: 0, maxX: 500, minZ: -250, maxZ: 250 }, [crossing]);
    assert.deepEqual(list([], mapped), [['mapped', 50]]);
    assert.deepEqual(list([mine(50, 0, { hidden: true })], mapped), []);
    assert.deepEqual(list([mine(54)], mapped), [['player', 54]]);
    const cars = (crossings: PlacedCrossing[]) => furnish(roads, 100, 0, 99, paved, () => 500, mapped, undefined, src.origin, crossings).cars;
    assert.deepEqual(cars([mine(50, 0, { hidden: true })]), cars([]), 'the cars stay away from a hidden one');
  });
  it('has no parked car on it in a free drive; in a race the cars stand as if it was not there', () => {
    const narrow = new RoadNetwork([street({ width: 5 })]);
    const spaces = new StreetObjects();
    // places for cars across the way, on the other side of the street
    spaces.addTile('0', { minX: 0, maxX: 500, minZ: -250, maxZ: 250 }, [...Array(20).keys()].flatMap((i): MapObject[] => [{ kind: 'parking-space', x: 5 + i * 10, z: 1, heading: Math.PI / 2 }]));
    for (const mapped of [undefined, spaces]) {
      const life = new StreetLife();
      const bare: StreetSource = { roads: narrow, ground: paved, terrain: () => 500, version: () => 1, ...(mapped ? { mapped } : {}) };
      const update = (crossings: PlacedCrossing[]) => life.update([new Vector3(100, 502, 0)], 'low', { ...bare, crossings }, 0, true);
      // what a vehicle meets: two cylinders of 0.9 m for each car
      const cars = () => {
        const out: number[] = [];
        life.trunksNear(100, 0, 150, (x, _z, _y0, _y1, r) => r === 0.9 && out.push(x));
        return out;
      };
      const drive = (mode: 'free' | 'realistic' | 'arcade') => life.setRules(obstacleRules(mode, { ...DEFAULT_OPTIONS, parkedCars: 0 }));
      drive('free');
      update([]);
      const all = cars();
      assert.equal(all.length, 2 * life.count.cars);
      const at = (all[0]! + all[1]!) / 2;
      update([mine(at)]);
      const left = cars();
      assert.ok(left.length < all.length && left.every((x) => Math.abs(x - at) > 1.5 + 0.9), 'free: none on it');
      assert.ok(all.filter((x) => Math.abs(x - at) > 8).every((x) => left.includes(x)), 'free: the others stay');
      // at once, without another update: a race has them all before the vehicle is on the line
      drive('realistic');
      assert.deepEqual(cars(), all);
      update([mine(at)]);
      assert.deepEqual(cars(), all);
      drive('arcade');
      assert.deepEqual(cars(), []);
      drive('free');
      assert.deepEqual(cars(), left);
      life.dispose();
    }
  });
  it('lies on the carriageway that is drawn beside its line of the graph, and that line is found again', () => {
    // two carriageways: the lines of the graph at their inner edges, the drawn ones 3.5 m to the right of the traffic
    const divided = new RoadNetwork([street({ width: 7, points: [0, 500, 4.5, 200, 500, 4.5] }), street({ width: 7, points: [200, 500, -4.5, 0, 500, -4.5] })]);
    const flags = NAV_FLAG.car | NAV_FLAG.oneway;
    const g = graph([line(0, -1, 200, -1, { flags }), line(200, 1, 0, 1, { flags })]);
    for (const [edge, z] of [[0, 4.5], [1, -4.5]] as const) {
      const crossings = layCrossings(g, origin, [crossingChange(g, origin, { edge, along: 80 }, 'crossing')]);
      const found = crossingsNear({ roads: divided, ground: paved, crossings }, 100, 0, 99);
      assert.deepEqual(found.map((c) => c.z), [z]);
      assert.equal(graphPlace(g, found[0]!)!.edge, edge);
    }
  });
  it('is not painted in a tunnel, on a track or without a road', () => {
    for (const l of [street({ surface: 'track' }), street({ width: 2 }), street({ points: [0, 500, 50, 200, 500, 50] }), street({ points: [0, 520, 0, 200, 520, 0] })]) assert.deepEqual(crossingsNear({ roads: new RoadNetwork([l]), ground: paved, crossings: [mine(40)] }, 40, 0, 30), []);
  });
});
