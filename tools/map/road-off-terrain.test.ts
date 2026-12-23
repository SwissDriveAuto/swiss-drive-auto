import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import type { Grid } from './raster.ts';
import { ownHeightAt } from './road-heights.ts';
import { buildRoadNetwork, fitTerrainToRoads, pointAt, profileAt, type NetLine, type NetworkOptions, type RoadNetwork } from './road-network.ts';
import { classifyRoad, type RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 500, minN: N - 500, maxE: E + 500, maxN: N + 500 };
type Ground = (e: number, n: number) => number;

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, markings: 'none', axisOffset: 0, points: points.map(([e, n, h]) => [E + e!, N + n!, h ?? 500]).flat(), ...over });
const MOTORWAY: Partial<RoadLine> = { kind: 'Ausfahrt', width: 6, motorway: true };
/** A ramp along the x axis at the height `z`, with a point every 20 m. */
const ramp = (from: number, to: number, z: (e: number) => number, over: Partial<RoadLine> = {}): RoadLine => road(Array.from({ length: (to - from) / 20 + 1 }, (_, k) => [from + k * 20, 0, z(from + k * 20)]), { ...MOTORWAY, ...over });
const build = (lines: RoadLine[], ground: Ground, over: Partial<NetworkOptions> = {}, rect = area): RoadNetwork => buildRoadNetwork(lines, rect, { heightAt: (e, n) => ground(e - E, n - N), ...over });
/** The height at e along the lines of the x axis, over their own. */
const offAt = (net: RoadNetwork, e: number, of: (l: NetLine) => boolean = () => true): number => {
  const l = net.lines.find((x) => of(x) && x.pts.every((p) => p[1] === N) && x.pts[0]![0] <= E + e && x.pts.at(-1)![0] >= E + e)!;
  const s = E + e - l.pts[0]![0];
  return profileAt(l.profile, s).h - ownHeightAt(l, s);
};
const most = (net: RoadNetwork, from: number, to: number): number => Math.max(...Array.from({ length: to - from + 1 }, (_, k) => Math.abs(offAt(net, from + k))));
/** Terrain posts of 2 m on the ground, fitted to the roads. */
const fitted = (net: RoadNetwork, ground: Ground): TerrainPosts => {
  const size = 200;
  const grid: Grid = { minE: E - 200, maxN: N + 200, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = ground(-200 + (c + 0.5) * 2, 200 - (r + 0.5) * 2);
  const posts = new TerrainPosts({ minE: E - 160, minN: N - 160, maxE: E + 160, maxN: N + 160 }, 2, grid);
  fitTerrainToRoads(posts, net);
  return posts;
};
/** The largest change of grade over 4 m along the lines of the x axis. */
const kink = (net: RoadNetwork, from: number, to: number, z: Ground): number => {
  const h = (e: number): number => offAt(net, e) + z(e, 0);
  let k = 0;
  for (let e = from; e <= to; e++) k = Math.max(k, Math.abs(h(e - 4) + h(e + 4) - 2 * h(e)) / 4);
  return k;
};

describe('Motorways off the terrain', () => {
  // falls evenly by 4 %; the ground dips 3 m below it from -60 to 60
  const z = (e: number): number => 500 - 0.04 * e;
  const dip: Ground = (e) => z(e) - (Math.abs(e) < 60 ? 3 : 0);

  it('keeps a ramp on an unmarked structure at its survey heights, on a deck over the ground', () => {
    const net = build([ramp(-300, 300, z)], dip);
    assert.deepEqual(net.lines.map((l) => l.carried), [false, true, false]);
    const deck = net.lines[1]!;
    assert.ok(Math.abs(pointAt(deck, 0)[0] - (E - 60)) < 3 && Math.abs(deck.length - 120) < 5, `from ${pointAt(deck, 0)[0] - E}, ${deck.length} m`);
    assert.ok(most(net, -295, 295) < 0.05, `off by ${most(net, -295, 295)}`);
    const posts = fitted(net, dip);
    // the ground stays under the deck, and carries the road beside it
    for (const e of [-50, 0, 50]) assert.ok(Math.abs(posts.heightAt(E + e, N) - dip(e, 0)) < 0.1, `at ${e}`);
    for (const e of [-70, 70]) assert.ok(Math.abs(posts.heightAt(E + e, N) - z(e)) < 0.15, `at ${e}`);
  });

  it('leaves every other road on the ground', () => {
    const net = build([ramp(-300, 300, z, { kind: '8m Strasse', motorway: false })], dip);
    assert.ok(net.lines.every((l) => !l.carried));
    assert.ok(Math.abs(offAt(net, 0) + 3) < 0.05);
  });

  it('cuts the ground where the road is below it', () => {
    const hill: Ground = (e) => z(e) + (Math.abs(e) < 60 ? 4 : 0);
    const net = build([ramp(-300, 300, z)], hill);
    assert.ok(net.lines.every((l) => !l.carried));
    assert.ok(most(net, -295, 295) < 0.05, `off by ${most(net, -295, 295)}`);
    const posts = fitted(net, hill);
    for (const e of [-50, 0, 50]) for (const n of [-3, 0, 3]) assert.ok(posts.heightAt(E + e, N + n) < z(e), `on the road at ${e}, ${n}`);
    // a slope up to the ground beside it, no wall
    for (let n = 6; n < 20; n += 2) assert.ok(posts.heightAt(E, N + n + 2) - posts.heightAt(E, N + n) < 2.1);
    assert.ok(Math.abs(posts.heightAt(E, N + 30) - hill(0, 30)) < 0.05);
  });

  it('goes from the survey to the terrain without a kink, where the two part slowly', () => {
    // the ground sinks away to 2 m and stays 0.9 m low on one side
    const ground: Ground = (e) => 500 - (e > 40 ? 0.9 : e < -140 ? 0 : e < -40 ? (e + 140) / 50 : 2 - ((e + 40) / 80) * 1.1);
    const net = build([ramp(-300, 300, () => 500)], ground);
    assert.ok(most(net, -100, 60) < 0.05, `off by ${most(net, -100, 60)}`);
    assert.ok(Math.abs(offAt(net, 250) + 0.9) < 0.05, `on the ground at the end: ${offAt(net, 250)}`);
    assert.ok(kink(net, -290, 290, () => 500) < 0.01, `kink ${kink(net, -290, 290, () => 500)}`);
  });

  it('goes on over a node, also into a road of another class', () => {
    // two pieces with a stretch of 4 m each, and a side road from their node
    const ground: Ground = (e, n) => (Math.abs(e) < 4 && Math.abs(n) < 40 ? 496 : 500);
    const level = (): number => 500;
    const net = build([ramp(-300, 0, level), ramp(0, 300, level), road([[0, 0], [0, 200]], { width: 5 })], ground);
    assert.ok(most(net, -295, 295) < 0.1, `off by ${most(net, -295, 295)}`);
    const side = net.lines.find((l) => l.width === 5)!;
    assert.ok(!side.carried);
    for (let s = 0; s < 30; s++) assert.ok(Math.abs(profileAt(side.profile, s).h - 500) < 0.1, `the side road at ${s}: ${profileAt(side.profile, s).h}`);
  });

  it('ends its deck before a junction, where the roads meet on raised ground', () => {
    const ground: Ground = (e) => (e < 0 ? 500 : 497);
    const net = build([ramp(-300, 100, () => 500), road([[100, -100], [100, 0]]), road([[100, 0], [100, 100]])], ground);
    const deck = net.lines.find((l) => l.carried)!;
    assert.ok(Math.abs(pointAt(deck, deck.length)[0] - (E + 80)) < 0.5, `ends at ${pointAt(deck, deck.length)[0] - E}`);
    const node = net.nodes.find((n) => n.kind === 'junction')!;
    assert.ok(Math.abs(node.h - 500) < 0.05, `junction at ${node.h}`);
    assert.ok(Math.abs(fitted(net, ground).heightAt(E + 100, N) - 500) < 0.15);
  });

  it('builds one deck over a hole with bars in it', () => {
    const net = build([ramp(-300, 300, () => 500)], (e) => (Math.abs(e) < 9 && Math.abs(e) > 1 ? 497 : 499.8));
    assert.equal(net.lines.filter((l) => l.carried).length, 1);
    assert.ok(Math.abs(offAt(net, 0)) < 0.05);
  });

  it('follows an even terrain where the survey line is the uneven one', () => {
    const wrong = (e: number): number => 500 + (Math.abs(e) < 100 ? 1.5 + (Math.round(e / 20) % 2 ? 0.7 : 0) : 0);
    const net = build([ramp(-300, 300, wrong)], () => 500);
    assert.ok(net.lines.every((l) => !l.carried));
    assert.ok(Math.abs(offAt(net, 0) + wrong(0) - 500) < 0.05);
  });

  it('follows an even terrain between two points far apart, where nobody measured the road', () => {
    // over the top of a round hill, 2.5 m above the straight line
    const hill: Ground = (e) => 500 - (e * e) / 1000;
    const net = build([road([-300, -150, -50, 50, 150, 300].map((e) => [e, 0, hill(e, 0)]), MOTORWAY)], hill);
    assert.ok(net.lines.every((l) => !l.carried));
    assert.ok(offAt(net, 100) > 2, String(offAt(net, 100)));
  });

  it('needs detailed heights', () => {
    const net = build([ramp(-300, 300, z)], dip, { detailedAt: () => Number.NaN });
    assert.ok(net.lines.every((l) => !l.carried));
    assert.ok(Math.abs(offAt(net, 0) + 3) < 0.05);
  });

  it('is the same in the national roads up to the edge of the detailed heights', () => {
    // the edge runs through the dip; beyond it the national heights are 5 m off
    const known: Ground = (e, n) => (e < 0 ? dip(e, n) : Number.NaN);
    const detailed = build([ramp(-300, 300, z)], known);
    const national = build([ramp(-300, 300, z)], (e, n) => (e < 0 ? dip(e, n) : z(e) - 5), { detailedAt: (e, n) => known(e - E, n - N) });
    assert.deepEqual(national.lines.map((l) => l.carried), detailed.lines.map((l) => l.carried));
    for (let e = -200; e <= 0; e += 5) assert.ok(Math.abs(offAt(national, e) - offAt(detailed, e)) < 0.02, `at ${e}: ${offAt(national, e)} and ${offAt(detailed, e)}`);
    // further on, the national road lies on the national terrain
    assert.ok(Math.abs(offAt(national, 250) + 5) < 0.05);
  });

  it('reads surveyed motorways from the data, not the estimates of an import', () => {
    const of = (objektart: string, verkehrsbedeutung: string): boolean | undefined => {
      const c = classifyRoad({ objektart, belagsart: 'Hart', kunstbaute: 'Keine', verkehrsbedeutung });
      assert.ok(typeof c !== 'string');
      return c.motorway;
    };
    for (const kind of ['Autobahn', 'Autostrasse', 'Einfahrt', 'Ausfahrt', 'Zufahrt']) assert.equal(of(kind, 'Hochleistungsstrasse'), true, kind);
    assert.equal(of('Raststaette', 'k_W'), true);
    // what an import writes
    assert.equal(of('Autobahn', 'Durchgangsstrasse'), undefined);
    for (const kind of ['Ausfahrt', 'Zufahrt']) assert.equal(of(kind, 'k_W'), undefined, kind);
    assert.equal(of('10m Strasse', 'Hochleistungsstrasse'), undefined, 'another class');
  });

  it('is the same where the network is cut elsewhere, as in the next block', () => {
    const west = build([ramp(-300, 300, z)], dip, {}, { ...area, maxE: E + 107 });
    const east = build([ramp(-300, 300, z)], dip, {}, { ...area, minE: E - 101 });
    for (let e = -55; e <= 60; e += 5) assert.ok(Math.abs(offAt(west, e) - offAt(east, e)) < 0.011, `at ${e}`);
    const ends = (net: RoadNetwork): number[] => net.lines.filter((l) => l.carried).flatMap((l) => [pointAt(l, 0)[0], pointAt(l, l.length)[0]]);
    ends(west).forEach((v, i) => assert.ok(Math.abs(v - ends(east)[i]!) < 0.01));
  });

  /** What the networks of two blocks that share the edge at e = 0 differ by near it, m. Each sees `reach` past the edge. */
  const apart = (line: RoadLine, ground: Ground, reach: number): number => {
    const wide = { ...area, minE: E - 3000, maxE: E + 3000 };
    const [west, east] = [build([line], ground, {}, { ...wide, maxE: E + reach }), build([line], ground, {}, { ...wide, minE: E - reach })];
    return Math.max(...Array.from({ length: 121 }, (_, k) => Math.abs(offAt(west, k - 60) - offAt(east, k - 60))));
  };

  it('judges how even a long stretch is near each place, so two blocks agree', () => {
    // 3 m above flat ground; the survey is even up to 700 m, and uneven further east
    const line = ramp(-2000, 2000, (e) => 500 + (e > 700 ? (Math.round(e / 20) % 2 ? 0.35 : -0.35) : 0));
    const ground: Ground = () => 497;
    assert.ok(apart(line, ground, 640) < 0.011, `they differ by ${apart(line, ground, 640)} m`);
    const net = build([line], ground, {}, { ...area, minE: E - 2500, maxE: E + 2500 });
    assert.ok(Math.abs(offAt(net, 0)) < 0.05, 'the even part keeps its heights');
    assert.ok(Math.abs(offAt(net, 1510)) > 2, 'the uneven part does not');
  });

  it('does not take the point where a block cuts a line for a surveyed one', () => {
    // one straight line between two points 1000 m apart, over a smooth dip
    const dale: Ground = (e) => 500 - 2.5 * Math.sin(Math.PI * Math.max(0, Math.min(1, (e + 350) / 1000)));
    const line = road([[-700, 0, 500], [-350, 0, 500], [650, 0, 500], [1000, 0, 500]], MOTORWAY);
    assert.ok(apart(line, dale, 430) < 0.03, `they differ by ${apart(line, dale, 430)} m`);
    assert.ok(build([line], dale, {}, { ...area, maxE: E + 430 }).lines.every((l) => !l.carried));
  });

  it('gives a taper a deck only where the road it lies on has one', () => {
    const connector = (from: number[], to: number[]): RoadLine => road([from, to], { kind: 'Verbindung', width: 0, connector: true });
    const lines = (host: number): RoadLine[] => [ramp(-300, 0, () => host, { kind: 'Autobahn', width: 11 }), ramp(0, 300, () => host, { kind: 'Autobahn', width: 11 }), connector([0, 0, host], [0, -12, host + 2]), road([[0, -12, host + 2], [60, -14, host + 2], [300, -60, host + 2]], MOTORWAY)];
    const flat: Ground = () => 500;
    const net = build(lines(500), flat);
    // the taper runs back beside the motorway from the ramp's start
    const taper = (n: RoadNetwork): NetLine[] => n.lines.filter((l) => l.kind === 'Ausfahrt' && l.pts.every((p) => p[0] <= E + 0.1));
    assert.ok(taper(net).length > 0);
    assert.ok(taper(net).every((l) => !l.carried), 'on the ground beside a motorway on the ground');
    for (const e of [-24, -14]) for (const n of [-4, 4]) assert.ok(fitted(net, flat).heightAt(E + e, N + n) > 499.8, `the ground at ${e}, ${n}: ${fitted(net, flat).heightAt(E + e, N + n)}`);
    // the motorway 3 m above the ground carries it
    assert.ok(taper(build(lines(503), flat)).some((l) => l.carried));
  });

  it('leaves a taper on the ground where only another bridge passes over its road', () => {
    const connector = road([[0, 0, 500], [0, -12, 500]], { kind: 'Verbindung', width: 0, connector: true });
    const lines = [ramp(-300, 0, () => 500, { kind: 'Autobahn', width: 11 }), ramp(0, 300, () => 500, { kind: 'Autobahn', width: 11 }), connector, road([[0, -12, 500], [60, -14, 500], [300, -60, 500]], MOTORWAY)];
    const bridge = road([[-15, -100, 508], [-15, 100, 508]], { carried: true });
    // the terrain model has the bridge's bank on the motorway, and falls away beside it, under the taper
    const ground: Ground = (e, n) => (n < -6 && e > -40 && e < 0 ? 497 : n > -4 && Math.abs(e + 15) < 6 ? 502 : 500);
    const taper = (net: RoadNetwork): NetLine[] => net.lines.filter((l) => l.kind === 'Ausfahrt' && l.pts.every((p) => p[0] <= E + 0.1));
    for (const all of [lines, [...lines, bridge]]) {
      const net = build(all, ground);
      assert.ok(taper(net).length > 0 && taper(net).every((l) => !l.carried), `on the ground ${all === lines ? 'without' : 'with'} the bridge`);
    }
  });

  it('fades at each end of a long stretch by what lies there, so two blocks agree', () => {
    // the ground is 0.4 m off the survey before the stretch and 0.9 m after it, which only the east block sees
    const ground: Ground = (e) => (e < 60 ? 500.4 : e < 900 ? 503 : 500.9);
    const line = ramp(-2000, 2000, () => 500);
    assert.ok(apart(line, ground, 600) < 0.03, `they differ by ${apart(line, ground, 600)} m`);
  });

  it('runs evenly over both ends of a deck', () => {
    const steep = (e: number): number => 500 - 0.07 * e;
    const net = build([ramp(-300, 300, steep)], (e) => steep(e) - (Math.abs(e) < 60 ? 3 : 0));
    assert.equal(net.lines.filter((l) => l.carried).length, 1);
    const h = (e: number): number => offAt(net, e) + steep(e);
    for (let e = -90; e <= 90; e++) assert.ok(Math.abs((h(e + 1) - h(e - 1)) / 2 + 0.07) < 0.006, `grade ${(h(e + 1) - h(e - 1)) / 2} at ${e}`);
  });

  it('ends its deck before a sharp bend too, which is a patch', () => {
    const ground: Ground = () => 497;
    const net = build([ramp(-300, 100, () => 500), road([[100, 0], [100, 300]], MOTORWAY)], ground);
    const node = net.nodes.find((n) => n.kind === 'junction')!;
    assert.equal(node.ends.length, 2);
    assert.ok(node.ends.every((e) => !net.lines[e.line]!.carried), 'on the ground');
    assert.ok(net.lines.some((l) => l.carried));
    assert.ok(Math.abs(fitted(net, ground).heightAt(E + 100, N) - 500) < 0.15);
  });

  it('changes nothing beside a marked bridge, where a road has its own heights anyway', () => {
    const bridge = (motorway: boolean): NetLine[] => build([ramp(-300, 0, () => 500, { motorway }), ramp(0, 40, () => 500, { carried: true, motorway }), ramp(40, 300, () => 500, { motorway })], (e) => (e > -20 && e < 60 ? 494 : 500)).lines;
    assert.deepEqual(bridge(true), bridge(false));
  });
});
