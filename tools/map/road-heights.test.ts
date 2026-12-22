import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RoadNetwork as DrivenRoads } from '../../viewer/src/roadnet.ts';
import type { Rect } from '../lib/geometry.ts';
import type { Grid } from './raster.ts';
import { roadCentrelines } from './road-mesh.ts';
import { ownHeightAt } from './road-heights.ts';
import { buildRoadNetwork, fitTerrainToRoads, pointAt, profileAt, projectOnLine, type NetLine, type RoadNetwork } from './road-network.ts';
import { coverBuried, type RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 400, minN: N - 400, maxE: E + 400, maxN: N + 400 };
type Ground = (e: number, n: number) => number;

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({
  kind: '6m Strasse',
  surface: 'paved',
  width: 7,
  carried: false,
  markings: 'none',
  axisOffset: 0,
  points: points.map(([de, dn, h]) => [E + de!, N + dn!, h ?? 500]).flat(),
  ...over,
});
/** The network on a terrain given around the fictional origin. */
const build = (lines: RoadLine[], ground: Ground): RoadNetwork => buildRoadNetwork(lines, area, { heightAt: (e, n) => ground(e - E, n - N) });
/** The road's height at a point, on the line that passes there. */
function heightOver(net: RoadNetwork, e: number, n: number, of: (l: NetLine) => boolean = () => true): number {
  let best = { d: Infinity, h: Number.NaN };
  for (const l of net.lines) {
    if (!of(l)) continue;
    const at = projectOnLine(l, [E + e, N + n]);
    if (at.d < best.d) best = { d: at.d, h: profileAt(l.profile, at.s).h };
  }
  assert.ok(best.d < 0.5, `a road at ${e}, ${n}`);
  return best.h;
}
/** How far the profiles leave the lines' own heights, m. */
const offOwn = (lines: NetLine[]): number => Math.max(...lines.flatMap((l) => Array.from({ length: Math.ceil(l.length) + 1 }, (_, s) => Math.abs(profileAt(l.profile, Math.min(s, l.length)).h - ownHeightAt(l, Math.min(s, l.length))))));
const between = (x: number, a: number, b: number): boolean => x > a && x < b;

