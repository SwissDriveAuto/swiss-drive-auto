import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Mesh } from '../house/mesh.ts';
import type { Polygon, Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, fitTerrainToRoads, type RoadNetwork } from './road-network.ts';
import type { RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';
import { areaRings, joinLines, lineRings, type P2 } from './wall-rings.ts';
import { buildWalls, lookOf, WALLS_MARGIN, type WallsBuilt, type WallSite } from './walls.ts';
import type { Grid } from './raster.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const tile: Rect = { minE: E, minN: N, maxE: E + 200, maxN: N + 200 };
const at = (pts: number[][]): P2[] => pts.map(([e, n]) => [E + e!, N + n!]);
const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [at([[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]])];

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, markings: 'none', axisOffset: 0, points: points.flatMap(([e, n, h]) => [E + e!, N + n!, h ?? 500]), ...over });

/** The terrain of a height rule: read every 2 m, so a step is smeared as in the real model. */
function posts(height: (e: number, n: number) => number): TerrainPosts {
  const r = { minE: tile.minE - 60, minN: tile.minN - 60, maxE: tile.maxE + 60, maxN: tile.maxN + 60 };
  const size = 160;
  const data = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) data[j * size + i] = height(r.minE + i * 2 + 1 - E, r.maxN - j * 2 - 1 - N);
  return new TerrainPosts(r, 2, { minE: r.minE, maxN: r.maxN, res: 2, width: size, height: size, bands: 1, data } as Grid);
}

function build(o: Partial<WallSite> & { roads?: RoadLine[]; height?: (e: number, n: number) => number; rect?: Rect }): WallsBuilt {
  const height = o.height ?? (() => 500);
  const net: RoadNetwork = buildRoadNetwork(o.roads ?? [road([[-50, 100], [250, 100]])], { minE: E - 100, minN: N - 100, maxE: E + 300, maxN: N + 300 }, { heightAt: (e, n) => height(e - E, n - N) });
  const fitted = posts(height);
  fitTerrainToRoads(fitted, net);
  return buildWalls(o.rect ?? tile, origin, { areas: [], lines: [], buildings: [], islands: [], net, ground: posts(height), fitted, ...o });
}

interface Corner {
  e: number;
  n: number;
  h: number;
}
const corners = (m: Mesh): Corner[] => Array.from({ length: m.positions.length / 3 }, (_, i) => ({ e: m.positions[i * 3]!, h: m.positions[i * 3 + 1]!, n: -m.positions[i * 3 + 2]! }));
/** The upright sides as [foot a, foot b, top b, top a]. */
const sides = ({ meshes: [m] }: WallsBuilt): Corner[][] => {
  const c = corners(m!.mesh);
  return Array.from({ length: m!.sides }, (_, i) => [0, 1, 2, 5].map((k) => c[m!.mesh.indices[i * 6 + k]!]!));
};
const span = (list: readonly number[]): [number, number] => [Math.min(...list), Math.max(...list)];
const line = (pts: number[][], width = 0.3) => ({ points: at(pts), width });

describe('the outlines of walls', () => {
  it('gives a line its thickness, with the body to the left of the ring', () => {
    const [ring] = lineRings([line([[0, 0], [10, 0], [10, 10]], 0.4)]);
    const p = ring!.stations.map((s) => [s.p[0] - E, s.p[1] - N]);
    assert.deepEqual(span(p.map((q) => q[0]!)).map((v) => +v.toFixed(3)), [0, 10.2]);
    assert.deepEqual(span(p.map((q) => q[1]!)).map((v) => +v.toFixed(3)), [-0.2, 10]);
    for (const s of ring!.stations) {
      const d = Math.hypot(s.p[0] - s.inner[0], s.p[1] - s.inner[1]);
      assert.ok(d > 0.2 - 1e-6 && d < 0.2 * Math.SQRT2 + 1e-6, `${d}`);
    }
  });

  it('joins lines that go on in each other, also when one runs the other way', () => {
    const joined = joinLines([line([[0, 0], [5, 0]]), line([[12, 3], [5, 0]]), line([[12, 3], [12, 9]]), line([[50, 50], [60, 50]])]);
    assert.deepEqual(joined.map((l) => l.points.length), [4, 2]);
    // three walls that meet stay three
    assert.equal(joinLines([line([[0, 0], [5, 0]]), line([[5, 0], [9, 0]]), line([[5, 0], [5, 9]])]).length, 3);
  });

  it('gives a closed line an outer and an inner side', () => {
    const rings = lineRings([line([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], 0.4)]);
    assert.deepEqual(rings.map((r) => span(r.stations.map((s) => +(s.p[0] - E).toFixed(3)))).sort((a, b) => a[0] - b[0]), [[-0.2, 10.2], [0.2, 9.8]]);
  });

  it('finds the middle of an area', () => {
    const [ring] = areaRings(box(0, 0, 10, 0.6));
    const middle = ring!.stations.filter((s) => !s.corner);
    assert.ok(middle.length >= 18);
    for (const s of middle) assert.ok(Math.abs(s.inner[1] - N - 0.3) < 1e-6 && Math.abs(s.half - 0.3) < 1e-6);
    // a thick body has a rim
    const [thick] = areaRings(box(0, 0, 20, 8));
    for (const s of thick!.stations) assert.ok(s.half <= 0.51);
  });
});

