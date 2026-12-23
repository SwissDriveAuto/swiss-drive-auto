import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROAD_LINES_FORMAT, type RoadCentreline, type RoadLinesFile } from '../../tools/map/types.ts';
import { ROAD_WIDTHS } from '../../tools/map/roads.ts';
import { CLASS_OF, NAV_FLAG, type NavClass } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import { CARRIAGEWAY_WIDTHS, DrawnRoute, roadUnder, usualWay, wayInFiles, wayInNetwork, type Way } from './road-middle.ts';
import { RoadNetwork } from './roadnet.ts';
import { findRoute, NavGraph } from './route.ts';

const { car, oneway, roundabout } = NAV_FLAG;
type P = [x: number, z: number];
/** Lines through world points (x east, z south); the graph builder takes east, north, height. */
const line = (cls: NavClass, pts: P[], flags: number = car | oneway): GraphLine => ({ cls, flags, points: pts.flatMap(([x, z]) => [x, -z, 500]) });
const graph = (...lines: GraphLine[]) => new NavGraph(buildGraph(lines, { e0: 0, n0: 0 }));
const drawn = (kind: string, width: number, pts: P[], over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind, width, surface: 'paved', carried: false, points: pts.flatMap(([x, z]) => [x, 500, z]), ...over });
const file = (...lines: RoadCentreline[]): RoadLinesFile => ({ format: ROAD_LINES_FORMAT, version: 1, lines });
const near = (a: readonly number[] | undefined, b: readonly number[], what?: string) => assert.ok(a && b.every((v, i) => Math.abs(v - a[i]!) < 0.05), `${what ?? ''}: ${a} is not ${b}`);

/** Two carriageways of a class, their lines 2 m apart, 400 m long: edge 0 goes east, edge 1 west. */
const pair = (cls: NavClass, flags?: number) => graph(line(cls, [[0, 1], [400, 1]], flags), line(cls, [[400, -1], [0, -1]], flags));
const at = (edge: number) => ({ edge, along: 200 });

describe('the way to the middle of the drawn road', () => {
  // to the right of a road that goes east is south, +z
  const cases: [string, NavClass, string, number, number][] = [
    ['a motorway', 'motorway', 'Autobahn', 11, 5],
    ['a wider motorway', 'motorway', 'Autobahn', 14.5, 6.75],
    ['a ramp', 'ramp', 'Ausfahrt', 6, 3],
    ['a divided street', 'road6', '6m Strasse', 7, 3.5],
    ['a ramp of an older map, or of OpenStreetMap, on its line', 'ramp', 'Einfahrt', 6, 0],
    ['such a divided street', 'road6', '6m Strasse', 7, 0],
  ];
  for (const [what, cls, kind, width, right] of cases)
    it(what, () => {
      const g = pair(cls);
      const files = [file(drawn(kind, width, [[0, 1 + right], [400, 1 + right]]), drawn(kind, width, [[400, -1 - right], [0, -1 - right]]))];
      for (const [i, way] of [[0, right], [0, -right]].entries()) {
        near(wayInFiles(g, at(i), files), way, 'by the file');
        near(wayInNetwork(g, at(i), RoadNetwork.fromFile(files[0]!)), way, 'by the loaded roads');
      }
    });
  it('knows none for a road that is not in the files, and takes the usual one', () => {
    const g = pair('motorway');
    assert.equal(wayInFiles(g, at(0), [file(drawn('6m Strasse', 7, [[0, 6], [400, 6]]))]), undefined);
    near(usualWay(g, at(0)), [0, 5]);
    near(usualWay(g, at(1)), [0, -5]);
    near(usualWay(pair('road6'), at(0)), [0, 3.5]);
    near(usualWay(pair('road6', car), at(0)), [0, 0], 'both directions on one road');
    near(usualWay(pair('road6', car | oneway | roundabout), at(0)), [0, 0], 'a roundabout');
  });
  it('uses the widths of the map build', () => {
    for (const [kind, cls] of Object.entries(CLASS_OF)) if (CARRIAGEWAY_WIDTHS[cls]) assert.equal(CARRIAGEWAY_WIDTHS[cls], ROAD_WIDTHS[kind], kind);
  });
});

