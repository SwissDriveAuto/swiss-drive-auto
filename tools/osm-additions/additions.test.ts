/** Street objects of a fictional village: matched with their roads, cut into a file, placed on the drawn roads. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { blockRect, parseBlockId } from '../lib/blocks.ts';
import { EXTRACT_COLLECTION } from '../osm-import/cut.ts';
import { readManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { OSM_CREDIT } from '../lib/source-terms.ts';
import { parseGpkgLines } from '../map/geopackage.ts';
import { roadsOf, type RoadAttributes } from '../map/roads.ts';
import { buildRoadNetwork } from '../map/road-network.ts';
import { readLaneReport } from '../map/road-report.ts';
import { fingerprint, readSwisstopoFiles } from '../map/sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, fixtureRoads, gpkgLine, writeFixture } from '../map/test-helpers.ts';
import { buildWorld, type WorldBuildOptions } from '../map/world/build.ts';
import { decodeGround, withoutLooks } from '../map/world/ground-format.ts';
import { sourcesOf } from '../map/world/jobs.ts';
import { placeObjects, type Placing } from '../map/world/objects.ts';
import type { ObjectsFile } from '../map/world/objects-format.ts';
import type { WallExtras } from '../map/world/walls-format.ts';
import { readGlbInfo } from '../house/gltf.ts';
import { STATE_FILE } from '../map/world/schedule.ts';
import type { WorldManifest } from '../map/world/types.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { writeCut } from '../survey/cut.ts';
import { CUT_VERSION, emptyCoverage, type RoadWidth } from '../survey/format.ts';
import { areasOf } from './areas.ts';
import { busStops } from './bus-stops.ts';
import { compassOf } from './compass.ts';
import { additionsOf, cutAdditions, cutBlockAdditions, isMarked } from './cut.ts';
import { readAirports, readAreas, readBarriers, readObjects, readParkingStreets, readPitches, readPitchFences, readRoadAttributes, type MappedObject } from './format.ts';
import { osmRoads, RoadMatcher, tlmLines } from './match.ts';
import { trafficLights } from './signals.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
/** 200 m round the centre; positions below are metres from the centre. */
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };

/** An extract whose degrees are LV95 metres already. Nodes with tags are its objects. */
function osm(nodes: Record<number, readonly [number, number, Tags?]>, ways: { id: number; refs: number[]; tags: Tags }[] = []): LocalMap {
  const all = Object.entries(nodes).map(([id, [x, y, tags]]) => ({ id: Number(id), at: [E + x, N + y] as [number, number], tags }));
  const extract: OsmExtract = {
    positions: new Map(all.map((x) => [x.id, x.at])),
    nodes: all.flatMap(({ id, tags }) => (tags ? [{ id, tags }] : [])) as OsmExtract['nodes'],
    ways: new Map(ways.map((w) => [w.id, w])),
    relations: [],
  };
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}

/** A row of swissTLM3D. */
const row = (uuid: string, points: readonly XY[], more: Partial<RoadAttributes> = {}, height = 500): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, height] as const)), objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', ...more });

const CROSSING: Tags = { highway: 'crossing', crossing: 'uncontrolled' };
const LAMP: Tags = { highway: 'street_lamp' };
const street = (id: number, refs: number[], more: Tags = {}) => ({ id, refs, tags: { highway: 'residential', ...more } });

/** The way matched at the middle of each line, or undefined. */
function matches(map: LocalMap, rows: Record<string, unknown>[]): Record<string, number | undefined> {
  const matcher = new RoadMatcher(osmRoads(map));
  return Object.fromEntries(tlmLines(rows).map((l) => [l.uuid, matcher.at(l, l.length / 2)?.road.way]));
}

test('parallel roads: the nearest of the same kind, never one across or farther than the reach', () => {
  const map = osm({ 1: [-100, 1], 2: [100, 1], 3: [-100, 8], 4: [100, 8], 5: [0, -100], 6: [0, 100], 7: [-100, 3], 8: [100, 3] }, [street(10, [1, 2]), street(11, [3, 4], { highway: 'service' }), street(12, [5, 6]), street(13, [7, 8], { highway: 'footway' })]);
  assert.deepEqual(matches(map, [row('main', [[-100, 0], [100, 0]]), row('side', [[-100, 7], [100, 7]]), row('foot', [[-100, 4], [100, 4]], { objektart: '2m Weg' }), row('far', [[-100, -8], [100, -8]])]), { main: 10, side: 11, foot: 13, far: undefined });
});

test('a bridge and a tunnel match the road at their own level only', () => {
  const map = osm({ 1: [-100, 0], 2: [100, 0], 3: [-100, 1], 4: [100, 1], 5: [-100, 2], 6: [100, 2] }, [street(10, [1, 2]), street(11, [3, 4], { bridge: 'yes' }), street(12, [5, 6], { tunnel: 'yes' })]);
  const line: XY[] = [[-100, 0], [100, 0]];
  assert.deepEqual(matches(map, [row('open', line), row('bridge', line, { kunstbaute: 'Bruecke' }), row('tunnel', line, { kunstbaute: 'Tunnel' })]), { open: 10, bridge: 11, tunnel: 12 });
});

test('a divided road: each carriageway finds the one with its direction of travel', () => {
  const map = osm({ 1: [-100, 2], 2: [100, 2], 3: [-100, -2], 4: [100, -2] }, [street(10, [2, 1], { oneway: 'yes' }), street(11, [3, 4], { oneway: 'yes' })]);
  const divided = { richtungsgetrennt: 'Wahr' };
  assert.deepEqual(matches(map, [row('west', [[100, 0], [-100, 0]], divided), row('east', [[-100, 0], [100, 0]], divided)]), { west: 10, east: 11 });
});

test('a line that osm-import made has its own way, wherever it lies', () => {
  const map = osm({ 1: [-100, 50], 2: [100, 50], 3: [-100, 0], 4: [100, 0] }, [street(10, [1, 2]), street(11, [3, 4])]);
  assert.deepEqual(matches(map, [row('w10-0', [[-100, 0], [100, 0]])]), { 'w10-0': 10 });
});

test('a crossing near a junction belongs to the road whose node it is; what is on no street or in a tunnel is left out', () => {
  // the main street runs east, the side street north from its middle; the crossings are 4 m from the junction
  const map = osm(
    { 1: [-100, 0], 2: [0, 0], 3: [100, 0], 4: [0, 4, CROSSING], 5: [0, 100], 6: [4, 0, { highway: 'crossing', crossing: 'unmarked' }], 7: [50, 50, CROSSING], 8: [-50, -80], 9: [0, -80, CROSSING], 10: [50, -80], 11: [-50, 60], 12: [0, 60, CROSSING], 13: [50, 60], 14: [1, -81, LAMP], 15: [30, 5, { ...LAMP, direction: 'SE' }] },
    [street(20, [1, 2, 6, 3]), street(21, [2, 4, 5]), street(22, [8, 9, 10], { tunnel: 'yes' }), street(23, [11, 12, 13], { highway: 'footway' })],
  );
  const cut = additionsOf(map, [row('main', [[-100, 0], [100, 0]]), row('side', [[0, 0], [0, 100]])], RECT);
  assert.deepEqual(cut.objects.map((o) => [o.kind, o.osm, o.uuid, o.direction, o.marked]), [['crossing', 'n4', 'side', 0, true], ['crossing', 'n6', 'main', 90, false], ['street-lamp', 'n15', null, 135, null]]);
  const none = { kept: 0, matched: 0, dropped: {} };
  assert.deepEqual(cut.stats, { 'speed-table': none, 'speed-hump': none, 'speed-bump': none, 'speed-cushion': none, 'traffic-light': none, bench: none, fountain: none, 'bus-stop': none, crossing: { kept: 2, matched: 2, dropped: { 'no-road': 2, tunnel: 1 } }, 'street-lamp': { kept: 1, matched: 0, dropped: { tunnel: 1 } } });
});

test('paint and compass directions from the tags', () => {
  assert.deepEqual([{}, { crossing: 'traffic_signals' }, { crossing: 'unmarked' }, { crossing: 'unmarked', 'crossing:markings': 'zebra' }, { crossing: 'uncontrolled', 'crossing:markings': 'no' }].map((t) => isMarked(t as Tags)), [true, true, false, true, false]);
  assert.deepEqual(['N', 'ssw', '90', '360', '370', 'forward', undefined].map(compassOf), [0, 202.5, 90, 0, null, null, null]);
});

test('speed tables, humps, bumps and cushions: points and short stretches of a street, with the sizes that are mapped', () => {
  const table = { traffic_calming: 'table' };
  const map = osm(
    { 1: [-100, 0], 2: [-60, 0, { ...CROSSING, ...table, length: '6 m', height: '10 cm' }], 3: [-40, 0, { traffic_calming: 'hump' }], 4: [-20, 0, { traffic_calming: 'bump;chicane' }], 5: [0, 0, { traffic_calming: 'cushion', width: '1.9', height: '3' }], 6: [20, 0, { traffic_calming: 'chicane' }], 7: [30, 0], 8: [42, 0], 9: [100, 0], 10: [0, 50, table], 11: [-50, -50], 12: [0, -50, table], 13: [50, -50] },
    [street(20, [1, 2, 3, 4, 5, 6, 7]), street(21, [7, 8], table), street(22, [8, 9], table), street(23, [11, 12, 13], { tunnel: 'yes' })],
  );
  const cut = additionsOf(map, [row('main', [[-100, 0], [100, 0]])], RECT);
  assert.deepEqual(cut.objects.map(({ kind, osm: id, e, uuid, direction, length, width, height }) => [kind, id, e - E, uuid, direction, length, width, height]), [
    ['crossing', 'n2', -60, 'main', 90, undefined, undefined, undefined],
    ['speed-table', 'n2', -60, 'main', 90, 6, undefined, 0.1],
    ['speed-table', 'w21', 36, 'main', 90, 12, undefined, undefined],
    ['speed-hump', 'n3', -40, 'main', 90, undefined, undefined, undefined],
    ['speed-bump', 'n4', -20, 'main', 90, undefined, undefined, undefined],
    ['speed-cushion', 'n5', 0, 'main', 90, undefined, 1.9, undefined],
  ]);
  assert.deepEqual(cut.stats['speed-table'], { kept: 2, matched: 2, dropped: { long: 1, 'no-road': 1, tunnel: 1 } });
});

// ------------------------------------------------------------------ parking and squares

