/**
 * Routing on a fictional graph (invented coordinates and names).
 *
 *   A(0,0) ─── B(100,0) ─── C(200,0) ─── G(300,0) motorway ─── H(600,0)
 *   │           │            │
 *   D(0,100) ── E(100,100) ── F(200,100)
 *
 * world x east, z south; B → C is one way for cars from C to B.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_FLAG, type NavClass } from '../../tools/village/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/village/world/navmap.ts';
import { findRoute, formatDistance, NavGraph, pointAlong, RouteTracker, turnKind, turnText, type TravelMode } from './route.ts';

const ROAD = NAV_FLAG.car | NAV_FLAG.foot;
/** A line through world points (x, z); the graph builder takes E, N, so N = −z. */
const line = (cls: NavClass, flags: number, pts: [number, number][], name?: string): GraphLine => ({ cls, flags, ...(name ? { name } : {}), points: pts.flatMap(([x, z]) => [x, -z, 500]) });
const P = { A: [0, 0], B: [100, 0], C: [200, 0], D: [0, 100], E: [100, 100], F: [200, 100], G: [300, 0], H: [600, 0] } as const satisfies Record<string, [number, number]>;
const lines: GraphLine[] = [
  line('road6', ROAD, [P.A, P.B], 'First Street'),
  line('road6', ROAD | NAV_FLAG.oneway, [P.C, P.B], 'First Street'),
  line('road4', ROAD, [P.A, P.D]),
  line('road4', ROAD, [P.B, P.E], 'Second Street'),
  line('road4', ROAD, [P.C, P.F]),
  line('road4', ROAD, [P.D, P.E]),
  line('road4', ROAD, [P.E, P.F]),
  line('motorway', NAV_FLAG.car, [P.C, P.G, P.H]),
  line('path2', NAV_FLAG.foot, [[0, 300], [100, 300]]),
];
const g = new NavGraph(buildGraph(lines, { e0: 0, n0: 0 }));

function route(from: [number, number], to: [number, number], mode: TravelMode) {
  const a = g.nearest(from[0], from[1], mode)!;
  const b = g.nearest(to[0], to[1], mode)!;
  return findRoute(g, a, b, mode, { x: to[0], z: to[1] });
}

describe('road graph', () => {
  it('decodes nodes, edges and their geometry', () => {
    assert.equal(g.nodeCount, 9);
    assert.equal(g.edgeCount, 9);
    assert.equal(g.planLength[7], 400);
    assert.deepEqual(g.pointAt(7, 150), [350, 0, 500]);
  });

  it('finds the nearest usable road for a mode, and the own side of a one-way road by heading', () => {
    const s = g.nearest(150, 5, 'car')!;
    assert.equal(s.edge, 1);
    assert.equal(Math.round(s.distance), 5);
    // the path is for walkers only
    assert.equal(g.nearest(50, 290, 'car', 250)!.edge, 5);
    assert.equal(g.nearest(50, 290, 'foot')!.edge, 8);
    // the motorway is for cars only
    assert.notEqual(g.nearest(400, 2, 'foot')!.edge, 7);
  });
});

