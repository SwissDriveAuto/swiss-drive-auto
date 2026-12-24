/** Airports of a fictional region: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../lib/geometry.ts';
import { FIXTURE_CENTRE } from '../map/test-helpers.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { airportsOf, noseOf, pavedGround, runwayNames, runwayNumber, type PavedGround } from './airports.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
const RECT = { minE: E - 1500, minN: N - 1500, maxE: E + 1500, maxN: N + 1500 };
const block = (x0: number, y0: number, x1: number, y1: number): Polygon => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]): [number, number] => [E + x!, N + y!])];

/** An extract whose degrees are LV95 metres already: ways through numbered points. */
function osm(points: Readonly<Record<number, XY | readonly [number, number, Tags]>>, ways: readonly [id: number, refs: number[], tags: Tags][]): LocalMap {
  return new LocalMap(
    {
      positions: new Map(Object.entries(points).map(([id, [x, y]]) => [Number(id), [E + x, N + y] as [number, number]])),
      nodes: Object.entries(points).flatMap(([id, [, , tags]]) => (tags ? [{ id: Number(id), tags }] : [])),
      ways: new Map(ways.map(([id, refs, tags]) => [id, { id, refs, tags }])),
      relations: [],
    } as unknown as ConstructorParameters<typeof LocalMap>[0],
    { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1],
  );
}
const NONE: PavedGround = { runways: [], aprons: [] };
const find = (map: LocalMap, paved = NONE) =>
  airportsOf(map, paved, RECT).map((o) => ({ ...o, line: o.line.map(([e, n]) => [Math.round((e - E) * 10) / 10 || 0, Math.round((n - N) * 10) / 10 || 0]) }));

test('a runway has the numbers of its ref at the right ends; without one they come from the compass', () => {
  // (true north is 3 degrees beside the north of the compass)
  assert.deepEqual([runwayNumber(93), runwayNumber(3), runwayNumber(358), runwayNumber(273)], ['09', '36', '36', '27']);
  assert.deepEqual(runwayNames('28/10', 95), ['10', '28']);
  assert.deepEqual(runwayNames('08L/26R', 268), ['26R', '08L']);
  assert.deepEqual(runwayNames('9-27', 93), ['09', '27']);
  for (const ref of [undefined, '', '10', 'main', '40/22']) assert.deepEqual(runwayNames(ref, 93), ['09', '27'], ref);
});

test('the pieces of a runway are one, in the middle of its paving, with what is before the thresholds', () => {
  const map = osm({ 1: [-700, 3], 2: [-500, 3], 3: [400, 3], 4: [500, 3], 5: [0, 900], 6: [100, 900], 7: [-100, -800], 8: [500, -800] }, [
    [1, [2, 3], { aeroway: 'runway', ref: '09/27', surface: 'asphalt', width: '60' }],
    [2, [1, 2], { aeroway: 'runway', runway: 'displaced_threshold' }],
    [3, [4, 3], { aeroway: 'stopway' }],
    // a runway for models, and one for helicopters
    [4, [5, 6], { aeroway: 'runway', surface: 'grass' }],
    [5, [7, 8], { aeroway: 'runway', ref: 'H1' }],
  ]);
  const [found, ...more] = find(map, { runways: [block(-700, -20, 500, 20)], aprons: [] });
  const { line, width, ...rest } = found!;
  assert.deepEqual([rest, more], [{ kind: 'runway', osm: 'w1', detail: 'hard', names: '09/27', displaced: [200, 0], stopway: [0, 100] }, []]);
  // (the edges are found to half a metre)
  assert.deepEqual(line.map(([x]) => x), [-700, 400]);
  assert.ok(line.every(([, y]) => Math.abs(y!) <= 0.5) && Math.abs(width! - 40) <= 0.5, `${line} ${width}`);
});

test('a runway without a surface is grass when it is not on paved ground, and paint never lies on a meadow', () => {
  const map = osm({ 1: [-300, 0], 2: [300, 0], 3: [-300, 100], 4: [300, 100] }, [
    [1, [1, 2], { aeroway: 'runway' }],
    [2, [3, 4], { aeroway: 'runway', surface: 'asphalt' }],
  ]);
  const brief = (paved: PavedGround) => find(map, paved).map((o) => [o.osm, o.detail, o.width]);
  assert.deepEqual(brief({ runways: [block(500, 500, 600, 600)], aprons: [] }), [['w1', 'grass', 30]]);
  // a map without this data: as mapped
  assert.deepEqual(brief(NONE), [['w1', 'grass', 30], ['w2', 'hard', 20]]);
});

test('the yellow lines are on paved ground beside the runway, the holding lines look to it', () => {
  const map = osm({ 1: [-400, 0], 2: [400, 0], 3: [0, 0], 4: [0, 60, { aeroway: 'holding_position' }], 5: [0, 200], 6: [0, 150, { aeroway: 'holding_position', 'holding_position:type': 'ILS' }], 7: [0, 400] }, [
    [1, [1, 2], { aeroway: 'runway', surface: 'asphalt', ref: '09/27' }],
    [2, [3, 4, 6, 5, 7], { aeroway: 'taxiway' }],
    [3, [5, 7], { aeroway: 'taxiway', surface: 'grass' }],
  ]);
  const [, ...rest] = find(map, { runways: [block(-400, -15, 400, 15)], aprons: [block(-10, 10, 10, 200)] });
  const [line, ...holding] = rest;
  assert.equal(line!.kind, 'taxiway');
  assert.deepEqual([line!.line[0]![0], line!.line.at(-1)], [0, [0, 200]]);
  assert.ok(Math.abs(line!.line[0]![1]! - 15) < 2);
  // from the west end to the east end with the runway in the south: it is on the right, so the line runs from east to west
  assert.deepEqual(holding.map((h) => [h.osm, h.detail]), [['n4', 'runway'], ['n6', 'ils']]);
  const [a, b] = holding[0]!.line as [number[], number[]];
  assert.ok(a[0]! > 5 && b[0]! < -5 && a[1] === 60 && b[1] === 60, JSON.stringify([a, b]));
});

