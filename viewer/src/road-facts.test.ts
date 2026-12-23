import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROAD_LINES_FORMAT, type RoadCentreline, type RoadLinesFile } from '../../tools/map/types.ts';
import { CLASS_OF, NAV_CLASSES, NAV_FLAG, type NavClass } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import { roadsOf } from '../../tools/map/roads.ts';
import { geometryBlob } from '../../tools/osm-import/package.ts';
import { className, lineAt, roadFacts, roadSourceOf } from './road-facts.ts';
import { NavGraph } from './route.ts';

const { car, oneway, tunnel, bridge, foot, roundabout } = NAV_FLAG;
/** A road along x (z = 0 unless given), from x to x2. */
const road = (cls: NavClass, over: Partial<GraphLine> = {}, z = 0, x = 0, x2 = 100): GraphLine => ({ points: [x, -z, 500, x2, -z, 500], cls, flags: car | foot, ...over });
const graph = (...lines: GraphLine[]) => new NavGraph(buildGraph(lines, { e0: 0, n0: 0 }));
const drawn = (kind: string, over: Partial<RoadCentreline> = {}, z = 0, x = 0, x2 = 100, y = 500): RoadCentreline => ({ kind, surface: 'paved', width: 7, carried: false, points: [x, y, z, x2, y, z], ...over });
const file = (lines: RoadCentreline[], source?: 'swisstopo'): RoadLinesFile => ({ format: ROAD_LINES_FORMAT, version: 1, ...(source ? { source } : {}), lines });
const at = { edge: 0, along: 50 };
const said = (g: NavGraph, ...lines: RoadCentreline[]) => Object.fromEntries(roadFacts(g, 0, lineAt(g, at, [file(lines)])).map((f) => [f.id, f.value]));

