import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { OBJECT_KINDS, type MapObject } from '../../tools/map/world/objects-format.ts';
import { RoadNetwork } from './roadnet.ts';
import { furnish, LAMP_SPACING, lampsNear, StreetLife, ZEBRA, type StreetGround } from './street-life.ts';
import { CROSSING_CLEAR, LAMP_CLEAR, LAMP_STRETCH, readStreetObjects, StreetObjects } from './street-objects.ts';

// a fictional street from west to east, 5 m wide, in a town
const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: [-400, 10, 0, 400, 10, 0], ...over });
const town = (_x: number, _z: number): StreetGround => ({ paved: 1, clear: 3 });
const all = (): boolean => true;
const EAST = Math.PI / 2;
const SQUARE = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
const crossing = (x: number, z = 0, more: Partial<MapObject> = {}): MapObject => ({ kind: 'crossing', osm: `n${Math.round(x + 1000)}`, x, z, heading: EAST, ...more });
/** A lamp 4 m north of the street, its light to the south. */
const lamp = (x: number, z = -4, heading: number | null = Math.PI): MapObject => ({ kind: 'street-lamp', osm: `n${Math.round(x + 5000)}`, x, z, ...(heading === null ? {} : { heading }) });
const mapped = (...objects: MapObject[]): StreetObjects => {
  const s = new StreetObjects();
  s.addTile('0_0', SQUARE, objects);
  return s;
};
const lamps = (roads: RoadNetwork, m?: StreetObjects) => lampsNear({ roads, ground: town, terrain: () => 10, mapped: m }, 0, 0, 450, all);
const bars = (roads: RoadNetwork, m?: StreetObjects, x = 0) => furnish(roads, x, 0, 250, town, () => 10, m).bars;

test('without mapped objects everything is as without the layer', () => {
  const roads = new RoadNetwork([street()]);
  assert.deepEqual(furnish(roads, 0, 0, 250, town, () => 10, new StreetObjects()), furnish(roads, 0, 0, 250, town, () => 10));
});

test('a mapped crossing lies across the whole drawn road, at a right angle, whatever its width', () => {
  for (const width of [3, 5, 6.2, 7, 11]) {
    const f = bars(new RoadNetwork([street({ width })]), mapped(crossing(20)));
    const zs = f.map((b) => b.z);
    const [lo, hi] = [Math.min(...zs) - ZEBRA.width / 2, Math.max(...zs) + ZEBRA.width / 2];
    assert.ok(lo >= -width / 2 && lo < -width / 2 + 0.2 && Math.abs(hi + lo) < 1e-6, `${width}: ${lo} to ${hi}`);
    for (const b of f) assert.ok(Math.abs(b.x - 20) < ZEBRA.length / 2 && Math.abs(b.dz) < 1e-9 && b.y > 10 && b.y < 10.05);
  }
  // no bars where it has no paint, on a path, off every road, or in a tunnel
  for (const [line, o] of [[street(), crossing(20, 0, { marked: false })], [street({ width: 2 }), crossing(20)], [street(), crossing(20, 3)], [street(), crossing(20, 0, { heading: 0 })], [street({ tunnel: {} } as Partial<RoadCentreline>), crossing(20)]] as const)
    assert.equal(bars(new RoadNetwork([line]), mapped(o)).length, 0, JSON.stringify([line.width, o]));
});

test('a crossing mapped on a junction moves to before it, and two never lie on each other', () => {
  const patch = { points: [0, 10, 0, -6, 10, -6, -6, 10, 6, 6, 10, 6, 6, 10, -6] };
  const roads = new RoadNetwork([street({ points: [-100, 10, 0, 0, 10, 0] }), street({ points: [0, 10, 0, 100, 10, 0] })], 32, [patch]);
  const at = (...o: MapObject[]): number[] => [...new Set(bars(roads, mapped(...o)).map((b) => Math.round(b.x)))].sort((a, b) => a - b);
  const one = at(crossing(4));
  assert.ok(one.length && Math.min(...one) >= 6 && Math.max(...one) < 10, one.join());
  assert.deepEqual(at(crossing(4), crossing(8)), at(crossing(8)), 'the one that is mapped there stays');
  assert.deepEqual(at(crossing(4), crossing(5)), one, 'of two that move one stays');
});

