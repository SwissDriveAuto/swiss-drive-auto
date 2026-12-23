import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, pointAt, profileAt, projectOnLine, type NetLine } from './road-network.ts';
import { carriagewayShifts, SHIFT_LENGTH, shiftCarriageways } from './road-shift.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from './roads.ts';

// fictional coordinates; the roads run east, so a carriageway lies south of its line
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 600, minN: N - 300, maxE: E + 600, maxN: N + 300 };

const line = (objektart: string, points: number[][], over: Partial<RoadAttributes> = {}): RoadLine => {
  const c = classifyRoad({ objektart, belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr', ...over }, { tunnels: true });
  assert.ok(typeof c !== 'string');
  return { ...c, points: points.flatMap(([e, n, h]) => [E + e!, N + n!, h ?? 500]) };
};
const connector = (points: number[][]): RoadLine => line('Verbindung', points, { belagsart: 'k_W', kunstbaute: 'k_W', richtungsgetrennt: 'k_W' });
const first = (l: RoadLine): number[] => [l.points[0]! - E, l.points[1]! - N];
const last = (l: RoadLine): number[] => [l.points[l.points.length - 3]! - E, l.points[l.points.length - 2]! - N];
const near = (a: readonly number[], b: readonly number[], d = 0.01): boolean => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) < d;
/** How far south of N a line that runs east is at E + e. */
const southAt = (l: RoadLine, e: number): number => {
  for (let i = 3; i < l.points.length; i += 3) {
    const [a, b] = [l.points[i - 3]! - E, l.points[i]! - E];
    if (e < a || e > b) continue;
    return N - (l.points[i - 2]! + ((l.points[i + 1]! - l.points[i - 2]!) * (e - a)) / (b - a));
  }
  return assert.fail(`no point at ${e}`);
};

describe('carriageways beside their lines', () => {
  it('go on from a motorway to an expressway, whose offset is a metre smaller', () => {
    const [m, x] = shiftCarriageways([line('Autobahn', [[-400, 0], [0, 0]]), line('Autostrasse', [[0, 0], [400, 0]]), connector([[0, 0], [0, -13]])]) as [RoadLine, RoadLine];
    assert.ok(near(last(m), first(x)) && near(last(m), [0, -4.5]), `they meet halfway (${last(m)} ${first(x)})`);
    assert.ok(near(first(m), [-400, -5]) && near(last(x), [400, -4]));
  });

  it('come back to their line before a road that is not moved, in a curve for 120 km/h', () => {
    for (const other of [line('Ausfahrt', [[0, 0], [200, 0]]), line('Autostrasse', [[0, 0], [200, 0]], { richtungsgetrennt: 'Falsch' })]) {
      const [m, o] = shiftCarriageways([line('Autobahn', [[-400, 0], [0, 0]]), other]) as [RoadLine, RoadLine];
      assert.deepEqual(o.points, other.points, 'the other road stays');
      assert.ok(near(last(m), first(o)));
      assert.ok(Math.abs(southAt(m, -SHIFT_LENGTH - 5) - 5) < 1e-6, 'further back the carriageway is where it was');
      for (let e = -SHIFT_LENGTH - 20; e <= -20; e += 5) {
        const bend = Math.abs(southAt(m, e + 10) - 2 * southAt(m, e) + southAt(m, e - 10)) / 100;
        assert.ok(bend < 1 / 750, `a curve of ${1 / bend} m at ${e}`);
      }
    }
    // the same at the start of a carriageway
    const [r, m] = shiftCarriageways([line('Einfahrt', [[-200, 0], [0, 0]]), line('Autobahn', [[0, 0], [400, 0]])]) as [RoadLine, RoadLine];
    assert.ok(near(last(r), first(m)) && near(last(m), [400, -5]));
  });

  it('come back to their lines where a two-way road splits over short connectors', () => {
    for (const kind of ['Autobahn', 'Autostrasse']) {
      const two = line('Autostrasse', [[0, 0], [300, 0]], { richtungsgetrennt: 'Falsch' });
      const eastbound = line(kind, [[-400, -1], [0, -1]]);
      const westbound = line(kind, [[0, 1], [-400, 1]]);
      const ties = [connector([[0, 0], [0, -1]]), connector([[0, 1], [0, 0]])];
      const [e, w] = shiftCarriageways([eastbound, westbound, two, ...ties]) as [RoadLine, RoadLine];
      assert.ok(near(last(e), [0, -1]) && near(first(w), [0, 1]), `${kind}: ${last(e)} ${first(w)}`);
      assert.ok(near(first(e), [-400, -1 - e.axisOffset]) && near(last(w), [-400, 1 + w.axisOffset]));
      // the network: both and the two-way road in one node, and none is bent sideways for it
      const net = buildRoadNetwork([eastbound, westbound, two, ...ties], area, { heightAt: () => 500 });
      for (const { pts } of net.lines)
        for (const [e, n] of [pts[0]!, pts[pts.length - 1]!] as unknown as [number, number][]) if (Math.abs(e - E) < 5) assert.ok(Math.hypot(e - E, n - N) < 1.1, `an end at ${e - E},${n - N}`);
    }
    // a longer connector leads into a carriageway beside: the offset stays; so it does before another carriageway
    const beside = line('Autobahn', [[-400, -9], [400, -9]]);
    assert.ok(near(last(shiftCarriageways([line('Autobahn', [[-400, 0], [0, 0]]), beside, connector([[0, 0], [0, -9]])])[0]!), [0, -5]));
    const split = [line('Autobahn', [[-400, 0], [0, 0]]), line('Autobahn', [[0, -3], [400, -3]]), line('Ausfahrt', [[0, -3], [200, -9]]), connector([[0, 0], [0, -3]])];
    assert.ok(near(last(shiftCarriageways(split)[0]!), [0, -5]));
  });

  it('move the same however the data cuts the line', () => {
    const ramp = line('Ausfahrt', [[0, 0], [200, 0]]);
    const whole = shiftCarriageways([line('Autobahn', [[-400, 0], [0, 0]]), ramp])[0]!;
    const cut = shiftCarriageways([line('Autobahn', [[-400, 0], [-60, 0]]), line('Autobahn', [[-60, 0], [-40, 0]]), line('Autobahn', [[-40, 0], [0, 0]]), ramp]);
    assert.ok(near(last(cut[0]!), first(cut[1]!)) && near(last(cut[1]!), first(cut[2]!)));
    for (const [l, e] of [[cut[0]!, -200], [cut[0]!, -80], [cut[1]!, -50], [cut[2]!, -20]] as const) assert.ok(Math.abs(southAt(l, e) - southAt(whole, e)) < 0.01, `at ${e}`);
  });

  it('keep to their line where two such ends are too close, and their offset where only a connector is', () => {
    const short = line('Autobahn', [[0, 0], [100, 0]]);
    assert.deepEqual(shiftCarriageways([line('Einfahrt', [[-200, 0], [0, 0]]), short, line('Ausfahrt', [[100, 0], [300, 0]])])[1]!.points, short.points);
    const [m] = shiftCarriageways([line('Autobahn', [[-400, 0], [0, 0]]), connector([[0, 0], [0, -13]])]);
    assert.deepEqual(m!.points, line('Autobahn', [[-400, -5], [0, -5]]).points);
  });

  it('leave the carriageways of a fork in one point, and those of a road that splits at its end', () => {
    const fork = shiftCarriageways([line('Autobahn', [[-400, 0], [0, 0]]), line('Autobahn', [[0, 0], [400, 20]]), line('Autobahn', [[0, 0], [300, -60]])]);
    assert.ok(near(last(fork[0]!), first(fork[1]!)) && near(last(fork[0]!), first(fork[2]!)));
    const split = shiftCarriageways([line('Autostrasse', [[-400, 0], [0, 0]], { richtungsgetrennt: 'Falsch' }), line('Autostrasse', [[0, 0], [400, -4]]), line('Autostrasse', [[400, 4], [0, 0]])]);
    assert.ok(near(first(split[1]!), [0, 0]) && near(last(split[2]!), [0, 0]));
    assert.ok(last(split[1]!)[1]! < -7 && first(split[2]!)[1]! > 7, 'each to its own side');
  });

  it('come back all the way where the class changes just as the way back begins', () => {
    // near zero, where the two lengths can be the same number
    for (let x = 200; x < 220; x++) {
      const flat = (a: number, b: number, axisOffset: number) => ({ points: [a, 0, 0, b, 0, 0], axisOffset });
      const [, held] = carriagewayShifts([flat(0, x, 5), flat(x, x + SHIFT_LENGTH / 2, 4), flat(x + SHIFT_LENGTH / 2, 900, 0)]);
      assert.ok(Math.abs(held!.at(SHIFT_LENGTH / 2)) < 1e-6, `${held!.at(SHIFT_LENGTH / 2)} m left with the change at ${x}`);
    }
  });

  it('leave a fork in one point when an arm soon comes back to its line, also without a carriageway before it', () => {
    const arms = [line('Autostrasse', [[0, 0], [400, 0]]), line('Autostrasse', [[0, 0], [80, -10]]), line('Ausfahrt', [[80, -10], [200, -40]])];
    const [m, a, b, r] = shiftCarriageways([line('Autostrasse', [[-400, 0], [0, 0]]), ...arms]) as [RoadLine, RoadLine, RoadLine, RoadLine];
    assert.ok(near(last(m), [0, -4]) && near(first(a), [0, -4]) && near(first(b), [0, -4]) && near(last(b), first(r)), `${[last(m), first(a), first(b), last(b)]}`);
    const [c, d] = shiftCarriageways([line('Autobahn', [[0, 0], [300, 90]]), line('Autobahn', [[0, 0], [300, -90]])]) as [RoadLine, RoadLine];
    assert.ok(near(first(c), first(d)), `${first(c)} ${first(d)}`);
  });

  it('leave a fork in the same point whatever the order of the roads', () => {
    const roads = [line('Autobahn', [[0, 0], [400, 60]]), line('Autostrasse', [[0, 0], [400, -60]]), line('Autostrasse', [[0, 0], [400, 0]])];
    const starts = [[0, 1, 2], [2, 1, 0], [1, 2, 0]].map((order) => shiftCarriageways(order.map((i) => roads[i]!)).map(first));
    for (const p of starts.flat()) assert.ok(near(p, starts[0]![0]!, 1e-6), `${starts.join(' | ')}`);
  });

  it('keep the length and the direction of a line that is short for its bend', () => {
    for (const leg of [5, 1]) {
      const source = line('Autobahn', [[0, 0], [leg, 0], [leg, -leg]]);
      const p = shiftCarriageways([source])[0]!;
      const [a, b] = [first(p), last(p)] as [number[], number[]];
      assert.ok((b[0]! - a[0]!) * leg - (b[1]! - a[1]!) * leg > 0, `legs of ${leg} m: ${a} to ${b}`);
      // an end it shares stays there
      const [before, joined] = shiftCarriageways([line('Autobahn', [[-200, 0], [0, 0]]), source]) as [RoadLine, RoadLine];
      assert.ok(near(last(before), [0, -5]) && near(first(joined), [0, -5]) && buildRoadNetwork([source], area, { heightAt: () => 500 }).lines.length > 0);
    }
  });

  it('go each to their own side where both ways of travel share a node', () => {
    const [e1, e2, w1, w2] = shiftCarriageways([line('Autostrasse', [[-400, 0], [0, 0]]), line('Autostrasse', [[0, 0], [400, 0]]), line('Autostrasse', [[400, 0], [0, 0]]), line('Autostrasse', [[0, 0], [-400, 0]])]) as [RoadLine, RoadLine, RoadLine, RoadLine];
    assert.ok(near(last(e1), [0, -4]) && near(first(e2), [0, -4]) && near(last(w1), [0, 4]) && near(first(w2), [0, 4]), `${[last(e1), first(e2), last(w1), first(w2)]}`);
  });

  it('go on in each other when a short stray segment lies at their node', () => {
    const [a, b] = shiftCarriageways([line('Autobahn', [[-300, 0], [0, 0]]), line('Autobahn', [[0, 0], [0, 0.3], [18, 0.6], [300, 0]])]) as [RoadLine, RoadLine];
    assert.ok(near(last(a), first(b)), `${last(a)} ${first(b)}`);
  });

  it('never run back on the inside of a bend', () => {
    // a turn of 59° to the right 140 m before a ramp, with a vertex 5.1 m before it
    const t = (59 * Math.PI) / 180;
    const at = (d: number): number[] => [d * Math.cos(t), -d * Math.sin(t)];
    const source = line('Autobahn', [[-300, 0], [-5.1, 0], [0, 0], at(140)]);
    const [m] = shiftCarriageways([source, line('Ausfahrt', [at(140), at(300)])]) as [RoadLine];
    const p = m.points;
    for (let i = 6; i < p.length; i += 3) {
      const [a, b] = [i - 3, i].map((k) => [p[k]! - p[k - 3]!, p[k + 1]! - p[k - 2]!]) as [number[], number[]];
      assert.ok(a[0]! * b[0]! + a[1]! * b[1]! > 0, `back at ${p[i - 3]! - E},${p[i - 2]! - N}`);
    }
    assert.ok(near(last(m), at(140)));
  });

  it('take the roads beside a network into account, without drawing them', () => {
    // the national roads leave out a local two-way road behind a connector
    const [x, tie, local] = [line('Autostrasse', [[-400, 0], [0, 0]]), connector([[0, 0], [0, 3]]), line('6m Strasse', [[0, 3], [200, 3]], { richtungsgetrennt: 'Falsch' })];
    const net = (beside: RoadLine[]) => buildRoadNetwork([x, tie], area, { heightAt: () => 500, beside }).lines;
    const southOf = (lines: NetLine[]): number => N - pointAt(lines[0]!, 350)[1];
    assert.equal(net([local]).length, 1);
    const whole = shiftCarriageways([x, tie, local])[0]!;
    assert.ok(Math.abs(southOf(net([local])) - southAt(whole, -50)) < 0.05 && southOf(net([local])) < 2 && southOf(net([])) > 3.9, `${southOf(net([local]))} ${southOf(net([]))}`);
  });
});

describe('a motorway whose class changes', () => {
  /** A hill whose foot in the terrain model reaches 15 m before the tunnel's mouth, higher beside the road. */
  const hill = (e: number, n: number): number => 500 + Math.max(0, Math.min(40, e - E + 15)) * (1 + Math.min(1, Math.abs(n - N) / 5));
  const grades = (l: NetLine): number[] => Array.from({ length: Math.floor(l.length) }, (_, s) => Math.abs(profileAt(l.profile, s + 1).h - profileAt(l.profile, s).h));

  it('goes into a tunnel of another class with no gap and does not climb over its mouth', () => {
    for (const next of ['Autostrasse', '8m Strasse']) {
      const net = buildRoadNetwork([line('Autobahn', [[-500, 0], [0, 0]]), line(next, [[0, 0], [400, 0]], { kunstbaute: 'Tunnel' })], area, { heightAt: hill });
      const [open, tunnel] = [net.lines.find((l) => !l.tunnel)!, net.lines.find((l) => l.tunnel)!];
      assert.equal(open.nodes[1], tunnel.nodes[0], `${next}: one node`);
      assert.equal(net.nodes[open.nodes[1]]!.kind, 'join');
      assert.ok(Math.abs(profileAt(open.profile, open.length).h - profileAt(tunnel.profile, 0).h) < 0.01, 'no step');
      for (let s = 0; s <= open.length; s += 1) assert.ok(Math.abs(profileAt(open.profile, s).h - 500) < 0.3, `${next}: ${profileAt(open.profile, s).h} at ${s}`);
    }
  });

  it('goes on as an expressway in one line, height and tilt', () => {
    // a slope along and across
    const net = buildRoadNetwork([line('Autobahn', [[-500, 0, 485], [0, 0, 500]]), line('Autostrasse', [[0, 0, 500], [500, 0, 515]])], area, { heightAt: (e, n) => 500 + 0.03 * (e - E) + 0.04 * (n - N) });
    const [m, x] = ['Autobahn', 'Autostrasse'].map((k) => net.lines.find((l) => l.kind === k)!) as [NetLine, NetLine];
    assert.equal(net.nodes.filter((n) => n.ends.length === 1).length, 2, 'only the far ends are dead ends');
    const [a, b] = [profileAt(m.profile, m.length), profileAt(x.profile, 0)];
    assert.ok(Math.abs(a.h - b.h) < 0.01 && Math.abs(a.b - b.b) < 0.002, JSON.stringify([a, b]));
    assert.ok(Math.max(...grades(m), ...grades(x)) < 0.035);
    // the left edges of both, on the inner side, go on straight
    for (const e of [-30, 0, 30]) for (const l of [m, x]) if (projectOnLine(l, [E + e, N - 4.5]).d < 0.5) assert.ok(Math.abs(pointAt(l, projectOnLine(l, [E + e, N - 4.5]).s)[1] - (N - 4.5)) < 0.3);
  });
});
