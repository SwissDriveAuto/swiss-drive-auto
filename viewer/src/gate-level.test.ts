/** The road of a gate where roads cross over each other, on made-up roads. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EDGE_FIELDS, NAV_CLASSES, NAV_FLAG, NAV_FORMAT, type NavGraphFile } from '../../tools/map/world/nav-format.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { groundOnLevel, levelByRoute, roadLevel, type RoadLevel } from './gate-level.ts';
import type { Pose } from './race-model.ts';
import { RoadNetwork } from './roadnet.ts';
import { NavGraph } from './route.ts';

const line = (points: number[], over: Partial<RoadCentreline> = {}): RoadCentreline => {
  const l = Math.hypot(points[3]! - points[0]!, points[5]! - points[2]!);
  return { kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points, profile: [0, points[1]!, 0, l, points[4]!, 0], shoulder: 0.5, ...over };
};
/** Yaw 0 looks along −z, a quarter turn along −x. */
const NORTH = 0;
const WEST = Math.PI / 2;
const at = (x: number, z: number, yaw: number, width = 14): Pose & { width: number } => ({ x, z, yaw, width });

/** The height of a gate, as the game puts it there. */
function height(roads: RoadNetwork, pose: Pose & { width?: number }, terrain: number, byRoute?: Parameters<typeof roadLevel>[2], x = pose.x, z = pose.z): number | undefined {
  const level = roadLevel(roads, pose, byRoute);
  const ground = (y: number, tunnel?: 'tunnel' | 'open') => roads.groundAt(x, z, y, terrain, undefined, tunnel);
  return level ? groundOnLevel(roads, x, z, level, ground) : ground(terrain);
}

describe('the road of a gate', () => {
  // a bridge along x, 8 m over a road along z
  const crossing = new RoadNetwork([line([-100, 508, 0, 100, 508, 0], { carried: true }), line([0, 500, 100, 0, 500, -100])]);

  it('puts the gate of the bridge on the deck and the gate of the road below on that road', () => {
    assert.equal(height(crossing, at(0, 0, WEST), 500), 508);
    assert.equal(height(crossing, at(0, 0, -WEST), 500), 508, 'the other way');
    assert.equal(height(crossing, at(0, 0, NORTH), 500), 500);
    assert.equal(height(crossing, at(0, 0, NORTH + 0.4), 500), 500, 'a little askew');
  });

  it('puts a gate on a high deck without a road below, and leaves one across it on the ground', () => {
    assert.equal(height(crossing, at(60, 0, WEST), 490), 508);
    assert.equal(height(crossing, at(60, 0, NORTH), 490), 490);
    assert.equal(height(crossing, at(60, 40, WEST), 490), 490, 'away from the roads');
  });

  it('stands level with the decks when its middle is in the gap between two carriageways', () => {
    const twin = new RoadNetwork([line([-100, 508, -6, 100, 508, -6], { carried: true }), line([-100, 508, 6, 100, 508, 6], { carried: true })]);
    assert.equal(height(twin, at(0, 0, WEST, 20), 490), 508);
    assert.equal(height(twin, at(0, 0, WEST, 2), 490), 490, 'too narrow to reach them');
  });

  it('stands in a deep tunnel, not on the hill over it, and on the road that crosses the hill', () => {
    const tube = line([-100, 500, 0, 100, 500, 0], { tunnel: { name: 'Fictional Tunnel' } });
    const roads = new RoadNetwork([tube, line([0, 540, 100, 0, 540, -100])]);
    assert.equal(height(roads, at(50, 0, WEST), 540), 500);
    assert.equal(height(roads, at(0, 0, WEST), 540), 500);
    assert.equal(height(roads, at(0, 0, NORTH), 540), 540);
  });

  it('stands on a road along a steep slope, whatever the coarse terrain says there', () => {
    const roads = new RoadNetwork([line([-100, 500, 0, 100, 500, 0])]);
    for (const terrain of [494, 497, 500, 503, 508]) {
      assert.equal(height(roads, at(0, 0, WEST), terrain), 500, `terrain at ${terrain}`);
      assert.equal(height(roads, at(0, 2.5, WEST), terrain), 500, `beside the middle, terrain at ${terrain}`);
    }
    // two roads of a hairpin, one above the other on the slope: each gate on its own
    const bends = new RoadNetwork([line([-100, 500, 0, 100, 500, 0]), line([-100, 506, -9, 100, 506, -9])]);
    assert.equal(height(bends, at(0, 0, WEST), 503), 500);
    assert.equal(height(bends, at(0, -9, WEST), 503), 506);
  });

  it('follows a sloping deck, and stays level beside it', () => {
    const roads = new RoadNetwork([line([-100, 510, 0, 100, 530, 0], { carried: true })]);
    const pose = at(0, 0, WEST);
    assert.ok(Math.abs(height(roads, pose, 490, undefined, 20, 0)! - 522) < 1e-6);
    assert.equal(height(roads, pose, 490, undefined, 0, 6), 520, 'off the edge of the deck');
  });

  it('asks the route only where the heading does not tell the roads apart', () => {
    let asked = 0;
    const top = (levels: readonly RoadLevel[]) => (asked++, levels[levels.length - 1]);
    height(crossing, at(0, 0, WEST), 500, top);
    assert.equal(asked, 0);
    const stacked = new RoadNetwork([line([-100, 508, 0, 100, 508, 0], { carried: true }), line([-100, 500, 0, 100, 500, 0])]);
    assert.equal(height(stacked, at(0, 0, WEST), 500, top), 508);
    assert.equal(height(stacked, at(0, 0, WEST), 500, (l) => l[0]), 500);
    assert.equal(asked, 1);
  });
});