test('where a moved crossing goes depends neither on how its road is cut into tiles nor on the order they load in', () => {
  const box = (x0: number, x1: number) => ({ points: [(x0 + x1) / 2, 10, 0, x0, 10, -6, x0, 10, 6, x1, 10, 6, x1, 10, -6] });
  const west = [street({ points: [-100, 10, 0, 0, 10, 0] })];
  const east = [street({ points: [0, 10, 0, 100, 10, 0] })];
  const whole = [street({ points: [-100, 10, 0, 100, 10, 0] })];
  /** The roads in tiles added one after the other. */
  const net = (patch: { points: number[] }, ...tiles: RoadCentreline[][]): RoadNetwork => {
    const r = new RoadNetwork();
    tiles.forEach((lines, i) => r.addTile(`${i}`, { lines, junctions: i ? [] : [patch] }));
    return r;
  };
  const middle = (roads: RoadNetwork, o: MapObject): number => {
    const f = bars(roads, mapped(o));
    return Math.round((f.reduce((a, b) => a + b.x, 0) / f.length) * 10) / 10;
  };
  // the junction ends nearer in the other tile; and as near on both sides
  for (const [patch, at, want] of [[box(-12, 3), -1, 5], [box(-6, 6), 0, 8]] as const)
    for (const tiles of [[whole], [west, east], [east, west]]) assert.equal(middle(net(patch, ...tiles), crossing(at)), want, `${at}, ${tiles.length}`);
  // not round a corner into another street
  const side = [street({ points: [0, 10, 0, 0, 10, 100] })];
  assert.equal(bars(net(box(-12, 0.5), west, side), mapped(crossing(-1))).length, 0);
});

test('the paint of two crossings side by side does not overlap where their drawn roads do', () => {
  /** Two carriageways 5 m wide, their middles 2 m apart, with a crossing on each. */
  const two = (y = 10, order = 1) => {
    const roads = new RoadNetwork([street(), street({ points: [-400, y, 2, 400, y, 2] })]);
    const objects = [crossing(20), crossing(20.4, 2, { osm: 'n7' })];
    return bars(roads, mapped(...(order > 0 ? objects : objects.reverse())));
  };
  const f = two();
  const across = [...new Set(f.map((b) => Math.round(b.z * 100) / 100))].sort((a, b) => a - b);
  for (let i = 1; i < across.length; i++) assert.ok(across[i]! - across[i - 1]! >= ZEBRA.width, across.join());
  assert.ok(across[0]! < -2 && across.at(-1)! > 4, 'and still from edge to edge of both');
  assert.deepEqual(two(10, -1).length, f.length);
  assert.equal(two(16).length, 2 * bars(new RoadNetwork([street()]), mapped(crossing(20))).length, 'a bridge over the other keeps all of its own');
});

test('which of two moved crossings stays, and with it the parked cars, does not depend on their ids', () => {
  const patch = { points: [0, 10, 0, -6, 10, -6, -6, 10, 6, 6, 10, 6, 6, 10, -6] };
  const roads = new RoadNetwork([street()], 32, [patch]);
  const of = (a: string, b: string, swap = false) => {
    const two = [crossing(1.1, 0, { osm: a }), crossing(5.4, 0, { osm: b })];
    const f = furnish(roads, 0, 0, 250, town, () => 10, mapped(...(swap ? two.reverse() : two)));
    return { cars: f.cars, bars: f.bars };
  };
  assert.ok(of('n1', 'n2').bars.length);
  assert.deepEqual(of('n2', 'n1'), of('n1', 'n2'));
  assert.deepEqual(of('n1', 'n2', true), of('n1', 'n2'));
});

test('nothing is guessed that the objects of a tile still on its way would take away again', () => {
  const [A, B] = [{ minX: -500, maxX: 0, minZ: -500, maxZ: 500 }, { minX: 0, maxX: 500, minZ: -500, maxZ: 500 }];
  const patch = { points: [-20, 10, 0, -26, 10, -6, -26, 10, 6, -14, 10, 6, -14, 10, -6] };
  const roads = new RoadNetwork([street()], 32, [patch]);
  const m = new StreetObjects();
  m.expect([{ id: 'a', box: A }, { id: 'b', box: B }]);
  const all = () => furnish(roads, 0, 0, 250, town, () => 10, m);
  assert.deepEqual([all().lamps, all().bars, all().cars], [[], [], []]);
  m.addTile('a', A, []);
  const before = all();
  assert.ok(before.lamps.length && before.cars.length);
  m.addTile('b', B, [lamp(4), crossing(3), crossing(60)]);
  const after = all();
  for (const kind of ['lamps', 'cars', 'bars'] as const) for (const i of before[kind]) assert.ok(after[kind].some((j) => j.x === i.x && j.z === i.z), `${kind} ${i.x}`);
  // a tile that turned out to have nothing (its file is missing) is known too
  m.addTile('b', B, []);
  assert.deepEqual(all(), furnish(roads, 0, 0, 250, town, () => 10));
  m.removeTile('b');
  assert.equal(m.awaits(-30, 0, 40), true);
  assert.equal(m.awaits(-50, 0, 40), false);
});

