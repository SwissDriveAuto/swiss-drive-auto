import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Polygon, Rect } from '../lib/geometry.ts';
import type { MappedBarrier } from '../osm-additions/format.ts';
import type { Grid } from './raster.ts';
import { buildBarriers, type BarriersBuilt, type BarrierSite } from './road-barriers.ts';
import { buildRoadNetwork, fitTerrainToRoads, projectOnLine, type RoadNetwork } from './road-network.ts';
import type { RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';
import { flareAt } from './tunnel-lanes.ts';
import type { P2 } from './wall-rings.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const tile: Rect = { minE: E, minN: N, maxE: E + 200, maxN: N + 200 };
const at = (pts: number[][]): P2[] => pts.map(([e, n]) => [E + e!, N + n!]);

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, markings: 'none', axisOffset: 0, points: points.flatMap(([e, n, h]) => [E + e!, N + n!, h ?? 500]), ...over });
const motorway = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => road(points, { kind: 'Autobahn', width: 10, markings: 'motorway', ...over });
const mapped = (kind: MappedBarrier['kind'], osm: string, pts: number[][], height?: number): MappedBarrier => ({ kind, osm, line: at(pts), ...(height ? { height } : {}) });

function posts(): TerrainPosts {
  const r = { minE: tile.minE - 60, minN: tile.minN - 60, maxE: tile.maxE + 60, maxN: tile.maxN + 60 };
  return new TerrainPosts(r, 2, { minE: r.minE, maxN: r.maxN, res: 2, width: 160, height: 160, bands: 1, data: new Float32Array(160 * 160).fill(500) } as Grid);
}
function build(roads: RoadLine[], o: Partial<BarrierSite> & { rect?: Rect } = {}): BarriersBuilt & { net: RoadNetwork } {
  const net = buildRoadNetwork(roads, { minE: E - 100, minN: N - 100, maxE: E + 300, maxN: N + 300 }, { heightAt: () => 500 });
  const fitted = posts();
  fitTerrainToRoads(fitted, net);
  return { ...buildBarriers(o.rect ?? tile, origin, { mapped: [], buildings: [], islands: [], net, fitted, ...o }), net };
}

interface Span {
  a: number[];
  b: number[];
  foot: number;
  top: number;
  kind: string;
  osm: string | undefined;
}
/** The upright sides: their two feet (e, n), and what they are. */
const spans = ({ nodes }: BarriersBuilt): Span[] =>
  nodes.flatMap(({ mesh, sides, pieces }) =>
    Array.from({ length: sides }, (_, i) => {
      const v = (k: number): number[] => {
        const o = mesh.indices[i * 6 + k]! * 3;
        return [mesh.positions[o]!, -mesh.positions[o + 2]!, mesh.positions[o + 1]!];
      };
      const piece = pieces.findLast((p) => p.side <= i)!;
      return { a: v(0), b: v(1), foot: v(0)[2]!, top: v(5)[2]!, kind: piece.kind, osm: piece.osm };
    }),
  );
/** Whether a side is there at (e, n), up to 0.5 m from it. */
const standsAt = (r: BarriersBuilt, e: number, n: number): Span | undefined =>
  spans(r).find(({ a, b }) => {
    const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
    const t = Math.max(0, Math.min(1, ((e - a[0]!) * dx + (n - a[1]!) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0]! + dx * t - e, a[1]! + dy * t - n) < 0.5;
  });
/** No side reaches onto the drawn road, shoulder included. */
function clear(r: BarriersBuilt & { net: RoadNetwork }): void {
  for (const { a, b } of spans(r))
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const p: P2 = [E + a[0]! + (b[0]! - a[0]!) * t, N + a[1]! + (b[1]! - a[1]!) * t];
      for (const l of r.net.lines) {
        if (l.tunnel) continue;
        const { s, d } = projectOnLine(l, p);
        assert.ok(d > l.ext + flareAt(l, s) - 0.08 || s <= 0 || s >= l.length, `${p[0] - E} ${p[1] - N} on ${l.kind}: ${d}`);
      }
    }
}