/** A closed way round a rectangle, from node id `id * 10` on. */
const areaOf = (id: number, [x0, y0, x1, y1]: readonly [number, number, number, number], tags: Tags) => ({ nodes: Object.fromEntries([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p, i) => [id * 10 + i, p as [number, number]])), way: { id, refs: [0, 1, 2, 3, 0].map((i) => id * 10 + i), tags } });

test('parking beside a street, squares and pedestrian areas; not car parks, other floors, tunnels or closed ones', () => {
  const at = (id: number, x: number, tags: Tags) => areaOf(id, [x, 4, x + 6, 8], tags);
  const list = [
    at(101, 0, { amenity: 'parking', parking: 'street_side', orientation: 'diagonal', capacity: '3' }),
    at(102, 10, { amenity: 'parking', parking: 'lane', capacity: 'some' }),
    at(103, 20, { amenity: 'parking' }),
    at(104, 30, { amenity: 'parking', parking: 'surface' }),
    at(105, 40, { amenity: 'parking', parking: 'street_side', layer: '-1' }),
    at(106, 50, { amenity: 'parking', parking: 'lane', access: 'no' }),
    at(107, 60, { place: 'square', surface: 'gravel' }),
    at(108, 70, { highway: 'pedestrian', area: 'yes' }),
    at(109, 80, { highway: 'pedestrian', area: 'yes', layer: '1' }),
    at(110, 90, { highway: 'pedestrian' }),
    at(111, 100, { place: 'square', leisure: 'park' }),
    // a lawn in the square, and one elsewhere
    areaOf(112, [61, 5, 63, 7], { landuse: 'grass' }),
    at(113, 110, { landuse: 'grass' }),
    // outside of what is asked for
    at(114, 900, { place: 'square' }),
  ];
  const map = osm(Object.assign({}, ...list.map((a) => a.nodes)) as Record<number, [number, number]>, list.map((a) => a.way));
  const { areas, streets } = areasOf(map, osmRoads(map), RECT);
  assert.deepEqual(areas.map((a) => [a.kind, a.osm, a.gravel, a.orientation, a.capacity]), [
    ['green', 'w112', false, null, null],
    ['parking', 'w101', false, 'diagonal', 3],
    ['parking', 'w102', false, null, null],
    ['pedestrian', 'w108', false, null, null],
    ['square', 'w107', true, null, null],
  ]);
  assert.deepEqual(streets, []);
});

test('the parking of a street is mapped along all of its roads with one name, and of no other', () => {
  const bay = areaOf(100, [20, 3, 32, 5], { amenity: 'parking', parking: 'street_side' });
  const nodes = { 1: [-100, 0], 2: [0, 0], 3: [100, 0], 4: [150, 0], 5: [0, 90], 6: [-100, 90], 7: [100, 90], 8: [25, 7], 9: [40, 7], ...bay.nodes } as Record<number, [number, number]>;
  const map = osm(nodes, [street(10, [1, 2], { name: 'A' }), street(11, [2, 3], { name: 'A' }), street(12, [3, 4], { name: 'B' }), street(13, [2, 5], { name: 'C' }), street(14, [6, 7], { name: 'A' }), street(15, [8, 9], { highway: 'service' }), street(16, [8, 9], { highway: 'footway' }), bay.way]);
  // (not the one of the same name elsewhere, nor the driveway that is a little nearer)
  assert.deepEqual(areasOf(map, osmRoads(map), RECT).streets.map((s) => s.osm), ['w10', 'w11']);
  // without a name only the road itself
  const plain = osm(nodes, [street(10, [1, 2]), street(11, [2, 3]), bay.way]);
  assert.deepEqual(areasOf(plain, osmRoads(plain), RECT).streets.map((s) => s.osm), ['w11']);
});

// ------------------------------------------------------------------ traffic lights, bus stops, benches, fountains

const LIGHT: Tags = { highway: 'traffic_signals' };
/** The lights of a map: node and direction of the traffic, whole degrees. */
const lightsOf = (map: LocalMap) => {
  const r = trafficLights(map, osmRoads(map));
  return { ...r, approaches: r.approaches.map((a) => [a.node, Math.round(a.direction)]) };
};
/** Four streets that meet in node 1; 2 west, 3 east, 4 south, 5 north of it, 100 m away. */
const CROSS = { 2: [-100, 0], 3: [100, 0], 4: [0, -100], 5: [0, 100] } as const;

test('a light before a junction is for the traffic its tag names, one in the middle for every arm that leads there', () => {
  // the west arm is drawn away from the junction, so its traffic to it runs backward; the north arm is one-way out
  const map = osm({ 1: [0, 0, LIGHT], ...CROSS, 6: [-15, 0, { ...LIGHT, 'traffic_signals:direction': 'backward' }] }, [street(10, [1, 6, 2]), street(11, [3, 1]), street(12, [4, 1]), street(13, [1, 5], { oneway: 'yes' })]);
  assert.deepEqual(lightsOf(map), { approaches: [[1, 270], [1, 0], [6, 90]], dropped: [], merged: [] });
});

test('a light without a direction: with the traffic of a one-way street, else to the nearest junction, else both ways', () => {
  const ways = [street(10, [2, 6, 7, 1]), street(11, [1, 3]), street(12, [4, 8, 1], { oneway: '-1' }), street(13, [1, 5])];
  assert.deepEqual(lightsOf(osm({ 1: [0, 0], ...CROSS, 6: [-90, 0], 7: [-20, 0, LIGHT], 8: [0, -30, LIGHT] }, ways)).approaches, [[7, 90], [8, 180]]);
  // for people who cross, far from a junction; a driveway makes none
  assert.deepEqual(lightsOf(osm({ 1: [0, 0], ...CROSS, 6: [-90, 0, LIGHT], 7: [-85, 0], 8: [0, -30], 9: [-85, 50] }, [...ways, street(14, [7, 9], { highway: 'service' })])).approaches, [[6, 90], [6, 270]]);
});

test('the lanes of one approach have one light, at the right and where the traffic stops first; a large junction has none inside', () => {
  const oneway = { oneway: 'yes' };
  const lanes = osm({ 1: [-50, 0], 2: [0, 0, LIGHT], 3: [50, 0], 4: [-50, -4], 5: [2, -4, LIGHT], 6: [50, -4], 7: [-6, -4, LIGHT], 8: [0, 9, LIGHT], 9: [50, 9], 10: [-50, 9] }, [street(10, [1, 2, 3], oneway), street(11, [4, 7, 5, 6], oneway), street(12, [9, 8, 10], oneway)]);
  assert.deepEqual(lightsOf(lanes), { approaches: [[7, 90], [8, 270]], dropped: [], merged: [2, 5] });
  // a street that crosses a divided road: two nodes with a light, each for the arms outside only
  const divided = osm({ 1: [-100, 0], 2: [0, 0, LIGHT], 3: [100, 0], 4: [100, 15], 5: [0, 15, LIGHT], 6: [-100, 15], 7: [0, -100], 8: [0, 100] }, [street(10, [1, 2, 3], oneway), street(11, [4, 5, 6], oneway), street(12, [7, 2, 5, 8])]);
  assert.deepEqual(lightsOf(divided).approaches, [[2, 90], [2, 0], [5, 270], [5, 180]]);
});

test('a light on a street is for the street, not for a driveway that ends there, whatever the numbers of the ways', () => {
  for (const id of [10, 30])
    for (const more of [{}, { oneway: 'yes' }] as Tags[]) {
      const map = (light: Tags) => osm({ 1: [0, 0, light], 2: [-100, 0], 3: [30, 0], 4: [0, -100], 5: [30, 100], 6: [130, 0] }, [street(20, [2, 1, 3, 6]), street(21, [3, 5]), street(id, [4, 1], { highway: 'service', ...more })]);
      assert.deepEqual(lightsOf(map(LIGHT)).approaches, [[1, 90]], `way ${id}`);
      assert.deepEqual(lightsOf(map({ ...LIGHT, 'traffic_signals:direction': 'backward' })).approaches, [[1, 270]], `way ${id}`);
    }
  // on a driveway alone it is for the driveway
  assert.deepEqual(lightsOf(osm({ 1: [0, 0], 2: [10, 0, { ...LIGHT, 'traffic_signals:direction': 'forward' }], 3: [20, 0] }, [street(10, [1, 2, 3], { highway: 'service' })])).approaches, [[2, 90]]);
  // a tag on a junction: the larger of the two roads
  for (const [a, b] of [[10, 20], [20, 10]] as const) {
    const map = osm({ ...CROSS, 1: [0, 0, { ...LIGHT, 'traffic_signals:direction': 'forward' }] }, [street(a, [4, 1, 5]), street(b, [2, 1, 3], { highway: 'primary' })]);
    assert.deepEqual(lightsOf(map).approaches, [[1, 90]]);
  }
});

test('a light for the traffic that leaves a junction does not take the one of the traffic that comes in', () => {
  const west = (direction: string) => osm({ 1: [0, 0, LIGHT], ...CROSS, 6: [-30, 0, { ...LIGHT, 'traffic_signals:direction': direction }] }, [street(10, [2, 6, 1]), street(11, [1, 3]), street(12, [4, 1, 5])]);
  assert.deepEqual(lightsOf(west('backward')).approaches, [[1, 90], [1, 270], [1, 0], [1, 180], [6, 270]]);
  assert.deepEqual(lightsOf(west('forward')).approaches, [[1, 270], [1, 0], [1, 180], [6, 90]]);
});

test('the road of an arm is looked for near the junction, also when its first piece is long', () => {
  const map = osm({ 1: [0, 0, LIGHT], ...CROSS }, [street(10, [2, 1]), street(11, [1, 3]), street(12, [4, 1, 5])]);
  const on = trafficLights(map, osmRoads(map)).approaches.map((a) => [a.on[0] - E, a.on[1] - N]);
  assert.deepEqual(on, [[-8, 0], [8, 0], [0, -8], [0, 8]]);
  const cut = additionsOf(map, [row('far', [[-100, 0], [-40, 0]]), row('near', [[-40, 0], [0, 0]])], RECT);
  assert.equal(cut.objects.find((o) => o.direction === 90)!.uuid, 'near');
});