test('no crossing is guessed in a tile with a mapped one, painted or not, nor just beside it', () => {
  const m = mapped(crossing(495, 0, { marked: false }));
  assert.equal(m.guessesCrossing(-400, 300), false);
  assert.equal(m.guessesCrossing(495 + CROSSING_CLEAR - 1, 0), false, 'across the edge of the tile');
  assert.equal(m.guessesCrossing(495 + CROSSING_CLEAR + 1, 0), true);
  assert.equal(mapped(lamp(0)).guessesCrossing(0, 0), true);
  m.removeTile('0_0');
  assert.equal(m.guessesCrossing(-400, 300), true);
  assert.deepEqual(m.near('crossing', 495, 0, 50), []);
});

test('mapped lamps take the place of the guessed ones along their street, which go on after them', () => {
  const roads = new RoadNetwork([street()]);
  const guessed = lamps(roads);
  const row = [-60, -20, 60].map((x) => lamp(x));
  const now = lamps(roads, mapped(...row));
  const own = now.filter((l) => l.z === -4);
  assert.deepEqual(own.map((l) => l.x), [-60, -20, 60]);
  for (const l of own) assert.ok(l.dz > 0.99 && l.y === 10, 'its light hangs over the street');
  const kept = now.filter((l) => l.z !== -4);
  for (const l of kept) assert.ok(guessed.some((g) => g.x === l.x && g.z === l.z) && (l.x < -60 - LAMP_STRETCH + 1 || l.x > 60 + LAMP_STRETCH - 1), `${l.x}`);
  // no hole longer than the clear stretch and one slot
  const west = kept.filter((l) => l.x < 0).map((l) => l.x);
  assert.ok(Math.max(...west) > -60 - LAMP_STRETCH - LAMP_SPACING);
});

test('a lamp of another street keeps guessed ones away only where it stands', () => {
  const roads = new RoadNetwork([street()]);
  const far = (o: MapObject): number[] => {
    const now = new Set(lamps(roads, mapped(o)).map((l) => l.x));
    return lamps(roads).map((l) => Math.abs(l.x - o.x)).filter((d, i) => !now.has(lamps(roads)[i]!.x));
  };
  // of a crossing street, of a street behind it, and without a street
  for (const o of [lamp(10, -8, EAST), lamp(10, -9, 0), lamp(10, -4, null)]) {
    const gone = far(o);
    assert.ok(gone.length > 0 && gone.every((d) => d < LAMP_CLEAR), `${o.heading}: ${gone.join()}`);
  }
  assert.ok(Math.max(...far(lamp(10))) > LAMP_CLEAR);
});

test('the lamps are the same however the street and the objects are cut into tiles', () => {
  const row = [-90, -55, -10, 12, 70].map((x) => lamp(x));
  const whole = lamps(new RoadNetwork([street()]), mapped(...row));
  const roads = new RoadNetwork();
  // the cut continues the distances of the slots only from its own start: at a multiple of the slot
  roads.addTile('0_0', { lines: [street({ points: [-400, 10, 0, -16, 10, 0] })] });
  roads.addTile('1_0', { lines: [street({ points: [-16, 10, 0, 400, 10, 0] })] });
  const m = new StreetObjects();
  m.addTile('0_0', { ...SQUARE, maxX: -16 }, row.filter((o) => o.x < -16));
  m.addTile('1_0', { ...SQUARE, minX: -16 }, row.filter((o) => o.x >= -16));
  const key = (l: { x: number; z: number }): string => `${l.x.toFixed(2)} ${l.z.toFixed(2)}`;
  assert.deepEqual(lamps(roads, m).map(key).sort(), whole.map(key).sort());
});

test('a lamp of a bridge stands on its edge, one on a junction or where nothing may stand does not', () => {
  const bridge = new RoadNetwork([street({ carried: true })]);
  const at = (roads: RoadNetwork, o: MapObject, ground = town as (x: number, z: number) => StreetGround | undefined) => lampsNear({ roads, ground, terrain: () => 2, mapped: mapped(o) }, 0, 0, 450, all);
  const [on] = at(bridge, lamp(5, -3));
  assert.ok(on && on.y === 10 && on.z < -2.5 && on.z > -2.7, JSON.stringify(on));
  // on the street below, its light away from the bridge
  assert.equal(at(bridge, lamp(5, -3, 0))[0]!.y, 2);
  assert.equal(at(bridge, lamp(5, -3), () => undefined).length, 0);
  const junction = new RoadNetwork([street()], 32, [{ points: [0, 10, 0, -6, 10, -6, -6, 10, 6, 6, 10, 6, 6, 10, -6] }]);
  assert.equal(at(junction, lamp(5, -5)).filter((l) => l.z === -5).length, 0);
});

