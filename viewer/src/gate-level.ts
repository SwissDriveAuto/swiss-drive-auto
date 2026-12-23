/**
 * Which road a gate, a start or a ramp stands on where roads cross over each
 * other: a race stores x, z and heading only, no height. The road that runs
 * the way the gate looks is meant; where two run about the same way, the one
 * the race's route comes along (`levelByRoute`). Pure: runs under `node:test`.
 */
import type { Pose } from './race-model.ts';
import { isDrivable, RoadNetwork, yawOf, type Level } from './roadnet.ts';
import { findRoute, type NavGraph, type Snap } from './route.ts';

/** The road something stands on: the height of its middle there, and whether it is a bridge deck, in a tunnel or on the ground. */
export interface RoadLevel {
  y: number;
  kind: 'deck' | 'tunnel' | 'road';
}

/** The gates before and after a pose on the race's course. */
export interface Leg {
  before?: Pose;
  after?: Pose;
}

interface Candidate extends RoadLevel {
  /** The angle between the road (either way) and the heading, rad. */
  off: number;
  drivable: boolean;
}

/** Roads this far apart in height are different levels, m; less is a seam or a junction. */
const LEVEL_GAP = 2;
/** A road counts for a gate when it runs within this angle of the gate's heading, rad. */
const ALIGNED = Math.PI / 4;
/** The heading alone decides when the next road is at least this much further off it, rad. */
const CLEAR = Math.PI / 9;
/** A level is followed along its road to a point near it over at most this height, m. */
const FOLLOW = 4;
/** Beside a deck or a tunnel road, ground this far from its height is not its level, m. */
const BESIDE = 2;
/** A gate between two carriageways belongs to a deck at most this far from its middle, m. */
const SIDE_MAX = 10;
/** How far the route's line may be from the gate, m, and from the level's height. */
const SNAP_REACH = 8;
const SNAP_RISE = 3;
/** What a route costs more that comes to the gate against its heading, s. */
const WRONG_WAY = 600;

/** The angle between a road's line, driven either way, and a heading: 0…π/2. */
function offHeading(road: number, yaw: number): number {
  const d = Math.abs(Math.atan2(Math.sin(road - yaw), Math.cos(road - yaw)));
  return Math.min(d, Math.PI - d);
}

/** The roads at (x, z), or with `side` the bridge decks up to that far beside it, one per level (the one nearest the heading), lowest first. */
function levelsAt(roads: RoadNetwork, x: number, z: number, yaw: number, side = 0): Candidate[] {
  const all: Candidate[] = [];
  roads.forEachNear(x, z, side, (s) => {
    let t: number;
    if (side) {
      const hit = RoadNetwork.project(s, x, z);
      if (!s.carried || s.tunnel || hit.distance > side) return;
      t = hit.t;
    } else {
      const at = RoadNetwork.station(s, x, z);
      if (!at || (at.past && (s.carried || s.tunnel)) || at.d > roads.drawnHalf(s, at.t)) return;
      t = at.t;
    }
    all.push({ y: roads.heightOn(s, t), kind: s.tunnel ? 'tunnel' : s.carried ? 'deck' : 'road', off: offHeading(yawOf(s.bx - s.ax, s.bz - s.az), yaw), drivable: isDrivable(s) });
  });
  all.sort((a, b) => a.y - b.y);
  const out: Candidate[] = [];
  let last = -Infinity;
  for (const c of all) {
    const best = out[out.length - 1];
    if (!best || c.y - last >= LEVEL_GAP) out.push(c);
    else if (c.off < best.off) out[out.length - 1] = c;
    last = c.y;
  }
  return out;
}

/**
 * The road that a gate (start, ramp) at `pose` belongs to, or undefined when
 * no road there runs its way: the ground as before then. `byRoute` chooses
 * where the heading does not tell the roads apart; without its answer the
 * road nearest the heading is taken.
 */
export function roadLevel(roads: RoadNetwork, pose: Pose & { width?: number }, byRoute?: (levels: readonly RoadLevel[]) => RoadLevel | undefined): RoadLevel | undefined {
  const aligned = (side?: number) => levelsAt(roads, pose.x, pose.z, pose.yaw, side).filter((c) => c.off <= ALIGNED);
  let list = aligned();
  // a gate over both carriageways of a motorway bridge has its middle in the gap between the decks
  if (!list.length && pose.width) list = aligned(Math.min(SIDE_MAX, pose.width / 2));
  if (list.some((c) => c.drivable)) list = list.filter((c) => c.drivable);
  if (!list.length) return undefined;
  const best = list.reduce((a, b) => (b.off < a.off ? b : a));
  const close = list.filter((c) => c.off < best.off + CLEAR);
  const chosen = close.length > 1 ? (byRoute?.(close) ?? best) : best;
  return { y: chosen.y, kind: chosen.kind };
}

/**
 * The ground at (x, z) for something that stands on `level` near there: the
 * same road followed to that point (a slope, a bend), and off a deck or a
 * tunnel's road its own height, not the ground far under or over it. `ground`
 * is the ground for wheels near a height on a level of a tunnel.
 */
export function groundOnLevel(roads: RoadNetwork, x: number, z: number, level: RoadLevel, ground: (nearY: number, tunnel: Level) => number | undefined): number | undefined {
  let on: RoadLevel | undefined;
  for (const c of levelsAt(roads, x, z, 0)) if (Math.abs(c.y - level.y) <= FOLLOW && (!on || Math.abs(c.y - level.y) < Math.abs(on.y - level.y))) on = c;
  if (on) return ground(on.y, on.kind === 'tunnel' ? 'tunnel' : 'open');
  const g = ground(level.y, level.kind === 'tunnel' ? 'tunnel' : 'open');
  return level.kind !== 'road' && (g === undefined || Math.abs(g - level.y) > BESIDE) ? level.y : g;
}

/** Which of `levels` at `pose` the race's course uses: the one its route reaches first from the gate before, arriving the way the gate looks; for a start, the one the route to the next gate leaves soonest. */
export function levelByRoute<L extends RoadLevel>(g: NavGraph, levels: readonly L[], pose: Pose, { before, after }: Leg): L | undefined {
  const other = before ?? after;
  if (!other) return undefined;
  const far = g.nearest(other.x, other.z, 'car', 300, other.yaw);
  if (!far) return undefined;
  // each road there belongs to the level nearest its height
  const snaps = new Map<L, Snap>();
  for (const s of g.projections(pose.x, pose.z, SNAP_REACH)) {
    if (!g.usable(s.edge, 'car')) continue;
    const y = g.pointAt(s.edge, s.along)[2];
    const l = levels.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a));
    if (Math.abs(l.y - y) <= SNAP_RISE && !snaps.has(l)) snaps.set(l, s);
  }
  let best: L | undefined;
  let least = Infinity;
  for (const [l, s] of snaps) {
    const r = before ? findRoute(g, far, s, 'car') : findRoute(g, s, far, 'car');
    if (!r) continue;
    // the way the route runs at the gate: its last stretch, or for a start its first
    const n = r.pts.length / 3;
    let dx = 0;
    let dz = 0;
    for (let i = 1; i < n && !dx && !dz; i++) {
      const k = (before ? n - i : i) * 3;
      dx = r.pts[k]! - r.pts[k - 3]!;
      dz = r.pts[k + 1]! - r.pts[k - 2]!;
    }
    const cost = r.seconds + (dx * -Math.sin(pose.yaw) + dz * -Math.cos(pose.yaw) < 0 ? WRONG_WAY : 0);
    if (cost < least) {
      least = cost;
      best = l;
    }
  }
  return best;
}