test('a street that splits round an island is no junction', () => {
  const nodes = { 2: [-100, 0], 3: [25, 0], 4: [60, 3], 5: [60, -3], 6: [90, 0], 7: [90, 80], 8: [90, -80] } as const;
  const ways = [street(10, [2, 1, 3]), street(11, [4, 3], { oneway: 'yes' }), street(12, [3, 5], { oneway: 'yes' })];
  assert.deepEqual(lightsOf(osm({ ...nodes, 1: [0, 0, LIGHT] }, ways)).approaches, [[1, 90], [1, 270]]);
  // but the junction behind it is
  assert.deepEqual(lightsOf(osm({ ...nodes, 1: [40, 0, LIGHT], 3: [50, 0] }, [...ways, street(13, [5, 6, 4], { oneway: 'yes' }), street(14, [7, 6, 8])])).approaches, [[1, 90]]);
  // and a street between two one-way ones that part to its sides is one
  assert.deepEqual(lightsOf(osm({ 1: [0, 0, LIGHT], 2: [-100, 0], 3: [30, 0], 4: [30, 100], 5: [30, -100] }, [street(10, [2, 1, 3]), street(11, [4, 3, 5], { oneway: 'yes' })])).approaches, [[1, 90]]);
});

test('no light for trams, cycles or in a tunnel; a crossing with one only when it says for which cars', () => {
  const map = osm(
    { 1: [-50, 0], 2: [0, 0, LIGHT], 3: [50, 0], 4: [-50, 20], 5: [0, 20, LIGHT], 6: [50, 20], 7: [-50, 40], 8: [0, 40, { ...CROSSING, crossing: 'traffic_signals' }], 9: [20, 40, { ...CROSSING, 'traffic_signals:direction': 'forward' }], 10: [50, 40] },
    [street(20, [1, 2, 3], { highway: 'cycleway' }), street(21, [4, 5, 6], { tunnel: 'yes' }), street(22, [7, 8, 9, 10])],
  );
  assert.deepEqual(lightsOf(map), { approaches: [[9, 90]], dropped: [{ node: 2, why: 'no-road' }, { node: 5, why: 'tunnel' }], merged: [] });
});

const STOP: Tags = { highway: 'bus_stop', name: 'Musterplatz' };
const PLATFORM: Tags = { public_transport: 'platform', name: 'Musterplatz' };

test('a bus stop on the road stands at its platform, one per side; one that is mapped beside the road too is there once', () => {
  const map = osm(
    {
      1: [-100, 0], 2: [-60, 0, { ...STOP, bench: 'yes' }], 3: [0, 0, STOP], 4: [60, 0, STOP], 5: [90, 0, STOP], 6: [100, 0],
      10: [-65, -4], 11: [-50, -4], 12: [-5, 4], 13: [5, 4], 14: [0, -5, PLATFORM], 15: [61, 5, { ...STOP, ...PLATFORM, shelter: 'yes' }], 16: [90, 30, STOP], 17: [88, 5], 18: [95, 5],
    },
    [street(20, [1, 2, 3, 4, 5, 6]), { id: 30, refs: [10, 11], tags: { ...PLATFORM, shelter: 'yes' } }, { id: 31, refs: [12, 13], tags: PLATFORM }, { id: 32, refs: [17, 18], tags: { ...PLATFORM, name: 'Beispielweg' } }],
  );
  const r = busStops(map, osmRoads(map));
  assert.deepEqual(r.stops.map((s) => [s.node, s.at[0] - E, s.at[1] - N, s.shelter, s.bench]), [[2, -60, -4, true, true], [3, 0, -5, false, false], [3, 0, 4, false, false], [5, 90, 0, false, false], [15, 61, 5, true, false], [16, 90, 30, false, false]]);
  assert.deepEqual(r.merged, [4]);
});

test('two stops on the road between the platforms of both sides are there once per side', () => {
  const platform = (x: number, y: number) => [x, y, PLATFORM] as const;
  const map = osm({ 1: [-100, 0], 2: [0, 0, STOP], 3: [6, 0, STOP], 4: [100, 0], 5: platform(-1, 4), 6: platform(2, -4) }, [street(10, [1, 2, 3, 4])]);
  const r = busStops(map, osmRoads(map));
  assert.deepEqual([r.stops.map((s) => [s.node, s.at[1] - N]), r.merged], [[[2, 4], [2, -4]], [3]]);
  // with a platform on one side only, the second stop is another one
  const one = osm({ 1: [-100, 0], 2: [0, 0, STOP], 3: [6, 0, STOP], 4: [100, 0], 5: platform(-1, 4) }, [street(10, [1, 2, 3, 4])]);
  assert.deepEqual(busStops(one, osmRoads(one)).stops.map((s) => s.node), [2, 3]);
});

test('a stop on a one-way road without a platform is on the right of its traffic, whichever way the line runs', () => {
  for (const line of [[[-150, 0], [150, 0]], [[150, 0], [-150, 0]]] as const)
    for (const [y, oneway, side] of [[0, 'yes', 1], [0.3, 'yes', 1], [-0.3, 'yes', 1], [4, 'yes', 1], [0.3, '-1', -1], [-0.3, '-1', -1]] as const) {
      const map = osm({ 1: [-150, y], 2: [0, y, STOP], 3: [150, y] }, [street(10, [1, 2, 3], { oneway })]);
      const rows = [row('r', line)];
      assert.deepEqual(place(rows, additionsOf(map, rows, RECT).objects).objects.map((o) => [o.z, o.heading]), [[4 * side, side > 0 ? 0 : 3.14]], `${oneway} at ${y}`);
    }
  // a divided road that is drawn as two: beyond its lane, not between them
  const rows = [row('there', [[-150, 0], [150, 0]]), row('back', [[150, 9], [-150, 9]])];
  const map = osm({ 1: [-150, 1], 2: [0, 1, STOP], 3: [150, 1], 4: [150, 8], 5: [20, 8, STOP], 6: [-150, 8] }, [street(10, [1, 2, 3], { oneway: 'yes' }), street(11, [4, 5, 6], { oneway: 'yes' })]);
  assert.deepEqual(place(rows, additionsOf(map, rows, RECT).objects).objects.map((o) => o.z), [4, -13]);
  // buses drive both ways: nothing to say
  const both = osm({ 1: [-150, 0], 2: [0, 0, STOP], 3: [150, 0] }, [street(10, [1, 2, 3], { oneway: 'yes', 'oneway:bus': 'no' })]);
  assert.equal(busStops(both, osmRoads(both)).stops[0]!.direction, undefined);
});

test('a basin with its spout is one fountain', () => {
  const tap: Tags = { amenity: 'drinking_water' };
  const map = osm({ 5: [30, 0], 6: [34, 0], 7: [34, 4], 8: [30, 4], 9: [32, 2, tap], 10: [34.5, 2, tap], 11: [40, 2, tap] }, [{ id: 40, refs: [5, 6, 7, 8, 5], tags: { amenity: 'fountain' } }]);
  const cut = additionsOf(map, [], RECT);
  assert.deepEqual([cut.objects.map((o) => o.osm), cut.stats.fountain.dropped], [['n11', 'w40'], { double: 2 }]);
});

test('benches and fountains: points and small ways, not indoors, on another floor or private', () => {
  const bench: Tags = { amenity: 'bench' };
  const map = osm(
    { 1: [0, 0, { ...bench, direction: 'north' }], 2: [5, 0, { ...bench, level: '1' }], 3: [10, 0, { ...bench, access: 'private' }], 4: [20, 0, { amenity: 'drinking_water' }], 5: [30, 0], 6: [34, 0], 7: [34, 4], 8: [30, 4], 9: [0, 50], 10: [100, 50], 11: [50, 52, bench], 12: [50, 48, STOP] },
    [{ id: 40, refs: [5, 6, 7, 8, 5], tags: { amenity: 'fountain' } }, street(41, [9, 10], { tunnel: 'yes' })],
  );
  const cut = additionsOf(map, [], RECT);
  assert.deepEqual(cut.objects.map((o) => [o.kind, o.osm, o.e - E, o.n - N, o.direction]), [['bench', 'n1', 0, 0, 0], ['bench', 'n11', 50, 52, null], ['fountain', 'n4', 20, 0, null], ['fountain', 'w40', 32, 2, null]]);
  assert.deepEqual([cut.stats.bench.dropped, cut.stats['bus-stop'].dropped], [{ inside: 1, private: 1 }, { tunnel: 1 }]);
});

// ------------------------------------------------------------------ placing

const at = (kind: MappedObject['kind'], id: number, x: number, y: number, more: Partial<MappedObject> = {}): MappedObject => ({ kind, osm: `n${id}`, e: E + x, n: N + y, uuid: null, direction: null, marked: kind === 'crossing' ? true : null, ...more });

/** Places objects on the drawn roads of these rows; the origin is the centre, so x is east and −z north of it. */
function place(rows: Record<string, unknown>[], objects: MappedObject[], more: Partial<Placing> = {}, widths?: ReadonlyMap<string, RoadWidth>) {
  const net = buildRoadNetwork(roadsOf(rows, { tunnels: true, ...(widths ? { widths } : {}) }).lines, { minE: E - 400, minN: N - 400, maxE: E + 400, maxN: N + 400 }, { heightAt: (e: number, n: number) => fixtureHeight(e, n) } as unknown as Parameters<typeof buildRoadNetwork>[2]);
  const sources = new Map(rows.map((r) => [r.uuid as string, parseGpkgLines(r.geom as Uint8Array).map((l) => ({ pts: Array.from({ length: l.length / 3 }, (_, i) => [l[i * 3]!, l[i * 3 + 1]!] as const), zs: Array.from({ length: l.length / 3 }, (_, i) => l[i * 3 + 2]!) }))]));
  return placeObjects({ rect: RECT, origin: { e0: E, n0: N }, objects, lines: net.lines, sources, buildings: [], ...more });
}
const EAST = row('east', [[-150, 0], [150, 0]]);

test('a crossing moves to the middle of its drawn road and lies along it', () => {
  const r = place([EAST, row('north', [[30, 0], [30, 150]])], [at('crossing', 1, -20, 2.5, { uuid: 'east', direction: 90 }), at('crossing', 2, 27, 8, { uuid: 'north', direction: 0, marked: false })]);
  assert.deepEqual(r.objects, [{ kind: 'crossing', osm: 'n1', x: -20, z: 0, heading: 1.57 }, { kind: 'crossing', osm: 'n2', x: 30, z: -8, heading: 0, marked: false }]);
  assert.deepEqual(r.counts, { crossing: { placed: 2, moved: 2, unmarked: 1, left: {} } });
});