describe('the rule for motorways', () => {
  it('puts a guardrail along both edges, outside the shoulder, without an id', () => {
    const r = build([motorway([[-90, 100], [290, 100]])]);
    const ext = r.net.lines[0]!.ext;
    for (const side of [1, -1]) {
      const s = standsAt(r, 100, 100 + side * (ext + 0.05))!;
      assert.deepEqual([s.kind, s.osm], ['guardrail', undefined]);
      assert.ok(Math.abs(s.top - s.foot - 1.35) < 0.01);
    }
    clear(r);
    assert.ok(Math.abs(r.guessed - 400) < 8, `${r.guessed}`);
    assert.deepEqual(r.mapped, {});
    // straight and level: a handful of quads
    assert.ok(r.nodes[0]!.mesh.triangleCount < 40, `${r.nodes[0]!.mesh.triangleCount}`);
  });

  it('gives other roads none', () => {
    assert.deepEqual(build([road([[-90, 100], [290, 100]])]).nodes, []);
  });

  it('is open where another road meets it on its level, and closed over a tunnel', () => {
    const crossing = (over: Partial<RoadLine>) => build([motorway([[-90, 100], [290, 100]]), road([[100, 100], [100, 290]], over)]);
    const r = crossing({});
    const ext = r.net.lines.find((l) => l.kind === 'Autobahn')!.ext;
    assert.equal(standsAt(r, 100, 100 + ext), undefined);
    assert.ok(standsAt(r, 60, 100 + ext) && standsAt(r, 140, 100 + ext) && standsAt(r, 100, 100 - ext));
    clear(r);
    assert.ok((r.gaps.crossing ?? 0) > 2);
  });

  it('is open where a slip lane leaves at a small angle, and stands again between the two', () => {
    const r = build([motorway([[-90, 100], [60, 100]]), motorway([[60, 100], [290, 100]]), road([[60, 100], [120, 92], [180, 70], [290, 20]], { kind: 'Ausfahrt', width: 5, markings: 'edges' })]);
    clear(r);
    assert.ok(standsAt(r, 190, 100 - r.net.lines.find((l) => l.kind === 'Autobahn')!.ext));
  });

  it('puts one barrier between two directions that touch, and two where there is room', () => {
    const two = (gap: number) => {
      const ext = build([motorway([[-90, 100], [290, 100]])]).net.lines[0]!.ext;
      return { ext, r: build([motorway([[290, 100], [-90, 100]]), motorway([[-90, 100 - 2 * ext - gap], [290, 100 - 2 * ext - gap]])]) };
    };
    const near = two(0.2);
    assert.ok(Math.abs(near.r.guessed - 600) < 12, `${near.r.guessed}`);
    assert.ok(standsAt(near.r, 100, 100 - near.ext - 0.1));
    const wide = two(4);
    assert.ok(Math.abs(wide.r.guessed - 800) < 16, `${wide.r.guessed}`);
    clear(wide.r);
  });

  it('gives way to a wall that stands there, and to the rails of a bridge', () => {
    const r = build([motorway([[-90, 100], [100, 100]]), motorway([[100, 100], [290, 100]], { carried: true })], { wallNear: (p) => (p[0] < E + 50 && p[1] > N + 100 ? 502 : undefined) });
    const ext = r.net.lines[0]!.ext;
    assert.equal(standsAt(r, 30, 100 + ext), undefined);
    assert.ok(standsAt(r, 80, 100 + ext) && standsAt(r, 30, 100 - ext));
    assert.equal(standsAt(r, 130, 100 + ext), undefined);
    // it goes on in the rail of the bridge at its full height
    const last = spans(r).filter((s) => Math.max(s.a[0]!, s.b[0]!) > 99);
    assert.ok(last.length > 0 && last.every((s) => s.top > 500.6), JSON.stringify(last));
  });

  it('takes the kind and the id of what is mapped at the edge, and builds it once', () => {
    const ext = build([motorway([[-90, 100], [290, 100]])]).net.lines[0]!.ext;
    const r = build([motorway([[-90, 100], [290, 100]])], { mapped: [mapped('concrete', 'w7', [[50, 100 + ext - 1], [150, 100 + ext - 1]])] });
    assert.deepEqual([standsAt(r, 100, 100 + ext + 0.3)!.kind, standsAt(r, 100, 100 + ext + 0.3)!.osm], ['concrete', 'w7']);
    assert.equal(standsAt(r, 20, 100 + ext)!.osm, undefined);
    assert.ok(Math.abs(r.mapped.concrete! - 100) < 8 && Math.abs(r.guessed - 300) < 12, JSON.stringify([r.mapped, r.guessed]));
    clear(r);
  });

  it('two tiles share a barrier without a gap or a double piece', () => {
    const roads = [motorway([[-90, 100], [290, 130]])];
    const whole = build(roads);
    const halves = [build(roads, { rect: { ...tile, maxE: E + 100 } }), build(roads, { rect: { ...tile, minE: E + 100 } })];
    assert.ok(Math.abs(whole.guessed - halves[0]!.guessed - halves[1]!.guessed) < 0.1);
    const ends = (r: BarriersBuilt, pick: (...v: number[]) => number) => pick(...spans(r).filter((s) => Math.min(s.a[1]!, s.b[1]!) > 111).flatMap((s) => [s.a[0]!, s.b[0]!]));
    assert.ok(Math.abs(ends(halves[0]!, Math.max) - ends(halves[1]!, Math.min)) < 0.02);
  });
});

