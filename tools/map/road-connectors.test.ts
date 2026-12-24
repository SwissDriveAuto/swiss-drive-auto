import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { mergeConnectors } from './road-connectors.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, directionAt, pointAt, profileAt, projectOnLine, surfaceAt, type NetLine, type RoadNetwork } from './road-network.ts';
import { classifyRoad, type RoadLine } from './roads.ts';
import { writeRoadsGpkg, type RoadFeature } from './test-helpers.ts';
import { readMapFeatures } from './world/navmap.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 };
/** A slope across and along the roads, so a height that does not follow the road beside it shows. */
const slope = (e: number, n: number): number => 500 + 0.03 * (e - E) + 0.04 * (n - N);

const feature = (objektart: string, points: number[][], over: Partial<RoadFeature> = {}): RoadFeature => ({ objektart, points: points.map(([e, n, h]) => [E + e!, N + n!, h ?? slope(E + e!, N + n!)]), ...over });
const connector = (points: number[][]): RoadFeature => feature('Verbindung', points, { belagsart: 'k_W', kunstbaute: 'k_W', richtungsgetrennt: 'k_W', kreisel: 'k_W' });
const motorway = (points: number[][], over: Partial<RoadFeature> = {}): RoadFeature => feature('Autobahn', points, { richtungsgetrennt: 'Wahr', ...over });
const lineOf = (f: RoadFeature): RoadLine => {
  const c = classifyRoad({ belagsart: 'Hart', kunstbaute: 'Keine', ...f }, { tunnels: true });
  assert.ok(typeof c !== 'string');
  return { ...c, points: f.points.flat() };
};
const net = (features: RoadFeature[], heightAt = slope): RoadNetwork => buildRoadNetwork(features.map(lineOf), area, { heightAt });
const ofKind = (n: RoadNetwork, kind: string): NetLine[] => n.lines.filter((l) => l.kind === kind);

// the motorway runs east along its left edge: its carriageway is 5 m to the right (south) of the line
/** Motorway to ramp: an exit south of the carriageway, tied to the motorway's line by a 13 m connector. */
const exit = [motorway([[-250, 0], [0, 0]]), motorway([[0, 0], [250, 0]]), connector([[0, 0], [0, -13]]), feature('Ausfahrt', [[0, -13], [60, -16], [120, -25]])];
/** The same for an entry. */
const entry = [motorway([[-250, 0], [0, 0]]), motorway([[0, 0], [250, 0]]), connector([[0, -13], [0, 0]]), feature('Einfahrt', [[-120, -25], [-60, -16], [0, -13]])];
/** A ramp that ends beside a road in the same direction. */
const merge = [feature('8m Strasse', [[-250, 0], [0, 0]]), feature('8m Strasse', [[0, 0], [250, 0]]), connector([[0, -7], [0, 0]]), feature('Ausfahrt', [[-120, -20], [-60, -11], [0, -7]])];
/** A ramp that ends at a T-junction, tied to it by a connector that goes back sideways. */
const tee = [feature('8m Strasse', [[0, -250], [0, 0]]), feature('8m Strasse', [[0, 0], [0, 250]]), connector([[-6, -5], [0, 0]]), feature('Ausfahrt', [[-150, 0], [-60, -4], [-6, -5]])];

/** The ramp's lines from its free end to the road it joins, as points with the road's height and direction every metre. */
function walk(n: RoadNetwork, kind: string, start: [number, number]): { p: [number, number]; d: [number, number]; h: number }[] {
  const near = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) < 0.02;
  const left = new Set(ofKind(n, kind));
  const out = [];
  let at: readonly number[] = [E + start[0], N + start[1]];
  for (;;) {
    const line = [...left].find((l) => near(l.pts[0]!, at) || near(l.pts[l.pts.length - 1]!, at));
    if (!line) break;
    left.delete(line);
    const forward = near(line.pts[0]!, at);
    const steps = Math.ceil(line.length);
    for (let k = 0; k <= steps; k++) {
      const s = forward ? (line.length * k) / steps : line.length * (1 - k / steps);
      const d = directionAt(line, Math.max(0.001, Math.min(line.length - 0.001, s)));
      out.push({ p: pointAt(line, s), d: (forward ? d : [-d[0], -d[1]]) as [number, number], h: profileAt(line.profile, s).h });
    }
    at = line.pts[forward ? line.pts.length - 1 : 0]!;
  }
  assert.equal(left.size, 0, 'the ramp is one connected road');
  return out;
}