test('a crossing whose road is not drawn stays away from the street beside it', () => {
  // on a driveway that leaves the street: not on the street; on a road without a match that runs the same way: there
  const r = place([EAST], [at('crossing', 1, 0, 5, { direction: 0 }), at('crossing', 2, 50, 3, { direction: 92 })]);
  assert.deepEqual(r.objects.map((o) => o.osm), ['n2']);
  assert.deepEqual(r.counts.crossing!.left, { 'no-road': 1 });
  // two streets that could be meant: neither
  assert.deepEqual(place([EAST, row('second', [[-150, 9], [150, 9]])], [at('crossing', 1, 0, 4, { direction: 90 })]).counts.crossing!.left, { 'no-road': 1 });
  // never on a road in a tunnel under it, never on a field track
  assert.deepEqual(place([row('t', [[-150, 0], [150, 0]], { kunstbaute: 'Tunnel' })], [at('crossing', 1, 0, 1, { direction: 90 })]).counts.crossing!.left, { 'no-road': 1 });
  assert.deepEqual(place([row('gravel', [[-150, 0], [150, 0]], { belagsart: 'Natur' })], [at('crossing', 1, 0, 1, { uuid: 'gravel', direction: 90 })]).counts.crossing!.left, { unpaved: 1 });
});

test('a road mapped as two carriageways and drawn as one has one crossing, the painted one', () => {
  const r = place([EAST], [at('crossing', 1, 0, 3, { uuid: 'east', direction: 90, marked: false }), at('crossing', 2, 1, -3, { uuid: 'east', direction: 90 })]);
  assert.deepEqual(r.objects.map((o) => o.osm), ['n2']);
  assert.deepEqual(r.counts.crossing!.left, { double: 1 });
});

test('a crossing under a bridge stays on its own road, whichever is drawn first', () => {
  const ground = row('ground', [[0, -150], [0, 150]]);
  const under = [at('crossing', 1, 0, 0, { uuid: 'ground', direction: 0 })];
  // over it across, and over it along the same line
  for (const over of [row('bridge', [[-150, 0], [150, 0]], { kunstbaute: 'Bruecke' }, 508), row('bridge', [[0.5, -100], [0.5, 100]], { kunstbaute: 'Bruecke' }, 508)])
    for (const rows of [[over, ground], [ground, over]]) assert.deepEqual(place(rows, under).objects.map((o) => [o.x, o.z, o.heading]), [[0, 0, 0]]);
  // on a junction the other roads start at the same place
  const corner = [row('side', [[0, 0], [150, 0]]), row('south', [[0, -150], [0, 0]]), row('north', [[0, 0], [0, 150]])];
  assert.deepEqual(place(corner, [at('crossing', 1, 0, 0.5, { uuid: 'north', direction: 0 })]).objects.map((o) => o.heading), [0]);
});

test('a crossing whose road is not drawn does not go up to the bridge over it, and two roads above each other keep one each', () => {
  const ground = row('ground', [[0, -150], [0, 150]]);
  const bridge = row('bridge', [[0.5, -150], [0.5, 150]], { kunstbaute: 'Bruecke' }, 508);
  const one = at('crossing', 1, 0, 0, { uuid: 'ground', direction: 0 });
  const zs = [500, 500];
  const sources = new Map([['ground', [{ pts: [[E, N - 150], [E, N + 150]] as const, zs }]]]);
  assert.deepEqual(place([bridge], [one], { sources }).counts.crossing!.left, { 'no-road': 1 });
  assert.deepEqual(place([row('level', [[0.5, -150], [0.5, 150]])], [one], { sources: new Map([['ground', [{ pts: [[E - 2, N - 150], [E - 2, N + 150]], zs }]]]) }).objects.length, 1);
  const r = place([ground, bridge], [one, at('crossing', 2, 0.5, 1, { uuid: 'bridge', direction: 0 })]);
  assert.deepEqual([r.objects.map((o) => o.osm), r.counts.crossing!.left], [['n1', 'n2'], {}]);
  // a road that is cut in two between them is still one
  assert.deepEqual(place([row('a', [[0, -150], [0, 0]]), row('b', [[0, 0], [0, 150]], { objektart: '4m Strasse' })], [at('crossing', 1, 0, -1, { uuid: 'a', direction: 0 }), at('crossing', 2, 0, 1, { uuid: 'b', direction: 0 })]).counts.crossing!.left, { double: 1 });
});

test('two roads that meet keep a crossing each, and one that is left out takes no other with it', () => {
  const r = place([row('west', [[-150, 0], [0, 0]]), row('east', [[0, 0], [150, 0]]), row('north', [[0, 0], [0, 150]])], [at('crossing', 1, 2, 0, { uuid: 'east', direction: 90 }), at('crossing', 2, 0, 2, { uuid: 'north', direction: 0 })]);
  assert.deepEqual([r.objects.map((o) => o.osm), r.counts.crossing!.left], [['n1', 'n2'], {}]);
  const row3 = [0, 2, 4].map((x, i) => at('crossing', i + 1, x, 0, { uuid: 'east', direction: 90 }));
  assert.deepEqual(place([EAST], row3).objects.map((o) => o.osm), ['n1', 'n3']);
  // the same decision in both tiles where the edge runs between them, wherever it is
  for (const edge of [1, 2, 3, 4]) {
    const both = [{ ...RECT, maxE: E + edge }, { ...RECT, minE: E + edge }].flatMap((rect) => place([EAST], row3, { rect }).objects.map((o) => o.osm));
    assert.deepEqual(both, ['n1', 'n3'], `edge at ${edge}`);
  }
});

test('a speed table lies across its whole drawn road, with the usual size where none is mapped', () => {
  const on = { uuid: 'east', direction: 90 };
  const r = place([EAST], [at('speed-table', 1, -60, 2, on), at('speed-hump', 2, -20, 0, { ...on, length: 5, height: 0.1 }), at('speed-cushion', 3, 20, 0, on)]);
  assert.deepEqual(r.objects, [
    { kind: 'speed-table', osm: 'n1', x: -60, z: 0, heading: 1.57, length: 8, width: 7, height: 0.08, guessed: ['length', 'height'] },
    { kind: 'speed-hump', osm: 'n2', x: -20, z: 0, heading: 1.57, length: 5, width: 7, height: 0.1 },
    // one for each direction, with room beside it
    { kind: 'speed-cushion', osm: 'n3', x: 20, z: 1.75, heading: 1.57, length: 4.5, width: 1.8, height: 0.07, guessed: ['length', 'width', 'height'] },
    { kind: 'speed-cushion', osm: 'n3', x: 20, z: -1.75, heading: 1.57, length: 4.5, width: 1.8, height: 0.07, guessed: ['length', 'width', 'height'] },
  ]);
  assert.deepEqual(place([row('small', [[-150, 0], [150, 0]], { objektart: '3m Strasse' })], [at('speed-cushion', 3, 20, 0, { uuid: 'small', direction: 90 })]).objects.map((o) => o.z), [0], 'one in the middle of a narrow road');
  // two carriageways drawn as one road
  assert.deepEqual(place([EAST], [at('speed-table', 1, 0, 3, on), at('speed-table', 2, 1, -3, on)]).counts['speed-table'], { placed: 1, moved: 1, left: { double: 1 } });
});

test('a speed table in a junction is the whole junction, one near it lies before it with its crossing', () => {
  const rows = [row('west', [[-150, 0], [0, 0]]), row('east', [[0, 0], [150, 0]]), row('north', [[0, 0], [0, 150]])];
  const raised = place(rows, [at('speed-table', 1, 1, 0, { uuid: 'east', direction: 90 })]).objects;
  assert.deepEqual(raised.map((o) => [o.osm, o.heading]), [['n1', 1.57], ['n1', 1.57], ['n1', 0]]);
  for (const o of raised) {
    // from a ramp behind the middle of the junction to one outside of it
    const from = Math.hypot(o.x, o.z) - o.length! / 2;
    assert.ok(Math.abs(from + 1.5) < 0.02 && from + o.length! > 3 + 1.5, JSON.stringify(o));
  }
  const near = place(rows, [at('speed-table', 1, 4, 0, { uuid: 'east', direction: 90 })]).objects;
  assert.equal(near.length, 1);
  assert.ok(near[0]!.x > 4 && near[0]!.x < 12, `${near[0]!.x}`);
});

test('a lamp stands beside the drawn road and looks at it, or where OpenStreetMap says; not in a building', () => {
  const house = [[[E + 40, N + 10], [E + 60, N + 10], [E + 60, N + 30], [E + 40, N + 30], [E + 40, N + 10]]] as unknown as Placing['buildings'][number];
  const r = place([EAST], [at('street-lamp', 1, 0, 2), at('street-lamp', 2, 10, -6), at('street-lamp', 3, 20, 7, { direction: 90 }), at('street-lamp', 4, 50, 20), at('street-lamp', 5, 0, 100)], { buildings: [house] });
  assert.deepEqual(r.objects.map((o) => [o.osm, o.x, o.heading]), [['n1', 0, 3.14], ['n2', 10, 0], ['n3', 20, 1.57], ['n5', 0, undefined]]);
  const width = -r.objects[0]!.z;
  assert.ok(width > 3 && width < 5, `just beside a road of 6 m: ${width}`);
  assert.deepEqual(r.counts, { 'street-lamp': { placed: 4, moved: 1, left: { 'in-building': 1 } } });
});

test('a traffic light stands at the right edge of its road and faces the traffic, whichever way the line runs', () => {
  const north = row('north', [[0, 0], [0, 150]]);
  const r = place([EAST, north], [at('traffic-light', 1, -40, 0.5, { uuid: 'east', direction: 88 }), at('traffic-light', 1, -40, 0.5, { uuid: 'east', direction: 268 }), at('traffic-light', 2, 0.5, 40, { uuid: 'north', direction: 180 })]);
  assert.deepEqual(r.objects.map((o) => [o.osm, o.x, o.z, o.heading]), [['n1', -40, 4, 4.71], ['n1', -40, -4, 1.57], ['n2', -4, -40, 0]]);
  // a wider road, the same light: beside its edge
  assert.deepEqual(place([row('east', [[-150, 0], [150, 0]], { objektart: '10m Strasse' })], [at('traffic-light', 1, -40, 0, { uuid: 'east', direction: 90 })]).objects.map((o) => o.z), [6]);
});

test('a road that was cut in two where a newer one joins has both of its pieces', () => {
  const pieces = sourcesOf([[0, 50], [50, 120]].map(([a, b]) => ({ row: { uuid: 'cut' }, lines: [[E + a!, N, 500, E + b!, N, 500]] })));
  assert.deepEqual(pieces.get('cut')!.map((l) => l.pts.map(([e]) => e - E)), [[0, 50], [50, 120]]);
});

