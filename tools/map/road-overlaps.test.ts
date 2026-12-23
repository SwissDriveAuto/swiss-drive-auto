import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, directionAt, pointAt, profileAt, projectOnLine, surfaceAt, type NetLine, type RoadNetwork } from './road-network.ts';
import { curveAt, softReach } from './road-overlaps.ts';
import { classifyRoad, type RoadLine } from './roads.ts';
import type { RoadFeature } from './test-helpers.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 400, minN: N - 300, maxE: E + 400, maxN: N + 300 };

type P = [e: number, n: number, h: number];
const feature = (objektart: string, points: P[], over: Partial<RoadFeature> = {}): RoadFeature => ({ objektart, points: points.map(([e, n, h]) => [E + e, N + n, h]), ...over });
const connector = (a: P, b: P): RoadFeature => feature('Verbindung', [a, b], { belagsart: 'k_W', kunstbaute: 'k_W', richtungsgetrennt: 'k_W', kreisel: 'k_W' });
const bridge = { kunstbaute: 'Bruecke' };
const net = (features: RoadFeature[], heightAt: (e: number, n: number) => number, rect = area): RoadNetwork =>
  buildRoadNetwork(
    features.map((f): RoadLine => {
      const c = classifyRoad({ belagsart: 'Hart', kunstbaute: 'Keine', ...f }, { tunnels: true });
      assert.ok(typeof c !== 'string');
      return { ...c, points: f.points.flat() };
    }),
    rect,
    { heightAt },
  );

/** The motorway runs east at 500 m; its carriageway lies 5 m south of the line and reaches 5.5 m further. */
const carriageway = [feature('Autobahn', [[-400, 0, 500], [0, 0, 500]], { richtungsgetrennt: 'Wahr' }), feature('Autobahn', [[0, 0, 500], [400, 0, 500]], { richtungsgetrennt: 'Wahr' })];
/** An exit that stays half on the carriageway for 100 m; from 20 m on it goes down (or up) by `grade`. */
const rampPoints = (grade: number): P[] => [0, 20, 40, 60, 80, 100, 140, 200, 300].map((e): P => [e, e <= 100 ? -12 : -12 - (e - 100) * 0.12, 500 + grade * Math.max(0, e - 20)]);
const exit = (grade: number, over: Partial<RoadFeature> = {}): RoadFeature[] => [...carriageway, connector([0, 0, 500], [0, -12, 500]), feature('Ausfahrt', rampPoints(grade), over)];
/** The ground the ramp's own heights lie on, level under the motorway. */
const ground = (grade: number) => (e: number, n: number): number => 500 + (n < N - 10.6 ? grade * Math.max(0, e - E - 20) : 0);

const ofKind = (n: RoadNetwork, kind: string): NetLine[] => n.lines.filter((l) => l.kind === kind);
/** Height and cross-fall (seen eastwards) of a kind of road at `e` metres east. */
const at = (n: RoadNetwork, kind: string, e: number): { h: number; b: number } | undefined => {
  for (const l of ofKind(n, kind)) {
    const [a, b] = [l.pts[0]![0] - E, l.pts[l.pts.length - 1]![0] - E];
    if (e < Math.min(a, b) || e > Math.max(a, b)) continue;
    let [lo, hi] = [0, l.length];
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2;
      if (pointAt(l, m)[0] - E < e === a < b) lo = m;
      else hi = m;
    }
    const p = profileAt(l.profile, lo);
    return { h: p.h, b: a < b ? p.b : -p.b };
  }
  return undefined;
};
/** The largest step between the surfaces of two kinds of road where the one covers the other's edge or centre, m, and how many places were looked at. */
function steps(n: RoadNetwork, small: string, large: string): { worst: number; places: number } {
  let [worst, places] = [0, 0];
  for (const l of ofKind(n, small))
    for (let s = 1; s < l.length; s += 2)
      for (const u of [-l.hw, 0, l.hw]) {
        const [c, d] = [pointAt(l, s), directionAt(l, s)];
        const p: [number, number] = [c[0] - d[1] * u, c[1] + d[0] * u];
        for (const o of ofKind(n, large)) {
          const pr = projectOnLine(o, p);
          if (pr.d >= o.hw || pr.s <= 0 || pr.s >= o.length) continue;
          places++;
          worst = Math.max(worst, Math.abs(surfaceAt(l, s, u) - surfaceAt(o, pr.s, pr.u)));
        }
      }
  return { worst, places };
}