/** Largest turn (degrees) and grade change between neighbouring metres of a walk. */
function roughness(w: ReturnType<typeof walk>): { turn: number; grade: number } {
  let turn = 0;
  let grade = 0;
  let prev: number | undefined;
  for (let i = 1; i < w.length; i++) {
    const [a, b] = [w[i - 1]!, w[i]!];
    turn = Math.max(turn, (Math.acos(Math.max(-1, Math.min(1, a.d[0] * b.d[0] + a.d[1] * b.d[1]))) * 180) / Math.PI);
    const l = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
    if (l < 0.5) continue;
    const g = (b.h - a.h) / l;
    if (prev !== undefined) grade = Math.max(grade, Math.abs(g - prev));
    prev = g;
  }
  return { turn, grade };
}

/** The ramp shares the host's surface where they overlap, starting on its outer (right) edge. */
function sharesHost(n: RoadNetwork, ramp: string, host: string, free: [number, number]): void {
  const w = walk(n, ramp, free);
  const last = w[w.length - 1]!;
  const hosts = ofKind(n, host);
  const nearest = (p: [number, number]) => hosts.map((l) => ({ l, ...projectOnLine(l, p) })).sort((a, b) => a.d - b.d)[0]!;
  const start = nearest(last.p);
  const rampLine = ofKind(n, ramp)[0]!;
  assert.ok(Math.abs(start.u + (start.l.hw - rampLine.hw)) < 0.01, `the ramp's right edge starts on the road's (u ${start.u})`);
  let shared = 0;
  for (const { p, h } of w) {
    const at = nearest(p);
    if (at.d > at.l.hw) continue;
    shared++;
    assert.ok(Math.abs(h - surfaceAt(at.l, at.s, at.u)) < 0.03, 'one surface where they overlap');
  }
  assert.ok(shared >= 15 && shared <= 60, `a short taper (${shared} m)`);
  const r = roughness(w);
  assert.ok(r.turn < 15, `no sideways step (${r.turn}°)`);
  assert.ok(r.grade < 0.03, `no kink in height (${r.grade})`);
}

