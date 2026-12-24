/** Places in fictional car parks: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../../lib/geometry.ts';
import type { P } from '../../lib/polyline.ts';
import type { MappedCarPark } from '../../osm-additions/car-parks.ts';
import { buildRoadNetwork } from '../road-network.ts';
import { roadsOf } from '../roads.ts';
import { FIXTURE_CENTRE, fixtureHeight, gpkgLine } from '../test-helpers.ts';
import { carParksLine, placeCarParks, type CarParkSources } from './car-parks.ts';
import type { MapObject } from './objects-format.ts';

const { e: E, n: N } = FIXTURE_CENTRE;
type XY = readonly [number, number];
const row = (uuid: string, points: readonly XY[], more: Record<string, unknown> = {}): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, 500] as const)), objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', ...more });
const linesOf = (rows: Record<string, unknown>[]) => buildRoadNetwork(roadsOf(rows, { tunnels: true }).lines, { minE: E - 400, minN: N - 400, maxE: E + 400, maxN: N + 400 }, { heightAt: (e: number, n: number) => fixtureHeight(e, n) } as unknown as Parameters<typeof buildRoadNetwork>[2]).lines;
const at = ([x, y]: XY): P => [E + x, N + y];
const ring = (points: readonly XY[]): Polygon => [[...points, points[0]!].map(([x, y]): [number, number] => [E + x, N + y])];
const block = (x0: number, y0: number, x1: number, y1: number): Polygon => ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
const area = (kind: 'park' | 'space', polygon: Polygon, more: Partial<MappedCarPark> = {}): MappedCarPark => ({ kind, osm: kind === 'park' ? 'w1' : 'w2', polygons: [polygon], unpaved: false, capacity: null, ...more });
const park = (polygon: Polygon, more: Partial<MappedCarPark> = {}) => area('park', polygon, more);
const lane = (...points: XY[]) => ({ osm: 'w9', line: points.map(at) });
/** A street from west to east, 20 m south of the car parks. */
const STREET = row('street', [[-150, -20], [150, -20]]);
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };
const lay = (parks: MappedCarPark[], more: Partial<CarParkSources> = {}, rows = [STREET]) => placeCarParks({ rect: RECT, origin: { e0: E, n0: N }, parks, lanes: [], roads: linesOf(rows), solid: [], trees: [], ...more });
type Result = ReturnType<typeof lay>;

/** The corners of a place, in metres from the centre with y north. */
const corners = (o: MapObject): XY[] => {
  const [s, c] = [Math.sin(o.heading!), Math.cos(o.heading!)];
  return ([[-1, -1], [-1, 1], [1, 1], [1, -1]] as const).map(([l, w]) => [o.x + s * l * (o.length ?? 5) / 2 + c * w * (o.width ?? 2.5) / 2, -o.z + c * l * (o.length ?? 5) / 2 - s * w * (o.width ?? 2.5) / 2]);
};
/** Whether two places share ground (separating axis), with `spare` m to spare. */
const share = (a: MapObject, b: MapObject, spare = 0.1): boolean =>
  [a.heading!, a.heading! + Math.PI / 2, b.heading!, b.heading! + Math.PI / 2].every((h) => {
    const on = (o: MapObject): number[] => corners(o).map(([x, y]) => x * Math.sin(h) + y * Math.cos(h));
    const [p, q] = [on(a), on(b)];
    return Math.min(...p) < Math.max(...q) - spare && Math.min(...q) < Math.max(...p) - spare;
  });
const covers = (o: MapObject, [x, y]: XY, more = 0): boolean => {
  const [dx, dy, s, c] = [x - o.x, y + o.z, Math.sin(o.heading!), Math.cos(o.heading!)];
  return Math.abs(dx * s + dy * c) <= (o.length ?? 5) / 2 + more && Math.abs(dx * c - dy * s) <= (o.width ?? 2.5) / 2 + more;
};

/** Drives a car 2 m wide from `from` through the area on a grid of half a metre, and gives the places that have a lane behind their tail. */
function driven(r: Result, from: XY, within: (p: XY) => boolean): MapObject[] {
  const seen = new Set<string>();
  const queue: XY[] = [from];
  while (queue.length) {
    const [x, y] = queue.pop()!;
    const key = `${x} ${y}`;
    if (seen.has(key) || !within([x, y]) || r.objects.some((o) => covers(o, [x, y], 1))) continue;
    seen.add(key);
    queue.push([x + 0.5, y], [x - 0.5, y], [x, y + 0.5], [x, y - 0.5]);
  }
  const half = (v: number): number => Math.round(v * 2) / 2;
  return r.objects.filter((o) => seen.has(`${half(o.x - Math.sin(o.heading!) * 4.5)} ${half(-o.z - Math.cos(o.heading!) * 4.5)}`));
}
const within = (x0: number, y0: number, x1: number, y1: number) => ([x, y]: XY): boolean => (x > x0 && x < x1 && y > y0 && y < y1) || (x > -20 && x < 100 && y <= y0 && y > -20);