describe('mapped barriers beside other roads', () => {
  const street = road([[-90, 100], [290, 100]]);

  it('stand where they are mapped, or at the edge of a road that is drawn wider', () => {
    const r = build([street], { mapped: [mapped('guardrail', 'w1', [[20, 105], [80, 105]]), mapped('concrete', 'w2', [[100, 98], [160, 98]])] });
    assert.equal(standsAt(r, 50, 105)!.osm, 'w1');
    const ext = r.net.lines[0]!.ext;
    assert.equal(standsAt(r, 130, 100 - ext - 0.3)!.osm, 'w2');
    clear(r);
    assert.equal(r.guessed, 0);
    assert.deepEqual(r.wrong, []);
  });

  it('are left out in the middle of a road, far from one, at a wall and in a building', () => {
    const wide = road([[-90, 100], [290, 100]], { width: 12 });
    const house: Polygon = [at([[100, 105], [130, 105], [130, 115], [100, 115], [100, 105]])];
    const r = build([wide], {
      mapped: [mapped('guardrail', 'w1', [[20, 100], [80, 100]]), mapped('guardrail', 'w2', [[20, 130], [80, 130]]), mapped('guardrail', 'w3', [[100, 108], [130, 108]]), mapped('noise', 'w4', [[20, 90], [80, 90]])],
      buildings: [house],
      wallNear: (p) => (p[1] < N + 95 ? 503 : undefined),
    });
    assert.deepEqual(r.nodes, []);
    assert.deepEqual(r.wrong, ['w1']);
    assert.deepEqual(Object.keys(r.left).sort(), ['away', 'building', 'onRoad', 'wall']);
  });

  it('are open where a road goes through', () => {
    const r = build([street, road([[100, 100], [100, 290]])], { mapped: [mapped('noise', 'w1', [[20, 106], [180, 106]], 4)] });
    assert.equal(standsAt(r, 100, 106), undefined);
    assert.ok(Math.abs(standsAt(r, 50, 106)!.top - 504) < 0.3);
    clear(r);
  });

  it('on an island are a node of their own', () => {
    const r = build([street], { mapped: [mapped('concrete', 'w1', [[20, 105], [80, 105]])], islands: [[at([[0, 104], [200, 104], [200, 120], [0, 120], [0, 104]])]] });
    assert.deepEqual(r.nodes.map((n) => n.kind), ['island-barrier']);
  });
});