describe('Road heights near structures', () => {
  it('leaves a bridge level, over the hump of its abutment, and is back on the terrain further on', () => {
    // a bridge from 0 to 40; the terrain model has a hump of 1.5 m in front of it, and lies 0.3 m over the line everywhere else
    const ground: Ground = (e) => (between(e, -20, 0) ? 501.5 : between(e, 0, 40) ? 490 : 500.3);
    const net = build([road([[-200, 0], [0, 0]]), road([[0, 0], [40, 0]], { carried: true }), road([[40, 0], [200, 0]])], ground);
    for (let e = -28; e <= 68; e += 2) assert.ok(Math.abs(heightOver(net, e, 0) - 500) < 0.06, `level at ${e}: ${heightOver(net, e, 0)}`);
    for (const e of [-90, 130]) assert.ok(Math.abs(heightOver(net, e, 0) - 500.3) < 0.02, `on the terrain at ${e}: ${heightOver(net, e, 0)}`);
  });

  it('goes on with its own heights over a node, into every road there', () => {
    // the road is cut 10 m from the bridge, where a side road leaves it; the hump covers all of it
    const ground: Ground = (e, n) => (between(e, -26, 0) && n < 26 ? 501.5 : between(e, 0, 40) ? 490 : 500);
    const net = build([road([[-200, 0], [-10, 0]]), road([[-10, 0], [0, 0]]), road([[0, 0], [40, 0]], { carried: true }), road([[-10, 0], [-10, 150]], { width: 5 })], ground);
    assert.ok(offOwn(net.lines) < 0.1, `off its own heights by ${offOwn(net.lines)}`);
  });

  it('keeps its own heights all the way between two bridges', () => {
    // 100 m between them, in two pieces, on terrain 2 m too high in the middle, beyond the reach of either bridge alone
    const ground: Ground = (e) => (between(e, 40, 60) ? 502 : between(e, 0, 100) ? 500 : 490);
    const bridge = { carried: true };
    const net = build([road([[-40, 0], [0, 0]], bridge), road([[0, 0], [45, 0]]), road([[45, 0], [100, 0]]), road([[100, 0], [140, 0]], bridge)], ground);
    assert.ok(offOwn(net.lines) < 0.02, `off its own heights by ${offOwn(net.lines)}`);
    // one bridge alone does not reach so far
    const single = build([road([[-40, 0], [0, 0]], bridge), road([[0, 0], [100, 0]])], (e) => (between(e, 60, 90) ? 502 : 500));
    assert.ok(heightOver(single, 78, 0) > 501, String(heightOver(single, 78, 0)));
  });

  it('puts a junction beside a bridge at the height of its node, without a hole', () => {
    // three roads and a bridge meet at 0,0; the hole under the bridge reaches 12 m past its end
    const ground: Ground = (e, n) => (Math.hypot(e, n) < 12 || (between(e, 0, 40) && Math.abs(n) < 12) ? 495 : 500);
    const net = build([road([[0, 0], [40, 0]], { carried: true }), road([[-150, 0], [0, 0]]), road([[0, 0], [0, 150]]), road([[0, -150], [0, 0]])], ground);
    const node = net.nodes.find((x) => x.kind === 'junction')!;
    assert.ok(Math.abs(node.h - 500) < 0.02, `node at ${node.h}`);
    assert.ok(node.patch!.every((p) => Math.abs(p.h - 500) < 0.05));
    assert.ok(offOwn(net.lines) < 0.05, `off its own heights by ${offOwn(net.lines)}`);
  });

  it('takes the slope of a junction from its main road, not from a footbridge', () => {
    const net = build([road([[-150, 0], [0, 0]]), road([[0, 0], [150, 0]]), road([[0, 0, 500], [0, 30, 509]], { width: 1.2, kind: '1m Weg', surface: 'path', carried: true })], () => 500);
    assert.ok(offOwn(net.lines.filter((l) => l.width === 7)) < 0.05);
  });

  it('fades the same where the network is cut elsewhere, as in the next block', () => {
    // a narrow rise in the terrain where the fade starts
    const ground: Ground = (e) => 503 + Math.max(0, 7 - Math.abs(e + 57) * 2.3);
    const at = (from: number): number => heightOver(build([road([[from, 0], [0, 0]]), road([[0, 0], [40, 0]], { carried: true })], ground), -75, 0);
    assert.ok(Math.abs(at(-390) - at(-201)) < 0.03, `${at(-390)} and ${at(-201)}`);
  });

  it('keeps a road down under a marked bridge where the terrain model has the bank', () => {
    const net = build([road([[-200, 0, 507], [-10, 0, 507]]), road([[-10, 0, 507], [10, 0, 507]], { carried: true }), road([[10, 0, 507], [200, 0, 507]]), road([[0, -200], [0, 200]])], (_, n) => (Math.abs(n) < 12 ? 507 : 500));
    const lower = net.lines.find((l) => l.length > 390)!;
    assert.ok(offOwn([lower]) < 0.05, `off its own heights by ${offOwn([lower])}`);
  });

  it('keeps a road down under a wide bridge where the bank begins beside its middle', () => {
    const wide = { width: 20 };
    const net = build([road([[-200, 0, 507], [-10, 0, 507]], wide), road([[-10, 0, 507], [10, 0, 507]], { ...wide, carried: true }), road([[10, 0, 507], [200, 0, 507]], wide), road([[0, -200], [0, 200]], { width: 7 })], (_, n) => (n > 4 && n < 14 ? 516 : 500));
    const lower = net.lines.find((l) => l.length > 390)!;
    assert.ok(profileAt(lower.profile, 207).h < 500.1, String(profileAt(lower.profile, 207).h));
  });

  it('keeps the lower road down under a bridge also where one of its nodes lies at the crossing', () => {
    // at a small angle, with the bank along the whole bridge
    const lower = [road([[-200, -10], [0, 0]], { width: 7 }), road([[0, 0], [200, 10]], { width: 7 })];
    const net = build([road([[-200, 0, 507], [200, 0, 507]], { width: 11, carried: true }), ...lower], (_, n) => (Math.abs(n) < 7 ? 518 : 500));
    for (let e = -90; e <= 90; e += 5) assert.ok(heightOver(net, e, e / 20, (l) => !l.carried) < 500.2, `at ${e}`);
  });

  it('does not lengthen the fade for ground that is off only where the own heights hold', () => {
    // a hump 15 m past the bridge that crosses near the road's start; from there on the terrain is 1 m off
    const bridge = [road([[15, -200, 510], [15, 200, 510]], { carried: true, width: 4 })];
    const net = build([...bridge, road([[0, 0], [200, 0]])], (e) => (e > 32 && e < 38 ? 507 : e < 25 ? 503 : 501));
    assert.ok(Math.abs(heightOver(net, 100, 0) - 501) < 0.05, String(heightOver(net, 100, 0)));
  });

  it('leaves the terrain as it is for lines without heights', () => {
    const net = build([road([[-200, 0, Number.NaN], [0, 0, Number.NaN]]), road([[0, 0], [40, 0]], { carried: true })], () => 500);
    assert.ok(Math.abs(heightOver(net, -100, 0) - 500) < 0.02);
  });
});