test('rows with lanes between them fill a car park that maps nothing, and a car gets to every place', () => {
  const r = lay([park(block(0, 0, 60, 40))]);
  assert.ok(r.objects.length >= 60 && r.objects.length <= 96, `${r.objects.length}`);
  for (const [i, o] of r.objects.entries()) {
    assert.deepEqual([o.kind, o.osm, o.guessed], ['parking-space', 'w1', ['place']]);
    for (const [x, y] of corners(o)) assert.ok(x > -0.5 && x < 60.5 && y > -0.5 && y < 40.5, `${x} ${y}`);
    for (const other of r.objects.slice(i + 1)) assert.ok(!share(o, other));
  }
  // from the free way in: the only one, as nothing stands on it
  const doors = Array.from({ length: 119 }, (_, i) => 0.5 + i / 2).filter((x) => driven(r, [x, -2], within(0, 0, 60, 40)).length === r.objects.length);
  assert.ok(doors.length > 0);
  assert.equal(r.counts.guessed, r.objects.length);
  assert.match(carParksLine([r.counts]) ?? '', /guessed places in 1 of 1 car parks/);
});

test('as many places as mapped, when the number can be right', () => {
  const count = (capacity: number): number => lay([park(block(0, 0, 60, 40), { capacity })]).objects.length;
  assert.equal(count(40), 40);
  const all = lay([park(block(0, 0, 60, 40))]).objects.length;
  // 2400 m² are not 1000 places, nor 3
  assert.deepEqual([count(1000), count(3)], [all, all]);
});

test('the cars stand along the mapped ways, which stay free', () => {
  const lanes = [lane([10, -20], [10, 25], [50, 25], [50, -20])];
  const r = lay([park(block(0, 0, 60, 35))], { lanes });
  assert.ok(r.objects.length >= 25, `${r.objects.length}`);
  for (const o of r.objects) for (let k = 0; k <= 90; k++) for (const x of [10, 50]) assert.ok(!covers(o, [x, k / 2 - 20], 1) || k / 2 - 20 > 26);
  assert.equal(driven(r, [10, -2], within(0, 0, 60, 35)).length, r.objects.length);
});

test('mapped places are taken as they are and need no guess beside them; a mapped row is cut into its places', () => {
  const spaces = [...Array.from({ length: 12 }, (_, i) => area('space', block(2.5 * i, 0, 2.5 * (i + 1), 5))), area('space', block(0, 11, 30, 16), { capacity: 12, osm: 'w3' })];
  const r = lay([park(block(0, 0, 38, 16)), ...spaces]);
  assert.equal(r.objects.length, 24);
  assert.ok(r.objects.every((o) => o.guessed === undefined && (o.osm === 'w2' || o.osm === 'w3')));
  assert.deepEqual([r.counts.mapped, r.counts.guessed], [24, 0]);
  // the tail is towards the lane between the two rows
  for (const o of r.objects) assert.ok(-o.z < 8 ? Math.cos(o.heading!) < -0.99 : Math.cos(o.heading!) > 0.99);
});

test('mapped places that stand at an angle are as wide as they are drawn, and none covers the next', () => {
  // 5 m deep, 2.9 m of the lane each, and leaning 3 m to the side
  const spaces = Array.from({ length: 10 }, (_, i) => area('space', ring([[2.9 * i - 0.1, 0], [2.9 * i + 3, 0], [2.9 * i + 5.9, 5], [2.9 * i + 3, 5]])));
  const r = lay([park(block(0, 0, 45, 12)), ...spaces], { lanes: [lane([40, -20], [40, 9], [0, 9])] });
  const mapped = r.objects.filter((o) => !o.guessed);
  assert.equal(mapped.length, 10);
  for (const [i, o] of mapped.entries()) {
    assert.ok(Math.abs(Math.abs(Math.tan(o.heading!)) - 3 / 5) < 0.02 && o.width! > 2.4 && o.width! < 2.7, JSON.stringify(o));
    assert.ok(mapped.slice(i + 1).every((q) => !share(o, q, 0.3)));
  }
});

