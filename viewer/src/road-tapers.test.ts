/** A wheel at the edge where a road gets narrower, on a made-up viaduct at fictional coordinates: the built roads, driven in the viewer's network. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { roadCentrelines } from '../../tools/map/road-mesh.ts';
import { buildRoadNetwork, stationAt } from '../../tools/map/road-network.ts';
import type { RoadLine } from '../../tools/map/roads.ts';
import { flareAt } from '../../tools/map/tunnel-lanes.ts';
import type { RoadLinesFile } from '../../tools/map/types.ts';
import { RoadNetwork } from './roadnet.ts';

const [E, N] = [2600000, 1200000];
const area = { minE: E - 300, minN: N - 300, maxE: E + 600, maxN: N + 300 };
const VALLEY = 480;

const road = (width: number, from: number, to: number, over: Partial<RoadLine> = {}): RoadLine => ({ kind: '10m Strasse', surface: 'paved', width, carried: true, markings: 'edges', axisOffset: 0, points: [E + from, N, 500, E + to, N, 500], ...over });
/** A wide deck, a narrow deck, and a road on the ground whose lanes OpenStreetMap counts. */
const net = buildRoadNetwork([road(14, 0, 100), road(10, 100, 180), road(5, 180, 300, { carried: false, lanes: [1, 0], widthSource: 'lanes' })], area, { heightAt: (e) => (e < E + 179 ? VALLEY : 500) });
/** The centrelines in tiles that cut the taper of the deck and that of the ground. */
const files = [[-300, 80], [80, 185], [185, 600]].map(([from, to]) => roadCentrelines(net, { ...area, minE: E + from!, maxE: E + to! }, { e0: E, n0: N }).file);
const networkOf = (list: readonly RoadLinesFile[]): RoadNetwork => {
  const roads = new RoadNetwork();
  list.forEach((f, i) => roads.addTile(String(i), f));
  return roads;
};
const roads = networkOf(files);

/** Half the drawn width at E + x, without the shoulder. */
const edgeAt = (x: number): number => {
  const line = net.lines.find((l) => l.pts[0]![0] - E <= x && x <= l.pts.at(-1)![0] - E)!;
  return line.hw + flareAt(line, x - (stationAt(line, 0).c[0] - E));
};

describe('where a road gets narrower', () => {
  for (const [name, from, to] of [['the wide deck', 1, 100], ['the narrow deck', 100, 180], ['the road on the ground', 180, 299]] as const)
    it(`a wheel 1 m inside the drawn edge of ${name} stays on the road, also 2 m past its end`, () => {
      for (const side of [1, -1])
        for (let x = from; x <= to + 2 && x < 299; x += 0.25) {
          const y = roads.groundAt(x, side * (edgeAt(Math.min(x, to - 0.01)) - 1), 500, x < 179 ? VALLEY : 499)!;
          assert.ok(Math.abs(y - 500) < 0.05, `at ${x} on side ${side}: ${y}`);
        }
    });

  it('it is off the road beside the drawn edge and its shoulder', () => {
    for (const x of [20, 70, 95, 99.9, 150]) {
      const ext = edgeAt(x) + 0.45;
      assert.equal(roads.groundAt(x, ext - 0.05, 500, VALLEY), 500);
      assert.equal(roads.groundAt(x, ext + 0.05, 500, VALLEY), VALLEY);
      assert.equal(roads.surfaceAt(x, edgeAt(x) - 0.05), 'paved');
      assert.equal(roads.surfaceAt(x, edgeAt(x) + 0.05), 'off');
    }
  });

  it('the guardrails run along the edge, without a gap and without a step', () => {
    const rails = files.flatMap((_, i) => roads.bridgeTile(String(i))?.rails ?? []);
    for (const side of [1, -1]) {
      const own = rails.filter((r) => r.a.z * side > 0).map((r) => (r.a.x < r.b.x ? [r.a, r.b] : [r.b, r.a])).sort((p, q) => p[0]!.x - q[0]!.x);
      assert.ok(own[0]![0]!.x < 0.5 && own.at(-1)![1]!.x > 179.5);
      own.forEach(([a, b], i) => {
        for (const p of [a!, b!]) assert.ok(Math.abs(Math.abs(p.z) - edgeAt(p.x) - 0.45) < 0.02, `the rail at ${p.x}: ${p.z}`);
        assert.ok(Math.abs(b!.z - a!.z) <= 0.08 * (b!.x - a!.x) + 0.02, `a step at ${a!.x}`);
        if (i) assert.ok(Math.hypot(a!.x - own[i - 1]![1]!.x, a!.z - own[i - 1]![1]!.z) < 0.02, `a gap at ${a!.x}`);
      });
    }
    const push = roads.railPush(99, 500, edgeAt(99) + 0.2, 0.5);
    assert.ok(push && push.z < 0, 'it stops a vehicle there');
  });

  it('a file from before has one width along each line', () => {
    const old = networkOf(files.map((f) => ({ ...f, lines: f.lines.map(({ taper: _taper, ...l }) => l) })));
    assert.ok(files.some((f) => f.lines.some((l) => l.taper)));
    for (const x of [70, 95, 99.9]) {
      assert.equal(old.groundAt(x, 7.4, 500, VALLEY), 500);
      assert.equal(old.groundAt(x, 7.5, 500, VALLEY), VALLEY);
    }
    assert.equal(old.groundAt(100.1, 6, 500, VALLEY), VALLEY);
  });

  it('a tile goes out as it came in, with the cells of its widest place', () => {
    const one = networkOf(files);
    for (const id of one.tileIds) one.removeTile(id);
    assert.equal(one.segmentCount, 0);
    assert.equal(one.groundAt(50, 0, 500, VALLEY), VALLEY);
  });
});