it('finds the road under a thing in the middle of a carriageway, also where another road crosses it', () => {
  // a street crosses over the carriageway to the east, right through its middle
  const g = graph(line('motorway', [[0, 1], [400, 1]]), line('motorway', [[400, -1], [0, -1]]), line('road6', [[202, -50], [202, 50]], car));
  assert.equal(g.nearest(200, 6, 'car')!.edge, 2, 'the line of the street is the nearest one');
  assert.equal(roadUnder(g, 200, 6)!.edge, 0);
  assert.equal(roadUnder(g, 200, 1)!.edge, 0, 'on the line, where older races have it');
  assert.equal(roadUnder(g, 200, -6)!.edge, 1);
  assert.equal(roadUnder(g, 200, 0, Math.PI / 2)!.edge, 1, 'heading west');
  assert.equal(roadUnder(g, 202, 30)!.edge, 2);
  assert.equal(roadUnder(g, 200, 200)!.edge, 2, 'farther away the nearest road');
});

describe('a route in the middle of the drawn roads', () => {
  /** East on a divided street, right into a side street. */
  const g = graph(line('road6', [[0, 0], [200, 0]]), line('road6', [[200, 0], [400, 0]]), line('road4', [[200, 0], [200, 200]], car));
  const route = findRoute(g, g.nearest(20, 0, 'car')!, g.nearest(200, 150, 'car')!, 'car')!;
  // the side street starts where it meets the middle of the carriageway
  const roads = file(drawn('6m Strasse', 7, [[0, 3.5], [200, 3.5]]), drawn('6m Strasse', 7, [[200, 3.5], [400, 3.5]]), drawn('4m Strasse', 5, [[200, 3.5], [200, 200]]));
  it('runs in the carriageway, turns off without a detour to the line, and stays on a road with both directions', () => {
    const r = new DrawnRoute(g, route, RoadNetwork.fromFile(roads));
    near(r.point(0), [20, 3.5, 500]);
    near(r.point(101.3), [121.3, 3.5]);
    near(r.point(route.length), [200, 150]);
    const pts = r.line(0, route.length);
    near(pts[0], [20, 3.5]);
    near(pts.at(-1), [200, 150]);
    for (const [x, z] of pts) assert.ok(z > 3 && x < 200.1 && (x > 195 || z < 4), `${x}, ${z}`);
    for (let i = 1; i < pts.length; i++) assert.ok(Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]) < 6.5);
    assert.ok(r.line(250, 300).length < 16, 'only the asked part');
  });
  it('takes the usual middle where no road is loaded, and the drawn one once it is', () => {
    const net = new RoadNetwork();
    const r = new DrawnRoute(g, route, net);
    near(r.point(100), [120, 3.5], 'usual');
    const before = r.version;
    // a map in which this street is drawn on its line
    net.addTile('a', file(drawn('6m Strasse', 7, [[0, 0], [200, 0]])));
    assert.notEqual(r.version, before);
    near(r.point(100), [120, 0], 'drawn');
  });
  it('bridges a gap without a drawn road', () => {
    const gap = file(drawn('6m Strasse', 7, [[0, 3.5], [100, 3.5]]), drawn('6m Strasse', 7, [[110, 3.5], [200, 3.5]]));
    near(new DrawnRoute(g, route, RoadNetwork.fromFile(gap)).point(85), [105, 3.5]);
  });
  it('looks for each place once', () => {
    const net = RoadNetwork.fromFile(roads);
    let looks = 0;
    const each = net.forEachNear.bind(net);
    net.forEachNear = (...args) => (looks++, each(...args));
    const r = new DrawnRoute(g, route, net);
    r.line(0, 100);
    const first = looks;
    r.line(0, 100);
    assert.equal(looks, first);
    r.line(10, 110);
    assert.ok(looks - first <= 3, `${looks - first} more for 10 m`);
  });
  it('keeps the corners of a road that is drawn on its line', () => {
    const bend = graph(line('road4', [[0, 0], [50, 0], [50, 50]], car));
    const way: Way[] = new DrawnRoute(bend, findRoute(bend, bend.nearest(1, 0, 'car')!, bend.nearest(50, 49, 'car')!, 'car')!, undefined).line(0, 98).map(([x, z]) => [x, z]);
    assert.ok(way.some(([x, z]) => x === 50 && z === 0));
  });
});
