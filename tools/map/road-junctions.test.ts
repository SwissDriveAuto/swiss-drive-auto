import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RoadNetwork as DrivenRoads } from '../../viewer/src/roadnet.ts';
import type { Rect } from '../lib/geometry.ts';
import type { Grid } from './raster.ts';
import { roadCentrelines } from './road-mesh.ts';
import { buildRoadNetwork, fitTerrainToRoads, MAX_BANK_RATE, pointAt, profileAt, TRANSITION_RADIUS, type NetLine, type NetNode, type RoadNetwork } from './road-network.ts';
import { roadReport } from './road-report.ts';
import type { RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area: Rect = { minE: E - 100, minN: N - 100, maxE: E + 300, maxN: N + 300 };
const square: Rect = { minE: E, minN: N, maxE: E + 200, maxN: N + 200 };

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({
  kind: '3m Strasse',
  surface: 'paved',
  width: 3.4,
  carried: false,
  markings: 'none',
  axisOffset: 0,
  points: points.map(([de, dn, h]) => [E + de!, N + dn!, h ?? 500]).flat(),
  ...over,
});
const wide = { kind: '4m Strasse', width: 5 } as const;
const net = (lines: RoadLine[], heightAt: (e: number, n: number) => number): RoadNetwork => buildRoadNetwork(lines, area, { heightAt });
const junction = (n: RoadNetwork): NetNode => n.nodes.find((x) => x.kind === 'junction')!;
/** The line through (de, dn) (a point of it, relative to the fictional corner). */
const lineAt = (n: RoadNetwork, de: number, dn: number): NetLine => n.lines.find((l) => l.pts.some((p) => Math.hypot(p[0] - E - de, p[1] - N - dn) < 0.01) && l.pts.some((p) => Math.hypot(p[0] - E - de, p[1] - N - dn) > 1))!;

/** Height of a route made of lines in order (each as it is digitised or reversed), every `step` m from its start, and its bank to the left of travel. */
function route(parts: { line: NetLine; reversed: boolean }[], step = 0.5): { h: number[]; b: number[] } {
  const h: number[] = [];
  const b: number[] = [];
  for (const { line, reversed } of parts)
    for (let d = h.length ? step : 0; d <= line.length + 1e-9; d += step) {
      const k = profileAt(line.profile, reversed ? line.length - d : d);
      h.push(k.h);
      b.push(reversed ? -k.b : k.b);
    }
  return { h, b };
}
/** Largest change of grade between neighbouring 2 m stretches (sampled every 0.5 m), per metre. */
const worstCurvature = (h: number[]): number => {
  let worst = 0;
  for (let i = 4; i + 4 < h.length; i++) worst = Math.max(worst, Math.abs(h[i + 4]! - 2 * h[i]! + h[i - 4]!) / 4);
  return worst;
};

describe('road junctions on slopes', () => {
  it('keeps the grade of a steep through road across a junction with a wider level side road', () => {
    // a 15 % street falling east; a wider road ends on it from the north, level along the contour
    const hill = (e: number) => 500 - 0.15 * (e - E);
    const n = net([road([[0, 50], [100, 50]]), road([[100, 50], [200, 50]]), road([[100, 50], [100, 150]], wide)], hill);
    const node = junction(n);
    assert.ok(Math.abs(node.h - hill(E + 100)) < 0.05, `node at ${node.h.toFixed(2)}, terrain ${hill(E + 100).toFixed(2)}`);
    const { h } = route([
      { line: lineAt(n, 0, 50), reversed: false },
      { line: lineAt(n, 200, 50), reversed: false },
    ]);
    // the grade stays 15 % everywhere along it, in particular across the junction (it was levelled before)
    for (let i = 4; i < h.length; i++) assert.ok(Math.abs((h[i]! - h[i - 4]!) / 2 + 0.15) < 0.005, `grade ${((h[i]! - h[i - 4]!) / 2).toFixed(3)} at ${i / 2} m`);
    // the patch lies in that slope
    for (const q of node.patch!) assert.ok(Math.abs(q.h - hill(q.p[0])) < 0.03, `patch point ${q.h.toFixed(2)} vs ${hill(q.p[0]).toFixed(2)}`);
    // the side road is level across the slope at the junction and stays level
    const side = lineAt(n, 100, 150);
    assert.ok(Math.abs(profileAt(side.profile, 0).h - node.h) < 0.01);
  });

  it('bends a steep side road onto the through road over a vertical curve, keeping its grade continuous', () => {
    // a 6 % road east across a 20 % slope (so it banks at the most, 5 %); a side road climbs the slope north from it
    const hill = (e: number, nn: number) => 500 + 0.06 * (e - E) + 0.2 * (nn - N - 50);
    const n = net([road([[0, 50], [100, 50]]), road([[100, 50], [200, 50]]), road([[100, 50], [100, 180]])], hill);
    const side = lineAt(n, 100, 180);
    const { h } = route([{ line: side, reversed: false }]);
    const curvature = worstCurvature(h);
    assert.ok(curvature < 1.25 / TRANSITION_RADIUS, `side road bends at 1/${(1 / curvature).toFixed(0)} m`);
    // it reaches its own grade beyond the bend
    assert.ok(Math.abs((profileAt(side.profile, 90).h - profileAt(side.profile, 80).h) / 10 - 0.2) < 0.01);
  });

  it('keeps both grades at a crossing of equal roads', () => {
    // grades 8 % east and 5 % north
    const plane = (e: number, nn: number) => 500 + 0.08 * (e - E) + 0.05 * (nn - N);
    const six = { kind: '6m Strasse', width: 7 } as const;
    const n = net([road([[0, 100], [100, 100]], six), road([[100, 100], [200, 100]], six), road([[100, 0], [100, 100]], six), road([[100, 100], [100, 200]], six)], plane);
    const node = junction(n);
    for (const q of node.patch!) assert.ok(Math.abs(q.h - plane(q.p[0], q.p[1])) < 0.02, `patch point ${q.h.toFixed(3)} vs ${plane(q.p[0], q.p[1]).toFixed(3)}`);
    for (const [a, b, grade] of [
      [lineAt(n, 0, 100), lineAt(n, 200, 100), 0.08],
      [lineAt(n, 100, 0), lineAt(n, 100, 200), 0.05],
    ] as const) {
      const { h } = route([
        { line: a, reversed: false },
        { line: b, reversed: false },
      ]);
      for (let i = 40; i < h.length - 40; i++) assert.ok(Math.abs((h[i]! - h[i - 4]!) / 2 - grade) < 0.004, `grade ${((h[i]! - h[i - 4]!) / 2).toFixed(3)} instead of ${grade}`);
    }
  });

  it('carries a through road over a short line between two junctions', () => {
    // a 12 % street with side roads 6 m apart, one north, one south
    const hill = (e: number) => 500 + 0.12 * (e - E);
    const n = net([road([[0, 50], [100, 50]]), road([[100, 50], [106, 50]]), road([[106, 50], [200, 50]]), road([[100, 50], [100, 150]], wide), road([[106, 50], [106, -40]], wide)], hill);
    assert.equal(n.nodes.filter((x) => x.kind === 'junction').length, 2);
    const { h } = route([
      { line: lineAt(n, 0, 50), reversed: false },
      { line: n.lines.find((l) => l.length < 10)!, reversed: false },
      { line: lineAt(n, 200, 50), reversed: false },
    ]);
    for (let i = 4; i < h.length; i++) assert.ok(Math.abs((h[i]! - h[i - 4]!) / 2 - 0.12) < 0.005, `grade ${((h[i]! - h[i - 4]!) / 2).toFixed(3)} at ${i / 2} m`);
  });

  it('runs a dead end out at its own grade', () => {
    const hill = (e: number) => 500 + 0.1 * (e - E);
    const l = net([road([[20, 50], [120, 50]])], hill).lines[0]!;
    assert.ok(Math.abs((profileAt(l.profile, l.length).h - profileAt(l.profile, l.length - 4).h) / 4 - 0.1) < 0.005);
    assert.ok(Math.abs(profileAt(l.profile, l.length).h - hill(E + 120)) < 0.05);
  });

  it('keeps the side tilt continuous along a road whose lines are digitised in opposite directions', () => {
    // the slope across the road turns from 4 % up on the north to 4 % up on the south within 30 m
    const across = (e: number) => 0.04 * Math.cos(((e - E - 100) / 30) * Math.PI) * (Math.abs(e - E - 100) < 30 ? 1 : -1);
    const terrain = (e: number, nn: number) => 500 + across(e) * (nn - N - 50) + 0.02 * Math.sin((e - E) / 5) * (nn - N - 50);
    // the second line runs westwards, from its far end back to the join
    const n = net([road([[0, 50], [100, 50]]), road([[200, 50], [100, 50]])], terrain);
    const { b } = route([
      { line: lineAt(n, 0, 50), reversed: false },
      { line: lineAt(n, 200, 50), reversed: true },
    ]);
    for (let i = 1; i < b.length; i++) assert.ok(Math.abs(b[i]! - b[i - 1]!) / 0.5 <= MAX_BANK_RATE * 1.05, `bank changes by ${((b[i]! - b[i - 1]!) / 0.5).toFixed(4)} per m at ${i / 2} m`);
    // the same bank on both sides of the join, in the direction of travel
    const at = b.length / 2;
    assert.ok(Math.abs(b[Math.floor(at)]! - b[Math.ceil(at)]!) < 0.003);
  });

  it('writes no zero-length profile segments', () => {
    const hill = (e: number) => 500 + 0.13 * (e - E);
    const n = net([road([[0, 50], [61.004, 50]]), road([[61.004, 50], [150.003, 50.002]]), road([[61.004, 50], [61.004, 140]])], hill);
    const { file } = roadCentrelines(n, square, origin);
    for (const l of file.lines) {
      for (let i = 3; i < l.profile!.length; i += 3) assert.ok(l.profile![i]! > l.profile![i - 3]!, `stations ${l.profile![i - 3]} and ${l.profile![i]}`);
      for (let i = 3; i < l.points.length; i += 3) assert.ok(Math.hypot(l.points[i]! - l.points[i - 3]!, l.points[i + 2]! - l.points[i - 1]!) > 0);
    }
  });

  it('leaves no hole in the driven road where a square cuts off a short piece, or where a line is short', () => {
    // one road of three lines, the middle one 0.3 m long; the squares meet 0.3 m before the first join, across the road at an angle
    const n = net([road([[0, 0], [100, 60]], wide), road([[100, 60], [100.26, 60.15]], wide), road([[100.26, 60.15], [200, 118]], wide)], () => 500);
    const cut = E + 99.74;
    const roads = new DrivenRoads();
    for (const [id, square] of [
      ['west', { minE: E - 20, minN: N - 50, maxE: cut, maxN: N + 200 }],
      ['east', { minE: cut, minN: N - 50, maxE: E + 220, maxN: N + 200 }],
    ] as const)
      roads.addTile(id, roadCentrelines(n, square, origin).file);
    for (const side of [-2.4, 0, 2.4])
      for (let x = 95; x < 105; x += 0.05) {
        const y = 60 + (x - 100) * 0.59 + side * 1.16;
        const g = roads.groundAt(x + E - origin.e0, origin.n0 - (y + N), 500, 495);
        assert.ok(g !== undefined && Math.abs(g - 500) < 0.05, `${g} at ${x.toFixed(2)}, ${side} m beside the middle`);
      }
  });

  it('leaves no hole in the floor of a tunnel that bends at the edge of a square, for no wheel', () => {
    // the edge cuts the tunnel 0.14 m after a bend (one side has a short piece at its end), 40 m under a hill
    const bend: [number, number][] = [[3, 11], [100, 60.37], [200, 118.13]];
    const n = net([road(bend, { ...wide, carried: true, tunnel: true })], () => 500);
    const cut = E + 100.12;
    const roads = new DrivenRoads();
    for (const [id, square] of [
      ['west', { minE: E - 20, minN: N - 50, maxE: cut, maxN: N + 200 }],
      ['east', { minE: cut, minN: N - 50, maxE: E + 220, maxN: N + 200 }],
    ] as const)
      roads.addTile(id, roadCentrelines(n, square, origin).file);
    // wheels up to 2 m to both sides, 2 mm at a time, there and back
    for (let side = -2; side <= 2; side += 0.25)
      for (const way of [1, -1])
        for (let i = -1000; i <= 1000; i++) {
          const x = 100.12 + way * i * 0.002;
          const y = 60.44 + (x - 100.12) * 0.5776 + side * 1.155;
          const g = roads.groundAt(x + E - origin.e0, origin.n0 - (y + N), 500, 540, undefined, 'tunnel');
          assert.ok(g !== undefined && Math.abs(g - 500) < 0.05, `${g} at ${x.toFixed(3)}, ${side} m beside the middle`);
        }
  });

  it('fits the terrain under a sloped junction: nothing pokes through the patch, no pit beside it', () => {
    const hill = (e: number, nn: number) => 500 - 0.15 * (e - E) + 0.04 * (nn - N);
    const n = net([road([[0, 50], [100, 50]]), road([[100, 50], [200, 50]]), road([[100, 50], [100, 150]], wide), road([[100, 50], [160, -10]])], hill);
    const node = junction(n);
    const size = 120;
    const grid: Grid = { minE: E - 20, maxN: N + 220, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = hill(E - 20 + (c + 0.5) * 2, N + 220 - (r + 0.5) * 2);
    for (const spacing of [2, 4, 8]) {
      const posts = new TerrainPosts(square, spacing, grid);
      fitTerrainToRoads(posts, n);
      // every point of the patch fan: the terrain is below it, and not far below
      const ring = node.patch!;
      let above = -Infinity;
      let below = 0;
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]!;
        const b = ring[(k + 1) % ring.length]!;
        for (let u = 0; u <= 1; u += 0.1)
          for (let v = 0; u + v <= 1; v += 0.1) {
            const p: [number, number] = [node.p[0] + (a.p[0] - node.p[0]) * u + (b.p[0] - node.p[0]) * v, node.p[1] + (a.p[1] - node.p[1]) * u + (b.p[1] - node.p[1]) * v];
            const h = node.h + (a.h - node.h) * u + (b.h - node.h) * v;
            const t = posts.heightAt(p[0], p[1]);
            above = Math.max(above, t - h);
            below = Math.max(below, h - t);
          }
      }
      assert.ok(above < 0, `terrain at ${spacing} m posts reaches ${above.toFixed(3)} m above the patch`);
      assert.ok(below < 0.15 + 0.15 * spacing, `terrain at ${spacing} m posts falls ${below.toFixed(2)} m below the patch`);
    }
    // the plane goes on along every arm past the node: its posts follow the patch's slope, not the node's height
    const arm = lineAt(n, 160, -10);
    assert.ok(Math.abs(profileAt(arm.profile, 0).h - node.h) < 0.01 && pointAt(arm, 0)[0] === node.p[0]);
  });
});