describe('Roads over others that are not marked as bridges', () => {
  // a motorway on a bank at 507 over a road at 500; the terrain model has a hole of 16 m where the road runs through
  const hole: Ground = (e, n) => (Math.abs(n) < 15 && Math.abs(e) > 8 ? 507 : 500);
  const motorway = road([[-200, 0, 507], [200, 0, 507]], { kind: 'Autobahn', width: 11 });
  const below = (over: Partial<RoadLine> = {}): RoadLine[] => [road([[0, -200], [0, -20]]), road([[0, -20], [0, 20]], over), road([[0, 20], [0, 200]])];
  const isMotorway = (l: NetLine): boolean => l.kind === 'Autobahn';

  it('keeps a motorway level over an underpass, on a deck with the road open under it', () => {
    const net = build([motorway, ...below({ covered: 'underpass' })], hole);
    const upper = net.lines.filter(isMotorway);
    assert.deepEqual(upper.map((l) => l.carried), [false, true, false]);
    const deck = upper[1]!;
    assert.ok(pointAt(deck, 0)[0] < E - 6 && pointAt(deck, deck.length)[0] > E + 6 && deck.length < 30, `a deck of ${deck.length} m`);
    assert.ok(offOwn(upper) < 0.05, `the motorway leaves its heights by ${offOwn(upper)}`);
    assert.ok(net.lines.filter((l) => !isMotorway(l)).every((l) => !l.carried && !l.tunnel));
    assert.ok(Math.abs(heightOver(net, 0, 0, (l) => !isMotorway(l)) - 500) < 0.05);

    // the terrain: under the lower road's surface below the deck, up at the motorway beside it
    const rect: Rect = { minE: E - 60, minN: N - 60, maxE: E + 60, maxN: N + 60 };
    const size = 80;
    const grid: Grid = { minE: E - 80, maxN: N + 80, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = hole(-80 + (c + 0.5) * 2, 80 - (r + 0.5) * 2);
    const posts = new TerrainPosts(rect, 2, grid);
    fitTerrainToRoads(posts, net);
    for (let n = -14; n <= 14; n += 2) for (const e of [-3, 0, 3]) assert.ok(posts.heightAt(E + e, N + n) < 500, `open under the deck at ${e}, ${n}: ${posts.heightAt(E + e, N + n)}`);
    for (const e of [-30, -20, 20, 30]) for (const n of [-5, 0, 5]) assert.ok(Math.abs(posts.heightAt(E + e, N + n) - 507) < 0.15, `ground under the motorway at ${e}, ${n}: ${posts.heightAt(E + e, N + n)}`);

    // a car drives along both
    const { file } = roadCentrelines(net, rect, { e0: E, n0: N });
    const roads = new DrivenRoads(file.lines);
    const drive = (at: (s: number) => [number, number], from: number): number[] => {
      let y = from;
      return Array.from({ length: 101 }, (_, k) => {
        const [e, n] = at(k - 50);
        return (y = roads.groundAt(e, -n, y, posts.heightAt(E + e, N + n))!);
      });
    };
    for (const y of drive((s) => [s, 2], 507)) assert.ok(Math.abs(y - 507) < 0.05, `the car on the motorway at ${y}`);
    for (const y of drive((s) => [1, s], 500)) assert.ok(Math.abs(y - 500) < 0.05, `the car on the road below at ${y}`);
  });

  it('does the same over a road without any tag', () => {
    const net = build([motorway, ...below()], hole);
    assert.deepEqual(net.lines.filter(isMotorway).map((l) => l.carried), [false, true, false]);
  });

  it('carries the deck on past a node into the roads there', () => {
    // the motorway's line is cut 3 m from the middle of the road below
    const net = build([road([[-200, 0, 507], [3, 0, 507]], { kind: 'Autobahn', width: 11 }), road([[3, 0, 507], [200, 0, 507]], { kind: 'Autobahn', width: 11 }), ...below({ covered: 'underpass' })], hole);
    const upper = net.lines.filter(isMotorway);
    assert.deepEqual(upper.map((l) => l.carried).sort(), [false, false, true, true]);
    assert.ok(offOwn(upper) < 0.05);
  });

  it('keeps the lower road down as far as the deck reaches over it, where they cross at a small angle', () => {
    // at 6 degrees; the terrain model has the hole only at the crossing itself
    const net = build([motorway, road([[-200, -21], [200, 21]])], (e) => (Math.abs(e) < 10 ? 500 : 507));
    const deck = net.lines.find((l) => l.carried)!;
    const lower = net.lines.find((l) => !isMotorway(l))!;
    for (let s = 0; s <= deck.length; s += 5) {
      const under = projectOnLine(lower, pointAt(deck, s));
      assert.ok(under.d > 12 || profileAt(lower.profile, under.s).h < 500.1, `the road ${under.d.toFixed(1)} m beside the deck's middle at ${profileAt(lower.profile, under.s).h}`);
    }
  });

  it('ends a deck 100 m from the crossing, so the next block builds the same', () => {
    const net = build([road([[-390, 0, 507], [390, 0, 507]], { kind: 'Autobahn', width: 11 }), road([[-390, -3], [390, 3]])], () => 500);
    const deck = net.lines.find((l) => l.carried)!;
    assert.ok(deck.length > 190 && deck.length <= 200, String(deck.length));
  });

  it('follows forks that meet again once, not once per way through them', () => {
    // 24 pairs of parallel lanes in the width of the road below: 2 to the 24 ways
    const lanes = Array.from({ length: 24 }, (_, i) => [0.5, -0.5].map((n) => road([[i, 0, 507], [i + 0.5, n, 507], [i + 1, 0, 507]], { width: 3 }))).flat();
    const start = performance.now();
    const net = build([road([[-100, 0, 507], [0, 0, 507]], { width: 3 }), ...lanes, road([[-1, -100], [-1, 100]], { width: 60 })], () => 500);
    assert.ok(net.lines.some((l) => l.carried));
    assert.ok(performance.now() - start < 5000);
  });

  it('builds no deck where the ground carries the road: over a tunnel, at a crossing on one level, over a road less than 3 m lower', () => {
    const lines = [motorway, ...below({ covered: 'underpass' })];
    const buried: Ground = (_, n) => (Math.abs(n) < 15 ? 507 : 500);
    coverBuried(lines, (e, n) => buried(e - E, n - N));
    assert.ok(lines[2]!.tunnel);
    assert.ok(!build(lines, buried).lines.some((l) => l.carried));
    assert.ok(!build([road([[-200, 0], [200, 0]]), ...below()], () => 500).lines.some((l) => l.carried));
    assert.ok(!build([road([[-200, 0, 502.5], [200, 0, 502.5]]), ...below({ covered: 'underpass' })], () => 500).lines.some((l) => l.carried));
  });
});