test('objects stand clear of a road whose width was measured', () => {
  const widths = new Map([['east', { uuid: 'east', width: 7.4, share: 1, source: 'measured' } satisfies RoadWidth]]);
  const r = place([EAST], [at('traffic-light', 1, 0, 0, { uuid: 'east', direction: 90 }), at('bench', 2, 10, 3.6), at('bus-stop', 3, 20, -3)], {}, widths);
  assert.deepEqual(r.objects.map((o) => o.z), [4.2, -4.2, 4.2]);
});

test('a traffic light where two lines of its road meet keeps the direction of its traffic, whatever the rounding', () => {
  for (let turn = 0; turn < 360; turn += 7) {
    const [x, y] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
    const rows = [row('to', [[-90 * x, -90 * y], [-31.7 * x, -31.7 * y], [0, 0]]), row('on', [[0, 0], [33.3 * x, 33.3 * y], [90 * x, 90 * y]])];
    // (mapped a little past the end, so that the end is the nearest place on the first line)
    for (const direction of [turn, (turn + 180) % 360]) {
      const [light] = place(rows, [at('traffic-light', 1, 0.5 * x, 0.5 * y, { uuid: 'to', direction })]).objects;
      assert.ok(Math.cos(light!.heading! - ((direction + 180) * Math.PI) / 180) > 0.99, `${direction}`);
    }
  }
});

test('a traffic light in the middle of a junction goes back until it is clear of the other road', () => {
  const rows = [row('west', [[-150, 0], [0, 0]]), row('east', [[0, 0], [150, 0]]), row('south', [[0, -150], [0, 0]]), row('north', [[0, 0], [0, 150]])];
  const arms = [['west', 90], ['east', 270], ['south', 0], ['north', 180]] as const;
  const r = place(rows, arms.map(([uuid, direction]) => at('traffic-light', 1, 0, 0, { uuid, direction })));
  const where = Object.fromEntries(r.objects.map((o) => [o.heading, [Math.sign(o.x), Math.sign(o.z), Math.max(Math.abs(o.x), Math.abs(o.z))]]));
  // from the west: beside the west arm, on its south side
  for (const [heading, x, z] of [[4.71, -1, 1], [1.57, 1, -1], [3.14, 1, 1], [0, -1, -1]] as const) {
    assert.deepEqual(where[heading]!.slice(0, 2), [x, z], `heading ${heading}`);
    assert.ok(where[heading]![2]! >= 4 && where[heading]![2]! < 12);
  }
});

test('a light of a lane beside the drawn road belongs to that road, never to a path; past a lane of its own it moves on', () => {
  const wide = row('east', [[-150, 0], [150, 0]], { objektart: '10m Strasse' });
  assert.deepEqual(place([wide], [at('traffic-light', 1, 0, -9.5, { direction: 90 })]).objects.map((o) => [o.x, o.z]), [[0, 6]]);
  // its traffic would drive on the left; a footpath is no road for it
  assert.deepEqual(place([wide], [at('traffic-light', 1, 0, -9.5, { direction: 270 })]).counts['traffic-light']!.left, { 'no-road': 1 });
  assert.deepEqual(place([row('path', [[-150, 0], [150, 0]], { objektart: '2m Weg' })], [at('traffic-light', 1, 0, 0, { direction: 90 })]).counts['traffic-light']!.left, { 'no-road': 1 });
  assert.deepEqual(place([EAST, row('lane', [[-150, -5], [150, -5]])], [at('traffic-light', 1, 0, 0, { uuid: 'east', direction: 90 })]).objects.map((o) => [o.x, o.z]), [[0, 9]]);
});

test('benches, fountains and bus stops stand clear of the drawn width; benches and stops look at the road', () => {
  const path = row('path', [[-150, -12], [150, -12]], { objektart: '2m Weg' });
  const r = place([EAST, path], [at('bench', 1, 0, 3.2), at('bench', 2, 10, -10), at('bench', 3, 20, 60), at('bench', 4, 30, 3.2, { direction: 0 }), at('fountain', 5, 0, 1), at('bus-stop', 6, 50, -9.5, { shelter: true, bench: true })]);
  assert.deepEqual(r.objects.map((o) => [o.osm, o.x, o.z, o.heading]), [['n1', 0, -4, 3.14], ['n2', 10, 10, 3.14], ['n3', 20, -60, undefined], ['n4', 30, -4, 0], ['n5', 0, -4.5, undefined], ['n6', 50, 9.5, 0]]);
  assert.deepEqual(r.objects.map((o) => [o.shelter, o.bench]).at(-1), [true, true]);
  assert.ok(!('shelter' in r.objects[0]!));
  // off one road and onto the next one beside it: moved past that too
  const two = place([EAST, row('side', [[-150, 5], [150, 5]], { objektart: '4m Strasse' })], [at('bench', 1, 0, 2)]);
  assert.deepEqual(two.objects.map((o) => o.z), [-8]);
});

test('an object at the edge of two tiles is in one of them, whichever way it moves', () => {
  const rows = [row('edge', [[0, -150], [0, 150]])];
  const west = { ...RECT, maxE: E };
  const east = { ...RECT, minE: E };
  const objects = [at('crossing', 1, -2, 10, { uuid: 'edge', direction: 0 }), at('crossing', 2, 2, 50, { uuid: 'edge', direction: 0 }), at('street-lamp', 3, -0.001, -40), at('traffic-light', 4, 0, 80, { uuid: 'edge', direction: 0 }), at('traffic-light', 4, 0, 80, { uuid: 'edge', direction: 180 })];
  const [a, b] = [west, east].map((rect) => place(rows, objects, { rect }));
  const ids = [a!, b!].map((r) => r.objects.map((o) => o.osm));
  assert.deepEqual(ids.flat().sort(), ['n1', 'n2', 'n3', 'n4', 'n4']);
  assert.ok(ids[1]!.includes('n1') && ids[1]!.includes('n2'), 'the west edge belongs to the tile');
});

// ------------------------------------------------------------------ the whole way