/** A road graph from lines of [x, z, y] points, each an edge between its ends (nodes by index). */
function graph(nodes: [number, number][], edges: { a: number; b: number; pts: [number, number, number][] }[]): NavGraph {
  const file = { format: NAV_FORMAT, version: 1, nodes: nodes.flat().map((v) => v * 10), edges: [] as number[], counts: [] as number[], geom: [] as number[], names: [''] };
  for (const { a, b, pts } of edges) {
    let len = 0;
    pts.forEach((p, i) => {
      const q = pts[i - 1];
      if (q) len += Math.hypot(p[0] - q[0], p[1] - q[1]);
      file.geom.push(...p.map((v, k) => (v - (q?.[k] ?? 0)) * 10));
    });
    const e = new Array<number>(EDGE_FIELDS).fill(0);
    e.splice(0, 6, a, b, Math.min(2, NAV_CLASSES.length - 1), NAV_FLAG.car, 0, len * 10);
    file.edges.push(...e);
    file.counts.push(pts.length);
  }
  return new NavGraph(file as unknown as NavGraphFile);
}

describe('the level that the route uses', () => {
  // two roads over each other along x, joined at their west ends by a long loop
  const g = graph(
    [[-100, 0], [100, 0], [-100, 1], [100, 1]],
    [
      { a: 0, b: 1, pts: [[-100, 0, 500], [100, 0, 500]] },
      { a: 2, b: 3, pts: [[-100, 1, 508], [100, 1, 508]] },
      { a: 0, b: 2, pts: [[-100, 0, 500], [-600, 0, 504], [-600, 1, 504], [-100, 1, 508]] },
    ],
  );
  const low: RoadLevel = { y: 500, kind: 'road' };
  const high: RoadLevel = { y: 508, kind: 'deck' };
  const levels = [low, high];

  it('takes the road that comes from the gate before', () => {
    const gate = at(0, 0.5, -WEST);
    // after the loop, on the way up: the upper road is near, the lower one is behind
    assert.equal(levelByRoute(g, levels, gate, { before: { x: -300, z: 3, yaw: -WEST } }), high);
    assert.equal(levelByRoute(g, levels, gate, { before: { x: -90, z: -3, yaw: -WEST } }), low);
  });

  it('takes the road that a start leaves for the next gate, and nothing without a course', () => {
    const start = at(0, 0.5, WEST);
    assert.equal(levelByRoute(g, levels, start, { after: { x: -300, z: -3, yaw: WEST } }), low);
    assert.equal(levelByRoute(g, levels, start, { after: { x: -300, z: 4, yaw: -WEST } }), high);
    assert.equal(levelByRoute(g, levels, start, {}), undefined);
  });
});