describe('a motorway exit on a viaduct, with its slip lane and gore', () => {
  const deck = (kind: string, width: number, points: readonly (readonly [number, number])[], over: Partial<RoadLine>): RoadLine => ({ kind, surface: 'paved', width, carried: true, markings: 'edges', axisOffset: 0, points: points.flatMap(([x, y]) => [E + x, N + y, 500]), ...over });
  const main = { markings: 'motorway', axisOffset: 5, lanes: [2, 0] } as const;
  const wide = { minE: E - 800, minN: N - 300, maxE: E + 600, maxN: N + 300 };
  const lines = [
    deck('Autobahn', 11, [[-800, 0], [0, 0]], main),
    deck('Autobahn', 11, [[0, 0], [600, 0]], main),
    deck('Verbindung', 5, [[0, 0], [0, -11]], { connector: true, markings: 'none', carried: false }),
    deck('Ausfahrt', 6, [[0, -11], [150, -18], [400, -60]], { leftEdge: true }),
  ];
  const junction = buildRoadNetwork(lines, wide, { heightAt: () => VALLEY });
  const tiles = [[-800, -60], [-60, 600]].map(([from, to]) => roadCentrelines(junction, { ...wide, minE: E + from!, maxE: E + to! }, { e0: E, n0: N }).file);
  const drive = networkOf(tiles);
  const gore = junction.nodes.filter((n) => n.kind === 'gore').map((n) => [n.p[0] - E, N - n.p[1]] as const);

  it('a wheel stays on the road all the way from the lanes over the slip lane and the gore to the ramp', () => {
    assert.ok(gore.length > 3);
    const first = Math.min(...gore.map(([x]) => x));
    for (let x = first - 90; x < -1; x += 1) {
      // to the middle of the slip lane, and beside the gore of the ramp
      const to = Math.max(9.4, ...gore.filter(([g]) => Math.abs(g - x) < 5).map(([, z]) => z + 2));
      for (let z = 0; z <= to; z += 0.25) {
        const y = drive.groundAt(x, z, 500, VALLEY)!;
        assert.ok(Math.abs(y - 500) < 0.05, `at ${x}, ${z}: ${y}`);
      }
    }
  });

  it('no guardrail stands between the motorway and its ramp', () => {
    tiles.forEach((_, i) => drive.bridgeTile(String(i)));
    for (const [x, z] of gore) assert.equal(drive.railPush(x, 500, z, 0.5), undefined, `at ${x}, ${z}`);
  });
});