test('cut, build, build again without it', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const pads = { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, pads);
  // the paved road of the fixture runs from (-300, -5) over (-100, -5) to (100, 20)
  const map = osm({ 1: [-300, -4], 2: [-200, -4, CROSSING], 3: [-110, -4], 4: [-150, -12, LAMP], 5: [-160, -4, LIGHT], 6: [-140, -4, { ...STOP, shelter: 'yes' }] }, [street(20, [1, 2, 5, 6, 3], { oneway: 'yes' })]);
  const cut = async () => (await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} }))[0]!;

  const base: WorldBuildOptions = { files: await read(), origin: { e0: E, n0: N }, area, out: path.join(fx.dataDir, 'world'), shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
  const plain = (await buildWorld({ ...base, out: path.join(fx.dataDir, 'plain') })).manifest;
  assert.deepEqual(['objects' in plain, 'osm' in plain, 'osmFiles' in plain, plain.attribution], [false, false, false, '© swisstopo']);
  await assert.rejects(buildWorld({ ...base, osm: true }), /no OpenStreetMap additions for all of the area/);

  const first = await cut();
  const again = await cut();
  assert.equal(again.sha256, first.sha256, 'the same input gives the same bytes');
  assert.equal((await readManifest(fx.swisstopoDir))!.entries.filter((e) => e.dataset === 'osm-additions').length, 1);
  assert.deepEqual(readObjects(path.join(fx.swisstopoDir, first.path), area).map((o) => [o.osm, o.uuid]), [['n2', '{ROAD 1}'], ['n4', null], ['n5', '{ROAD 1}'], ['n6', null]]);

  // additions alone change nothing: they need --osm
  const files = await read();
  const lines: string[] = [];
  assert.equal('objects' in (await buildWorld({ ...base, files })).manifest, false);
  const opts = { ...base, files, osm: true, log: (l: string) => void lines.push(l) };
  const withObjects = await buildWorld(opts);
  const m = withObjects.manifest;
  assert.deepEqual(m.osm, { objects: ['2026-02-03'] });
  assert.equal(m.attribution, `© swisstopo; ${OSM_CREDIT}`);
  assert.deepEqual(m.sources, plain.sources);
  // what the publisher offers with the layer
  assert.deepEqual(m.osmFiles, { objects: [{ path: first.path, sha256: first.sha256, size: first.size }] });
  assert.ok(plain.raceBuild?.[0]?.groups.roads);
  const { objects: objectsId, ...others } = m.raceBuild![0]!.groups;
  assert.match(objectsId!, /^[0-9a-f]{8}$/);
  assert.deepEqual(others, plain.raceBuild[0].groups, 'the ids of the other layers stay');
  assert.equal(m.objects!.tiles.reduce((s, x) => s + x[4]!, 0), 4);
  const [x, y] = m.objects!.tiles[0]!;
  const file = path.join(base.out, `objects/${x}_${y}.json`);
  const text = await readFile(file, 'utf8');
  const made = JSON.parse(text) as ObjectsFile;
  assert.deepEqual([made.format, made.version, made.objects[0]], ['yourmap-objects', 1, { kind: 'crossing', osm: 'n2', x: -200, z: 5, heading: 1.57 }]);
  assert.deepEqual(made.objects.map((o) => [o.kind, o.heading, o.shelter]), [['crossing', 1.57, undefined], ['street-lamp', 0, undefined], ['traffic-light', 4.71, undefined], ['bus-stop', made.objects[3]!.heading, true]]);
  assert.ok(lines.some((l) => /objects: 1 of kind crossing, 1 of them moved/.test(l)), lines.join('\n'));
  // nothing else differs from a package without the layer
  for (const f of m.roads!.tiles.map((r) => m.roads!.files.replace('{x}', String(r[0])).replace('{y}', String(r[1])))) assert.deepEqual(await readFile(path.join(base.out, f)), await readFile(path.join(fx.dataDir, 'plain', f)));

  assert.equal((await buildWorld({ ...opts, dryRun: true })).preview!.objects!.build, 0, 'built once');
  // with the widths of a survey cut too: both sources stay up to date
  const surveyFile = path.join(fx.dataDir, 'survey.gpkg');
  const roadsPrint = fingerprint(files.roads[0]!);
  writeCut(surveyFile, { features: { cover: [], wall_area: [], wall_line: [] }, coverage: emptyCoverage(area), cantons: ['XX'] }, { rows: [{ uuid: '{ROAD 1}', width: 6.4, share: 0.9, source: 'measured' }], roads: roadsPrint, cantons: ['XX'] });
  const both = { ...opts, out: path.join(fx.dataDir, 'both'), survey: { file: surveyFile, cut: { version: CUT_VERSION, cantons: [{ canton: 'XX', date: '2026-12-02', sha256: 's', terms: 't' }], tables: { road_width: 'sum' }, widths: { roads: roadsPrint, cantons: ['XX'] } } } };
  assert.deepEqual((await buildWorld(both)).manifest.osm, { objects: ['2026-02-03'] });
  // the same objects from a newer extract: nothing to build, but the date is the one of the extract
  const later = await (async () => {
    await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-09T00:00:00Z' }) }], roads: files.roads[0]!, lv95: true, log: () => {} });
    return buildWorld({ ...opts, files: await read() });
  })();
  assert.deepEqual([later.run.perKind.objects!.built, later.manifest.osm], [0, { objects: ['2026-02-09'] }]);
  const laterBoth = await buildWorld({ ...both, files: await read() });
  assert.deepEqual([laterBoth.run.built, laterBoth.manifest.osm, laterBoth.manifest.survey?.roads], [0, { objects: ['2026-02-09'] }, [{ canton: 'XX', date: '2026-12-02' }]]);
  assert.match(laterBoth.manifest.attribution, /XX.*OpenStreetMap/);
  await buildWorld(opts);
  // without --osm the record goes with the layer
  const off = (await buildWorld({ ...base, files: await read() })).manifest;
  assert.deepEqual(['objects' in off, 'osm' in off, 'osmFiles' in off], [false, false, false]);
  await buildWorld(opts);
  // the layer alone: on the roads of the package only
  const alone = { ...opts, layers: ['objects' as const] };
  assert.deepEqual((await buildWorld(alone)).manifest.objects, m.objects);
  // its roads are made again when they are not in the cache
  await rm(path.join(base.out, '.cache', 'roads'), { recursive: true });
  await rm(path.join(base.out, 'objects'), { recursive: true });
  const remade = await buildWorld(alone);
  assert.deepEqual([remade.run.failed, remade.run.perKind.roads!.built, remade.manifest.objects], [[], 1, m.objects]);
  await assert.rejects(buildWorld({ ...alone, out: path.join(fx.dataDir, 'no-roads') }), /the objects need the current roads/);
  // the network was made again for the terrain, the drawn roads are older
  const stateFile = path.join(base.out, STATE_FILE);
  const stateNow = await readFile(stateFile, 'utf8');
  const older = JSON.parse(stateNow) as { jobs: Record<string, { hash: string }> };
  for (const [id, j] of Object.entries(older.jobs)) if (id.startsWith('roads:')) j.hash = 'older';
  await writeFile(stateFile, JSON.stringify(older));
  await assert.rejects(buildWorld(alone), /the objects need the current roads/);
  await writeFile(stateFile, stateNow);
  // a build of other layers keeps it, with its credit
  const kept = (await buildWorld({ ...base, files, layers: ['buildings'] })).manifest;
  assert.deepEqual([kept.objects, kept.osm, kept.attribution], [m.objects, m.osm, m.attribution]);
  // the same build without --osm takes it out, and gives the package it would have been
  const out = (await buildWorld({ ...base, files })).manifest;
  assert.deepEqual(out, plain);
  assert.deepEqual(JSON.parse(await readFile(path.join(base.out, 'manifest.json'), 'utf8')) as WorldManifest, plain);
  await assert.rejects(stat(file), /ENOENT/);

  // the last object is gone from OpenStreetMap: the layer goes too
  await buildWorld(opts);
  await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map: osm({ 1: [-300, -4], 3: [-110, -4] }, [street(20, [1, 3])]), date: '2026-02-10T00:00:00Z' }) }], roads: files.roads[0]!, lv95: true, log: () => {} });
  assert.deepEqual((await buildWorld({ ...opts, files: await read() })).manifest, plain);

  // a new edition of swissTLM3D: the matches are of the old one
  const [tlm] = files.roads;
  await assert.rejects(buildWorld({ ...opts, files: { ...files, roads: [{ ...tlm!, entry: { ...tlm!.entry, sha256: 'new', itemDate: '2027' } }] } }), /made from another swissTLM3D file: cut it again/);
  // a world of open data has the layer without --osm
  const open = (await buildWorld({ ...base, out: path.join(fx.dataDir, 'open'), files: { ...files, open: { attribution: OSM_CREDIT, datasets: {} } } })).manifest;
  assert.deepEqual([open.objects!.tiles.length, open.osm, open.attribution], [1, { objects: ['2026-02-03'] }, OSM_CREDIT]);
  // its ground alone is built also with a cut of an earlier version, which has nothing for it; its objects are not
  const old = files.additions.map((a) => {
    const file = path.join(fx.dataDir, 'old.gpkg');
    copyFileSync(a.file, file);
    const db = new DatabaseSync(file);
    db.exec("UPDATE meta SET value = '2' WHERE key = 'version'; DROP TABLE area; DROP TABLE parking_street");
    db.close();
    return { ...a, file };
  });
  const import2 = { ...base, out: path.join(fx.dataDir, 'open-old'), files: { ...files, additions: old, open: { attribution: OSM_CREDIT, datasets: {} } } };
  assert.equal((await buildWorld({ ...import2, layers: ['ground'] })).manifest.osm, undefined);
  await assert.rejects(buildWorld(import2), /another version of the tool/);
  await assert.rejects(buildWorld({ ...import2, layers: ['ground'], osm: true }), /another version of the tool/);
});

test('the parking and the squares of a block: in the cut, the places of the cars, the ground and the credit', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const roads = (await read()).roads[0]!;
  const cut = async (list: ReturnType<typeof areaOf>[]) => {
    const map = osm({ 1: [-300, -5], 2: [-100, -5], ...(Object.assign({}, ...list.map((a) => a.nodes)) as object) }, [street(20, [1, 2]), ...list.map((a) => a.way)]);
    return (await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads, lv95: true, log: () => {} }))[0]!;
  };
  // south of the road that runs east along -5
  const bay = areaOf(100, [-250, -14, -225, -9], { amenity: 'parking', parking: 'street_side' });
  const square = areaOf(101, [-250, 20, -200, 60], { place: 'square' });
  const entry = await cut([bay, square]);
  const file = path.join(fx.swisstopoDir, entry.path);
  assert.deepEqual(Object.keys(entry.additions!.tables), ['object', 'area', 'parking_street', 'pitch', 'pitch_fence', 'track', 'park', 'park_path', 'flower_bed', 'playground', 'playground_point', 'play_item', 'airport', 'barrier', 'car_park', 'car_park_lane']);
  assert.deepEqual([readAreas(file, area).map((a) => [a.kind, a.osm, a.polygons[0]![0]!.length]), readParkingStreets(file, area)], [[['parking', 'w100', 5], ['square', 'w101', 5]], [{ osm: 'w20', pts: [[E - 300, N - 5], [E - 100, N - 5]] }]]);

  const base: WorldBuildOptions = { files: await read(), origin: { e0: E, n0: N }, area, out: path.join(fx.dataDir, 'world'), shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
  const plain = (await buildWorld({ ...base, out: path.join(fx.dataDir, 'plain') })).manifest;
  const m = (await buildWorld({ ...base, osm: true })).manifest;
  assert.deepEqual(m.osm, { objects: ['2026-02-03'], ground: ['2026-02-03'] });
  const made = (await Promise.all(m.objects!.tiles.map(async ([x, y]) => (JSON.parse(await readFile(path.join(base.out, `objects/${x}_${y}.json`), 'utf8')) as ObjectsFile).objects))).flat();
  const spaces = made.filter((o) => o.kind === 'parking-space');
  assert.deepEqual([spaces.length, spaces.every((o) => o.osm === 'w100' && o.heading === 3.14 && o.z > 9 && o.z < 15)], [10, true]);
  assert.ok(made.some((o) => o.kind === 'parking-street'));
  // the publisher offers the additions file with both layers
  const file1 = [{ path: entry.path, sha256: entry.sha256, size: entry.size }];
  assert.deepEqual(m.osmFiles, { ground: file1, objects: file1 });
  // the ground alone, and the objects without the ground
  const alone = async (name: string, layers: NonNullable<WorldBuildOptions['layers']>) => (await buildWorld({ ...base, osm: true, layers, out: path.join(fx.dataDir, name) })).manifest;
  const groundOnly = await alone('ground-alone', ['ground']);
  assert.deepEqual([groundOnly.osm, groundOnly.osmFiles], [{ ground: ['2026-02-03'] }, { ground: file1 }]);
  const objectsOnly = await alone('objects-alone', ['roads', 'objects']);
  assert.deepEqual([objectsOnly.osm, objectsOnly.osmFiles], [{ objects: ['2026-02-03'] }, { objects: file1 }]);
  // only the ground tiles with an area differ
  const [ground, before] = [m.raceBuild![0]!.groups.ground, plain.raceBuild![0]!.groups.ground];
  assert.notEqual(ground, before);
  // without --osm it is the package it would have been
  assert.deepEqual((await buildWorld(base)).manifest, plain);
  // the square alone is OpenStreetMap data too: its ground has the credit
  await cut([square]);
  const only = (await buildWorld({ ...base, files: await read(), osm: true, out: path.join(fx.dataDir, 'square') })).manifest;
  assert.deepEqual([only.objects, only.osm, only.attribution], [undefined, { ground: ['2026-02-03'] }, `© swisstopo; ${OSM_CREDIT}`]);
  assert.deepEqual(Object.keys(only.osmFiles!), ['ground']);
});