describe('roads that overlap where they join', () => {
  for (const [name, grade] of [['down', -0.02], ['up', 0.02]] as const)
    it(`keeps a ramp that goes ${name} on the carriageway until their edges part`, () => {
      const n = net(exit(grade), ground(grade));
      const { worst, places } = steps(n, 'Ausfahrt', 'Autobahn');
      assert.ok(places > 60, `they overlap (${places})`);
      assert.ok(worst < 0.1, `a step of ${worst.toFixed(2)} m`);
      // then it goes back to its own heights
      assert.ok(Math.abs(at(n, 'Ausfahrt', 260)!.h - (500 + grade * 240)) < 0.1);
    });

  it('takes the cross-fall of the carriageway too, and has no kink on the way back', () => {
    // the motorway leans 4 % to the south, the ramp's own ground is level across
    const tilt = (e: number, n: number): number => (n < N - 10.6 ? 499.6 - 0.02 * Math.max(0, e - E - 20) : 500 + 0.04 * (n - N));
    const n = net(exit(-0.02), tilt);
    assert.ok(Math.abs(at(n, 'Ausfahrt', 80)!.b - at(n, 'Autobahn', 80)!.b) < 0.005, 'one plane');
    assert.ok(steps(n, 'Ausfahrt', 'Autobahn').worst < 0.1);
    for (let e = 4; e < 290; e++) {
      const [a, b, c] = [at(n, 'Ausfahrt', e - 4)!, at(n, 'Ausfahrt', e)!, at(n, 'Ausfahrt', e + 4)!];
      assert.ok(Math.abs(c.h - 2 * b.h + a.h) / 4 < 0.03, `a kink at ${e} m`);
      assert.ok(Math.abs(b.b - a.b) / 4 < 0.011, `the tilt turns too fast at ${e} m`);
    }
  });

  it('leaves a ramp that comes to lie on another level while it still overlaps', () => {
    const n = net(exit(0.06, bridge), () => 500);
    // 4.8 m above the carriageway at 100 m, where the drawn widths still overlap
    assert.ok(Math.abs(at(n, 'Ausfahrt', 100)!.h - 504.8) < 0.3, `${at(n, 'Ausfahrt', 100)!.h}`);
  });

  it('leaves roads alone that run beside each other on two levels and do not join', () => {
    const own: P[] = [[-300, -12, 502], [300, -12, 502]];
    const alone = net([feature('Ausfahrt', own, bridge)], () => 500);
    const beside = net([...carriageway, feature('Ausfahrt', own, bridge)], () => 500);
    for (let e = -290; e <= 290; e += 10) assert.deepEqual(at(beside, 'Ausfahrt', e), at(alone, 'Ausfahrt', e));
  });

  it('gives two ramps that leave a junction side by side one surface', () => {
    // both end on a street; the hillside is steeper than a road leans
    const [a, b]: P[][] = [[[0, 0, 500], [60, 2, 500], [140, 2.5, 500], [300, 40, 500]], [[0, 0, 500], [60, -2, 500], [140, -2.5, 500], [300, -40, 500]]];
    const hillside = (e: number, n: number): number => 500 + 0.15 * (n - N) * Math.min(1, Math.max(0, (e - E) / 40));
    const n = net([feature('6m Strasse', [[0, -200, 500], [0, 0, 500]]), feature('6m Strasse', [[0, 0, 500], [0, 200, 500]]), feature('Ausfahrt', a!), feature('Einfahrt', b!)], hillside);
    const { worst, places } = steps(n, 'Einfahrt', 'Ausfahrt');
    assert.ok(places > 60, `they overlap (${places})`);
    assert.ok(worst < 0.1, `a step of ${worst.toFixed(2)} m`);
  });

  it('does not touch streets that leave a junction side by side', () => {
    const arms = (kind: string): RoadFeature[] => [feature('6m Strasse', [[0, -200, 500], [0, 0, 500]]), feature('6m Strasse', [[0, 0, 500], [0, 200, 500]]), feature(kind, [[0, 0, 500], [140, 2.5, 500], [300, 40, 500]]), feature('4m Strasse', [[0, 0, 500], [140, -2.5, 500], [300, -40, 500]])];
    const hillside = (e: number, n: number): number => 500 + 0.15 * (n - N) * Math.min(1, Math.max(0, (e - E) / 40));
    const [street, ramp] = [steps(net(arms('6m Strasse'), hillside), '4m Strasse', '6m Strasse').worst, steps(net(arms('Ausfahrt'), hillside), '4m Strasse', 'Ausfahrt').worst];
    assert.ok(street > 0.2 && ramp < 0.1, `${street.toFixed(2)} and ${ramp.toFixed(2)}`);
  });

  it('keeps clear of another road that lies level with the ramp further on', () => {
    // the ramp leaves the carriageway 2 m above its own ground; from 195 m on a street runs half on it
    const low = (e: number, n: number): number => (n < N - 10.6 ? 500 - 2 * Math.min(1, Math.max(0, (e - E - 20) / 40)) : 500);
    const street: P[] = [195, 220, 300].map((e): P => [e, -15 - (e - 100) * 0.12, 498]);
    const flat = exit(0).map((f) => (f.objektart === 'Ausfahrt' ? { ...f, points: f.points.map(([e, n]): P => [e!, n!, low(e!, n!)]) } : f));
    const [alone, beside] = [net(flat, low), net([...flat, feature('4m Strasse', street)], low)];
    assert.ok(Math.abs(at(alone, 'Ausfahrt', 197)!.h - 498) > 0.1, 'alone its way back is longer');
    const { worst, places } = steps(beside, '4m Strasse', 'Ausfahrt');
    assert.ok(places > 40, `they overlap (${places})`);
    assert.ok(worst < 0.1, `a step of ${worst.toFixed(3)} m`);
  });

  it('gives the same heights in the networks of two blocks', () => {
    const [west, east] = [net(exit(-0.02), ground(-0.02), { ...area, maxE: E + 340 }), net(exit(-0.02), ground(-0.02), { ...area, minE: E - 340 })];
    for (let e = 0; e <= 290; e += 5) assert.ok(Math.abs(at(west, 'Ausfahrt', e)!.h - at(east, 'Ausfahrt', e)!.h) < 0.011, `at ${e}`);
  });

  it('decides on two levels the same way in two blocks, however close it is', () => {
    // the ramp climbs beside the carriageway until it is about 2.5 m above it, over a hump
    const climb = (grade: number) => (e: number, n: number): number => 500 + (n < N - 10.6 ? grade * Math.max(0, e - E) + 0.6 * Math.exp(-(((e - E - 150) / 12) ** 2)) : 0);
    const points = [0, 50, 100, 150, 200, 300, 900].map((e): P => [e, e <= 160 ? -12 : -12 - (e - 160) * 0.12, 500]);
    const long = [feature('Autobahn', [[-900, 0, 500], [0, 0, 500]], { richtungsgetrennt: 'Wahr' }), feature('Autobahn', [[0, 0, 500], [900, 0, 500]], { richtungsgetrennt: 'Wahr' }), connector([0, 0, 500], [0, -12, 500]), feature('Ausfahrt', points)];
    const height = (grade: number, maxE: number): number => at(net(long, climb(grade), { ...area, minE: E - 800, maxE: E + maxE }), 'Ausfahrt', 100)!.h;
    // the grade at which the west block stops to lay the ramp on the carriageway
    let [lo, hi] = [0.005, 0.03];
    assert.ok(height(lo, 700) < 500.1 && height(hi, 700) > 502, 'the two cases');
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (height(mid, 700) < 500.1) lo = mid;
      else hi = mid;
    }
    for (const east of [700.7, 701.3, 733.1]) for (const grade of [lo, hi]) assert.ok(Math.abs(height(grade, 700) - height(grade, east)) < 0.02, `${height(grade, 700)} and ${height(grade, east)}`);
  });

  it('leaves a ramp that comes to lie on another level past a bend of the carriageway', () => {
    // the carriageway goes down from a joint at 60 m on, the ramp up
    const down = (e: number): number => 500 - 0.05 * Math.max(0, e - 60);
    const road = [feature('Autobahn', [[-400, 0, 500], [0, 0, 500]], { richtungsgetrennt: 'Wahr', ...bridge }), feature('Autobahn', [[0, 0, 500], [60, 0, 500], [160, 0, down(160)], [400, 0, down(400)]], { richtungsgetrennt: 'Wahr', ...bridge })];
    const n = net([...road, connector([0, 0, 500], [0, -12, 500]), feature('Ausfahrt', [0, 10, 40, 100, 130, 200, 300].map((e): P => [e, e <= 130 ? -12 : -12 - (e - 130) * 0.12, 500 + 0.03 * Math.max(0, e - 10)]), bridge)], () => 490);
    assert.ok(Math.abs(at(n, 'Ausfahrt', 45)!.h - 501.05) < 0.25, `${at(n, 'Ausfahrt', 45)!.h}`);
  });

  it('looks at two junctions close together in any order of the data', () => {
    const hillside = (e: number, n: number): number => 500 + 0.15 * (n - N) * Math.min(1, Math.max(0, (e - E) / 40));
    const street = [feature('6m Strasse', [[0, -200, 500], [0, -2.5, 500]]), feature('6m Strasse', [[0, -2.5, 500], [0, 2.5, 500]]), feature('6m Strasse', [[0, 2.5, 500], [0, 200, 500]])];
    const [side, ramp] = [feature('4m Strasse', [[0, -2.5, 500], [140, -2.5, 500], [300, -40, 500]]), feature('Ausfahrt', [[0, 2.5, 500], [140, 2.5, 500], [300, 40, 500]])];
    for (const order of [[side, ...street, ramp], [ramp, ...[...street].reverse(), side]]) {
      const { worst, places } = steps(net(order, hillside), '4m Strasse', 'Ausfahrt');
      assert.ok(places > 60 && worst < 0.1, `a step of ${worst.toFixed(2)} m at ${places} places`);
    }
  });

  it('comes back over a piece of road that is stored the other way round', () => {
    // the ramp parts from the carriageway at once, 1.5 m above its own ground
    const low = (e: number, n: number): number => (n < N - 13 || e > E + 14 ? (Math.abs(n - N) < 10.6 ? 500 : 498.5) : 500);
    const points: P[] = [[0, -12, 500], [10, -14, 498.5], [60, -30, 498.5], [200, -80, 498.5]];
    const pieces = (back: boolean): RoadFeature[] => [feature('Ausfahrt', points.slice(0, 2)), feature('Ausfahrt', back ? points.slice(1).reverse() : points.slice(1))];
    const [on, back] = [false, true].map((b) => net([...carriageway, connector([0, 0, 500], [0, -12, 500]), ...pieces(b)], low));
    for (let e = 1; e < 190; e += 3) assert.ok(Math.abs(at(on!, 'Ausfahrt', e)!.h - at(back!, 'Ausfahrt', e)!.h) < 0.03, `at ${e}: ${at(on!, 'Ausfahrt', e)!.h} and ${at(back!, 'Ausfahrt', e)!.h}`);
  });

  it('makes the way back long enough for the grade that the carriageway has', () => {
    // from a junction the carriageway goes up and down again; the ramp beside it is level, and at its height where the two part
    const host: P[] = [[0, 0, 500], [40, 0, 500], [70, 0, 501], [90, 0, 501], [160, 0, 497.71], [400, 0, 497.71]];
    const ramp: P[] = [[0, 0, 500], [20, -4, 500], [100, -5, 500], [140, -12, 500], [350, -60, 500]];
    const n = net([feature('6m Strasse', [[0, -200, 500], [0, 0, 500]], bridge), feature('6m Strasse', [[0, 0, 500], [0, 200, 500]], bridge), feature('Autobahn', host, bridge), feature('Ausfahrt', ramp, bridge)], () => 480);
    assert.ok(Math.abs(at(n, 'Ausfahrt', 80)!.h - 501) < 0.1, 'it takes the surface');
    let worst = 0;
    for (let e = 110; e < 300; e++) worst = Math.max(worst, Math.abs(at(n, 'Ausfahrt', e - 4)!.h - 2 * at(n, 'Ausfahrt', e)!.h + at(n, 'Ausfahrt', e + 4)!.h) / 16);
    assert.ok(worst < 1 / 200, `a radius of ${(1 / worst).toFixed(0)} m`);
    // but not so long that the ramp sags
    for (let e = 110; e < 300; e += 5) assert.ok(at(n, 'Ausfahrt', e)!.h > 499.3, `${at(n, 'Ausfahrt', e)!.h} at ${e}`);
  });

  it('does not move a carriageway: not the one that a ramp goes on as, nor one that leaves another', () => {
    // the ramp ends 40 m past its taper, 2 m above its own ground, and an expressway goes on from it
    const low = (e: number, n: number): number => (n < N - 10.6 ? 500 - 2 * Math.min(1, Math.max(0, (e - E - 10) / 30)) : 500);
    const points = [0, 20, 40, 60, 100, 200, 300].map((e): P => [e, e <= 40 ? -12 : -12 - (e - 40) * 0.12, 500]);
    const [ramp, road] = [points.slice(0, 5), points.slice(4)];
    const start = [...carriageway, connector([0, 0, 500], [0, -12, 500])];
    const [n, alone] = [net([...start, feature('Ausfahrt', ramp), feature('Autostrasse', road)], low), net([feature('Ausfahrt', ramp), feature('Autostrasse', road)], low)];
    for (let e = 102; e < 290; e += 4) assert.ok(Math.abs(at(n, 'Autostrasse', e)!.h - at(alone, 'Autostrasse', e)!.h) < 0.02, `at ${e}: ${at(n, 'Autostrasse', e)!.h}`);
    // an expressway instead of the ramp comes to its own heights within 60 m of its taper
    const fork = net([...start, feature('Autostrasse', points)], low);
    const own = net([feature('Autostrasse', points)], low);
    for (let e = 115; e < 290; e += 4) assert.ok(Math.abs(at(fork, 'Autostrasse', e)!.h - at(own, 'Autostrasse', e)!.h) < 0.02, `fork at ${e}: ${at(fork, 'Autostrasse', e)!.h}`);
  });

  it('takes the cross-fall of the carriageway where only that differs', () => {
    // the ground falls away across the ramp, level with the carriageway at the ramp's middle
    const middle = (e: number): number => N - 12 - Math.max(0, e - E - 100) * 0.12;
    const n = net(exit(0), (e, n) => (n < N - 10.6 ? 500 + 0.1 * (n - middle(e)) : 500));
    const { worst, places } = steps(n, 'Ausfahrt', 'Autobahn');
    assert.ok(places > 60 && worst < 0.05, `a step of ${worst.toFixed(3)} m`);
  });

  it('keeps a ramp that has no room to come to the other surface and back on its own profile', () => {
    // 80 m long, 3 m beside the carriageway from one junction to the next, on ground that is 0.8 m lower
    const low = (e: number, n: number): number => 500 - (n < N - 1.5 && n > N - 20 ? 0.8 * Math.min(1, Math.max(0, (e - E) / 15)) : 0);
    const street = (e: number, n0: number, n1: number): RoadFeature => feature('6m Strasse', [[e, n0, 500], [e, n1, 500]]);
    const n = net([street(0, -200, 0), street(0, 0, 200), street(80, -200, -3), street(80, -3, -100), feature('Autobahn', [[0, 0, 500], [300, 0, 500]]), feature('Ausfahrt', [[0, 0, 500], [4, -3, 500], [80, -3, 500]])], low);
    for (let e = 5; e < 77; e++) assert.ok(Math.abs(at(n, 'Ausfahrt', e + 1)!.h - at(n, 'Ausfahrt', e)!.h) < 0.1, `${at(n, 'Ausfahrt', e)!.h} and ${at(n, 'Ausfahrt', e + 1)!.h} at ${e}`);
  });

  it('brings two ramps that meet to the carriageways at their other ends, in any order of the data', () => {
    // 60 m from the one carriageway to the other, which is 40 m beside it and 2 m higher
    const high = (_: number, n: number): number => 500 + 0.2 * Math.min(10, Math.max(0, N - 15 - n));
    const divided = { richtungsgetrennt: 'Wahr' };
    const roads = [feature('Autobahn', [[-400, 0, 500], [0, 0, 500]], divided), feature('Autobahn', [[0, 0, 500], [400, 0, 500]], divided), feature('Autobahn', [[-400, -40, 502], [60, -40, 502]], divided), feature('Autobahn', [[60, -40, 502], [400, -40, 502]], divided)];
    const ramps = [feature('Ausfahrt', [[0, -12, 500], [15, -14, 500], [30, -20, 501]]), feature('Einfahrt', [[30, -20, 501], [45, -37, 502], [60, -39, 502]])];
    const ties = [connector([0, 0, 500], [0, -12, 500]), connector([60, -39, 502], [60, -40, 502])];
    const all = [ramps, [...ramps].reverse()].flatMap((r) => [ties, [...ties].reverse()].map((t) => net([...roads, ...r, ...t], high)));
    for (const [kind, e] of [['Ausfahrt', 18], ['Ausfahrt', 24], ['Ausfahrt', 29], ['Einfahrt', 31], ['Einfahrt', 36]] as const) {
      const heights = all.map((n) => at(n, kind, e)!.h);
      assert.ok(Math.max(...heights) - Math.min(...heights) < 0.005, `${heights} at ${e}`);
    }
  });

  it('lets the same one of two equal ramps lead that go on through their junctions, in any order of the data', () => {
    const hillside = (e: number, n: number): number => 500 + 0.15 * (n - N) * Math.min(1, Math.abs(e - E) / 40);
    const street = [feature('6m Strasse', [[0, -200, 500], [0, -2, 500]]), feature('6m Strasse', [[0, -2, 500], [0, 2, 500]]), feature('6m Strasse', [[0, 2, 500], [0, 200, 500]])];
    const [a, b] = [-2, 2].map((y) => [feature('Ausfahrt', [[-300, y * 15, 500], [-140, y, 500], [0, y, 500]]), feature('Ausfahrt', [[0, y, 500], [140, y, 500], [300, y * 15, 500]])]) as [RoadFeature[], RoadFeature[]];
    const heights = [[...a, ...b], [...b, ...a], [...a, ...b].reverse(), [a[1]!, b[0]!, a[0]!, b[1]!], [a[0]!, b[1]!, a[1]!, b[0]!]].map((order) => {
      const n = net([...order, ...street], hillside);
      return [-100, 100].flatMap((e) => ofKind(n, 'Ausfahrt').flatMap((l) => {
        const pr = [-2, 2].map((y) => projectOnLine(l, [E + e, N + y]));
        return pr.flatMap((q, i) => (q.d < 0.01 ? [`${e} ${i} ${profileAt(l.profile, q.s).h.toFixed(2)}`] : []));
      })).sort().join();
    });
    assert.equal(new Set(heights).size, 1, heights.join('\n'));
  });
});