describe('the facts of a road', () => {
  it('names the type of every class, and finds the line of each', () => {
    const names = NAV_CLASSES.map((cls) => className(cls));
    assert.deepEqual(names, ['Motorway', 'Expressway', 'Slip road', 'Main road', 'Main road', 'Road', 'Street', 'Connecting road', 'Narrow road', 'Access road', 'Square', 'Track', 'Footpath', 'Trail']);
    for (const [kind, cls] of Object.entries(CLASS_OF)) {
      const g = graph(road(cls));
      assert.deepEqual(said(g, drawn(kind, { width: 3.25, surface: 'track' })), { type: className(cls), width: '3.3 m (usual for its class)', surface: 'Unpaved' }, kind);
    }
    assert.equal(said(graph(road('road6')), drawn('Zufahrt', { width: 5 })).width, '5 m (usual for its class)', 'the access road of a motorway');
  });
  it('says at once what the graph knows, and leaves out what nothing says', () => {
    const g = graph(road('road4', { name: 'Sample Street', flags: car | foot | oneway | bridge }), road('road4', { flags: car | tunnel }, 20), road('road4', { flags: car | oneway | roundabout }, 40), road('road4', {}, 60));
    const facts = (e: number) => roadFacts(g, e).map((f) => [f.label, f.value]);
    assert.deepEqual(facts(0), [['Type', 'Street'], ['Structure', 'Bridge'], ['Traffic', 'One-way']]);
    assert.deepEqual(facts(1), [['Type', 'Street'], ['Structure', 'Tunnel']]);
    assert.deepEqual(facts(2), [['Type', 'Street'], ['Traffic', 'Roundabout, one-way']]);
    assert.deepEqual(facts(3), [['Type', 'Street']]);
  });
  it('says where the width comes from, only when the map does', () => {
    const g = graph(road('road6'));
    const width = (over: Partial<RoadCentreline>) => said(g, drawn('6m Strasse', over)).width;
    assert.equal(width({ width: 6.4, classWidth: 7, widthSource: 'survey' }), '6.4 m (cadastral survey)');
    assert.equal(width({ width: 9.5, classWidth: 7, widthSource: 'osm' }), '9.5 m (OpenStreetMap)');
    assert.equal(width({ width: 6.4, classWidth: 7 }), '6.4 m', 'an older build');
  });
  it('counts the painted lanes, in both directions', () => {
    const g = graph(road('road6'));
    const lanes = (l: [number, number]) => said(g, drawn('6m Strasse', { lanes: l })).lanes;
    assert.deepEqual([lanes([3, 0]), lanes([0, 2]), lanes([1, 0]), lanes([2, 1])], ['3', '2', '1', '3 (2 + 1)']);
    assert.equal(said(g, drawn('6m Strasse')).lanes, undefined);
  });
  it('names the source of the road, its file or the whole world, and none when that is not known', () => {
    const g = graph(road('road6'));
    const source = (line: Partial<RoadCentreline>, of?: 'swisstopo', world?: 'swisstopo' | 'osm') => roadFacts(g, 0, lineAt(g, at, [file([drawn('6m Strasse', line)], of)]), world).find((f) => f.id === 'source')?.value;
    assert.equal(source({ source: 'osm' }, 'swisstopo', 'swisstopo'), 'OpenStreetMap');
    assert.equal(source({}, 'swisstopo'), 'swisstopo (swissTLM3D)');
    assert.equal(source({}, undefined, 'osm'), 'OpenStreetMap');
    assert.equal(source({}), undefined);
    const of = (...datasets: string[]) => datasets.map((dataset) => ({ dataset, collection: dataset.startsWith('OpenStreetMap') ? 'open-data' : 'x', dates: [], tiles: 1 }));
    assert.equal(roadSourceOf({ sources: of('swissALTI3D', 'swissTLM3D') }), 'swisstopo');
    assert.equal(roadSourceOf({ sources: of('swissTLM3D'), osm: { roads: ['2026-01-01'] } }), 'swisstopo', 'its lanes only');
    assert.equal(roadSourceOf({ sources: of('OpenStreetMap buildings') }), 'osm');
    assert.equal(roadSourceOf({ sources: of('swissTLM3D', 'OpenStreetMap buildings') }), undefined, 'a block across the border');
    assert.equal(roadSourceOf({ sources: of('swissTLM3D'), osm: { map: ['2026-01-01'] } }), undefined, 'single newer roads');
    assert.equal(roadSourceOf({ sources: of('swissALTI3D') }), undefined);
  });
  it('the build knows its roads of OpenStreetMap by their id', () => {
    const osm = (uuid: string) => roadsOf([{ uuid, objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', geom: geometryBlob({ values: {}, line: [0, 0, 500, 10, 0, 500] })!.blob }], {}).lines[0]!.osm;
    assert.deepEqual([osm('w12-0'), osm('osm12-0'), osm('{a}')], [true, true, undefined]);
  });
});

describe('the line of a road', () => {
  const width = (g: NavGraph, lines: RoadCentreline[], where = at) => lineAt(g, where, [file(lines)])?.line.width;
  it('takes the road under the point: its class, its height, not the one that crosses or goes on', () => {
    const g = graph(road('road6'));
    const cross: RoadCentreline = { ...drawn('6m Strasse', { width: 9 }), points: [50, 500, -50, 50, 500, 50] };
    assert.equal(width(g, [cross, drawn('4m Strasse', { width: 5 }), drawn('6m Strasse', { width: 8 }, 0, 0, 100, 510), drawn('6m Strasse', {}, 0.8)]), 7);
    assert.equal(width(g, [drawn('6m Strasse', {}, 3)]), undefined, 'a road beside it');
    // clicked at the end, where the next road begins
    assert.equal(width(g, [drawn('6m Strasse', { width: 9 }, 0, 100, 200), drawn('6m Strasse')], { edge: 0, along: 100 }), 7);
    assert.equal(lineAt(g, at, [file([]), file([drawn('6m Strasse')])])?.line.width, 7, 'in the file of the next tile');
  });
  it('says nothing when two lines there say other things', () => {
    const g = graph(road('road6'));
    assert.equal(width(g, [drawn('6m Strasse'), drawn('6m Strasse', { width: 9 }, 0.1)]), undefined);
    assert.equal(width(g, [drawn('6m Strasse'), drawn('6m Strasse', {}, 0.1)]), 7);
  });
  it('finds a carriageway to the right of its graph line, and never the opposite one', () => {
    const g = graph(road('motorway', { flags: car | oneway }), { ...road('motorway', { flags: car | oneway }), points: [100, 2, 500, 0, 2, 500] });
    // east is +x and south is +z, so to the right of a road that goes east is +z
    const [east, west] = [drawn('Autobahn', { width: 11 }, 5), { ...drawn('Autobahn', { width: 14.5 }), points: [100, 500, -8.75, 0, 500, -8.75] }];
    assert.equal(width(g, [east, west]), 11);
    assert.equal(width(g, [east, west], { edge: 1, along: 50 }), 14.5);
    assert.equal(width(g, [west]), undefined);
    assert.equal(width(g, [drawn('Autobahn', { width: 11 }, 2)]), 11, 'on its way back to the line');
  });
  it('finds a divided street and a ramp beside their graph line, on it in an older package, and never the opposite one', () => {
    for (const [cls, kind] of [['road6', '6m Strasse'], ['ramp', 'Ausfahrt']] as const) {
      const g = graph(road(cls, { flags: car | oneway }), { ...road(cls, { flags: car | oneway }), points: [100, 1, 500, 0, 1, 500] });
      const back = (z: number): RoadCentreline => ({ ...drawn(kind, { width: 6 }), points: [100, 500, z, 0, 500, z] });
      for (const [east, west] of [[drawn(kind, {}, 3.5), back(-4)], [drawn(kind), back(-1)]] as const) {
        assert.equal(width(g, [east, west]), 7);
        assert.equal(width(g, [east, west], { edge: 1, along: 50 }), 6);
        assert.equal(width(g, [west]), undefined);
      }
    }
    // a road with two ways, and a roundabout, are on their lines
    for (const flags of [car, car | oneway | roundabout]) assert.equal(width(graph(road('road6', { flags })), [drawn('6m Strasse', {}, 3.5)]), undefined);
  });
});