test('the parks and playgrounds of a block: only the ground tiles with a park are built again, and the race id stays', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const roads = (await read()).roads[0]!;
  const cut = async (...list: ReturnType<typeof areaOf>[]) => {
    const map = osm({ 1: [-300, -5], 2: [-100, -5], ...(Object.assign({}, ...list.map((a) => a.nodes)) as object) }, [street(20, [1, 2]), ...list.map((a) => a.way)]);
    await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads, lv95: true, log: () => {} });
    return read();
  };
  const out = path.join(fx.dataDir, 'world');
  /** Every file of the package but the objects and what the build writes about itself; a ground file without its lawn. */
  const filesOf = async (): Promise<Record<string, string>> => {
    const names = (await readdir(out, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.relative(out, path.join(f.parentPath, f.name))).filter((f) => f.includes('/') && !/^(objects|cache|\.)/.test(f)).sort();
    return Object.fromEntries(names.map((f) => {
      const bytes = readFileSync(path.join(out, f));
      return [f, createHash('sha256').update(f.startsWith('ground/') ? withoutLooks(new Uint8Array(gunzipSync(bytes))) : bytes).digest('hex')];
    }));
  };
  const build = async (files: Awaited<ReturnType<typeof read>>) => {
    const { manifest } = await buildWorld({ files, origin: { e0: E, n0: N }, area, out, osm: true, shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') });
    const { jobs } = JSON.parse(await readFile(path.join(out, STATE_FILE), 'utf8')) as { jobs: Record<string, { hash: string }> };
    return { manifest, keys: Object.fromEntries(Object.entries(jobs).filter(([id]) => id.startsWith('ground:')).map(([id, j]) => [id, j.hash])), files: await filesOf() };
  };
  const before = await build(await cut());
  const after = await build(await cut(areaOf(100, [-250, 20, -150, 120], { leisure: 'park' }), areaOf(101, [-240, 30, -226, 42], { leisure: 'playground' })));
  const changed = Object.keys(before.keys).filter((id) => before.keys[id] !== after.keys[id]);
  // those that have a lawn now, and no other
  const mown = Object.keys(after.keys).filter((id) => decodeGround(new Uint8Array(gunzipSync(readFileSync(path.join(out, `ground/${id.slice('ground:'.length)}.bin`))))).lawn);
  assert.ok(changed.length > 0 && changed.length < Object.keys(before.keys).length / 4, `${changed.length} of ${Object.keys(before.keys).length}`);
  assert.deepEqual(changed.sort(), mown.sort());
  // the roads with their surface (the grip), the network of the routes, the heights and the ground itself are the same bytes
  assert.ok(['roads/', 'nav/', 'terrain/', 'ground/'].every((l) => Object.keys(after.files).some((f) => f.startsWith(l))), Object.keys(after.files).join());
  assert.deepEqual(after.files, before.files);
  assert.deepEqual(after.manifest.raceBuild![0]!.groups, before.manifest.raceBuild![0]!.groups);
  const made = (await Promise.all(after.manifest.objects!.tiles.map(async ([x, y]) => (JSON.parse(await readFile(path.join(out, `objects/${x}_${y}.json`), 'utf8')) as ObjectsFile).objects))).flat();
  assert.deepEqual([made.filter((o) => o.kind === 'park-ground').length > 0, made.filter((o) => o.kind === 'play-item').length, made.some((o) => o.kind === 'play-item' && o.osm)], [true, 2, false]);
});

test('a strip of parking over the edge of a tile has all its places, also when its street goes on in another piece there', async (t) => {
  // the pieces of the street meet at -55, where a side road goes off to the other side
  const at = (x: number, y: number): [number, number, number] => [E + x, N + y, 500];
  const fx = await writeFixture({ roads: [{ objektart: '6m Strasse', points: [at(-400, -600), at(-55, -600)] }, { objektart: '6m Strasse', points: [at(-55, -600), at(400, -600)] }, { objektart: '3m Strasse', points: [at(-55, -600), at(-55, -500)] }] });
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const strip = areaOf(100, [-165, -605.7, 15, -603.6], { amenity: 'parking', parking: 'street_side' });
  const map = osm({ 1: [-400, -600], 2: [400, -600], ...strip.nodes }, [street(20, [1, 2]), strip.way]);
  await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} });
  const base: WorldBuildOptions = { files: await read(), origin: { e0: E, n0: N }, area, out: path.join(fx.dataDir, 'world'), shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), osm: true, layers: ['roads', 'objects'] };
  const m = (await buildWorld(base)).manifest;
  const tiles = await Promise.all(m.objects!.tiles.map(async ([x, y]) => (JSON.parse(await readFile(path.join(base.out, `objects/${x}_${y}.json`), 'utf8')) as ObjectsFile).objects.filter((o) => o.kind === 'parking-space').map((o) => o.x)));
  assert.equal(tiles.filter((l) => l.length).length, 2, 'the strip lies in two tiles');
  const xs = tiles.flat().sort((a, b) => a - b);
  assert.equal(xs.length, 32);
  for (let i = 1; i < xs.length; i++) assert.ok(Math.abs(xs[i]! - xs[i - 1]! - 180 / 32) < 0.02);
});

test('with --osm the roads and the ground get the lanes and widths, and without it they are as before, byte for byte', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const nodes = Object.fromEntries(fixtureRoads()[0]!.points.map(([e, n], i) => [i + 1, [e - E, n - N] as const]));
  const cut = async (tags: Tags, day: string) => {
    await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map: osm(nodes, [street(20, Object.keys(nodes).map(Number), tags)]), date: `${day}T00:00:00Z` }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} });
    return read();
  };
  const files = await cut({ width: '6.4', lanes: '2' }, '2026-02-03');
  assert.deepEqual(readRoadAttributes(files.additions.map((a) => a.file)).get('{ROAD 1}'), { uuid: '{ROAD 1}', lanes: 2, forward: null, width: 6.4, room: null, oneWay: 0, painted: true, share: 1, way: 20 });

  const out = path.join(fx.dataDir, 'world');
  const base: WorldBuildOptions = { files, origin: { e0: E, n0: N }, area, out, layers: ['terrain', 'roads', 'ground'], shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
  const contents = async () => {
    const names = (await readdir(out, { recursive: true })).filter((f) => /^(roads|ground|terrain)\/.*\.\w+$/.test(f)).sort();
    return new Map(await Promise.all(names.map(async (f) => [f, (await readFile(path.join(out, f))).toString('base64')] as const)));
  };
  const plain = await buildWorld(base);
  const before = await contents();
  assert.equal(plain.manifest.osm, undefined);

  const wide = await buildWorld({ ...base, osm: true });
  assert.deepEqual(wide.run.failed, []);
  const day = ['2026-02-03'];
  assert.deepEqual(wide.manifest.osm, { ground: day, roadLines: day, roads: day, terrain: day, tunnels: day });
  assert.match(wide.manifest.attribution, /OpenStreetMap/);
  const changed = new Set([...(await contents())].filter(([f, x]) => before.get(f) !== x).map(([f]) => f.split('/')[0]));
  for (const layer of ['roads', 'ground']) assert.ok(changed.has(layer), layer);
  const report = readLaneReport(out)!;
  assert.deepEqual(report.widths.map((w) => [w.kind, w.width, w.tagged > 590, w.byLanes, Object.keys(w.layouts)]), [['4m Strasse', 5, true, 0, ['1+1']]]);
  assert.ok(report.matching[0]!.classes.some((c) => c.side === 'tlm' && c.kind === '4m Strasse' && c.foundLines === 1));
  assert.equal((await buildWorld({ ...base, osm: true })).run.built, 0);

  // the same lanes from a newer extract build nothing, but give the new day
  const latest = await cut({ width: '6.4', lanes: '2' }, '2026-03-04');
  const newer = await buildWorld({ ...base, osm: true, files: latest });
  assert.deepEqual([newer.run.built, newer.manifest.osm!.roads], [0, ['2026-03-04']]);

  // every layer with lanes names the file that they come from, also when only the roads are built
  const file = latest.additions.map(({ entry }) => ({ path: entry.path, sha256: entry.sha256, size: entry.size }));
  assert.equal(file.length, 1);
  assert.deepEqual(newer.manifest.osmFiles, { ground: file, roadLines: file, roads: file, terrain: file, tunnels: file });
  const alone: WorldBuildOptions = { ...base, files: latest, layers: ['roads'], out: path.join(fx.dataDir, 'roads-only') };
  const { manifest: roads } = await buildWorld({ ...alone, osm: true });
  assert.deepEqual([roads.osm, roads.osmFiles], [{ roads: ['2026-03-04'], roadLines: ['2026-03-04'], tunnels: ['2026-03-04'] }, { roads: file, roadLines: file, tunnels: file }]);
  // a build of the terrain alone makes the road tiles of the package again, with lanes: they name the file as well
  const mixed: WorldBuildOptions = { ...alone, out: path.join(fx.dataDir, 'terrain-later') };
  await buildWorld(mixed);
  const { manifest: later } = await buildWorld({ ...mixed, layers: ['terrain'], osm: true });
  assert.deepEqual([Object.keys(later.osm!).sort(), later.osmFiles], [['roadLines', 'roads', 'terrain', 'tunnels'], { terrain: file, roads: file, roadLines: file, tunnels: file }]);
  // the level crossings of the rail paths have the heights of these roads, also in a later build without --osm
  for (const osm of [true, false]) {
    const { manifest: rails } = await buildWorld({ ...alone, layers: ['rails'], osm });
    assert.deepEqual([rails.osm!.rails, rails.osmFiles!.rails], [['2026-03-04'], file]);
  }
  const { manifest: bare } = await buildWorld({ ...alone, out: path.join(fx.dataDir, 'roads-bare') });
  assert.deepEqual([bare.osm, bare.osmFiles, bare.attribution], [undefined, undefined, '© swisstopo']);

  const again = await buildWorld(base);
  assert.deepEqual(await contents(), before);
  assert.deepEqual([again.manifest.osm, again.manifest.osmFiles, again.manifest.attribution, again.manifest.raceBuild], [undefined, undefined, plain.manifest.attribution, plain.manifest.raceBuild]);
});

test('a cut made with an older swissTLM3D does not take the place of the newer one', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const file = path.join(fx.swisstopoDir, 'manifest.json');
  const block = parseBlockId('2592-1200');
  const area = blockRect(block);
  const edit = async (entries: (all: ManifestEntry[]) => ManifestEntry[]) => {
    const m = (await readManifest(fx.swisstopoDir))!;
    await writeFile(file, JSON.stringify({ ...m, entries: entries([...m.entries]) }));
  };
  // an extract without objects
  await writeFile(path.join(fx.swisstopoDir, 'x.osm.pbf'), '');
  await edit((all) => [...all, { dataset: 'osm-extract', collection: EXTRACT_COLLECTION, item: `osm_${block.id}`, itemDate: '2026-02-03T00:00:00Z', asset: 'x.osm.pbf', size: 0, sha256: 'x', path: 'x.osm.pbf', href: '' }]);
  const old = (await readSwisstopoFiles(fx.swisstopoDir, area)).roads[0]!;
  const lines: string[] = [];
  const cut = () => cutBlockAdditions({ swisstopoDir: fx.swisstopoDir, blocks: [block], roads: old, log: (l) => void lines.push(l) });
  assert.equal((await cut()).length, 1);
  // a new release arrives while a cut still runs with the one before, which stays listed
  await edit((all) => [...all, { ...old.entry, item: 'newer', itemDate: '2027', sha256: 'newer', path: 'newer.gpkg.zip' }]);
  assert.equal((await cut()).length, 0);
  assert.match(lines.at(-1)!, /not recorded/);
});