describe('softReach', () => {
  const flat = (): number => 0;
  it('makes the way back as long as a soft ride needs, where there is room', () => {
    // 0.5 m over r m bends at 6 × 0.5 / r²: 1000 m of radius from 55 m on
    const r = softReach(30, 150, 0.5, 0, 0, flat, flat);
    assert.ok(r >= 55 && r <= 57, `${r}`);
    assert.equal(softReach(30, 40, 0.5, 0, 0, flat, flat), 40);
    assert.equal(softReach(60, 150, 0.5, 0, 0, flat, flat), 60);
  });

  it('does not cut across a hump of the road', () => {
    const hump = (s: number): number => 3 * Math.sin((Math.PI * Math.min(s, 100)) / 100) ** 2;
    const grade = (s: number): number => (hump(s + 1) - hump(s - 1)) / 2;
    const r = softReach(16, 150, 0, 0, 0.05, hump, grade);
    for (let s = 0; s < r; s++) assert.ok(Math.abs(curveAt(s / r, r, 0, 0, hump(r), grade(r)) - hump(s)) <= 0.51, `at ${s} of ${r}`);
    assert.ok(r > 16 && r < 100, `${r}`);
  });

  /** An exit in three pieces that lies `low` m under its carriageway from `drop` m on, and stays beside it for 200 m. */
  const exitY = (e: number): number => (e <= 200 ? -12 : -12 - (e - 200) * 0.12);
  const piecesOf = (kind: string, y: (e: number) => number, cuts: number[]): RoadFeature[] =>
    cuts.slice(1).map((to, i) => feature(kind, [...Array.from({ length: Math.ceil((to - cuts[i]!) / 15) }, (_, k) => cuts[i]! + k * 15), to].map((e): P => [e, y(e), 500])));
  const under = (low: number, drop: number) => (e: number, n: number): number => (n > N - 10.6 ? 500 : 500 - low * Math.min(1, Math.max(0, (e - E - 5) / drop)));
  const wide: Rect = { minE: E - 400, minN: N - 500, maxE: E + 700, maxN: N + 300 };
  const long = [carriageway[0]!, feature('Autobahn', [[0, 0, 500], [700, 0, 500]], { richtungsgetrennt: 'Wahr' })];

  it('stays on the carriageway where only the ramp bends', () => {
    for (const low of [1.7, 2, 2.4]) {
      const { worst, places } = steps(net([...long, ...piecesOf('Ausfahrt', exitY, [0, 30, 160, 460]), connector([0, 0, 500], [0, -12, 500])], under(low, 10), wide), 'Ausfahrt', 'Autobahn');
      assert.ok(places > 50 && worst < 0.1, `${low}: ${worst}`);
    }
  });

  it('lays a ramp on another ramp after that one has come to its carriageway, in any order of the data', () => {
    const entryY = (e: number): number => exitY(e) - 6 - (e - 160) * 0.1;
    const [first, second] = [[...piecesOf('Ausfahrt', exitY, [0, 30, 160, 460]), connector([0, 0, 500], [0, -12, 500])], [...piecesOf('Einfahrt', entryY, [160, 460]), connector([160, exitY(160), 500], [160, entryY(160), 500])]];
    for (const ramps of [[...first, ...second], [...second, ...first], [...second, ...first].reverse()]) {
      const { worst, places } = steps(net([...long, ...ramps], under(1, 10), wide), 'Einfahrt', 'Ausfahrt');
      assert.ok(places > 10 && worst < 0.1, `${worst}`);
    }
  });

  it('keeps two ramps on one surface at a junction when the one also comes from a carriageway', () => {
    const [length, bend] = [160, 60];
    const y = (e: number): number => (e <= bend ? -12 : -12 - (e - bend) * 0.15);
    const beside = (e: number): number => (e > length - 90 ? y(e) - 3 * Math.min(1, (length - e) / 10) : y(length - 90) - 3 - (length - 90 - e) * 0.5);
    const street = [feature('6m Strasse', [[length, y(length), 500], [length, y(length) - 200, 500]]), feature('6m Strasse', [[length, y(length), 500], [length + 10, y(length) + 20, 500]])];
    const n = net([...long, connector([0, 0, 500], [0, -12, 500]), ...piecesOf('Ausfahrt', y, [0, length]), ...piecesOf('Einfahrt', beside, [length - 200, length]), ...street], under(1.6, 40), wide);
    const [ramps, road] = [steps(n, 'Einfahrt', 'Ausfahrt'), steps(n, 'Ausfahrt', 'Autobahn')];
    assert.ok(ramps.places > 10 && ramps.worst < 0.25, `${ramps.worst}`);
    assert.ok(road.places > 10 && road.worst < 0.05, `${road.worst}`);
  });

  /** Roads that leave a street side by side on a slope across them, each `off` m beside the first. */
  const fan = (arms: [kind: string, off: number][]): RoadNetwork =>
    net(
      [feature('6m Strasse', [[0, -200, 500], [0, 0, 500]]), feature('6m Strasse', [[0, 0, 500], [0, 200, 500]]), ...arms.map(([k, o]) => feature(k, [[0, 0, 500], [60, o, 500], [140, o * 1.2, 500], [300, o * 14, 500]]))],
      (e, n) => 500 + 0.15 * (n - N) * Math.min(1, Math.max(0, (e - E) / 40)),
    );

  it('gives three roads that leave a junction side by side one surface, in any order of the data', () => {
    const arms: [string, number][] = [['6m Strasse', 3], ['Ausfahrt', 0], ['4m Strasse', -3]];
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const { worst, places } = steps(fan(order.map((i) => arms[i]!)), '4m Strasse', 'Ausfahrt');
      assert.ok(places > 10 && worst < 0.2, `${order}: ${worst}`);
    }
  });

  it('lets a wider street follow a carriageway at a junction, not the other way round', () => {
    const n = fan([['Autostrasse', 3], ['10m Strasse', -3]]);
    const { worst, places } = steps(n, '10m Strasse', 'Autostrasse');
    assert.ok(places > 10 && worst < 0.25, `${worst}`);
    const alone = fan([['Autostrasse', 3]]);
    for (let e = 60; e < 280; e += 10) assert.ok(Math.abs(at(n, 'Autostrasse', e)!.h - at(alone, 'Autostrasse', e)!.h) < 0.05, `at ${e}`);
  });

  it('leaves two short ramps alone when the way back would pull them apart', () => {
    // side by side all the way from one street to another, 0.1 m apart in height at most
    const length = 110;
    const slope = (e: number, n: number): number => {
      const x = Math.max(0, (e - E) / length);
      return 500 + 0.05 * (n - N) * Math.sin(Math.PI * Math.min(1, x)) + 0.05 * (n - N) * x + 0.08 * (e - E);
    };
    const street = (e: number, ...ns: number[]): RoadFeature[] => ns.slice(1).map((n, i) => feature('6m Strasse', [[e, ns[i]!, 500], [e, n, 500]]));
    const ramps = [1, -1].map((side) => feature('Ausfahrt', [[0, 0, 500], [15, side, 500], [length, side * 1.8, 500]]));
    const n = net([...street(0, -200, 0, 200), ...street(length, -200, -1.8, 1.8, 200), ...ramps], slope);
    const [a, b] = ofKind(n, 'Ausfahrt') as [NetLine, NetLine];
    for (let s = 1; s < a.length; s += 2) {
      const pr = projectOnLine(b, pointAt(a, s));
      if (pr.s > 0 && pr.s < b.length) assert.ok(Math.abs(surfaceAt(a, s, 0) - surfaceAt(b, pr.s, pr.u)) < 0.15, `at ${s}: ${surfaceAt(a, s, 0) - surfaceAt(b, pr.s, pr.u)}`);
    }
  });
});
