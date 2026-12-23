/**
 * Railings of stairs and of the stairwell in the floor above. An edge gets a
 * railing where one could fall off it: not along a wall, not where the stair
 * goes on, and not where the floor above already reaches (its own railing
 * stands there). The handrail and posts stop the player; the thin balusters
 * under it do not, so nobody gets caught on them.
 */
import { add2, distToSegment, dot2, EPS, insetConvex, len2, orient, pointInPolygon, scale2, signedArea, sub2, type Vec3 } from './geometry.ts';
import type { SceneNode } from './gltf.ts';
import { Mesh } from './mesh.ts';
import { levelMap, wallFrame, wallTopAt } from './model.ts';
import { finishOf, node } from './nodes.ts';
import type { Flight, Level, Plan, Stair, Vec2 } from './types.ts';

/** Height of the handrail over the steps (at their middle) and over flat floor, m. */
const STEP_RAIL = 0.95;
const FLAT_RAIL = 1;
const RAIL_WIDTH = 0.05;
const RAIL_HEIGHT = 0.04;
const BALUSTER = 0.016;
/** Greatest distance between balusters, m (a child must not fit through). */
const BALUSTER_GAP = 0.12;
/** Distance of the railing from the edge it guards, m. */
const INSET = 0.03;
/** A wall this near closes the edge, m. */
const WALL_GAP = 0.3;
/** Below the upper floor by less than this, the stair needs no railing next to that floor, m. */
const NEAR_FLOOR = 0.75;
/** A stair may end this far before the railing at the edge of its hole, m; one who walks over a wider gap falls through. */
const ARRIVAL = 0.35;
/** Room between two railings that a person needs, m. */
const PASSAGE = 0.6;
const SAMPLE = 0.05;
/** Shorter pieces of railing are left out, m. */
const MIN_LENGTH = 0.25;

/** An edge to guard, with heights along t = 0…1. */
interface Edge {
  a: Vec2;
  b: Vec2;
  /** Unit vector away from the stair or hole side to stand on: towards the drop. */
  drop: Vec2;
  /** Height one stands on, and top of the handrail, at t. */
  foot: (t: number) => number;
  rail: (t: number) => number;
}

const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => add2(a, scale2(sub2(b, a), t));

/** Whether a wall runs along the edge (direction `dir`) within reach of `p`, at the height of a person whose feet are at `y`. */
function atWall(plan: Plan, levels: Map<string, Level>, p: Vec2, dir: Vec2, y: number): boolean {
  return plan.walls.some((w) => {
    const level = levels.get(w.level);
    const { dist, t } = distToSegment(p, w.start, w.end);
    if (!level || dist - w.thickness / 2 > WALL_GAP || y + 0.5 < level.elevation || Math.abs(dot2(dir, wallFrame(w).dir)) < 0.7) return false;
    return y + 0.5 < level.elevation + wallTopAt(plan, w, level, lerp2(w.start, w.end, t));
  });
}

/** Parts [t0, t1] of an edge where `open` holds. */
function openRuns(edge: Edge, open: (p: Vec2, t: number) => boolean): [number, number][] {
  const length = len2(sub2(edge.b, edge.a));
  const n = Math.max(1, Math.ceil(length / SAMPLE));
  const runs: [number, number][] = [];
  let from: number | undefined;
  for (let i = 0; i <= n; i++) {
    const inside = i < n && open(lerp2(edge.a, edge.b, (i + 0.5) / n), (i + 0.5) / n);
    if (inside) from ??= i / n;
    else if (from !== undefined) {
      if ((i / n - from) * length >= MIN_LENGTH) runs.push([from, i / n]);
      from = undefined;
    }
  }
  return runs;
}

/** A bar with a rectangular section from `a` to `b`, upright (`along` gives its width direction) or slanting. */
function addBar(mesh: Mesh, a: Vec3, b: Vec3, along: Vec2, width: number, height: number): void {
  const across: Vec2 = [-along[1], along[0]];
  const upright = Math.hypot(b[0] - a[0], b[2] - a[2]) < EPS;
  const ring = (p: Vec3): Vec3[] =>
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]): Vec3 => {
      const s = (i! * width) / 2;
      const h = (j! * height) / 2;
      return upright ? [p[0] + across[0] * s + along[0] * h, p[1], p[2] + across[1] * s + along[1] * h] : [p[0] + across[0] * s, p[1] + h, p[2] + across[1] * s];
    });
  const ra = ring(a);
  const rb = ring(b);
  const centre = (r: Vec3[]): Vec3 => [0, 1, 2].map((k) => r.reduce((sum, p) => sum + p[k]!, 0) / r.length) as Vec3;
  const ca = centre(ra);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const mid = centre([ra[i]!, ra[j]!]);
    mesh.quad(ra[i]!, ra[j]!, rb[j]!, rb[i]!, [mid[0] - ca[0], mid[1] - ca[1], mid[2] - ca[2]]);
  }
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  mesh.quad(ra[0]!, ra[1]!, ra[2]!, ra[3]!, [-d[0], -d[1], -d[2]]);
  mesh.quad(rb[0]!, rb[1]!, rb[2]!, rb[3]!, d);
}