test('the football pitches of a block: in the cut and on the map, and no change for a race', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  // a lamp beside the road, and a pitch over the edge between two tiles
  const nodes = { 1: [-300, -5] as const, 2: [-100, -5] as const, 3: [-200, 3, LAMP] as const };
  const field = areaOf(100, [440, 300, 540, 364], { leisure: 'pitch', sport: 'soccer', surface: 'artificial_turf' });
  // a court that is mapped with its fence and one basket
  const court = areaOf(200, [-450, 300, -420, 316], { leisure: 'pitch', sport: 'basketball', surface: 'asphalt', hoops: '1', barrier: 'fence', height: '3' });
  const build = async (name: string, pitches: ReturnType<typeof areaOf>[]) => {
    const map = osm({ ...nodes, ...(Object.assign({}, ...pitches.map((p) => p.nodes)) as object) }, [street(20, [1, 2]), ...pitches.map((p) => p.way)]);
    const entry = (await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} }))[0]!;
    const out = path.join(fx.dataDir, name);
    const log: string[] = [];
    const { manifest } = await buildWorld({ files: await read(), origin: { e0: E, n0: N }, area, out, shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), osm: true, log: (line) => log.push(line) });
    const objects = (await Promise.all(manifest.objects!.tiles.map(async ([x, y]) => (JSON.parse(await readFile(path.join(out, `objects/${x}_${y}.json`), 'utf8')) as ObjectsFile).objects))).flat();
    return { file: path.join(fx.swisstopoDir, entry.path), manifest, objects, log };
  };
  const [without, with_] = [await build('without', []), await build('with', [field])];
  const fenced = await build('fenced', [court]);
  assert.deepEqual([readPitches(fenced.file, area).map((p) => p.hoops), readPitchFences(fenced.file, area).map((f) => [f.osm, f.height, f.line.length])], [[1], [['w200', 3, 5]]]);
  assert.deepEqual(fenced.objects.filter((o) => o.kind.startsWith('pitch')).map((o) => [o.kind, o.osm, o.hoops, o.height]), [['pitch', 'w200', 1, undefined], ['pitch-fence', 'w200', undefined, 3]]);
  assert.deepEqual(fenced.manifest.raceBuild, without.manifest.raceBuild);
  assert.deepEqual(readPitches(with_.file, area).map((p) => [p.osm, p.sports, p.surface, p.shape, p.ring.length]), [['w100', ['soccer'], 'artificial_turf', 'area', 5]]);
  assert.deepEqual(with_.objects.filter((o) => o.kind === 'pitch'), [{ kind: 'pitch', osm: 'w100', x: 490, z: -332, heading: 1.57, length: 95, width: 59, sports: ['soccer'], surface: 'artificial', guessed: ['length', 'width'] }]);
  assert.deepEqual(with_.objects.filter((o) => o.kind !== 'pitch'), without.objects);
  assert.ok(with_.log.some((l) => l.includes('1 football pitches')));
  assert.deepEqual(with_.manifest.raceBuild, without.manifest.raceBuild);
  assert.ok(without.manifest.raceBuild![0]!.groups.objects);
});

test('the airport of a block: in the cut and on the map; its paving counts for a race, and the tiles without it stay the same', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const nodes = { 1: [-300, -5] as const, 2: [-100, -5] as const, 3: [-200, 3, LAMP] as const, 4: [-400, 300] as const, 5: [400, 300] as const };
  const build = async (name: string, runways: { id: number; refs: number[]; tags: Tags }[]) => {
    const map = osm(nodes, [street(20, [1, 2]), ...runways]);
    const entry = (await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} }))[0]!;
    const out = path.join(fx.dataDir, name);
    const log: string[] = [];
    const { manifest } = await buildWorld({ files: await read(), origin: { e0: E, n0: N }, area, out, shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), osm: true, log: (line) => log.push(line) });
    const objects = (await Promise.all(manifest.objects!.tiles.map(async ([x, y]) => (JSON.parse(await readFile(path.join(out, `objects/${x}_${y}.json`), 'utf8')) as ObjectsFile).objects))).flat();
    return { file: path.join(fx.swisstopoDir, entry.path), manifest, objects, log };
  };
  const [without, with_] = [await build('without', []), await build('with', [{ id: 30, refs: [4, 5], tags: { aeroway: 'runway', ref: '09/27', surface: 'grass', width: '30' } }])];
  assert.deepEqual(readAirports(with_.file, area).map((a) => [a.kind, a.osm, a.names, a.width, a.detail]), [['runway', 'w30', '09/27', 30, 'grass']]);
  // in both tiles that it reaches into
  const runway = { kind: 'runway', osm: 'w30', x: 0, z: -300, heading: 1.5708, length: 800, width: 30, surface: 'grass', names: ['09', '27'], displaced: [0, 0], stopway: [0, 0] };
  assert.deepEqual(with_.objects.filter((o) => o.kind === 'runway'), [runway, runway]);
  assert.deepEqual(with_.objects.filter((o) => o.kind !== 'runway'), without.objects);
  assert.ok(with_.log.some((l) => l.includes('1 runways')));
  assert.deepEqual(with_.manifest.raceBuild, without.manifest.raceBuild, 'paint decides nothing in a race');
});

test('the guardrail of a block: in the cut and in the layer of the walls, without a survey; a block without one stays the same', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
  const nodes = { 1: [-300, -5] as const, 2: [-100, -5] as const, 3: [-200, 3, LAMP] as const, 4: [-280, -11] as const, 5: [-160, -11] as const };
  const build = async (name: string, barriers: { id: number; refs: number[]; tags: Tags }[]) => {
    const map = osm(nodes, [street(20, [1, 2]), ...barriers]);
    const entry = (await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} }))[0]!;
    const out = path.join(fx.dataDir, name);
    const log: string[] = [];
    const { manifest } = await buildWorld({ files: await read(), origin: { e0: E, n0: N }, area, out, shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), osm: true, layers: ['terrain', 'roads', 'walls', 'objects'], log: (line) => log.push(line) });
    return { file: path.join(fx.swisstopoDir, entry.path), out, manifest, log };
  };
  const [without, with_] = [await build('without', []), await build('with', [{ id: 30, refs: [4, 5], tags: { barrier: 'guard_rail' } }])];
  assert.deepEqual([without.manifest.walls, without.manifest.osm], [undefined, { objects: ['2026-02-03'] }]);
  assert.deepEqual(readBarriers(with_.file, area).map((b) => [b.kind, b.osm, b.height]), [['guardrail', 'w30', undefined]]);
  const { walls, osm: from, raceBuild } = with_.manifest;
  assert.deepEqual(from, { objects: ['2026-02-03'], walls: ['2026-02-03'] });
  assert.ok(Math.abs(walls!.tiles.reduce((s, x) => s + x[4]!, 0) - 120) < 4, JSON.stringify(walls!.tiles));
  const [x, y] = walls!.tiles[0]!;
  const extras = readGlbInfo(new Uint8Array(await readFile(path.join(with_.out, `walls/${x}_${y}.glb`)))).json.nodes.map((n) => n.extras).find((e) => e?.kind === 'walls') as unknown as WallExtras;
  assert.deepEqual([extras.walls, extras.pieces], ['barrier', [{ side: 0, kind: 'guardrail', osm: 'w30' }]]);
  assert.ok(with_.log.some((l) => /barriers: mapped guardrail 1[12]\d m/.test(l)), with_.log.join('\n'));
  // it stops a vehicle, so it counts for a race; the other layers are the same
  const { walls: id, ...others } = raceBuild![0]!.groups;
  assert.ok(id);
  assert.deepEqual(others, without.manifest.raceBuild![0]!.groups);
});

test('a terminal: its walls are marked, no mesh and no race changes, and a build that makes a lost cache again keeps the marks', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1000, minN: N - 1000, maxE: E + 1000, maxN: N + 1000 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, area);
  const nodes = { 1: [-300, -5] as const, 2: [-100, -5] as const, 3: [9, 9] as const, 4: [23, 9] as const, 5: [23, 21] as const, 6: [9, 21] as const };
  const out = path.join(fx.dataDir, 'terminal');
  const build = async (aeroway: string | undefined, dir: string, layers?: ['ground']) => {
    if (!layers) await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map: osm(nodes, [street(20, [1, 2]), ...(aeroway ? [{ id: 30, refs: [3, 4, 5, 6, 3], tags: { building: 'yes', aeroway } }] : [])]), date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} });
    return buildWorld({ files: await read(), origin: { e0: E, n0: N }, area, out: dir, shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z'), osm: true, ...(layers ? { layers } : {}) });
  };
  /** How many corners of walls have the mark of an airport. */
  const marked = async (tiles: number[][]): Promise<number> => {
    let n = 0;
    for (const [x, y] of tiles) {
      const glb = await readFile(path.join(out, `buildings/${x}_${y}.glb`));
      const length = glb.readUInt32LE(12);
      const json = JSON.parse(glb.subarray(20, 20 + length).toString());
      for (const { attributes } of json.meshes.flatMap((m: { primitives: { attributes: Record<string, number> }[] }) => m.primitives)) {
        if (attributes._FACADE_SHAPE === undefined) continue;
        const { count, bufferView, byteOffset = 0 } = json.accessors[attributes._FACADE_SHAPE];
        const from = 28 + length + (json.bufferViews[bufferView].byteOffset ?? 0) + byteOffset;
        for (let i = 0; i < count; i++) if (glb.readInt16LE(from + i * 8 + 6) < 0) n++;
      }
    }
    return n;
  };
  const without = await build(undefined, path.join(fx.dataDir, 'without'));
  const { manifest } = await build('terminal', out);
  const tiles = manifest.buildings!.tiles as unknown as number[][];
  const n = await marked(tiles);
  assert.ok(n >= 16, `${n} corners`);
  assert.deepEqual(manifest.raceBuild, without.manifest.raceBuild);
  await rm(path.join(out, '.cache', 'boxes'), { recursive: true });
  await rm(path.join(out, 'ground'), { recursive: true });
  const { run } = await build('terminal', out, ['ground']);
  assert.ok(run.perKind.buildings!.built > 0);
  assert.equal(await marked(tiles), n);
});