describe('road report', () => {
  it('counts the roads that lie on each other at different heights, not a bridge nor two of one height', () => {
    const line = (z: number, h: number, width = 9) => ({ kind: '8m Strasse', surface: 'paved' as const, width, carried: false, points: [0, h, z, 100, h, z], profile: [0, h, 0, 100, h, 0] });
    const apart = (...lines: ReturnType<typeof line>[]) => roadReport(lines, []).apart;
    assert.deepEqual(apart(line(0, 500), line(4, 501.5)), { pairs: 1, length: 200, largest: 1.5 }, 'both middles lie on the other road');
    const none = { pairs: 0, length: 0, largest: 0 };
    for (const [z, h] of [[4, 500.3], [4, 506], [7, 501.5]] as const) assert.deepEqual(apart(line(0, 500), line(z, h)), none, `${z} m beside it at ${h} m`);
  });
  const file = (h: (x: number) => number, at: number[]) => {
    const line = (x0: number, x1: number) => {
      const s: number[] = [];
      for (let x = x0; x <= x1 + 1e-9; x += 2) s.push(x - x0, h(x), 0);
      return { kind: '3m Strasse', surface: 'paved' as const, width: 3.4, carried: false, points: [x0, h(x0), 0, x1, h(x1), 0], profile: s };
    };
    return { lines: [line(-60, 0), line(0, 60), { ...line(0, 0), points: [0, h(0), 0, 0, h(0), 40], profile: [0, h(0), 0, 40, h(0), 0] }], junctions: at.map((x) => ({ points: [x, h(x), 0, x + 1, h(x), 0, x, h(x), 1, x - 1, h(x), 0] })) };
  };
  it('counts a junction levelled on a slope, and none on an even one', () => {
    // −15 %, levelled over 4 m at the node
    const level = (x: number) => 500 - 0.15 * (Math.abs(x) < 4 ? 0 : x - Math.sign(x) * 4);
    const f = file(level, [0]);
    const r = roadReport(f.lines, f.junctions);
    assert.equal(r.crossings.junction, 1);
    assert.equal(r.levelled.junction, 1);
    assert.equal(r.breaks.junction, 1);
    assert.ok(r.acceleration.crossing > 5);
    const even = file((x) => 500 - 0.15 * x, [0]);
    const r2 = roadReport(even.lines, even.junctions);
    assert.equal(r2.levelled.junction + r2.breaks.junction, 0);
    assert.ok(r2.curvature.crossing < 1e-6);
  });
});