describe('the walls beside the roads', () => {
  it('takes what stands up to 10 m from a drawn road, and no wall beside a narrow path or a tunnel', () => {
    const lines = [line([[20, 120], [60, 120]]), line([[20, 112], [60, 112]])];
    const b = build({ lines });
    assert.deepEqual(span(corners(b.meshes[0]!.mesh).map((c) => Math.round(c.n))), [112, 112]);
    assert.ok(Math.abs(b.length - 40.3) < 0.5, `${b.length}`);
    assert.equal(build({ lines, roads: [road([[-50, 100], [250, 100]], { kind: '1m Weg', width: 1.2 })] }).meshes.length, 0);
    assert.equal(build({ lines, roads: [road([[-50, 100], [250, 100]], { tunnel: true })] }).meshes.length, 0);
  });

  it('puts no wall on a road: one along it moves aside, one across it is cut', () => {
    const b = build({ lines: [line([[20, 102.8], [60, 102.8]]), line([[100, 90], [100, 110]])] });
    const all = corners(b.meshes[0]!.mesh);
    const edge = Math.min(...all.filter((c) => c.e < 70).map((c) => c.n));
    assert.ok(edge > 103 && edge < 103.8, `${edge}`);
    const across = all.filter((c) => c.e > 70).map((c) => c.n);
    assert.ok(across.every((n) => Math.abs(n - 100) > 2.9), `${across}`);
    assert.ok(across.some((n) => n < 97) && across.some((n) => n > 103));
    assert.ok(b.counts.onRoad > 0 && b.counts.moved > 0);
  });

  it('stands beside the carriageway of a divided street, where it is drawn: half its width to the right of its line', () => {
    const roads = [road([[-50, 100], [250, 100]], { leftEdge: true })];
    // the survey's wall is beside the drawn edge: it stays; one that the road is drawn over a little moves off it
    const near = (n: number): [number, number] => span(corners(build({ lines: [line([[20, n], [60, n]])], roads }).meshes[0]!.mesh).map((c) => +c.n.toFixed(2)));
    assert.deepEqual(near(92), [91.85, 92.15]);
    const [, top] = near(94);
    assert.ok(top < 94 && top > 93, `${top}`);
    // and the strip at the left of the line is free
    assert.deepEqual(near(101.5), [101.35, 101.65]);
  });

  it('keeps out of the mouth of a tunnel, also where the ground falls down to it beside the wall', () => {
    const height = (e: number) => (e < 100 ? 500 : 487);
    const roads = [road([[-50, 100, 487], [101, 100, 487]], { tunnel: true }), road([[101, 100, 487], [250, 100, 487]]), road([[90, 20, 500], [90, 180, 500]])];
    const all = sides(build({ lines: [line([[99, 80], [99, 120]])], roads, height }));
    assert.ok(all.length > 0);
    for (const [a, b] of all) assert.ok(Math.min(a!.h, b!.h) > 492.5 || Math.max(a!.n, b!.n) < 97 || Math.min(a!.n, b!.n) > 103, `${a!.n} ${a!.h}`);
  });

  it('has a free wall stand on the ground with a smooth top along a slope', () => {
    const slope = (e: number) => 500 + e * 0.12;
    const b = build({ lines: [line([[20, 108], [80, 108]])], height: slope });
    for (const [fa, fb, tb, ta] of sides(b) as [Corner, Corner, Corner, Corner][]) {
      for (const [f, t] of [[fa, ta], [fb, tb]] as const) {
        assert.ok(f.h < slope(f.e) - 0.3, 'the foot is under the ground');
        assert.ok(t.h - slope(t.e) > 0.6 && t.h - slope(t.e) < 1.35, `${t.h - slope(t.e)} at ${t.e}`);
      }
      const l = Math.hypot(tb.e - ta.e, tb.n - ta.n);
      if (l > 1) assert.ok(Math.abs(Math.abs(tb.h - ta.h) / l - 0.12) < 0.03);
    }
    // few triangles: a straight wall needs no more than some pieces
    assert.ok(b.meshes[0]!.mesh.triangleCount < 60, `${b.meshes[0]!.mesh.triangleCount}`);
  });

  it('has a retaining wall reach from the lower ground to just above the higher one', () => {
    const step = (_e: number, n: number) => 500 + 3 * Math.max(0, Math.min(1, (n - 107) / 2));
    const b = build({ lines: [line([[20, 108], [80, 108]], 0.4)], height: step });
    for (const [f, , , t] of sides(b)) {
      assert.ok(t!.h > 503 && t!.h < 503.5, `${t!.h}`);
      assert.ok(f!.h < 500);
    }
  });

  it('keeps the top smooth where the terrain is rough', () => {
    const rough = (e: number, n: number) => 500 + 0.35 * Math.sin(e * 2.1) * Math.cos(n * 1.7);
    const tops = sides(build({ lines: [line([[20, 110], [80, 110]])], height: rough })).filter(([a]) => a!.n < 110).map(([, , , t]) => t!).sort((a, b) => a.e - b.e);
    for (let i = 1; i < tops.length; i++) assert.ok(Math.abs(tops[i]!.h - tops[i - 1]!.h) < 0.1 * Math.max(1, tops[i]!.e - tops[i - 1]!.e), `${tops[i]!.h} ${tops[i - 1]!.h}`);
  });

  it('leaves out what a building has, and names what stands on an island', () => {
    const b = build({ lines: [line([[20, 108], [80, 108]]), line([[120, 108], [130, 108]])], buildings: [box(40, 104, 60, 108.1)], islands: [box(115, 105, 135, 111)] });
    assert.deepEqual(b.meshes.map((m) => m.kind), ['wall', 'island']);
    const walls = corners(b.meshes[0]!.mesh);
    assert.ok(!walls.some((c) => c.e > 41 && c.e < 59));
    assert.ok(walls.some((c) => c.e < 40) && walls.some((c) => c.e > 60 && c.e < 81));
    assert.ok(corners(b.meshes[1]!.mesh).every((c) => c.e > 119));
  });

  it('divides a wall between two tiles without a gap or a double part', () => {
    const lines = [line([[20, 110], [71, 112], [140, 107]])];
    const height = (e: number, n: number) => 500 + 0.05 * e + 0.8 * Math.max(0, n - 109);
    const whole = build({ lines, height });
    const west = build({ lines, height, rect: { ...tile, maxE: E + 90 } });
    const east = build({ lines, height, rect: { ...tile, minE: E + 90 } });
    assert.ok(Math.abs(whole.length - west.length - east.length) < 1e-6);
    const near = (b: WallsBuilt) => corners(b.meshes[0]!.mesh).filter((c) => Math.abs(c.e - 90) < 1.1);
    const [a, b] = [near(west), near(east)];
    assert.ok(a.length && b.length);
    for (const c of a.filter((q) => q.h > 500 && b.some((o) => Math.hypot(o.e - q.e, o.n - q.n) < 1e-6))) assert.ok(b.some((o) => Math.hypot(o.e - c.e, o.n - c.n) < 1e-6 && Math.abs(o.h - c.h) < 0.35));
    assert.ok(WALLS_MARGIN >= 20);
  });

  it('gives a wall the same look each time, and towns more concrete', () => {
    const places = at(Array.from({ length: 400 }, (_, i) => [i * 37, (i * 91) % 1000]));
    const share = (built: number) => places.filter((p) => lookOf(p, built) === 'concrete').length / places.length;
    assert.deepEqual(places.map((p) => lookOf(p)), places.map((p) => lookOf(p)));
    assert.ok(share(0) > 0.05 && share(0) < share(0.3));
  });
});