test('a stand ends at the nose, whichever way it is mapped', () => {
  const map = osm({ 1: [0, 0], 2: [200, 0], 3: [50, 0], 4: [50, 40], 5: [100, 40], 6: [100, 0], 7: [150, 20, { aeroway: 'parking_position' }] }, [
    [1, [1, 3, 6, 2], { aeroway: 'taxilane' }],
    [2, [3, 4], { aeroway: 'parking_position' }],
    [3, [5, 6], { aeroway: 'parking_position' }],
  ]);
  const stands = find(map, { runways: [], aprons: [block(-10, -10, 210, 60)] }).filter((o) => o.kind === 'stand');
  assert.deepEqual(stands.map((s) => [s.osm, s.detail, s.line.at(-1)]), [['n7', 'point', [150, 20]], ['w2', 'line', [50, 40]], ['w3', 'line', [100, 40]]]);
  for (const s of stands) assert.deepEqual(noseOf(s.line as [number, number][]).dir.map(Math.round), [0, 1]);
});

test('the paved ground by its kind', () => {
  const [a, b] = [block(0, 0, 1, 1), block(1, 1, 2, 2)];
  assert.deepEqual(pavedGround([{ objektart: 'Hartbelagpiste', polygons: [a] }, { objektart: 'Rollfeld Hartbelag', polygons: [b] }, { objektart: 'Graspiste', polygons: [a] }]), { runways: [a], aprons: [b] });
});

test('lights with their colour and beam, windsocks, and the fence along the outline of the airport', () => {
  const nav = (navigationaid: string, more: Tags = {}): Tags => ({ aeroway: 'navigationaid', navigationaid, ...more });
  const map = osm({
    1: [0, 0], 2: [1000, 0], 3: [1000, 600], 4: [0, 600], 5: [0, 5], 6: [900, 5], 7: [0, 900], 8: [900, 900],
    11: [10, 10, nav('rwe', { 'light:colour': 'red' })], 12: [20, 10, nav('txc')], 13: [30, 10, nav('als', { 'light:direction': '90' })], 14: [40, 10, nav('papi')],
    15: [50, 10, { aeroway: 'navigationaid', description: 'stop bar light', 'light:colour': 'red' }], 16: [60, 10, { aeroway: 'windsock' }],
  }, [
    [1, [1, 2, 3, 4, 1], { aeroway: 'aerodrome' }],
    [2, [5, 6], { barrier: 'fence', fence_type: 'wire', height: '4' }],
    [3, [7, 8], { barrier: 'fence', fence_type: 'wire', height: '4' }],
    [4, [5, 6], { barrier: 'fence', fence_type: 'wood' }],
    // (the second one is the first once more)
    [5, [6, 5], { barrier: 'fence' }],
    [6, [2, 3], { barrier: 'fence' }],
  ]);
  const found = find(map);
  assert.deepEqual(found.filter((o) => o.kind === 'light').map((o) => [o.osm, o.detail, o.line[1]![0]! - o.line[0]![0]!]), [['n11', 'edge red', 0], ['n12', 'taxiway-centre green', 0], ['n13', 'approach white', 1], ['n15', 'stop-bar red', 0]]);
  assert.deepEqual(found.filter((o) => o.kind === 'windsock').map((o) => o.osm), ['n16']);
  assert.deepEqual(found.filter((o) => o.kind === 'fence').map((o) => [o.osm, o.height]), [['w2', 4], ['w6', 2.5]]);
});

test('terminals, hangars, control towers and gates; the upper gates are the ones with a bridge', () => {
  const ring = (n: number, x: number) => ({ [n]: [x, 0] as const, [n + 1]: [x + 50, 0] as const, [n + 2]: [x + 50, 40] as const, [n + 3]: [x, 40] as const });
  const refs = (n: number) => [n, n + 1, n + 2, n + 3, n];
  const map = osm({ ...ring(1, 0), ...ring(11, 100), ...ring(21, 200), ...ring(31, 300), ...ring(41, 400), 51: [10, 40, { aeroway: 'gate', level: '1' }], 52: [20, 40, { aeroway: 'gate', level: '0;1' }], 53: [30, 40, { aeroway: 'gate' }], 54: [40, 40, { aeroway: 'gate', level: '0' }] }, [
    [1, refs(1), { building: 'yes', aeroway: 'terminal' }],
    [2, refs(11), { building: 'hangar' }],
    [3, refs(21), { building: 'yes', aeroway: 'control_tower' }],
    // a roof without walls, and one that is not there any more
    [4, refs(31), { building: 'roof', aeroway: 'terminal' }],
    [5, refs(41), { building: 'hangar', disused: 'yes' }],
  ]);
  const found = find(map);
  assert.deepEqual(found.map((o) => [o.kind, o.osm, o.detail]), [['terminal', 'w1', undefined], ['hangar', 'w2', undefined], ['tower', 'w3', undefined], ['gate', 'n51', 'upper'], ['gate', 'n52', 'upper'], ['gate', 'n53', undefined], ['gate', 'n54', undefined]]);
  assert.deepEqual([found[0]!.line.length, found[3]!.line], [5, [[10, 40], [10, 40]]]);
});
