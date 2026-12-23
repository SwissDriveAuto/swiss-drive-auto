import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Mesh } from '../house/mesh.ts';
import type { Rect } from '../lib/geometry.ts';
import type { Grid } from './raster.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, fitTerrainToRoads, pointAt, profileAt, projectOnLine, skirtDepths, surfaceAt, type RoadNetwork } from './road-network.ts';
import type { RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';
import { tubeSection } from './tunnels.ts';
import { skirtBorder } from './world/terrain-format.ts';
import { ROAD_STYLE_CODES } from './types.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area: Rect = { minE: E - 100, minN: N - 100, maxE: E + 300, maxN: N + 300 };
const rect: Rect = { minE: E, minN: N, maxE: E + 200, maxN: N + 200 };
const flat = () => 500;
const LIFT = 0.03;

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({
  kind: '6m Strasse',
  surface: 'paved',
  width: 7,
  carried: false,
  markings: 'centre-dashed-edges',
  axisOffset: 0,
  points: points.map(([de, dn, h]) => [E + de!, N + dn!, h ?? 500]).flat(),
  ...over,
});

const net = (lines: RoadLine[], heightAt: (e: number, n: number) => number = flat): RoadNetwork => buildRoadNetwork(lines, area, { heightAt });

interface V {
  e: number;
  n: number;
  y: number;
  u: number;
  v: number;
  hw: number;
  code: number;
}
const vertices = (m: Mesh): V[] =>
  Array.from({ length: m.positions.length / 3 }, (_, i) => ({
    e: m.positions[i * 3]! + E,
    n: N - m.positions[i * 3 + 2]!,
    y: m.positions[i * 3 + 1]!,
    u: m.uvs[i * 2]!,
    v: m.uvs[i * 2 + 1]!,
    hw: m.uvs2[i * 2]!,
    code: m.uvs2[i * 2 + 1]!,
  }));
const style = (code: number) => Math.floor(code / 4);

/** Triangles of the mesh as LV95 2D triangles with the style of their first vertex. */
function triangles(m: Mesh): { p: [number, number][]; y: number[]; style: number }[] {
  const vs = vertices(m);
  const out = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const tri = [0, 1, 2].map((k) => vs[m.indices[t + k]!]!);
    out.push({ p: tri.map((v) => [v.e, v.n] as [number, number]), y: tri.map((v) => v.y), style: style(tri[0]!.code) });
  }
  return out;
}

/** Barycentric weights of (e, n) in the triangle, or undefined outside (with a small inset so shared edges count once). */
function bary(p: [number, number][], e: number, n: number, inset = 1e-7): [number, number, number] | undefined {
  const [a, b, c] = p as [[number, number], [number, number], [number, number]];
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-12) return undefined;
  const w0 = ((b[1] - c[1]) * (e - c[0]) + (c[0] - b[0]) * (n - c[1])) / d;
  const w1 = ((c[1] - a[1]) * (e - c[0]) + (a[0] - c[0]) * (n - c[1])) / d;
  const w2 = 1 - w0 - w1;
  return w0 > inset && w1 > inset && w2 > inset ? [w0, w1, w2] : undefined;
}