describe('routes', () => {
  it('walks the straight way, also against the one-way street', () => {
    const r = route([10, 0], [190, 0], 'foot')!;
    assert.equal(Math.round(r.length), 180);
    assert.deepEqual(r.pieces.map((p) => p.edge), [0, 1]);
    assert.ok(Math.abs(r.seconds - 180 / (4.5 / 3.6)) < 1);
  });

  it('drives round the one-way street', () => {
    const r = route([10, 0], [190, 0], 'car')!;
    // A → B → E → F → C, then back along C → B to the destination near C
    assert.equal(Math.round(r.length), 90 + 100 + 100 + 100 + 10);
    assert.deepEqual(r.pieces.map((p) => p.edge), [0, 3, 6, 4, 1]);
    assert.deepEqual([...pointAlong(r, 0)].slice(0, 2), [10, 0]);
    assert.deepEqual([...pointAlong(r, r.length)].map(Math.round).slice(0, 2), [190, 0]);
  });

  it('keeps walkers off the motorway and cars off the path', () => {
    assert.equal(route([0, 0], [500, 0], 'foot')!.pieces.some((p) => p.edge === 7), false);
    assert.ok(route([0, 0], [500, 0], 'car')!.pieces.some((p) => p.edge === 7));
    // the path is a part of its own: walkers cannot reach it from the streets
    assert.equal(route([0, 0], [50, 300], 'foot'), undefined);
  });

  it('routes along a single edge in the allowed direction', () => {
    const r = route([20, 0], [80, 0], 'car')!;
    assert.equal(r.pieces.length, 1);
    assert.equal(Math.round(r.length), 60);
    const back = route([80, 0], [20, 0], 'car')!;
    assert.equal(Math.round(back.length), 60);
    // on the one-way street a car must go round to drive west to east
    assert.ok(route([120, 0], [180, 0], 'car')!.length > 300);
  });

  it('lists the turns where there was a choice, with the road taken', () => {
    const r = route([10, 0], [100, 90], 'car')!;
    assert.deepEqual(r.maneuvers.map((m) => [Math.round(m.at), m.kind, m.name]), [[90, 'right', 'Second Street']]);
    assert.equal(turnText(r.maneuvers[0]!), 'turn right onto Second Street');
    // A → D turns left at A, but A has no other way to go there: no hint
    assert.deepEqual(route([50, 0], [0, 50], 'car')!.maneuvers, []);
  });

  it('counts the exits of a roundabout', () => {
    const R = NAV_FLAG.car | NAV_FLAG.foot | NAV_FLAG.oneway | NAV_FLAG.roundabout;
    // a square roundabout around (1000, 0), counter-clockwise seen from above (x east, z south: west, south, east, north corners)
    const W: [number, number] = [990, 0];
    const S: [number, number] = [1000, 10];
    const Ea: [number, number] = [1010, 0];
    const Nn: [number, number] = [1000, -10];
    const rg = new NavGraph(
      buildGraph(
        [
          line('road4', ROAD, [[900, 0], W], 'West Road'),
          line('road4', R, [W, S]),
          line('road4', R, [S, Ea]),
          line('road4', R, [Ea, Nn]),
          line('road4', R, [Nn, W]),
          line('road4', ROAD, [S, [1000, 100]], 'South Road'),
          line('road4', ROAD, [Ea, [1100, 0]], 'East Road'),
          line('road4', ROAD, [Nn, [1000, -100]], 'North Road'),
        ],
        { e0: 0, n0: 0 },
      ),
    );
    const r = findRoute(rg, rg.nearest(920, 0, 'car')!, rg.nearest(1000, -80, 'car')!, 'car')!;
    assert.deepEqual(r.maneuvers.map((m) => [m.kind, m.exit, m.name]), [['roundabout', 3, 'North Road']]);
    assert.equal(turnText(r.maneuvers[0]!), 'at the roundabout take the third exit onto North Road');
  });
});

describe('following a route', () => {
  it('tracks the distance along and off the route, the next turn and what is left', () => {
    const r = route([10, 0], [100, 90], 'car')!;
    const t = new RouteTracker(r);
    t.update(40, 3);
    assert.equal(Math.round(t.s), 30);
    assert.equal(Math.round(t.offset), 3);
    assert.equal(Math.round(t.next()!.distance), 60);
    assert.equal(Math.round(t.remaining), 180 - 30);
    t.update(100, 50);
    assert.equal(t.next(), undefined);
    t.update(160, 60);
    assert.equal(Math.round(t.offset), 60);
  });

  it('words the hints', () => {
    assert.equal(formatDistance(34), '30 m');
    assert.equal(formatDistance(320), '300 m');
    assert.equal(formatDistance(4321), '4.3 km');
    assert.equal(turnKind(0.2), undefined);
    assert.equal(turnKind(-Math.PI / 2), 'left');
    assert.equal(turnKind(0.8), 'slight-right');
    assert.equal(turnKind(Math.PI), 'uturn');
  });
});

describe('connected parts', () => {
  it('snaps to the largest connected part when asked', () => {
    // the walkers' path at z 300 is a part of its own
    assert.equal(g.nearest(50, 290, 'foot')!.edge, 8);
    assert.equal(g.inMainPart(8, 'foot'), false);
    assert.equal(g.nearest(50, 290, 'foot', 3000, undefined, true)!.edge, 5);
  });
});