class Railing {
  readonly rail = new Mesh();
  readonly balusters = new Mesh();

  /** Adds the railing of an edge between t0 and t1. */
  add(edge: Edge, t0: number, t1: number): void {
    const along = scale2(sub2(edge.b, edge.a), 1 / len2(sub2(edge.b, edge.a)));
    const at = (t: number, y: number): Vec3 => {
      const p = lerp2(edge.a, edge.b, t);
      return [p[0], y, p[1]];
    };
    const length = len2(sub2(edge.b, edge.a)) * (t1 - t0);
    const under = (t: number) => edge.rail(t) - RAIL_HEIGHT;
    addBar(this.rail, at(t0, edge.rail(t0) - RAIL_HEIGHT / 2), at(t1, edge.rail(t1) - RAIL_HEIGHT / 2), along, RAIL_WIDTH, RAIL_HEIGHT);
    // the posts stand just inside the ends, on the step under them
    const inset = RAIL_WIDTH / 2 / length;
    for (const f of [inset, 1 - inset]) {
      const t = t0 + (t1 - t0) * f;
      addBar(this.rail, at(t, edge.foot(t)), at(t, under(t)), along, RAIL_WIDTH * 0.8, RAIL_WIDTH * 0.8);
    }
    const n = Math.ceil(length / BALUSTER_GAP);
    for (let i = 1; i < n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      addBar(this.balusters, at(t, edge.foot(t)), at(t, under(t)), along, BALUSTER, BALUSTER);
    }
  }

  nodes(plan: Plan, name: string, extras: Record<string, unknown>): SceneNode[] {
    if (this.rail.isEmpty) return [];
    const finish = finishOf(plan, 'railing');
    return [
      node(`${name}/rail`, this.rail, finish, { ...extras, kind: 'railing' }),
      node(`${name}/balusters`, this.balusters, finish, { ...extras, kind: 'railing', solid: false }),
    ];
  }
}

/** How far inside the edges of a stair its railings stand; beside a narrow stair they stand outside. */
const insetOf = (width: number): number => Math.min(INSET, (width - RAIL_WIDTH - PASSAGE) / 2);

const flightDir = (f: Flight): Vec2 => scale2(sub2(f.to, f.from), 1 / len2(sub2(f.to, f.from)));

/** The front or back edge of a flight, across it. */
function crossEdge(f: Flight, end: 'from' | 'to', width: number): [Vec2, Vec2] {
  const d = flightDir(f);
  const half: Vec2 = [(-d[1] * width) / 2, (d[0] * width) / 2];
  return [add2(f[end], half), sub2(f[end], half)];
}

/** Edges of a ring with the unit vector out of it. */
function ringEdges(ring: readonly Vec2[]): { a: Vec2; b: Vec2; out: Vec2 }[] {
  const sign = Math.sign(signedArea(ring));
  return ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const d = sub2(b, a);
    const l = len2(d);
    return l < EPS ? [] : [{ a, b, out: [(sign * d[1]) / l, (-sign * d[0]) / l] as Vec2 }];
  });
}

/** Edges of a ring moved inwards by `d`, so that the railings on them meet at the corners. */
const railLines = (ring: readonly Vec2[], d: number) => ringEdges(insetConvex(orient(ring, 1), d));