describe('road network', () => {
  it('runs texture coordinates along a bent line: u across in metres, v along in metres, continuous over chunk edges', () => {
    const line = road([
      [10, 20],
      [80, 20],
      [130, 60],
      [140, 130],
      [190, 160],
    ]);
    const n = net([line]);
    const l = n.lines[0]!;
    const { mesh } = roadMesh(n, area, origin);
    const ribbon = vertices(mesh).filter((v) => style(v.code) === ROAD_STYLE_CODES['centre-dashed-edges']);
    assert.ok(ribbon.length >= 8 && ribbon.length % 2 === 0);
    let prevCentre: [number, number] | undefined;
    let prevV = -1;
    for (let i = 0; i < ribbon.length; i += 2) {
      const [a, b] = [ribbon[i]!, ribbon[i + 1]!];
      assert.equal(a.v, b.v, 'a station has one v');
      assert.equal(a.u, l.ext, 'left edge');
      assert.equal(b.u, -l.ext, 'right edge');
      assert.equal(a.hw, 3.5);
      const c: [number, number] = [(a.e + b.e) / 2, (a.n + b.n) / 2];
      const pr = projectOnLine(l, c);
      assert.ok(pr.d < 1e-6, 'the station centre is on the line');
      assert.ok(Math.abs(pr.s - a.v) < 1e-6, 'v is the distance along the line');
      // the left vertex is left of the direction of travel (u not mirrored)
      assert.ok(projectOnLine(l, [a.e, a.n]).u > 0 && projectOnLine(l, [b.e, b.n]).u < 0);
      if (prevCentre) {
        assert.ok(a.v > prevV, 'v grows along the line');
        assert.ok(Math.abs(a.v - prevV - Math.hypot(c[0] - prevCentre[0], c[1] - prevCentre[1])) < 1e-6, 'no stretching between stations');
      }
      prevCentre = c;
      prevV = a.v;
    }
    assert.ok(Math.abs(prevV - l.length) < 1e-6);

    // two chunks meet in the same edge vertices with the same v
    const west = { ...rect, maxE: E + 105 };
    const east = { ...rect, minE: E + 105 };
    const key = (v: V) => [v.e, v.n, v.y, v.u, v.v].map((x) => x.toFixed(6)).join(' ');
    const w = new Set(vertices(roadMesh(n, west, origin).mesh).map(key));
    const shared = vertices(roadMesh(n, east, origin).mesh).filter((v) => w.has(key(v)));
    assert.equal(shared.length, 2, 'left and right edge at the cut');
  });

  it('caps dead ends round and keeps markings out of the caps', () => {
    const n = net([road([[20, 50], [120, 50]])]);
    assert.deepEqual(n.nodes.map((x) => x.kind), ['end', 'end']);
    const { mesh } = roadMesh(n, area, origin);
    const caps = vertices(mesh).filter((v) => style(v.code) === ROAD_STYLE_CODES.junction);
    assert.equal(caps.length, 2 * (1 + 7), 'centre and 7 rim points per cap');
    // a tunnel portal ends square
    const portal = buildRoadNetwork([road([[20, 50], [120, 50]])], area, { heightAt: flat, portals: [[E + 120, N + 50]] });
    assert.deepEqual(portal.nodes.map((x) => x.kind), ['end', 'portal']);
  });

  for (const arms of [3, 4]) {
    it(`fills a ${arms}-way junction with one patch: no overlaps, no gaps, shared corners`, () => {
      const c = [100, 100];
      const ends = [
        [40, 100],
        [100, 170],
        [160, 100],
        [100, 30],
      ].slice(0, arms);
      // a wide road through, narrower ones branching off; every line starts or ends at the node
      const lines = ends.map((p, i) =>
        i % 2 === 0
          ? road(i === 0 ? [p, c] : [c, p])
          : road([c, p], { kind: '4m Strasse', width: 5, markings: 'none' }),
      );
      const n = net(lines);
      const junction = n.nodes.find((x) => x.kind === 'junction');
      assert.ok(junction?.patch, 'a junction patch');
      assert.equal(junction.ends.length, arms);
      for (const l of n.lines) assert.ok(l.trim.some((t) => t > 2), 'every line is trimmed back from the node');
      const { mesh } = roadMesh(n, area, origin);
      const tris = triangles(mesh);
      let covered = 0;
      for (let de = -12; de <= 12; de += 0.37)
        for (let dn = -12; dn <= 12; dn += 0.37) {
          const e = E + c[0]! + de + 0.0123;
          const nn = N + c[1]! + dn + 0.0071;
          const hits = tris.filter((t) => bary(t.p, e, nn)).length;
          assert.ok(hits <= 1, `${hits} layers at (${de.toFixed(2)}, ${dn.toFixed(2)}) from the node`);
          // inside a road's own width near the node: covered
          const inside = n.lines.some((l) => projectOnLine(l, [e, nn]).d < l.hw);
          if (inside) assert.equal(hits, 1, `a gap at (${de.toFixed(2)}, ${dn.toFixed(2)})`);
          covered += hits;
        }
      assert.ok(covered > 0);
      // the arms' trimmed end corners are patch corners (identical vertices)
      const vs = vertices(mesh);
      const pos = (v: V) => `${v.e.toFixed(6)} ${v.n.toFixed(6)} ${v.y.toFixed(6)}`;
      const nearNode = (v: V) => Math.hypot(v.e - E - c[0]!, v.n - N - c[1]!) < 15;
      const patch = new Set(vs.filter((v) => style(v.code) === ROAD_STYLE_CODES.junction && nearNode(v)).map(pos));
      for (const l of n.lines) {
        const s = l.trim[0] > 0 ? l.trim[0] : l.length - l.trim[1];
        const ends = vs.filter((v) => style(v.code) !== ROAD_STYLE_CODES.junction && Math.abs(v.v - s) < 1e-9 && Math.abs(v.u) === l.ext && Math.abs(projectOnLine(l, [v.e, v.n]).d - l.ext) < 1e-6);
        assert.equal(ends.length, 2);
        for (const v of ends) assert.ok(patch.has(pos(v)), 'an arm corner is a patch corner');
      }
      // the patch is drawn after the ribbons
      const firstPatch = mesh.indices.findIndex((i) => style(mesh.uvs2[i * 2 + 1]!) === ROAD_STYLE_CODES.junction && nearNode(vs[i]!));
      const lastRibbon = mesh.indices.findLastIndex((i) => style(mesh.uvs2[i * 2 + 1]!) !== ROAD_STYLE_CODES.junction);
      assert.ok(firstPatch > lastRibbon);
    });
  }

  it('joins two lines that continue each other with one mitred edge and one height', () => {
    const n = net([road([[20, 50], [100, 50]]), road([[100, 50], [170, 80]])], (e) => 500 + 0.05 * (e - E));
    const join = n.nodes.find((x) => x.kind === 'join');
    assert.ok(join);
    const [a, b] = n.lines;
    assert.equal(profileAt(a!.profile, a!.length).h, profileAt(b!.profile, 0).h);
    const { mesh } = roadMesh(n, area, origin);
    const vs = vertices(mesh);
    const at = vs.filter((v) => Math.hypot(v.e - (E + 100), v.n - (N + 50)) < 5).map((v) => `${v.e.toFixed(6)} ${v.n.toFixed(6)} ${v.y.toFixed(6)}`);
    assert.equal(new Set(at).size, 2, 'both ribbons end in the same two edge points');
  });

  it('smooths a 0.3 m step away but keeps a real crest', () => {
    const step = (e: number) => 500 + (e > E + 100 ? 0.3 : 0);
    const s = net([road([[0, 50], [200, 50]])], step).lines[0]!;
    let worst = 0;
    let prev = profileAt(s.profile, 0).h;
    for (let d = 0.5; d <= s.length; d += 0.5) {
      const h = profileAt(s.profile, d).h;
      worst = Math.max(worst, Math.abs(h - prev) / 0.5);
      prev = h;
    }
    assert.ok(worst < 0.04, `steepest grade over the step ${(worst * 100).toFixed(1)} %`);
    assert.ok(Math.abs(profileAt(s.profile, 10).h - 500) < 0.02 && Math.abs(profileAt(s.profile, 190).h - 500.3) < 0.02, 'level away from the step');

    // a hill 6 m high with grades up to 11 %
    const crest = (e: number) => 500 + 6 * Math.exp(-(((e - E - 100) / 45) ** 2));
    const c = net([road([[0, 50], [200, 50]])], crest).lines[0]!;
    assert.ok(profileAt(c.profile, 100).h > 505.8, `the crest stays (${profileAt(c.profile, 100).h.toFixed(2)})`);
    for (const d of [40, 70, 130, 160]) assert.ok(Math.abs(profileAt(c.profile, d).h - crest(E + d)) < 0.15, `the slopes stay at ${d} m`);
    assert.ok(c.profile.s.length < 60, `thinned to ${c.profile.s.length} knots`);
  });

  it('banks the road with the terrain across it, at most 5 %, and keeps the bank through junctions', () => {
    const side = (_e: number, n: number) => 500 + 0.03 * (n - N);
    const l = net([road([[0, 50], [200, 50]])], side).lines[0]!;
    assert.ok(Math.abs(profileAt(l.profile, 100).b - 0.03) < 0.002, 'the left (north) side is higher');
    const steep = (_e: number, n: number) => 500 + 0.2 * (n - N);
    assert.equal(profileAt(net([road([[0, 50], [200, 50]])], steep).lines[0]!.profile, 100).b, 0.05);
    const t = net([road([[0, 50], [100, 50]]), road([[100, 50], [200, 50]]), road([[100, 50], [100, 150]], { width: 5 })], side);
    for (const line of t.lines) {
      const atNode = line.nodes[0] === t.nodes.findIndex((x) => x.kind === 'junction') ? 0 : line.length;
      // the through road keeps its 3 % bank; the side road climbs the same 3 % northwards and is level across
      const want = line.width === 7 ? 0.03 : 0;
      assert.ok(Math.abs(profileAt(line.profile, atNode).b - want) < 2e-3, `bank ${profileAt(line.profile, atNode).b} at the junction`);
    }
  });

  it('carries bridges at the line heights with deck sides', () => {
    const n = net([road([[20, 50, 530], [120, 50, 530]], { carried: true })]);
    assert.ok(n.lines[0]!.carried);
    const { mesh } = roadMesh(n, area, origin, { lift: 0 });
    const ys = new Set(vertices(mesh).map((v) => Math.round(v.y * 1000) / 1000));
    assert.deepEqual([...ys].sort(), [529.2, 530]);
    // a 2D line cannot be carried
    assert.equal(net([road([[20, 50, Number.NaN], [120, 50, Number.NaN]], { carried: true })]).lines[0]!.carried, false);
  });

  it('leaves out the deck sides that would stand inside a deck alongside', () => {
    // two 6 m ramps on one structure, 4 m apart and 0.3 m apart in height: only their outer sides are drawn
    const n = net([road([[20, 50, 530], [120, 50, 530]], { carried: true, width: 6 }), road([[20, 54, 530.3], [120, 54, 530.3]], { carried: true, width: 6 })]);
    const { mesh } = roadMesh(n, area, origin, { lift: 0 });
    // a side face's bottom edge is BRIDGE_DECK (0.8 m) below its deck: list the north offsets of those vertices
    const bottoms = new Set(vertices(mesh).filter((v) => Math.abs(v.y - 529.2) < 1e-6 || Math.abs(v.y - 529.5) < 1e-6).map((v) => Math.round(v.n - N)));
    assert.deepEqual([...bottoms].sort((a, b) => a - b), [47, 57], 'the outer sides only');
  });

  describe('deck sides beside a ramp', () => {
    /** Whether a deck side stands at `x` m east on the side of the bridge (north offset 50) given by `sign`. */
    const sideAt = (n: RoadNetwork, x: number, sign: 1 | -1): boolean => {
      const { mesh } = roadMesh(n, area, origin, { lift: 0 });
      const vs = vertices(mesh);
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const tri = [0, 1, 2].map((k) => vs[mesh.indices[t + k]!]!);
        if (style(tri[0]!.code) !== ROAD_STYLE_CODES['deck-side'] || Math.sign(tri[0]!.n - N - 50) !== sign) continue;
        const es = tri.map((v) => v.e - E);
        if (Math.min(...es) <= x && Math.max(...es) >= x) return true;
      }
      return false;
    };
    const bridge = road([[0, 50, 500], [150, 50, 500]], { carried: true });
    const approach = road([[-60, 50], [0, 50]]);
    // leaves the bridge's end at a small angle, on the ground beside it
    const ramp = (h = 500) => road([[0, 50, h], [100, 60, h], [150, 90, h]], { kind: 'Zufahrt', markings: 'edges' });

    it('has none across the ramp, and all of the rest', () => {
      const n = net([approach, bridge, ramp()]);
      const [deck, side] = [n.lines.find((l) => l.carried)!, n.lines.find((l) => l.kind === 'Zufahrt')!];
      let across = 0;
      let beside = 0;
      for (let x = deck.trim[0] + 0.5; x < 149; x += 1) {
        const at = projectOnLine(side, [E + x, N + 50 + deck.ext]);
        if (Math.abs(at.d - side.ext) < 0.2) continue; // the ramp's own edge
        const on = at.d < side.ext;
        assert.equal(sideAt(n, x, 1), !on, `north side at ${x.toFixed(1)} m`);
        assert.ok(sideAt(n, x, -1), `south side at ${x.toFixed(1)} m`);
        if (on) across++;
        else beside++;
      }
      assert.ok(across > 20 && beside > 20, `${across} m across the ramp, ${beside} m beside it`);
    });

    it('has none across the outer corner of a bend in the ramp', () => {
      const n = net([approach, bridge, road([[0, 50], [20, 58.43], [40, 58.43], [70, 108.36]], { kind: 'Zufahrt', width: 9, markings: 'edges' })]);
      // the mitred corner reaches over the deck's edge further than half the ramp's width from its centreline
      assert.ok(!sideAt(n, 42.25, 1));
      assert.ok(sideAt(n, 50, 1));
    });

    it('keeps them beside a road that ends at a junction before the deck', () => {
      const n = net([road([[75, 10], [75, 43.2]]), road([[20, 43.2], [75, 43.2]], { width: 3.4 }), road([[75, 43.2], [130, 43.2]], { width: 3.4 }), bridge]);
      for (let x = 60; x <= 90; x += 0.5) assert.ok(sideAt(n, x, -1), `${x} m`);
    });

    /** A T-junction at (75, `north`) whose through road runs east and west, its side road south. */
    const tee = (north: number, over: Partial<RoadLine> = {}, h = 500) => [road([[20, north, h], [75, north, h]], over), road([[75, north, h], [130, north, h]], over), road([[75, north, h], [75, north - 40, h]], over)];
    const southEdge = 50 - (3.5 + 0.45);

    it('has none across a junction, also exactly along the centreline of its through road', () => {
      const n = net([bridge, ...tee(southEdge)]);
      for (let x = 65; x <= 85; x += 0.5) assert.ok(!sideAt(n, x, -1), `${x} m`);
    });

    it('keeps them along the outer edge of a junction, as along the roads that meet there', () => {
      // the through road's north shoulder reaches 2 cm past the deck's edge
      const n = net([bridge, ...tee(southEdge - 3.95 + 0.02)]);
      for (let x = 60; x <= 90; x += 0.5) assert.ok(sideAt(n, x, -1), `${x} m`);
    });

    it('keeps them over a junction inside a tunnel', () => {
      const n = net([bridge, ...tee(southEdge - 2, { tunnel: true }, 499.5)]);
      for (let x = 60; x <= 90; x += 0.5) assert.ok(sideAt(n, x, -1), `${x} m`);
    });

    it('keeps them over a road that passes under the deck', () => {
      const n = net([bridge, road([[75, 0, 494], [75, 100, 494]])], () => 494);
      for (const x of [70, 75, 80]) for (const sign of [1, -1] as const) assert.ok(sideAt(n, x, sign), `${x} m`);
    });

    it('keeps them up to the end of a bridge narrower than the road it leads to', () => {
      const n = net([road([[-60, 50], [0, 50]], { width: 11 }), bridge]);
      for (const x of [0.2, 1, 3]) for (const sign of [1, -1] as const) assert.ok(sideAt(n, x, sign), `${x} m`);
    });
  });

  it('lays a junction in the plane of its main road, so a steep side path does not warp it', () => {
    // a 6 % main road east, a footpath climbing north from it at 25 %
    const hill = (e: number, n: number) => 500 + 0.06 * (e - E) + (n > N + 50 ? 0.25 * (n - N - 50) : 0);
    const t = net(
      [road([[0, 50], [100, 50]]), road([[100, 50], [200, 50]]), road([[100, 50], [100, 120]], { kind: '1m Weg', surface: 'path', width: 1.2, markings: 'none' })],
      hill,
    );
    const node = t.nodes.find((x) => x.kind === 'junction')!;
    // the plane: the main road's grade along it and its own bank across (the terrain rises north of it: 5 %, the most a road banks)
    const plane = (p: [number, number]) => hill(p[0], N + 50) + 0.05 * (p[1] - N - 50);
    for (const q of node.patch!) assert.ok(Math.abs(q.h - plane(q.p)) < 0.02, `patch point ${q.h.toFixed(2)} on the main road's plane (${plane(q.p).toFixed(2)})`);
    // the main road runs straight through: its grade stays 6 % across the junction
    for (const l of t.lines.filter((x) => x.width === 7))
      for (let s = 1; s < l.length; s += 2) assert.ok(Math.abs(profileAt(l.profile, s).h - hill(pointAt(l, s)[0], N + 50)) < 0.03);
  });

  it('keeps the level part of a junction as long as with the class widths where a road was measured wider', () => {
    // a main road on a dome, so its profile leaves the junction's plane; the side road is drawn 4 m wider than its class
    const dome = (e: number, n: number) => 500 - 0.004 * (e - E - 100) ** 2 - 0.05 * (n - N - 50);
    const at = (side: Partial<RoadLine>) => net([road([[0, 50], [100, 50]]), road([[100, 50], [200, 50]]), road([[100, 50], [100, 120]], side)], dome);
    const [plain, wide] = [at({ width: 7 }), at({ width: 11, classWidth: 7 })];
    const main = (n: RoadNetwork) => n.lines.find((l) => pointAt(l, 0)[0] === E)!;
    assert.ok(main(wide).trim[1] > main(plain).trim[1] + 1.9, 'the patch is as large as the road is wide');
    for (let s = 50; s <= 100; s++) assert.ok(Math.abs(profileAt(main(wide).profile, s).h - profileAt(main(plain).profile, s).h) < 0.021, `the same heights along the main road at ${s} m`);
  });

  it('fits the terrain to a road that runs out of the network area', () => {
    const n = net([road([[50, 50], [500, 50]])]);
    assert.equal(n.lines[0]!.nodes[1], -1);
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size).fill(500) };
    assert.ok(fitTerrainToRoads(new TerrainPosts(rect, 4, grid), n) > 0);
  });

  it('runs a road onto a bridge over a valley at the bridge height, without dipping into the valley', () => {
    // a 10 % descent onto a level bridge over a 9 m deep valley, with a steep track joining just before it
    const valley = (e: number) => (e < 100 ? 510 - 0.1 * (e - E) : e > 140 ? 500 : 491);
    const n = net(
      [
        road([[0, 50, 510], [98, 50, 500.2]]),
        road([[98, 50, 500.2], [100, 50, 500.2]]),
        road([[100, 50, 500.2], [140, 50, 500.2]], { carried: true }),
        road([[98, 50, 500.2], [98, 52, 500.2], [98, 120, 520.6]], { kind: '3m Strasse', width: 3.4, markings: 'none' }),
      ],
      (e, nn) => valley(e) + (nn > N + 52 ? 0.3 * (nn - N - 52) : 0),
    );
    const bridgeEnd = n.nodes.find((x) => x.ends.some((e) => n.lines[e.line]!.carried) && x.ends.length === 2)!;
    assert.ok(Math.abs(bridgeEnd.h - 500.2) < 0.01, `bridge end held at the bridge height (${bridgeEnd.h.toFixed(2)})`);
    const approach = n.lines.find((l) => !l.carried && l.length > 90 && l.width === 7)!;
    // no point of the approach is below the straight descent minus a few cm (the old profile dipped towards the valley)
    let worstGradeChange = 0;
    let prev: number | undefined;
    for (let s = 2; s <= approach.length; s += 2) {
      const g = (profileAt(approach.profile, s).h - profileAt(approach.profile, s - 2).h) / 2;
      if (prev !== undefined) worstGradeChange = Math.max(worstGradeChange, Math.abs(g - prev));
      prev = g;
    }
    assert.ok(worstGradeChange < 0.02, `grade changes by at most 2 % per 2 m (${(worstGradeChange * 100).toFixed(1)} %)`);
    // the terrain under the bridge is left alone (no road end lowers the valley side past the abutment)
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
    // a real valley 9 m under the deck (the profile above saw the plain 500 m of `valley`)
    const ground = (de: number) => (de < 100 ? 510 - 0.1 * de : de > 140 ? 500 : 491);
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = ground(-20 + (c + 0.5) * 2);
    const posts = new TerrainPosts(rect, 2, grid);
    const before = Float64Array.from(posts.heights);
    fitTerrainToRoads(posts, n);
    for (let j = 0; j <= posts.ny; j++)
      for (let k = 0; k <= posts.nx; k++) {
        const p = posts.post(k, j);
        if (p[0] > E + 104 && p[0] < E + 136) assert.equal(posts.heights[j * (posts.nx + 1) + k], before[j * (posts.nx + 1) + k], 'under the bridge');
      }
  });

  it('meets a tunnel mouth on the road\'s own heights, not the trench of the cutting in front of it', () => {
    // a level road at 500 m into a tunnel at E+100; the terrain dips 3 m in a cutting over the last 30 m before the mouth
    const cutting = (e: number) => (e > E + 70 && e < E + 100 ? 497 : 500);
    const n = net([road([[0, 50], [100, 50]]), road([[100, 50, 500], [180, 50, 500]], { tunnel: true })], (e) => cutting(e));
    const open = n.lines.find((l) => !l.tunnel)!;
    let low = Infinity;
    for (let s = 0; s <= open.length; s += 1) low = Math.min(low, profileAt(open.profile, s).h);
    assert.ok(low > 499.7, `no sag before the mouth (lowest ${low.toFixed(2)} m)`);
  });

  it('cuts higher ground down to a road at a 1:1 slope instead of a stepped wall', () => {
    // a diagonal road on 500 m through ground 3 m higher (the road's own level is its cutting)
    const n = net([road([[10, 10], [190, 190]])], () => 503);
    const flatRoad = net([road([[10, 10], [190, 190]])]);
    // the profile follows the ground: put the road at 500 m as in a cutting
    n.lines[0]!.profile = flatRoad.lines[0]!.profile;
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size).fill(503) };
    const posts = new TerrainPosts(rect, 2, grid);
    fitTerrainToRoads(posts, n);
    let worst = 0;
    for (let j = 0; j <= posts.ny; j++)
      for (let k = 0; k <= posts.nx; k++) {
        const [pe, pn] = posts.post(k, j);
        const along = (pe - E + (pn - N)) / 2;
        if (along < 30 || along > 170) continue;
        const d = Math.abs(pe - E - (pn - N)) / Math.SQRT2;
        const h = posts.heights[j * (posts.nx + 1) + k]!;
        // no wall: never more than 1 m higher per metre further from the road's drawn edge (plus a post spacing of slack)
        worst = Math.max(worst, h - (500 + Math.max(0, d - n.lines[0]!.ext - 2)));
        if (d > 20) assert.equal(h, 503, 'ground well away from the road untouched');
      }
    assert.ok(worst < 0.5, `slope from the road up to the ground (worst ${worst.toFixed(2)} m over 1:1)`);
  });

  it('takes a short open link between tunnel lines into the tunnel', () => {
    // two tunnel carriageways joined inside the mountain by a 1 m piece not marked as tunnel; a longer open road stays open
    const n = net([
      road([[0, 50, 500], [100, 50, 500]], { tunnel: true }),
      road([[100, 50, 500], [101, 50, 500]]),
      road([[101, 50, 500], [180, 50, 500]], { tunnel: true, name: 'Test tunnel' }),
      road([[180, 50, 500], [190, 50, 500]]),
    ], () => 530);
    const link = n.lines.find((l) => Math.abs(l.length - 1) < 0.01)!;
    assert.equal(link.tunnel, true);
    assert.equal(link.name, 'Test tunnel');
    assert.ok(!n.lines.find((l) => Math.abs(l.length - 10) < 0.01)!.tunnel, 'the road out of the mouth stays open');
  });

  it('ends a terrain tile\'s skirt above a tunnel the tile edge crosses', () => {
    // a level tunnel at 500 m under ground at 515 m, east-west through the tile's west and east edges at N+50
    const n = net([road([[-50, 50, 500], [250, 50, 500]], { tunnel: true })], () => 515);
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size).fill(515) };
    const posts = new TerrainPosts(rect, 2, grid);
    const border = skirtBorder(posts.nx);
    const depths = skirtDepths(posts, [n], 20, border);
    const sec = tubeSection(7, n.lines[0]!.ext - n.lines[0]!.hw);
    const over = 515 - (500 + sec.height + 0.5);
    border.forEach(([i, j], k) => {
      const [, pn] = posts.post(i, j);
      const d = Math.abs(pn - (N + 50));
      if (d <= sec.halfWidth + 2) assert.ok(Math.abs(depths[k]! - over) < 1e-6, `over the tube at N+${(pn - N).toFixed(0)}: ${depths[k]}`);
      else if (d > sec.halfWidth + 2 + 2) assert.equal(depths[k], 20, `full skirt away from the tunnel at (${i}, ${j})`);
    });
  });

  it('lowers a hillside that covers a bridge deck, and leaves the valley under a bridge alone', () => {
    // a level bridge at 500 m from E+60 to E+140; the terrain is a 510 m hillside west of E+100 and a 480 m valley east of it
    const hill = (e: number) => (e < E + 100 ? 510 : 480);
    const n = net([road([[0, 50, 500], [60, 50, 500]]), road([[60, 50, 500], [140, 50, 500]], { carried: true })], hill);
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = hill(E - 20 + (c + 0.5) * 2);
    const posts = new TerrainPosts(rect, 2, grid);
    const before = Float64Array.from(posts.heights);
    fitTerrainToRoads(posts, n);
    for (let j = 0; j <= posts.ny; j++)
      for (let k = 0; k <= posts.nx; k++) {
        const [pe, pn] = posts.post(k, j);
        const i = j * (posts.nx + 1) + k;
        if (pe < E + 64 || pe > E + 136 || Math.abs(pn - (N + 50)) > 4) continue;
        if (before[i]! > 500) assert.ok(posts.heights[i]! < 499.3, `hillside under the deck lowered at E+${(pe - E).toFixed(0)} (${posts.heights[i]!.toFixed(2)})`);
        else assert.equal(posts.heights[i], before[i], 'the valley under the bridge');
      }
  });

  it('fits the terrain posts just below the roads, so the terrain never shows through', () => {
    // grades up to about 20 %, with bumps shorter than the smoothing
    const bumpy = (e: number, n: number) => 500 + 1.0 * Math.sin((e - E) / 12) + 0.8 * Math.cos((n - N) / 9) + 0.15 * Math.sin((e - E) / 2.3);
    const n = net([road([[5, 30], [195, 170]]), road([[40, 180], [180, 20]], { kind: '3m Strasse', width: 3.4, markings: 'none' })], bumpy);
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = bumpy(E - 20 + (c + 0.5) * 2, N + 220 - (r + 0.5) * 2);
    for (const spacing of [2, 4, 8]) {
      const posts = new TerrainPosts(rect, spacing, grid);
      const changed = fitTerrainToRoads(posts, n);
      assert.ok(changed > 0);
      let worst = -Infinity;
      for (const l of n.lines)
        for (let s = 0; s <= l.length; s += 0.7)
          for (const u of [-l.ext, -l.hw, 0, l.hw * 0.5, l.ext]) {
            const d = l.pts[1]!;
            const a = l.pts[0]!;
            const len = Math.hypot(d[0] - a[0], d[1] - a[1]);
            const p: [number, number] = [a[0] + ((d[0] - a[0]) * s) / len - ((d[1] - a[1]) * u) / len, a[1] + ((d[1] - a[1]) * s) / len + ((d[0] - a[0]) * u) / len];
            if (p[0] < rect.minE || p[0] > rect.maxE || p[1] < rect.minN || p[1] > rect.maxN) continue;
            worst = Math.max(worst, posts.heightAt(p[0], p[1]) - (surfaceAt(l, s, u) + LIFT));
          }
      assert.ok(worst < 0, `terrain at ${spacing} m posts reaches ${worst.toFixed(3)} m above the drawn road`);
    }
  });

  it('is level across where it goes into a tunnel, whose floor has no cross-fall', () => {
    const hillside = (_: number, n: number): number => 500 + 0.08 * (n - N);
    const [open, tube] = [road([[-100, 0], [0, 0]]), road([[0, 0], [60, 0]], { tunnel: true })];
    for (const lines of [[open, tube], [tube, open], [open, road([[60, 0], [0, 0]], { tunnel: true })]]) {
      const n = net(lines, hillside);
      const bankAt = (tunnel: boolean, e: number): number => {
        const l = n.lines.find((x) => !!x.tunnel === tunnel)!;
        return profileAt(l.profile, Math.abs(e - (l.pts[0]![0] - E))).b;
      };
      for (let e = 0; e <= 60; e += 2) assert.ok(Math.abs(bankAt(true, e)) < 1e-6, `${bankAt(true, e)} in the tunnel at ${e}`);
      assert.ok(Math.abs(bankAt(false, 0)) < 1e-6 && Math.abs(bankAt(false, -60)) > 0.04, `${bankAt(false, 0)} and ${bankAt(false, -60)}`);
      for (let e = -98; e <= 0; e += 2) assert.ok(Math.abs(bankAt(false, e) - bankAt(false, e - 2)) < 0.011, `it turns too fast at ${e}`);
    }
  });

  it('writes centrelines with the driving profile and the shoulder', () => {
    const slope = (e: number) => 500 + 0.04 * (e - E);
    const n = net([road([[-50, 50], [150, 50]]), road([[20, 120, 530], [60, 120, 530]], { carried: true })], slope);
    const { file, length } = roadCentrelines(n, rect, origin);
    assert.equal(file.lines.length, 2);
    assert.ok(Math.abs(length - 190) < 1e-6);
    const [a, b] = file.lines;
    assert.deepEqual(a!.points.slice(0, 1).concat(a!.points.slice(2, 3)), [0, -50], 'clipped to the square, world frame');
    assert.equal(a!.shoulder, 0.45);
    assert.equal(a!.profile![0], 0, 'the profile starts at the piece start');
    assert.ok(Math.abs(a!.profile![1]! - slope(E)) < 0.05, 'the road height where the piece starts');
    assert.ok(Math.abs(a!.points[1]! - a!.profile![1]!) < 0.011, 'points carry the road height');
    assert.equal(b!.carried, true);
    assert.equal(b!.profile![1], 530);
  });
});
