/** The car parks of a fictional village: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon } from '../lib/geometry.ts';
import { FIXTURE_CENTRE } from '../map/test-helpers.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { carParksOf, isCarPark } from './car-parks.ts';
import { osmRoads } from './match.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };
const block = (x0: number, y0: number, x1: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const polygon = (points: readonly XY[]): Polygon => [points.map(([x, y]): [number, number] => [E + x, N + y])];

/** An extract whose degrees are LV95 metres already. A way is closed when its first point is its last one. */
function osm(ways: readonly { points: readonly XY[]; tags: Tags }[]): LocalMap {
  // (ways that meet in a point share its node)
  const ids = new Map<string, number>();
  const id = (p: XY): number => ids.get(p.join()) ?? (ids.set(p.join(), ids.size + 1), ids.size);
  const refs = ways.map((w) => w.points.map(id));
  const extract: OsmExtract = {
    positions: new Map(ways.flatMap(({ points }) => points.map(([x, y]) => [id([x, y]), [E + x, N + y] as [number, number]] as const))),
    nodes: [],
    ways: new Map(ways.map(({ tags }, k) => [k + 1, { id: k + 1, refs: refs[k]!, tags }])),
    relations: [],
  };
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}
const parking = { amenity: 'parking' };
const find = (map: LocalMap, tlm: Parameters<typeof carParksOf>[2] = []) => carParksOf(map, osmRoads(map), tlm, RECT);

test('a car park on the ground, but none in a building, on a roof, under the ground, beside a street or closed', () => {
  assert.ok(isCarPark(parking, 900));
  assert.ok(isCarPark({ ...parking, parking: 'surface', access: 'customers' }, 60));
  for (const t of [{ parking: 'underground' }, { parking: 'multi-storey' }, { parking: 'rooftop' }, { parking: 'street_side' }, { parking: 'lane' }, { parking: 'garage_boxes' }, { layer: '-1' }, { level: '2' }, { building: 'yes' }, { covered: 'yes' }, { access: 'no' }, { motorcar: 'no' }])
    assert.ok(!isCarPark({ ...parking, ...(t as unknown as Tags) }, 900), JSON.stringify(t));
});

test('a small private one, or one that says nothing, can belong to a home and is left out', () => {
  assert.deepEqual([[{ access: 'private' }, 300], [{ access: 'private' }, 600], [{ access: 'permit', capacity: '24' }, 300], [{}, 120], [{}, 250], [{ capacity: '10' }, 120], [{ access: 'yes' }, 120]].map(([t, size]) => isCarPark({ ...parking, ...(t as unknown as Tags) }, size as number)), [false, true, true, false, true, true, true]);
});

test('its single places and the ways in it come along; those elsewhere do not', () => {
  const place = { amenity: 'parking_space' };
  const r = find(osm([
    { points: block(0, 0, 40, 20), tags: { ...parking, access: 'yes', capacity: '30', surface: 'gravel' } },
    { points: block(2, 0, 4.5, 5), tags: place },
    { points: block(5, 0, 25, 5), tags: { ...place, capacity: '8' } },
    { points: block(100, 0, 102.5, 5), tags: place },
    { points: [[20, -60], [20, 15]], tags: { highway: 'service', service: 'parking_aisle' } },
    { points: [[-60, 10], [100, 10]], tags: { highway: 'footway' } },
    { points: [[-60, -30], [100, -30]], tags: { highway: 'residential' } },
  ]));
  assert.deepEqual(r.parks.map((p) => [p.kind, p.osm, p.unpaved, p.capacity]), [['park', 'w1', true, 30], ['space', 'w2', false, null], ['space', 'w3', false, 8]]);
  assert.deepEqual(r.lanes.map((l) => l.osm), ['w5']);
});

test('the service ways that lead from a car park to a street come along, but no street', () => {
  const service = { highway: 'service' };
  const r = find(osm([
    { points: block(0, 0, 40, 20), tags: { ...parking, access: 'yes' } },
    { points: [[20, 10], [20, -30]], tags: service },
    { points: [[20, -30], [90, -30]], tags: service },
    { points: [[90, -30], [90, -90]], tags: { highway: 'residential' } },
    { points: [[-90, -30], [-90, -90]], tags: service },
  ]));
  assert.deepEqual(r.lanes.map((l) => l.osm), ['w2', 'w3']);
});

test('swisstlm3d adds the car parks that openstreetmap does not know, and none that it says is a garage', () => {
  const area = (kind: string, points: XY[]) => ({ objektart: kind, polygons: [polygon(points)] });
  const tlm = [area('Oeffentliches Parkplatzareal', block(0, 0, 40, 20)), area('Oeffentliches Parkplatzareal', block(60, 0, 100, 20)), area('Privates Parkplatzareal', block(0, 60, 20, 80)), area('Privates Parkplatzareal', block(40, 60, 80, 80)), area('Verkehrsflaeche', block(-90, 0, -40, 40))];
  const r = find(osm([{ points: block(2, 1, 38, 19), tags: { ...parking, parking: 'underground' } }]), tlm);
  assert.deepEqual(r.parks.map((p) => [p.osm, p.polygons[0]![0]![0]!.map((v, i) => v - [E, N][i]!)]), [[null, [40, 60]], [null, [60, 0]]]);
});