/** Handrails and balusters of the flights and landings of a stair. */
export function buildStairRailing(plan: Plan, stair: Stair): SceneNode[] {
  if (stair.railing === false) return [];
  const levels = levelMap(plan);
  const upper = levels.get(stair.toLevel)!;
  const slabs = plan.slabs.filter((s) => s.level === upper.id);
  const onUpperFloor = (p: Vec2) => slabs.some((s) => pointInPolygon(p, s.outline) && !(s.holes ?? []).some((h) => pointInPolygon(p, h.outline)));
  const railing = new Railing();
  const guard = (edge: Edge, joined: (p: Vec2) => boolean) => {
    const dir = scale2(sub2(edge.b, edge.a), 1 / len2(sub2(edge.b, edge.a)));
    const open = (p: Vec2, t: number) => {
      const y = edge.foot(t);
      if (joined(p) || atWall(plan, levels, p, dir, y)) return false;
      return y < upper.elevation - NEAR_FLOOR || !onUpperFloor(add2(p, scale2(edge.drop, 0.25)));
    };
    for (const [t0, t1] of openRuns(edge, open)) railing.add(edge, t0, t1);
  };
  const joints = stair.parts.flatMap((p) => (p.type === 'flight' ? [crossEdge(p, 'from', p.width ?? stair.width), crossEdge(p, 'to', p.width ?? stair.width)] : []));
  const landings = stair.parts.filter((p) => p.type === 'landing');
  let height = levels.get(stair.fromLevel)!.elevation;
  for (const part of stair.parts) {
    if (part.type === 'flight') {
      const base = height;
      const rise = part.risers * stair.riserHeight;
      const d = flightDir(part);
      for (const side of [1, -1]) {
        const drop: Vec2 = [-d[1] * side, d[0] * side];
        const width = part.width ?? stair.width;
        const o = scale2(drop, width / 2 - insetOf(width));
        // on the steps, or fixed to their side
        const below = insetOf(width) < BALUSTER ? 1 : 0;
        const foot = (t: number) => base + (Math.min(part.risers, Math.floor(t * part.risers + EPS) + 1) - below) * stair.riserHeight;
        guard({ a: add2(part.from, o), b: add2(part.to, o), drop, foot, rail: (t) => base + rise * t + stair.riserHeight / 2 + STEP_RAIL }, () => false);
      }
      height += rise;
    } else {
      const y = height;
      for (const e of railLines(part.outline, insetOf(stair.width))) {
        const joined = (p: Vec2) =>
          joints.some(([a, b]) => distToSegment(p, a, b).dist < 0.1) || landings.some((l) => l !== part && pointInPolygon(add2(p, scale2(e.out, 0.1)), l.outline));
        guard({ a: e.a, b: e.b, drop: e.out, foot: () => y, rail: () => y + FLAT_RAIL }, joined);
      }
    }
  }
  return railing.nodes(plan, `stair/${stair.id}`, { id: stair.id, stair: stair.id });
}

/** Whether one who walks over the edge `from` gets to `p` on an edge of the hole (`out` of it), at most ARRIVAL further. */
function isAhead(p: Vec2, from: { a: Vec2; b: Vec2; out: Vec2 }, out: Vec2): boolean {
  if (dot2(from.out, out) < 0.7) return false;
  const width = len2(sub2(from.b, from.a));
  const along = dot2(sub2(p, from.a), scale2(sub2(from.b, from.a), 1 / width));
  const further = dot2(sub2(p, from.a), from.out);
  return along > -0.05 && along < width + 0.05 && further > -0.15 && further < ARRIVAL;
}

/** Railings around the holes of a level's floor that a stair comes up through, open where it arrives. */
export function buildStairwellRailings(plan: Plan, level: Level): SceneNode[] {
  const levels = levelMap(plan);
  const stairs = (plan.stairs ?? []).filter((s) => s.toLevel === level.id);
  return plan.slabs
    .filter((s) => s.level === level.id)
    .flatMap((s) => s.holes ?? [])
    .flatMap((hole) => {
      const edges = ringEdges(hole.outline);
      const touches = (p: Vec2) => pointInPolygon(p, hole.outline) || edges.some((e) => distToSegment(p, e.a, e.b).dist < 0.3);
      const own = stairs.filter((s) => s.parts.some((p) => (p.type === 'flight' ? touches(p.to) : p.outline.some(touches))));
      if (!own.some((s) => s.railing !== false)) return [];
      const railing = new Railing();
      for (const e of railLines(hole.outline, -INSET)) {
        const dir = scale2(sub2(e.b, e.a), 1 / len2(sub2(e.b, e.a)));
        const arrives = (p: Vec2) =>
          own.some((s) => {
            const last = s.parts.at(-1)!;
            if (last.type === 'landing' && ringEdges(last.outline).some((x) => isAhead(p, x, e.out))) return true;
            // also before a last landing: that one may lie on the floor, past the hole
            const flight = s.parts.findLast((x) => x.type === 'flight');
            if (!flight) return false;
            const [a, b] = crossEdge(flight, 'to', flight.width ?? s.width);
            return isAhead(p, { a, b, out: flightDir(flight) }, e.out);
          });
        const edge: Edge = { a: e.a, b: e.b, drop: scale2(e.out, -1), foot: () => level.elevation, rail: () => level.elevation + FLAT_RAIL };
        for (const [t0, t1] of openRuns(edge, (p) => !arrives(p) && !atWall(plan, levels, p, dir, level.elevation))) railing.add(edge, t0, t1);
      }
      return railing.nodes(plan, `railing/${hole.id}`, { id: hole.id });
    });
}
