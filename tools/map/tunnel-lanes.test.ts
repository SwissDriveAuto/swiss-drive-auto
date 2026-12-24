/** The lanes of the road tunnels: their width, the walls between two bores and the taper in front of the mouths, on made-up geometry at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import type { Grid } from './raster.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, fitTerrainToRoads, profileAt, tubeOf } from './road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';
import { fixtureRoad, tunnelHill, tunnelLines } from './tunnel-fixture.ts';
import { BORE_WALKWAY, flareAt, flareStations, layTunnelLanes, TAPER, TWO_LANES, type Flare } from './tunnel-lanes.ts';
import { tunnelPortals } from './tunnel-portals.ts';
import { mergeMouths, mouthGroups } from './tunnels.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area: Rect = { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 };
const square: Rect = { minE: E - 250, minN: N - 250, maxE: E + 250, maxN: N + 250 };

const laid = (over: Partial<RoadLine>): RoadLine => {
  const l = fixtureRoad([[-100, 0], [100, 0]], { tunnel: true, ...over });
  layTunnelLanes([l]);
  return l;
};
const classed = (a: Partial<RoadAttributes>, width?: number): RoadLine => {
  const c = classifyRoad({ uuid: 'x', objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Tunnel', ...a }, { tunnels: true, ...(width ? { widths: new Map([['x', { width, source: 'measured' as const }]]) as never } : {}) });
  assert.ok(typeof c === 'object');
  const l = { ...c, points: fixtureRoad([[-100, 0], [100, 0]]).points };
  layTunnelLanes([l]);
  return l;
};

describe('the lanes of a road tunnel', () => {
  it('gives a two-way tunnel road for cars two lanes and a centre line, with the rank of its class', () => {
    const l = classed({});
    assert.deepEqual([l.width, l.classWidth, l.markings], [TWO_LANES, 5, 'centre-dashed']);
  });

  it('keeps one lane: narrower classes, tracks, paths and one-way roads', () => {
    for (const a of [{ objektart: '3m Strasse' }, { objektart: '2m Weg' }, { belagsart: 'Natur' }, { richtungsgetrennt: 'Wahr' }]) {
      const l = classed(a);
      assert.ok(l.width < TWO_LANES && l.classWidth === undefined && l.markings === 'none', JSON.stringify(a));
    }
  });

  it('takes a wider measured width, and one lane where the survey measured one', () => {
    assert.equal(classed({}, 6.4).width, 6.4);
    assert.equal(classed({}, 3.6).width, 3.6);
    const narrow = classed({}, 4.6);
    assert.deepEqual([narrow.width, narrow.widthSource], [TWO_LANES, undefined], 'the open road beside it is narrow, the tunnel is not');
  });

  it('leaves open roads, wider ones, underpasses and an import as they are', () => {
    assert.equal(laid({ tunnel: false }).width, 5);
    assert.equal(laid({ covered: 'underpass' }).width, 5);
    assert.equal(laid({ covered: 'gallery' }).width, TWO_LANES);
    assert.equal(laid({ open: true }).width, 5);
    const six = classed({ objektart: '6m Strasse' });
    assert.deepEqual([six.width, six.markings], [7, 'centre-dashed-edges']);
  });
});

describe('the two bores of a motorway', () => {
  const carriageways = (apart: number): RoadLine[] =>
    [0, apart].flatMap((n) => {
      const way = (l: RoadLine): RoadLine => ({ ...l, kind: 'Autobahn', width: 11, markings: 'motorway', axisOffset: 5 });
      const lines = tunnelLines().map((l) => way({ ...l, points: l.points.map((v, i) => (i % 3 === 1 ? v + n : v)) }));
      layTunnelLanes(lines);
      // (already where they are drawn)
      return lines.map((l) => ({ ...l, axisOffset: 0 }));
    });

  it('stay two, with rock between them, where the carriageways lie side by side', () => {
    const net = buildRoadNetwork(carriageways(11.7), area, { heightAt: tunnelHill });
    const [a, b] = net.lines.filter((l) => l.tunnel);
    assert.equal(a!.walkway, -0.15, 'nearer to the road, as the other bore is close');
    assert.ok(tubeOf(a!).halfWidth + tubeOf(b!).halfWidth < 11.7);
    assert.ok(tubeOf(a!).halfWidth > a!.hw, 'the whole road stays inside');
    const { portals } = tunnelPortals(net, { heightAt: tunnelHill, origin });
    assert.equal(portals.length, 4);
    assert.equal(portals[0]!.walkway, -0.15);
    assert.equal(mouthGroups(portals).length, 4);
    assert.equal(mergeMouths(portals).length, 4);
    assert.equal(roadCentrelines(net, square, origin).file.lines.filter((l) => l.tunnel?.walkway === -0.15).length, 2);
  });

  it('keep their walls at the verge where there is room for the rock', () => {
    const net = buildRoadNetwork(carriageways(12), area, { heightAt: tunnelHill });
    assert.deepEqual(net.lines.filter((l) => l.tunnel).map((l) => l.walkway), [BORE_WALKWAY, BORE_WALKWAY]);
    assert.equal(mergeMouths(tunnelPortals(net, { heightAt: tunnelHill, origin }).portals).length, 4);
  });

  it('are as wide as the widest road that leads in, over the whole length', () => {
    const [before, tunnel, after] = carriageways(100);
    const mid = { ...tunnel!, width: 9 };
    // a wide road, a narrow bore of two lines, a narrow road
    const net = buildRoadNetwork([before!, { ...mid, points: mid.points.slice(0, 6) }, { ...mid, points: mid.points.slice(3) }, { ...after!, width: 9 }], area, { heightAt: tunnelHill });
    const wide = net.lines.find((l) => !l.tunnel && l.width === 11)!;
    const bores = net.lines.filter((l) => l.tunnel);
    assert.equal(bores.length, 2);
    for (const l of bores) assert.ok(Math.abs(tubeOf(l).halfWidth - wide.ext) < 0.01, `${tubeOf(l).halfWidth}`);
  });

  it('have one width on both sides of a block edge as long as both networks reach the road that decides it', () => {
    const [before, tunnel, after] = carriageways(100);
    const lines = [before!, { ...tunnel!, width: 9 }, { ...after!, width: 9 }];
    const half = (from: number, to: number) => {
      const net = buildRoadNetwork(lines, { ...area, minE: E + from, maxE: E + to }, { heightAt: tunnelHill });
      return tubeOf(net.lines.find((l) => l.tunnel)!).halfWidth;
    };
    const whole = half(-300, 300);
    assert.ok(Math.abs(whole - 5.95) < 0.01);
    assert.equal(half(-300, 50), whole, 'the block with the mouth');
    assert.equal(half(-150, 300), whole, 'the next one, with the mouth in its margin');
    // the limit: a network that ends inside the bore knows only its own road
    assert.ok(Math.abs(half(-50, 300) - 4.95) < 0.01);
  });

  it('have the lanes of the road in front of them where nobody counted theirs', () => {
    const way = (points: number[][], over: Partial<RoadLine>) => fixtureRoad(points, { kind: 'Autostrasse', width: 9, axisOffset: 4, markings: 'lanes-edges', ...over });
    const bore = { tunnel: true, oneWay: true };
    const lines = [way([[0, 0], [100, 0]], bore), way([[100, 0], [200, 0]], bore), way([[200, 0], [300, 0]], { lanes: [1, 0], markings: 'edges' }), way([[0, 0], [100, -40]], bore), way([[100, -40], [200, -40]], { width: 11, lanes: [3, 0] })];
    layTunnelLanes(lines);
    assert.deepEqual(lines.map((l) => l.lanes), [[1, 0], [1, 0], [1, 0], undefined, [3, 0]]);
    assert.deepEqual(lines.slice(0, 2).map((l) => l.markings), ['edges', 'edges']);
  });

  it('keep their walls at the verge behind the place where a tunnel for both directions splits into them', () => {
    const tunnel = (points: number[][], over: Partial<RoadLine>) => fixtureRoad(points.map(([e, n]) => [e!, n!, 500]), { kind: 'Autostrasse', width: 9, tunnel: true, ...over });
    const lines = [tunnel([[-100, 0], [0, 0]], {}), tunnel([[0, 0], [40, 5], [100, 5]], { axisOffset: 4, oneWay: true }), tunnel([[0, 0], [40, -5], [100, -5]], { axisOffset: 4, oneWay: true })];
    layTunnelLanes(lines);
    const net = buildRoadNetwork(lines, area, { heightAt: tunnelHill });
    const bores = net.lines.filter((l) => l.tunnel && l.walkway !== undefined);
    assert.equal(bores.length, 2);
    for (const l of bores) assert.equal(l.walkway, BORE_WALKWAY);
  });

  it('are one hall where the drawn roads overlap', () => {
    const net = buildRoadNetwork(carriageways(9), area, { heightAt: tunnelHill });
    assert.equal(mergeMouths(tunnelPortals(net, { heightAt: tunnelHill, origin }).portals).length, 2);
  });
});

describe('a short open link inside a tunnel with two lanes', () => {
  it('has the two lanes too', () => {
    const [before, , after] = tunnelLines();
    const all = [before!, fixtureRoad([[-100, 0, 500], [-1, 0, 502]], { tunnel: true }), fixtureRoad([[-1, 0, 502], [1, 0, 502]]), fixtureRoad([[1, 0, 502], [100, 0, 500]], { tunnel: true }), after!];
    layTunnelLanes(all);
    const inside = buildRoadNetwork(all, area, { heightAt: tunnelHill }).lines.filter((l) => l.tunnel);
    assert.equal(inside.length, 3);
    for (const l of inside) assert.deepEqual([l.width, l.hw, l.classWidth, l.markings], [TWO_LANES, TWO_LANES / 2, 5, 'centre-dashed']);
  });
});

describe('the road in front of a wider tunnel', () => {
  const lines = () => {
    const l = tunnelLines();
    layTunnelLanes(l);
    return l;
  };
  const build = (l = lines()) => buildRoadNetwork(l, area, { heightAt: tunnelHill });

  it('widens over the last metres to the width of the tunnel, without a step', () => {
    const net = build();
    const tunnel = net.lines.find((l) => l.tunnel)!;
    const before = net.lines.find((l) => !l.tunnel && l.pts[0]![0] < E)!;
    assert.equal(before.width, 5);
    assert.equal(before.hw + flareAt(before, before.length), tunnel.hw);
    assert.equal(flareAt(before, before.length - TAPER), 0);
    assert.equal(flareAt(before, 0), 0);
    // the drawn edges: at each place across the road one half width, that never jumps
    const { mesh } = roadMesh(net, square, origin);
    const edge = new Map<number, number>();
    for (let i = 0; i < mesh.positions.length / 3; i++) if (mesh.positions[i * 3]! > -140 && mesh.positions[i * 3]! < -60) edge.set(Math.round(mesh.positions[i * 3]! * 100) / 100, Math.max(edge.get(Math.round(mesh.positions[i * 3]! * 100) / 100) ?? 0, Math.abs(mesh.positions[i * 3 + 2]!)));
    assert.ok(Math.abs(edge.get(-115)! - before.ext) < 1e-6);
    assert.ok(Math.abs(edge.get(-100)! - tunnel.ext) < 1e-6);
    for (let i = 0; i < mesh.positions.length / 3; i++) if (Math.abs(mesh.positions[i * 3]! + 100) < 0.001 && mesh.uvs2[i * 2 + 1]! < 100) assert.ok(Math.abs(Math.abs(mesh.positions[i * 3 + 2]!) - tunnel.ext) < 1e-6);
  });

  it('keeps the ground under the wider part', () => {
    const net = build();
    const before = net.lines.find((l) => !l.tunnel && l.pts[0]![0] < E)!;
    // posts at 1 m on lower ground: one just beside the road's own edge, under the taper only
    const plain: Grid = { minE: E - 200, maxN: N + 50, res: 10, width: 20, height: 10, bands: 1, data: new Float32Array(200).fill(499) };
    const posts = new TerrainPosts({ minE: E - 116, minN: N - 8, maxE: E - 100, maxN: N + 8 }, 1, plain);
    fitTerrainToRoads(posts, net, { insideReach: 0 });
    const at = (de: number, dn: number) => posts.height(de + 116, 8 - dn);
    assert.ok(Math.abs(at(-101, 3) - profileAt(before.profile, before.length - 1).h) < 0.1, 'up to the wider road');
    assert.equal(at(-115, 3), 499);
  });

  it('hands the rest of the taper on where the road in front of the mouth is short', () => {
    const [, tunnel, b] = lines();
    const net = build([tunnel!, fixtureRoad([[100, 0], [104, 0]]), { ...b!, points: [E + 104, N, 500, E + 250, N, 500] }]);
    const at = (e: number) => {
      const l = net.lines.find((o) => !o.tunnel && o.pts[0]![0] <= E + e + 1e-6 && o.pts[o.pts.length - 1]![0] > E + e)!;
      return flareAt(l, E + e - l.pts[0]![0]);
    };
    for (const d of [0, 2, 3.9, 4, 8, 14, 15, 30]) assert.ok(Math.abs(at(100 + d) - 0.5 * Math.max(0, 1 - d / TAPER)) < 1e-6, `${d} m before the mouth`);
  });

  it('leaves a path that leads into the tunnel of a street as it is', () => {
    const [a, tunnel, b] = lines();
    const net = build([{ ...a!, kind: '2m Weg', width: 2.2 }, tunnel!, { ...b!, kind: '3m Strasse', width: 3.4 }]);
    assert.deepEqual(net.lines.filter((l) => l.flare).map((l) => l.kind), ['3m Strasse']);
  });

  it('ends the taper before a deck, and leaves a deck at the mouth as it is', () => {
    const [a, tunnel, b] = lines();
    const net = build([{ ...a!, carried: true }, tunnel!, fixtureRoad([[100, 0], [106, 0]]), { ...b!, carried: true, points: [E + 106, N, 500, E + 250, N, 500] }]);
    assert.deepEqual(net.lines.filter((l) => l.flare).map((l) => l.length), [6]);
    assert.equal(flareAt(net.lines.find((l) => l.flare)!, 6), 0);
  });

  it('meets in the middle of a short road between two tunnels', () => {
    const l = { length: 20, flare: [{ by: 0.5, over: 15 }, { by: 1, over: 15 }] as [Flare, Flare] };
    const [first, cross, last] = [...flareStations(l)].sort((p, q) => p - q);
    assert.deepEqual([first, last], [5, 15]);
    assert.ok(Math.abs(0.5 * (1 - cross! / 15) - (1 - (20 - cross!) / 15)) < 1e-9);
    assert.deepEqual([flareAt(l, 0), flareAt(l, 20)], [0.5, 1]);
  });
});