test('no place on a road, in a building or a wall, at a tree or on a path', () => {
  const building = block(20, 10, 32, 22);
  const wall = block(45, 0, 45.3, 28);
  const trees: XY[] = [[5, 5], [8, 30], [38, 33]];
  const road = row('through', [[55, -20], [55, 80]]);
  const path = row('path', [[-20, 36], [80, 36]], { objektart: '1m Weg' });
  const r = lay([park(block(0, 0, 80, 40))], { solid: [building, wall], trees: trees.map(at) }, [STREET, road, path]);
  assert.ok(r.objects.length > 20, `${r.objects.length}`);
  for (const o of r.objects) {
    for (let x = 20; x <= 32; x++) for (let y = 10; y <= 22; y++) assert.ok(!covers(o, [x, y], -0.35));
    for (let y = 0; y <= 28; y += 0.5) assert.ok(!covers(o, [45.15, y]));
    for (const t of trees) assert.ok(!covers(o, t));
    for (let y = 0; y <= 40; y += 0.5) assert.ok(!covers(o, [55, y], 1.5));
    for (let x = 0; x <= 80; x += 0.5) assert.ok(!covers(o, [x, 36]));
  }
});

test('a wall that the build moves off a wide road finds no car there', () => {
  const edge = -20 + linesOf([STREET])[0]!.hw;
  const row = (wallAt: number): number => lay([park(block(0, edge + 0.4, 60, edge + 30)), ...Array.from({ length: 10 }, (_, i) => area('space', block(20 + 2.5 * i, edge + 0.8, 22.5 + 2.5 * i, edge + 5.8)))], { solid: [block(18, wallAt, 47, wallAt + 0.2)] }).objects.filter((o) => !o.guessed).length;
  assert.deepEqual([row(edge + 0.7), row(edge + 0.1)], [10, 0]);
});

test('no cars where none can come: behind a wall, far from a street, or in a building', () => {
  const walls = [block(-1, -1, 61, -0.6), block(-1, 40.6, 61, 41), block(-1, -1, -0.6, 41), block(60.6, -1, 61, 41)];
  const shut = lay([park(block(0, 0, 60, 40))], { solid: walls });
  assert.deepEqual([shut.objects.length, shut.counts.left], [0, { 'no-way': 1 }]);
  const far = lay([park(block(0, 60, 60, 100))]);
  assert.deepEqual([far.objects.length, far.counts.left], [0, { 'no-way': 1 }]);
  // a mapped way leads there, past a path that the map draws; without any road there, it is a car park beyond the border
  const lanes = [lane([30, -20], [30, 90])];
  const path = row('path', [[-20, 50], [80, 50]], { objektart: '1m Weg' });
  assert.ok(lay([park(block(0, 60, 60, 100))], { lanes }, [STREET, path]).objects.length > 30);
  assert.equal(lay([park(block(0, 60, 60, 100))], { lanes }).objects.length, 0);
  const roof = lay([park(block(0, 0, 60, 40))], { solid: [block(0, 0, 45, 40)] });
  assert.deepEqual([roof.objects.length, roof.counts.left], [0, { 'built-over': 1 }]);
});

test('each line between two places is drawn once, and none on gravel', () => {
  const r = lay([park(block(0, 0, 60, 40))]);
  const lines = r.objects.flatMap((o) => (['left', 'right'] as const).filter((s) => o.lines === s || o.lines === 'both').map((s): XY => {
    const side = s === 'left' ? -1 : 1;
    return [o.x + Math.cos(o.heading!) * side * 1.25, -o.z - Math.sin(o.heading!) * side * 1.25];
  }));
  assert.ok(lines.length > r.objects.length && lines.length < 1.4 * r.objects.length, `${lines.length} of ${r.objects.length}`);
  lines.forEach((a, i) => assert.ok(lines.slice(i + 1).every((b) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.4)));
  // every place has a line on each side, its own or that of the next
  for (const o of r.objects) for (const side of [-1, 1]) assert.ok(lines.some(([x, y]) => Math.hypot(o.x + Math.cos(o.heading!) * side * 1.25 - x, -o.z - Math.sin(o.heading!) * side * 1.25 - y) < 0.5));
  const gravel = lay([park(block(0, 0, 60, 40), { unpaved: true })]);
  assert.ok(gravel.objects.length === r.objects.length && gravel.objects.every((o) => o.lines === undefined));
});

test('two tiles that share a car park give each place once, the same as one tile', () => {
  const key = (o: MapObject): string => JSON.stringify([o.x, o.z, o.heading, o.lines]);
  const parks = [park(block(-33, 0, 40, 40))];
  const whole = lay(parks).objects.map(key).sort();
  const halves = [lay(parks, { rect: { ...RECT, maxE: E } }), lay(parks, { rect: { ...RECT, minE: E } })];
  assert.ok(halves.every((h) => h.objects.length > 5));
  assert.deepEqual(halves.flatMap((h) => h.objects.map(key)).sort(), whole);
  assert.equal(halves[0]!.counts.parks + halves[1]!.counts.parks, 1);
});
