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
});