describe('swissTLM3D connectors', () => {
  it('starts an exit on the right edge of the moved carriageway, with a taper', () => {
    const n = net(exit);
    assert.equal(ofKind(n, 'Verbindung').length, 0);
    sharesHost(n, 'Ausfahrt', 'Autobahn', [120, -25]);
    // the carriageway runs through: no junction patch, nothing trimmed
    assert.ok(n.nodes.every((x) => x.kind !== 'junction' && !x.patch));
  });

  it('ends an entry in the same way', () => {
    sharesHost(net(entry), 'Einfahrt', 'Autobahn', [-120, -25]);
  });

  it('merges a ramp into a road in the same direction', () => {
    const n = net(merge);
    assert.equal(ofKind(n, 'Verbindung').length, 0);
    sharesHost(n, 'Ausfahrt', '8m Strasse', [-120, -20]);
  });

  it('takes a ramp straight to the node of a T-junction', () => {
    const n = net(tee);
    assert.equal(ofKind(n, 'Verbindung').length, 0);
    const node = n.nodes.find((x) => x.kind === 'junction')!;
    assert.deepEqual([node.ends.length, node.p], [3, [E, N]]);
    const w = walk(n, 'Ausfahrt', [-150, 0]);
    assert.deepEqual(w[w.length - 1]!.p, [E, N]);
    assert.ok(roughness(w).turn < 20);
    for (let i = 1; i < w.length; i++) assert.ok(w[i]!.p[0] >= w[i - 1]!.p[0] - 1e-9, 'never back');
  });

  it('leaves no round cap where a ramp starts, in the mesh and in the centrelines', () => {
    const n = net(exit);
    const { lines } = roadCentrelines(n, area, { e0: E, n0: N }).file;
    const ramps = lines.filter((l) => l.kind === 'Ausfahrt');
    // only the ramp's far end is a dead end here
    assert.deepEqual(ramps.flatMap((l) => l.caps).filter(Boolean).length, 1);
    assert.ok(roadMesh(n, area, { e0: E, n0: N }).mesh.indices.length > 0);
  });

  it('carries the taper on a bridge where the motorway is on one, at the deck, not on the ground below', () => {
    const deck = (points: number[][]) => motorway(points.map(([e, n]) => [e!, n!, 520]), { kunstbaute: 'Bruecke' });
    const n = net([motorway([[-250, 0, 520], [-20, 0, 520]]), deck([[-20, 0], [0, 0]]), deck([[0, 0], [250, 0]]), connector([[0, 0, 520], [0, -13, 520]]), feature('Ausfahrt', [[0, -13, 520], [120, -20, 520]], { kunstbaute: 'Bruecke' })], (e) => (e < E - 20 ? 520 : 500));
    const ramps = ofKind(n, 'Ausfahrt');
    assert.deepEqual(ramps.map((l) => l.carried).sort(), [false, true, true]);
    for (const l of ramps.filter((x) => x.carried)) assert.ok(l.profile.h.every((h) => Math.abs(h - 520) < 0.3));
  });

  it('splits a road into two carriageways without a gap or a step', () => {
    const n = net([feature('10m Strasse', [[-200, 0], [0, 0]]), connector([[0, 0], [0, 4]]), connector([[0, 0], [0, -4]]), feature('4m Strasse', [[0, 4], [200, 4]]), feature('4m Strasse', [[0, -4], [200, -4]])]);
    for (const side of [4, -4]) {
      const line = ofKind(n, '4m Strasse').find((l) => l.length < 60 && Math.sign(l.pts[0]![1] - N) === Math.sign(side))!;
      assert.ok(line, 'a taper beside the wide road');
    }
    assert.equal(ofKind(n, 'Verbindung').length, 0);
    assert.ok(n.nodes.filter((x) => Math.abs(x.p[0] - E) < 1).every((x) => x.kind === 'join'));
  });

  it('keeps a connector between two roads that both go on, as a piece of the smaller one', () => {
    const path2 = { belagsart: 'Natur' };
    const n = net([feature('6m Strasse', [[-100, 0], [0, 0]]), feature('6m Strasse', [[0, 0], [100, 0]]), connector([[0, 0], [0, 8]]), feature('2m Weg', [[-100, 8], [0, 8]], path2), feature('2m Weg', [[0, 8], [100, 8]], path2)]);
    assert.equal(ofKind(n, '2m Weg').length, 3);
    assert.equal(n.nodes.filter((x) => x.ends.length === 3).length, 2);
  });

  /** Every ramp goes on forward: no two neighbouring steps of a merged line turn back. */
  const forward = (n: RoadNetwork, kind: string, most = 60): void => {
    for (const l of ofKind(n, kind))
      for (let i = 2; i < l.pts.length; i++) {
        const [a, b, c] = [l.pts[i - 2]!, l.pts[i - 1]!, l.pts[i]!];
        const turn = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
        assert.ok((turn * 180) / Math.PI < most, `turns ${((turn * 180) / Math.PI).toFixed(0)}° at a point`);
      }
  };

  it('does not fold a taper at a bend of the road beside it', () => {
    const n = net([feature('10m Strasse', [[-35, -34], [-13, 0], [0, 0]]), feature('10m Strasse', [[0, 0], [100, 0]]), connector([[0, 0], [0, -15]]), feature('Ausfahrt', [[0, -15], [100, -15]])]);
    forward(n, 'Ausfahrt');
  });

  it('keeps the connector where a straightened road would turn back', () => {
    const n = net([feature('6m Strasse', [[40, -100], [40, 1]]), feature('6m Strasse', [[40, 1], [40, 100]]), connector([[0, 0], [40, 1]]), feature('4m Strasse', [[0, 0], [100, 0]])]);
    forward(n, '4m Strasse');
    assert.ok(n.nodes.some((x) => x.ends.length === 3 && Math.hypot(x.p[0] - E - 40, x.p[1] - N - 1) < 0.01), 'still joined');
  });

  it('joins roads tied to each other by several connectors, in any order', () => {
    const wide = [feature('8m Strasse', [[-100, -8], [0, -8]]), feature('8m Strasse', [[0, -8], [100, -8]])];
    const ties = [connector([[8, 0], [0, 0]]), connector([[0, 0], [0, -8]])];
    for (const order of [ties, [...ties].reverse()]) {
      const n = net([...wide, ...order, feature('6m Strasse', [[0, 0], [0, 100]]), feature('4m Strasse', [[8, 0], [90, 60]])]);
      const near = (kind: string) => ofKind(n, kind)[0]!.nodes.map((k) => n.nodes[k]!).filter((x) => x.ends.length > 1).length;
      assert.ok(near('4m Strasse') >= 1 && near('6m Strasse') >= 1, 'both joined');
    }
    // two connectors one after the other
    const n = net([...wide, connector([[0, 0], [3, -4]]), connector([[0, -8], [3, -4]]), feature('4m Strasse', [[0, 0], [0, 100]])]);
    assert.equal(ofKind(n, '4m Strasse')[0]!.nodes.map((k) => n.nodes[k]!.ends.length).sort().join(), '1,3');
  });

  it('follows a climbing motorway past the node and at an angle to it', () => {
    const climb = (e: number, _n: number) => 500 + 0.1 * (e - E);
    const n = net([motorway([[-250, 0], [0, 0]]), motorway([[0, 0], [250, 0]]), connector([[0, 0], [22, -11]]), feature('Ausfahrt', [[22, -11], [120, -25]])], climb);
    const hosts = ofKind(n, 'Autobahn');
    let checked = 0;
    for (const l of ofKind(n, 'Ausfahrt'))
      for (let s = 1; s < l.length; s += 1)
        for (const u of [-l.hw, 0, l.hw]) {
          const [c, d] = [pointAt(l, s), directionAt(l, s)];
          const p: [number, number] = [c[0] - d[1] * u, c[1] + d[0] * u];
          const at = hosts.map((h) => ({ h, ...projectOnLine(h, p) })).sort((a, b) => a.d - b.d)[0]!;
          if (at.d > at.h.hw) continue;
          checked++;
          assert.ok(Math.abs(surfaceAt(l, s, u) - surfaceAt(at.h, at.s, at.u)) < 0.05, `one surface at ${s.toFixed(0)} m, ${u} m across`);
        }
    assert.ok(checked > 30);
  });

  it('moves nothing but the end of a road that already points at the node', () => {
    const road = [[-200, 0], [150, 0]];
    const n = net([feature('4m Strasse', road), connector([[150, 0], [190, 10]]), feature('6m Strasse', [[190, -100], [190, 10]]), feature('6m Strasse', [[190, 10], [190, 100]])]);
    const line = ofKind(n, '4m Strasse')[0]!;
    // what a neighbouring block draws, which does not see the connector
    for (const e of [-200, 0, 150]) assert.ok(projectOnLine(line, [E + e, N]).d < 1e-6, `moved at ${e}`);
    assert.equal(n.nodes.filter((x) => x.ends.length === 3).length, 1, 'joined');
  });

  it('keeps the taper of a bridge ramp on the motorway while they overlap', () => {
    const n = buildRoadNetwork([motorway([[-250, 0, 500], [0, 0, 500]]), motorway([[0, 0, 500], [250, 0, 500]]), connector([[0, 0, 500], [0, -13, 504]]), feature('Ausfahrt', [[0, -13, 504], [200, -40, 504]], { kunstbaute: 'Bruecke' })].map(lineOf), area, { heightAt: () => 500 });
    const w = walk(n, 'Ausfahrt', [200, -40]);
    const hosts = ofKind(n, 'Autobahn');
    let shared = 0;
    for (const { p, h } of w) {
      if (!hosts.some((l) => projectOnLine(l, p).d < l.hw + ofKind(n, 'Ausfahrt')[0]!.hw - 0.5)) continue;
      shared++;
      assert.ok(Math.abs(h - 500) < 0.1, `on the motorway (${h})`);
    }
    assert.ok(shared > 20);
    for (let i = 1; i < w.length; i++) assert.ok(Math.abs(w[i]!.h - w[i - 1]!.h) < 0.1, 'no step');
  });

  it('does not lift a ramp where the ground dips at its end', () => {
    // level ground with a 4 m dip where the ramp starts, beside the motorway's embankment
    const dip = (e: number, n: number) => 500 - (n < N - 9 ? 4 * Math.max(0, 1 - Math.abs(e - E) / 12) : 0);
    const n = net([motorway([[-250, 0], [0, 0]]), motorway([[0, 0], [250, 0]]), connector([[0, 0], [0, -13]]), feature('Ausfahrt', [[0, -13], [200, -40]])], dip);
    const w = walk(n, 'Ausfahrt', [200, -40]);
    for (const { p, h } of w) assert.ok(h < 500.3 && h > 498.5, `${h.toFixed(2)} m at ${(p[0] - E).toFixed(0)}`);
  });

  it('joins the pieces of a taper where the motorway goes onto a bridge, wherever that is', () => {
    for (let at = -30; at < -2; at += 0.08) {
      const n = net([motorway([[-250, 0], [at, 0]]), motorway([[at, 0], [0, 0]], { kunstbaute: 'Bruecke' }), motorway([[0, 0], [250, 0]]), connector([[0, 0], [0, -13]]), feature('Ausfahrt', [[0, -13], [120, -25]])]);
      // the ramp's far end is the only dead end but the motorway's two
      assert.equal(n.nodes.filter((x) => x.kind === 'end').length, 3, `bridge from ${at.toFixed(2)}`);
      walk(n, 'Ausfahrt', [120, -25]);
    }
  });

  it('opens the edge lines where a ramp joins, and only there', () => {
    // the motorway's shoulder line and its right edge; nothing on its left
    for (const [features, host, lines] of [[exit, 'Autobahn', 2], [merge, '8m Strasse', 1]] as const) {
      const n = net([...features]);
      const hosts = ofKind(n, host).filter((l) => l.openings);
      const open = hosts.flatMap((l) => l.openings!.map((o) => ({ l, ...o })));
      assert.equal(new Set(open.map((o) => o.u0.toFixed(2))).size, lines, host);
      for (const o of open) {
        assert.ok(o.u1 < 0.5, 'on the ramp\'s side');
        assert.ok(o.s1 - o.s0 >= 1 && o.s1 - o.s0 < 60, `${o.s1 - o.s0} m`);
        // the ramp lies under the whole stretch
        for (let s = o.s0 + 0.3; s < o.s1; s += 0.5) {
          const [c, d] = [pointAt(o.l, s), directionAt(o.l, s)];
          const u = Math.max(o.u0, -o.l.ext + 0.05);
          const p: [number, number] = [c[0] - d[1] * u, c[1] + d[0] * u];
          assert.ok(ofKind(n, 'Ausfahrt').some((r) => projectOnLine(r, p).d < r.hw + 0.1), 'no hole in the edge');
        }
      }
      const plain = net(features.filter((f) => f.objektart === host));
      assert.ok(plain.lines.every((l) => !l.openings));
      const count = (x: RoadNetwork) => roadMesh(x, area, { e0: E, n0: N }).mesh.indices.length;
      const without = { ...n, lines: n.lines.map(({ openings: _, ...l }) => l) };
      assert.ok(count(n) > count(without), 'paved over in the mesh');
    }
  });

  it('keeps the edge lines open up to the tip where the two roads part', () => {
    const n = net(exit);
    const ramps = ofKind(n, 'Ausfahrt');
    // the painted edge of the motorway's shoulder line and of the ramp's left line never lies on the other road's lanes
    const painted = (l: NetLine, u: number, others: NetLine[]) => {
      for (let s = 0.5; s < l.length; s += 0.5) {
        if (l.openings?.some((o) => s > o.s0 - 0.5 && s < o.s1 + 0.5 && u > o.u0 && u < o.u1)) continue;
        const [c, d] = [pointAt(l, s), directionAt(l, s)];
        const p: [number, number] = [c[0] - d[1] * u, c[1] + d[0] * u];
        for (const o of others) {
          const at = projectOnLine(o, p);
          assert.ok(at.s < 0.01 || at.s > o.length - 0.01 || at.d > o.hw - 0.3, `a line ${(o.hw - at.d).toFixed(2)} m inside the other road`);
        }
      }
    };
    for (const l of ofKind(n, 'Autobahn')) painted(l, l.hw - 8.1, ramps);
    for (const l of ramps) painted(l, Math.sign(l.pts[1]![0] - l.pts[0]![0]) * (l.hw - 0.25), ofKind(n, 'Autobahn'));
  });

  /** The same roads as two neighbouring blocks see them, cut at E + `at`: each reads its own area and the margin around it. */
  const blocks = (features: RoadFeature[], at: number, margin: number): RoadNetwork[] =>
    [{ ...area, maxE: E + at + margin }, { ...area, minE: E + at - margin }].map((rect) => buildRoadNetwork(features.map(lineOf), rect, { heightAt: () => 500 }));

  it('brings a high ramp down to its taper the same in the next block', () => {
    const high = [motorway([[-290, 0, 500], [-200, 0, 500]]), motorway([[-200, 0, 500], [290, 0, 500]]), connector([[-200, 0, 500], [-200, -13, 515]]), feature('Ausfahrt', [[-200, -13, 515], [290, -60, 515]], { kunstbaute: 'Bruecke' })];
    for (let at = -190; at <= 60; at += 10) {
      const [west, east] = blocks(high, at, 180).map((n) =>
        ofKind(n, 'Ausfahrt').flatMap((l) => {
          for (let s = 0; s < l.length; s += 0.1) if (Math.abs(pointAt(l, s)[0] - E - at) < 0.06) return [profileAt(l.profile, s).h];
          return [];
        })[0]!,
      );
      assert.ok(Math.abs(west! - east!) < 0.1, `${west} m and ${east} m at the edge ${at}`);
    }
  });

  it('brings a high ramp down to its taper over its whole length, also where a deck splits it', () => {
    const roads = (x: number) => [motorway([[-290, 0, 500], [-200, 0, 500]]), motorway([[-200, 0, 500], [290, 0, 500]]), connector([[-200, 0, 500], [-200, -13, 507]]), feature('Ausfahrt', [[-200, -13, 507], [100, -80, 507]]), feature('6m Strasse', [[x, -200, 500], [x, -13 - (x + 200) * 0.223 + 4, 500]])];
    for (const x of [-150, -140, -130, -120]) {
      const n = net(roads(x), () => 500);
      assert.ok(ofKind(n, 'Ausfahrt').some((l) => l.carried), `a deck at ${x}`);
      const w = walk(n, 'Ausfahrt', [100, -80]);
      const steepest = Math.max(...w.slice(1).map((q, i) => (Math.hypot(q.p[0] - w[i]!.p[0], q.p[1] - w[i]!.p[1]) < 0.5 ? 0 : Math.abs(q.h - w[i]!.h))));
      assert.ok(steepest < 0.3, `${steepest} m per metre with the crossing at ${x}`);
    }
  });

  it('opens the edge lines of a fork the same in the next block', () => {
    const fork = [feature('8m Strasse', [[-250, 0], [-100, 0]]), feature('8m Strasse', [[-100, 0], [290, 8]]), feature('8m Strasse', [[-100, 0], [290, -8]])];
    const open = blocks(fork, 0, 60).map((n) => n.lines.filter((l) => l.openings?.some((o) => pointAt(l, o.s0)[0] < E + 1 && pointAt(l, o.s1)[0] > E - 1)).length);
    assert.deepEqual(open, [2, 2]);
  });

  it('lays a short ramp between two tapers the same in any order', () => {
    const at = (e: number, n: number, h: number) => [e, n, h];
    const roads = [motorway([at(-250, 0, 500), at(0, 0, 500)]), motorway([at(0, 0, 500), at(250, 0, 500)]), feature('8m Strasse', [at(-250, -40, 500), at(60, -40, 500)]), feature('8m Strasse', [at(60, -40, 500), at(250, -40, 500)])];
    const ties = [connector([at(0, 0, 500), at(15, -13, 504)]), connector([at(45, -30, 504), at(60, -40, 500)])];
    const ramp = feature('Ausfahrt', [at(15, -13, 504), at(45, -30, 504)], { kunstbaute: 'Bruecke' });
    const heights = [ties, [...ties].reverse()].map((order) => ofKind(net([...roads, ...order, ramp], () => 500), 'Ausfahrt').map((l) => Array.from({ length: 20 }, (_, k) => profileAt(l.profile, (l.length * k) / 19).h.toFixed(3)).join()).sort());
    assert.deepEqual(heights[0], heights[1]);
  });

  it('leaves the edge lines of a road that crosses above or runs apart', () => {
    const n = net([feature('8m Strasse', [[-100, 0], [100, 0]]), feature('8m Strasse', [[-100, 9], [100, 9]]), feature('6m Strasse', [[0, -100, 520], [0, 100, 520]], { kunstbaute: 'Bruecke' })]);
    assert.ok(n.lines.every((l) => !l.openings));
  });

  it('spans two bridge decks with a deck', () => {
    const deck = { kunstbaute: 'Bruecke' };
    const at = (e: number, n: number) => [e, n, 520];
    const n = net([feature('6m Strasse', [at(-100, 0), at(0, 0)], deck), feature('6m Strasse', [at(0, 0), at(100, 0)], deck), connector([at(0, 0), at(0, 30)]), feature('6m Strasse', [at(-100, 30), at(0, 30)], deck), feature('6m Strasse', [at(0, 30), at(100, 30)], deck)], () => 500);
    assert.equal(n.lines.length, 5);
    assert.ok(n.lines.every((l) => l.carried && l.profile.h.every((h) => Math.abs(h - 520) < 0.1)));
  });

  it('leaves the link roads of OpenStreetMap as they are', () => {
    const lines = [...merge.slice(0, 2), feature('Verbindung', [[0, 0], [30, -20]]), feature('Ausfahrt', [[30, -20], [90, -30]])].map(lineOf);
    assert.ok(lines.every((l) => !l.connector));
    assert.deepEqual(mergeConnectors(lines), { lines, tapers: [], square: [] });
    assert.equal(buildRoadNetwork(lines, area, { heightAt: slope }).lines.filter((l) => l.kind === 'Verbindung').length, 1);
  });

  it('draws the ramps to their roads on the map, without the connectors', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'connectors-'));
    try {
      const read = (name: string, features: RoadFeature[]) => {
        const file = path.join(dir, `${name}.gpkg`);
        writeRoadsGpkg(file, features);
        return readMapFeatures(file, area).flatMap((f) => (f.kind === 'line' ? [f] : []));
      };
      const lines = read('exit', exit);
      assert.deepEqual([...new Set(lines.map((l) => l.cls))].sort(), ['motorway', 'ramp']);
      const onMotorway = (p: number[]) => Math.abs(p[1]! - N) < 0.01;
      const ramps = lines.filter((l) => l.cls === 'ramp');
      assert.ok(ramps.some((l) => onMotorway(l.points.slice(0, 2)) || onMotorway(l.points.slice(-2))), 'the ramp starts on the motorway');
      const t = read('tee', tee);
      assert.deepEqual(t.find((l) => l.cls === 'ramp')!.points.slice(-2), [E, N]);
      assert.equal(t.length, 3);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it('leave a road that splits where it is, and bring its two halves to it', () => {
    // the halves end 1.4 m beside it
    const halves = (over: Partial<RoadFeature>): RoadFeature[] => [
      feature('Autostrasse', [[-250, 0], [0, 0]], over),
      connector([[0, 0], [0, -1.4]]),
      connector([[0, 1.4], [0, 0]]),
      feature('Autostrasse', [[0, -1.4], [60, -5], [250, -5]], over),
      feature('Autostrasse', [[0, 1.4], [60, 5], [250, 5]], over),
    ];
    const road = mergeConnectors(halves({}).map(lineOf));
    assert.deepEqual(road.lines[0]!.points.slice(-3, -1), [E, N]);
    assert.equal(road.tapers.length, 2, 'both halves begin on it');
    const [whole, a, b, ...more] = mergeConnectors(halves({ kunstbaute: 'Tunnel' }).map(lineOf)).lines;
    assert.equal(more.length, 0);
    assert.deepEqual(whole!.points.slice(-3, -1), [E, N]);
    for (const l of [a!, b!]) {
      assert.deepEqual(l.points.slice(0, 2), [E, N]);
      // over a long way: no bend for who drives fast
      assert.ok(Math.abs(Math.atan2(l.points[4]! - N, l.points[3]! - E)) < (8 * Math.PI) / 180);
    }
  });
});