test('mapped lamps stop what guessed lamps stop, and no car is parked on them or on a painted crossing', () => {
  const roads = new RoadNetwork([street()]);
  const cars = furnish(roads, 0, 0, 250, town, () => 10).cars;
  const [a, b] = cars.filter((c) => Math.abs(c.x) < 90).filter((_, i) => i % 3 === 0) as [(typeof cars)[number], (typeof cars)[number]];
  const m = mapped(lamp(a.x, a.z, a.z < 0 ? Math.PI : 0), crossing(b.x));
  const left = furnish(roads, 0, 0, 250, town, () => 10, m).cars;
  assert.ok(!left.some((c) => c.x === a.x || c.x === b.x) && left.length >= cars.length - 4, `${cars.length} ${left.length}`);

  const life = new StreetLife();
  life.update(new Vector3(0, 12, 0), 'low', { roads, ground: town, terrain: () => 10, mapped: m, version: () => 1 }, 0);
  const hit = (): boolean => {
    let found = false;
    life.trunksNear(a.x, a.z, 1, (x, z, _y0, _y1, r) => (found ||= x === a.x && z === a.z && r < 0.2));
    return found;
  };
  const stands = { share: 1, solid: true };
  assert.equal(hit(), true);
  life.setRules({ parkedCars: stands, streetLamps: { share: 1, solid: false } });
  assert.equal(hit(), false, 'an arcade race by night');
  life.setRules({ parkedCars: stands, streetLamps: { share: 0, solid: false } });
  assert.equal(life.count.lamps, 0);
  life.dispose();
});

test('a file that cannot be read has no objects, and unknown kinds are kept but not drawn', (t) => {
  t.mock.method(console, 'warn', () => undefined);
  const bytes = (v: unknown): ArrayBuffer => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)).buffer as ArrayBuffer;
  for (const v of ['not json', null, { format: 'yourmap-objects', version: 2, objects: [] }, { format: 'other', version: 1, objects: [] }]) assert.equal(readStreetObjects(bytes(v)), undefined);
  const light = { kind: 'traffic-light', x: 5, z: 5 } as MapObject;
  const read = readStreetObjects(bytes({ format: 'yourmap-objects', version: 1, objects: [light, { kind: 'crossing', x: 'a', z: 1 }, null] }))!;
  assert.deepEqual(read, [light]);
  const roads = new RoadNetwork([street()]);
  assert.deepEqual(furnish(roads, 0, 0, 250, town, () => 10, mapped(...read)), furnish(roads, 0, 0, 250, town, () => 10));
});

test('traffic lights, benches, fountains and bus stops change nothing of what is drawn or guessed', () => {
  const roads = new RoadNetwork([street()]);
  const known = [lamp(20), crossing(60)];
  const others = OBJECT_KINDS.filter((kind) => kind !== 'street-lamp' && kind !== 'crossing').flatMap((kind) => [-60, 21, 61, 120].map((x): MapObject => ({ kind, osm: 'n1', x, z: -4, heading: 1, ...(kind === 'bus-stop' ? { shelter: true, bench: true } : {}) })));
  assert.equal(others.length, 16);
  for (const list of [[], known]) {
    assert.deepEqual(furnish(roads, 0, 0, 250, town, () => 10, mapped(...list, ...others)), furnish(roads, 0, 0, 250, town, () => 10, mapped(...list)));
    assert.deepEqual(lamps(roads, mapped(...list, ...others)), lamps(roads, mapped(...list)));
  }
});

test('a crossing, mapped or guessed, is yellow where its middle lies in Switzerland, else white, and nothing else changes', () => {
  // the border runs from north to south at x = 40
  const roads = new RoadNetwork([street()]);
  const m = mapped(crossing(20), crossing(41), crossing(80));
  const of = (yellowAt?: (x: number) => boolean) => furnish(roads, 0, 0, 250, town, () => 10, m, yellowAt);
  const plain = of();
  assert.ok(plain.bars.length && plain.bars.every((b) => !b.yellow));
  const f = of((x) => x < 40);
  for (const b of f.bars) assert.equal(!!b.yellow, b.x < 30, `${b.x}`);
  assert.deepEqual({ ...f, bars: f.bars.map(({ yellow: _, ...b }) => b) }, plain);
});
