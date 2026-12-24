import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, projectOnLine, surfaceAt, type NetLine } from './road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from './roads.ts';
import { centreStreets } from './street-shift.ts';

// fictional coordinates; a street that runs east has its middle south of its line
const E = 2600000;
const N = 1200000;
const area: Rect = { minE: E - 600, minN: N - 300, maxE: E + 600, maxN: N + 300 };

const line = (objektart: string, points: number[][], over: Partial<RoadAttributes> = {}): RoadLine => {
  const c = classifyRoad({ objektart, belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', ...over }, { tunnels: true });
  assert.ok(typeof c !== 'string');
  return { ...c, points: points.flatMap(([e, n, h]) => [E + e!, N + n!, h ?? 500]) };
};
const divided = (points: number[][], kind = '8m Strasse', over: Partial<RoadAttributes> = {}): RoadLine => line(kind, points, { richtungsgetrennt: 'Wahr', ...over });
const pts = (l: RoadLine): [number, number][] => Array.from({ length: l.points.length / 3 }, (_, i) => [l.points[i * 3]! - E, l.points[i * 3 + 1]! - N]);
const near = (a: readonly number[], b: readonly number[], d = 0.01): boolean => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) < d;
const at = (l: RoadLine, i: number): [number, number] => pts(l).at(i)!;

describe('divided streets in the middle of their carriageway', () => {
  it('lie half their width to the right of the line, bridges, tunnels and ramps too, and other roads stay', () => {
    const roads = [divided([[-200, 0], [0, 0]]), divided([[0, 0], [200, 0]], '8m Strasse', { kunstbaute: 'Bruecke' }), line('8m Strasse', [[-200, 60], [200, 60]]), divided([[-200, 90], [200, 90]], 'Ausfahrt')];
    const [a, b, two, ramp] = centreStreets(roads) as [RoadLine, RoadLine, RoadLine, RoadLine];
    assert.ok(near(at(a, 0), [-200, -4.5]) && near(at(a, -1), [0, -4.5]) && near(at(b, 0), at(a, -1)) && near(at(b, -1), [200, -4.5]));
    assert.equal(two, roads[2]);
    assert.ok(near(at(ramp, 0), [-200, 87]) && near(at(ramp, -1), [200, 87]));
    const [narrow] = centreStreets([divided([[-200, 0], [200, 0]], '3m Strasse')]) as [RoadLine];
    assert.ok(near(at(narrow, 0), [-200, -narrow.width / 2]));
  });

  it('come back to the line, in a smooth curve, where the street goes on without separated directions', () => {
    const [d, two] = centreStreets([divided([[-300, 0], [0, 0]]), line('8m Strasse', [[0, 0], [200, 0]])]) as [RoadLine, RoadLine];
    assert.ok(near(at(d, 0), [-300, -4.5]) && near(at(d, -1), [0, 0]) && near(at(two, 0), [0, 0]));
    const p = pts(d);
    for (let i = 2; i < p.length; i++) {
      const [u, v] = [Math.atan2(p[i - 1]![1] - p[i - 2]![1], p[i - 1]![0] - p[i - 2]![0]), Math.atan2(p[i]![1] - p[i - 1]![1], p[i]![0] - p[i - 1]![0])];
      assert.ok(Math.abs(v - u) < 0.05, `a bend of ${v - u} at ${p[i - 1]}`);
    }
    // also where the two directions start over a connector
    const tie = line('Verbindung', [[0, 0], [0, 1]], { belagsart: 'k_W', kunstbaute: 'k_W', richtungsgetrennt: 'k_W' });
    const [, , back] = centreStreets([line('8m Strasse', [[-200, 0], [0, 0]]), tie, divided([[0, 1], [300, 1]])]) as RoadLine[];
    assert.ok(near(at(back!, 0), [0, 1]) && near(at(back!, -1), [300, -3.5]));
  });

  it('beside a short island: the two reach the middle of their roads where the survey measured them, and stay smooth', () => {
    const island = (over: Partial<RoadLine>) => {
      const two = (from: number, to: number) => line('6m Strasse', [[from, 0], [to, 0]]);
      const one = (points: number[][]): RoadLine => ({ ...divided(points, '4m Strasse'), ...over });
      return centreStreets([two(-200, 0), one([[0, 0], [10, -0.8], [70, -0.8], [80, 0]]), one([[80, 0], [70, 0.8], [10, 0.8], [0, 0]]), two(80, 300)]).slice(1, 3).map((l) => pts(l));
    };
    const middle = (p: [number, number][]) => Math.max(...p.map(([, n]) => Math.abs(n)));
    for (const p of island({ width: 4.4, classWidth: 5, widthSource: 'measured' })) {
      assert.ok(Math.abs(middle(p) - 3) < 0.05, `${middle(p)} m beside the middle of the road`);
      assert.ok(p.filter(([e]) => e > 27 && e < 53).every(([, n]) => Math.abs(n) > 2.2 + 0.7), 'no part of the one lies on the other along the island');
      for (let i = 2; i < p.length; i++) {
        const way = (k: number): number => Math.atan2(p[k]![1] - p[k - 1]![1], p[k]![0] - p[k - 1]![0]);
        const turn = way(i) - way(i - 1);
        assert.ok(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) < 0.13, `a bend of ${turn} at ${p[i - 1]}`);
      }
    }
    // without the survey as before: too short to get there at 60 km/h
    for (const p of island({})) assert.ok(middle(p) < 0.8 + 1.4, `${middle(p)}`);
  });

  it('take the roads that cross them along, which keep their direction', () => {
    const side = line('4m Strasse', [[0, 0], [30, -60]]);
    const over = line('4m Strasse', [[0, 0], [0, 6]]);
    const [a, b, west, s, o] = centreStreets([divided([[-200, 0], [0, 0]]), divided([[0, 0], [200, 0]]), divided([[200, 6], [0, 6], [-200, 6]]), side, over]) as [RoadLine, RoadLine, RoadLine, RoadLine, RoadLine];
    const node = at(a, -1);
    assert.ok(Math.abs(node[1] + 4.5) < 0.01 && near(node, at(b, 0)) && near(node, at(s, 0)) && near(node, at(o, 0)), `one node, on the middle (${node})`);
    assert.ok(near(at(west, 1), [0, 10.5], 0.3) && near(at(o, -1), at(west, 1)), 'the street across the strip reaches both carriageways');
    assert.ok(near(at(s, -1), [30, -60]), 'the far end of a side street stays');
  });

  it('meet at the crossing of two divided streets', () => {
    const roads = [divided([[-200, 0], [0, 0], [200, 0]]), divided([[0, 200], [0, 0], [0, -200]])];
    const [e, s] = centreStreets(roads) as [RoadLine, RoadLine];
    // the one lies 4.5 m south of its line, the other as far west
    assert.ok(pts(e).some((p) => near(p, [-4.5, -4.5])) && pts(s).some((p) => near(p, [-4.5, -4.5])));
    assert.deepEqual(pts(centreStreets([...roads].reverse())[1]!), pts(e), 'in any order of the roads');
  });

  it('keep to their lines at a roundabout, at a road of an import and between two ends that are too close', () => {
    const ring = line('6m Strasse', [[0, 0], [10, 10], [20, 0], [10, -10], [0, 0]], { kreisel: 'Wahr' });
    const [d, r] = centreStreets([divided([[-200, 0], [0, 0]]), ring]) as [RoadLine, RoadLine];
    assert.ok(near(at(d, -1), [0, 0]) && near(at(d, 0), [-200, -4.5]));
    assert.equal(r, ring);
    const imported: RoadLine = { ...line('4m Strasse', [[0, 0], [0, 50]]), open: true };
    const [m, i] = centreStreets([divided([[-200, 0], [0, 0]]), imported]) as [RoadLine, RoadLine];
    assert.ok(near(at(m, -1), [0, 0]) && i === imported);
    const [, short] = centreStreets([line('8m Strasse', [[-100, 0], [0, 0]]), divided([[0, 0], [30, 0]]), line('8m Strasse', [[30, 0], [100, 0]])]) as RoadLine[];
    assert.ok(pts(short!).every((p) => Math.abs(p[1]) < 0.3));
  });

  it('leave a newer road of OpenStreetMap in its place, and meet it in the middle where they go on in each other', () => {
    const newer = (points: number[][], over: Partial<RoadAttributes> = {}): RoadLine => ({ ...line('Ausfahrt', points, { richtungsgetrennt: 'Wahr', ...over }), osm: true });
    const alone = newer([[-200, 0], [200, 0]]);
    assert.equal(centreStreets([alone])[0], alone);
    const [old, next] = centreStreets([divided([[-300, 0], [0, 0]], 'Ausfahrt'), newer([[0, 0], [300, 0]])]) as [RoadLine, RoadLine];
    assert.ok(pts(old).every((p) => Math.abs(p[1] + old.width / 2) < 0.01), 'the old one stays in the middle to its end');
    assert.ok(near(at(next, 0), at(old, -1)) && near(at(next, -1), [300, 0]));
    // one that goes past is not pulled aside, and a new ring stays
    const past = newer([[-200, 0], [0, 0], [200, 0]]);
    const [end, stays] = centreStreets([divided([[-200, 20], [-100, 5], [0, 0]], 'Einfahrt'), past]) as [RoadLine, RoadLine];
    assert.ok(near(at(end, -1), [0, 0]) && pts(stays).every((p) => Math.abs(p[1]) < 0.01));
    const ring = newer([[0, 0], [10, 10], [20, 0], [10, -10], [0, 0]], { kreisel: 'Wahr' });
    assert.equal(centreStreets([divided([[-200, 0], [0, 0]]), ring])[1], ring);
  });

  it('leave the bends of the roads that meet them, however sharp, and never turn a short one back', () => {
    const street = divided([[-200, 0], [0, 0], [200, 0]]);
    const [, side] = centreStreets([street, line('4m Strasse', [[0, 0], [0, -300], [80, -293], [60, -200]])]) as [RoadLine, RoadLine];
    for (const corner of [[0, -300], [80, -293], [60, -200]]) assert.ok(pts(side).some((p) => near(p, corner)), `the corner at ${corner} stays`);
    // both ends of a short road move, against its direction
    const turns = (l: RoadLine): number => Math.max(0, ...pts(l).slice(2).map((c, i) => {
      const [a, b] = [pts(l)[i]!, pts(l)[i + 1]!];
      const [u, v] = [[b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]] as [number[], number[]];
      return Math.abs(Math.atan2(u[0]! * v[1]! - u[1]! * v[0]!, u[0]! * v[0]! + u[1]! * v[1]!));
    }));
    for (const gap of [3, 6, 9, 10, 12]) {
      const [, , short] = centreStreets([divided([[-200, 0], [0, 0], [200, 0]], '10m Strasse'), divided([[200, -gap], [0.5, -gap], [-200, -gap]], '10m Strasse'), line('6m Strasse', [[0, 0], [0.3, -gap / 2], [0.5, -gap]])]) as RoadLine[];
      assert.ok(turns(short!) < 1.8, `${gap} m: turns by ${turns(short!)}`);
    }
  });

  it('are in the same place in any order of the roads, also in a closed loop of several widths', () => {
    const round = (from: number): number[][] => Array.from({ length: 7 }, (_, i) => [150 * Math.cos(-from - (i * Math.PI) / 12), 150 * Math.sin(-from - (i * Math.PI) / 12)]);
    const loop = ['10m Strasse', '4m Strasse', '8m Strasse', '6m Strasse'].map((kind, i) => divided(round((i * Math.PI) / 2), kind));
    const want = centreStreets(loop).map(pts);
    for (let k = 1; k < 4; k++) {
      const got = centreStreets([...loop.slice(k), ...loop.slice(0, k)]).map(pts);
      assert.deepEqual([...got.slice(4 - k), ...got.slice(0, 4 - k)], want, `started at line ${k}`);
    }
  });

  it('leave no step in the lane where the other carriageway lies higher', () => {
    // two carriageways, 7 m from line to line, one 2 m over the other
    const low = divided([[-300, 0, 500], [300, 0, 500]]);
    const high = divided([[300, 7, 502], [-300, 7, 502]], '10m Strasse');
    const net = buildRoadNetwork([low, high], area, { heightAt: (_, n) => (n > N + 3.5 ? 502 : 500) });
    const [a, b] = net.lines as [NetLine, NetLine];
    for (const [l, o] of [[a, b], [b, a]] as const)
      for (let i = 0; i < l.pts.length; i++) {
        const q = projectOnLine(o, l.pts[i]!);
        assert.ok(q.d >= l.hw + o.hw, `the two overlap by ${l.hw + o.hw - q.d} m`);
      }
    assert.ok(Math.abs(surfaceAt(a, 300, 0) - 500) < 0.2 && Math.abs(surfaceAt(b, 300, 0) - 502) < 0.2);
  });
});
