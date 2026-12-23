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
import { BORE_WALKWAY, flareAt, flareStations, layTunnelLanes, TAPER, TWO_LANES } from './tunnel-lanes.ts';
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
    assert.equal(a!.walkway, BORE_WALKWAY);
    assert.ok(tubeOf(a!).halfWidth + tubeOf(b!).halfWidth < 11.7 - 0.3);
    assert.ok(tubeOf(a!).halfWidth > a!.hw, 'the whole road stays inside');
    const { portals } = tunnelPortals(net, { heightAt: tunnelHill, origin });
    assert.equal(portals.length, 4);
    assert.equal(portals[0]!.walkway, BORE_WALKWAY);
    assert.equal(mouthGroups(portals).length, 4);
    assert.equal(mergeMouths(portals).length, 4);
    assert.equal(roadCentrelines(net, square, origin).file.lines.filter((l) => l.tunnel?.walkway === BORE_WALKWAY).length, 2);
  });

  it('are one hall where the drawn roads overlap', () => {
    const net = buildRoadNetwork(carriageways(9), area, { heightAt: tunnelHill });
    assert.equal(mergeMouths(tunnelPortals(net, { heightAt: tunnelHill, origin }).portals).length, 2);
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

  it('leaves a deck and a road that is too short as they are', () => {
    const [a, tunnel, b] = lines();
    const net = build([{ ...a!, carried: true }, tunnel!, { ...b!, points: b!.points.slice(0, 3).concat([E + 103, N, 500]) }]);
    for (const l of net.lines) assert.equal(l.flare, undefined);
  });

  it('meets in the middle of a short road between two tunnels', () => {
    const l = { length: 20, flare: [0.5, 1] as [number, number] };
    const [first, cross, last] = [...flareStations(l)].sort((p, q) => p - q);
    assert.deepEqual([first, last], [5, 15]);
    assert.ok(Math.abs(0.5 * (1 - cross! / TAPER) - (1 - (20 - cross!) / TAPER)) < 1e-9);
    assert.deepEqual([flareAt(l, 0), flareAt(l, 20)], [0.5, 1]);
  });
});
