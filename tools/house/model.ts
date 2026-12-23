/**
 * Derived quantities shared by `validate` and `build`: level order, default
 * wall heights, wall frames and wall top profiles.
 */
import { add2, distToSegment, dot2, EPS, len2, scale2, sub2, type Vec3 } from './geometry.ts';
import { roofBreaks, roofSteps, roofUnderside } from './roof.ts';
import type { Level, Plan, Stair, Vec2, Wall } from './types.ts';

export const JOIN_TOLERANCE = 0.01;
/** Spacing of extra samples along a wall top under a roof, metres. */
const ROOF_SAMPLE_STEP = 0.5;
/** Distance of the two samples beside a jump of the roof, metres. */
const STEP_GAP = 1e-3;

export function sortedLevels(plan: Plan): Level[] {
  return [...plan.levels].sort((a, b) => a.elevation - b.elevation);
}

export function levelMap(plan: Plan): Map<string, Level> {
  return new Map(plan.levels.map((l) => [l.id, l]));
}

export function nextLevel(plan: Plan, level: Level): Level | undefined {
  return sortedLevels(plan).find((l) => l.elevation > level.elevation + EPS);
}

/**
 * Default wall height above the level floor: up to the underside of the next
 * level's slab, so facades are closed; the top level uses its ceiling height.
 */
export function defaultWallHeight(plan: Plan, level: Level): number {
  const next = nextLevel(plan, level);
  return next ? next.elevation - next.slabThickness - level.elevation : level.ceilingHeight;
}

// ---------------------------------------------------------------- walls

export interface WallFrame {
  start: Vec2;
  end: Vec2;
  length: number;
  /** Unit direction start → end. */
  dir: Vec2;
  /** Unit normal towards the wall's left side (see types.ts). */
  left: Vec2;
}

export function wallFrame(wall: Wall): WallFrame {
  const d = sub2(wall.end, wall.start);
  const length = len2(d);
  const dir: Vec2 = length < EPS ? [1, 0] : [d[0] / length, d[1] / length];
  return { start: wall.start, end: wall.end, length, dir, left: [dir[1], -dir[0]] };
}

/** Plan point at distance u along the wall and s towards its left side. */
export function wallPoint(f: WallFrame, u: number, s: number): Vec2 {
  return add2(add2(f.start, scale2(f.dir, u)), scale2(f.left, s));
}

/**
 * One end of a wall, cut to fit the walls it meets: where its left and right
 * faces end (distance along the wall from its start), with the wall behind
 * each half of the cut, which hides it up to that wall's top.
 */
export interface WallEnd {
  left: number;
  right: number;
  /** The cut goes from the left face over the end of the centre line (when it is not straight) to the right face. */
  middle: number;
  behindLeft?: Wall;
  behindRight?: Wall;
}

/** Two walls that turn by less than this (sine) go straight on. */
const STRAIGHT = 0.02;
/** A corner sharper than this many half thicknesses long is cut off square. */
const MAX_MITRE = 6;

/**
 * Cuts both ends of a wall so that joined walls touch without overlapping.
 * An end on another wall's side stops at that wall's face (a T); ends that
 * meet at one point are mitred, each with its neighbour on either side.
 */
export function wallEnds(plan: Pick<Plan, 'walls'>, wall: Wall): [WallEnd, WallEnd] {
  const cuts = mitredEnds(plan, wall);
  // Where a wall is too short for its corners (a small jog, a curve of short pieces), a face would run backwards.
  // Such a wall and its neighbours end square there, at the outer corner: they overlap, but leave no gap.
  const short = isShort(cuts);
  const ends = cuts.map((c, i) => {
    if (!c.joined.length || !(short || c.joined.some((o) => isShort(mitredEnds(plan, o))))) return c.end;
    const out = i === 0 ? -1 : 1;
    const own = i === 0 ? 0 : wallFrame(wall).length;
    // just inside the other wall's face, which is seen there
    const u = own + out * Math.max(0, Math.max(out * (c.end.left - own), out * (c.end.right - own)) - 0.001);
    return { left: u, right: u, middle: u };
  }) as [WallEnd, WallEnd];
  // a wall that lies inside the ones it runs into
  for (const side of ['left', 'right'] as const) {
    if (ends[0][side] > ends[1][side]) ends[0][side] = ends[1][side] = (ends[0][side] + ends[1][side]) / 2;
  }
  return ends;
}

/** A cut end, with the walls whose ends meet there. */
interface Cut {
  end: WallEnd;
  joined: Wall[];
}

const isShort = ([a, b]: [Cut, Cut]): boolean => a.end.left > b.end.left - 1e-4 || a.end.right > b.end.right - 1e-4;

/** The cuts of both ends as if the wall were long enough for them. */
function mitredEnds(plan: Pick<Plan, 'walls'>, wall: Wall): [Cut, Cut] {
  const others = plan.walls.filter((w) => w !== wall && w.level === wall.level && len2(sub2(w.end, w.start)) > EPS);
  const f = wallFrame(wall);
  const half = wall.thickness / 2;

  /** `out` = +1 at the wall's end, −1 at its start: the direction out of the wall. All `x` count from the end point along `out`. */
  const cut = (p: Vec2, out: 1 | -1): Cut => {
    const u = out === 1 ? f.length : 0;
    const dir = scale2(f.dir, out);
    const joined: { wall: Wall; away: Vec2; end: Vec2 }[] = [];
    let through: { x: [number, number]; wall: Wall } | undefined;
    for (const o of others) {
      const g = wallFrame(o);
      if (distToSegment(p, o.start, o.end).dist > o.thickness / 2 + JOIN_TOLERANCE) continue;
      // two ends meet: at one point, or (drawn a little off) each inside the other wall
      const [near, away]: [Vec2, Vec2] = len2(sub2(p, o.start)) <= len2(sub2(p, o.end)) ? [o.start, g.dir] : [o.end, scale2(g.dir, -1)];
      const gap = len2(sub2(p, near));
      if (gap <= JOIN_TOLERANCE || (gap <= half + o.thickness / 2 && distToSegment(near, wall.start, wall.end).dist <= half + JOIN_TOLERANCE)) joined.push({ wall: o, away, end: near });
      else {
        // the face of the other wall on our side
        const across = dot2(dir, g.left);
        if (Math.abs(across) < STRAIGHT * 5) continue;
        const face = (-Math.sign(across) * o.thickness) / 2;
        const x = (s: number) => (face - dot2(sub2(add2(p, scale2(f.left, s)), g.start), g.left)) / across;
        const hit: [number, number] = [x(half), x(-half)];
        if (!through || Math.min(...hit) < Math.min(...through.x)) through = { x: hit, wall: o };
      }
    }
    if (through) {
      const [l, r] = through.x.map((x) => u + out * x) as [number, number];
      return { end: { left: l, right: r, middle: (l + r) / 2, behindLeft: through.wall, behindRight: through.wall }, joined: [] };
    }
    if (!joined.length) return { end: { left: u, right: u, middle: u }, joined: [] };
    /** Where our face on `side` (+1 left) ends against the next wall around the corner on that side. */
    const corner = (side: 1 | -1): { x: number; wall?: Wall } => {
      const n = scale2(f.left, side);
      // our wall runs away from the corner along −dir; the first wall met when turning from there towards n
      const angle = (a: Vec2) => (Math.atan2(dot2(a, n), -dot2(a, dir)) + 2 * Math.PI) % (2 * Math.PI);
      const next = joined.reduce((a, b) => (angle(b.away) < angle(a.away) ? b : a));
      const sin = dot2(next.away, n);
      const cos = dot2(next.away, dir);
      const h = next.wall.thickness / 2;
      if (Math.abs(sin) < STRAIGHT) return { x: 0, wall: cos > 0 && h >= half - EPS ? next.wall : undefined };
      // our face: half beside our centre line; the facing face of the next wall: h beside its own, on the side towards us
      const q = sub2(next.end, p);
      const x = (half * cos - h + dot2(q, dir) * sin - dot2(q, n) * cos) / sin;
      if (Math.abs(x) > MAX_MITRE * Math.max(half, h)) return { x: 0 };
      return { x, wall: next.wall };
    };
    const l = corner(1);
    const r = corner(-1);
    const end: WallEnd = { left: u + out * l.x, right: u + out * r.x, middle: joined.length === 1 ? u + (out * (l.x + r.x)) / 2 : u, behindLeft: l.wall, behindRight: r.wall };
    return { end, joined: joined.map((j) => j.wall) };
  };
  return [cut(wall.start, -1), cut(wall.end, 1)];
}

/** The part of a wall, along it, where both its faces are free of the walls joined at its ends. */
export function clearRange(plan: Pick<Plan, 'walls'>, wall: Wall): [number, number] {
  const [a, b] = wallEnds(plan, wall);
  return [Math.max(0, a.left, a.right), Math.min(wallFrame(wall).length, b.left, b.right)];
}

/** Nominal wall height above its level floor (before roof clipping); Infinity for "roof". */
export function nominalWallHeight(plan: Plan, wall: Wall, level: Level): number {
  if (wall.height === 'roof') return Infinity;
  return wall.height ?? defaultWallHeight(plan, level);
}

/** Wall top above the level floor at plan point p. */
export function wallTopAt(plan: Plan, wall: Wall, level: Level, p: Vec2): number {
  const nominal = nominalWallHeight(plan, wall, level);
  // the roof over the wall's centre line, so that both faces go up to the same one
  const f = wallFrame(wall);
  const u = Math.min(f.length, Math.max(0, dot2(sub2(p, f.start), f.dir)));
  const roof = roofUnderside(plan, p, wallPoint(f, u, 0));
  if (roof === undefined) return Number.isFinite(nominal) ? nominal : defaultWallHeight(plan, level);
  return Math.max(0, Math.min(nominal, roof - level.elevation));
}

export interface TopSample {
  u: number;
  top: number;
}

/**
 * Top profile of one wall face line (offset s from the centre line) between u0
 * and u1, as samples that are exact at roof kinks and at the given extra u values.
 */
export function wallTopProfile(plan: Plan, wall: Wall, level: Level, s: number, u0: number, u1: number, extra: readonly number[] = []): TopSample[] {
  const f = wallFrame(wall);
  const us = new Set<number>([u0, u1, ...extra.filter((u) => u > u0 && u < u1)]);
  if (plan.roof) {
    // u and s of a point in the wall's frame
    const own = (p: Vec2): Vec2 => [dot2(sub2(p, f.start), f.dir), dot2(sub2(p, f.start), f.left) - s];
    for (const [a, b] of roofBreaks(plan)) {
      const [ua, sa] = own(a);
      const [ub, sb] = own(b);
      if (Math.abs(sa - sb) < EPS || Math.min(sa, sb) > EPS || Math.max(sa, sb) < -EPS) continue;
      const u = ua + ((ub - ua) * sa) / (sa - sb);
      if (u > u0 && u < u1) us.add(u);
    }
    // where one roof takes over from another, the height may jump
    for (const [a, b] of roofSteps(plan)) {
      const [ua, sa] = own(a);
      const [ub, sb] = own(b);
      const [ca, cb] = [sa + s, sb + s]; // measured from the centre line
      if (Math.abs(ca - cb) < EPS || Math.min(ca, cb) > EPS || Math.max(ca, cb) < -EPS) continue;
      const u = ua + ((ub - ua) * ca) / (ca - cb);
      for (const x of [u - STEP_GAP, u + STEP_GAP]) if (x > u0 && x < u1) us.add(x);
    }
    const n = Math.ceil((u1 - u0) / ROOF_SAMPLE_STEP);
    for (let i = 1; i < n; i++) us.add(u0 + ((u1 - u0) * i) / n);
  }
  return [...us]
    .sort((a, b) => a - b)
    .filter((u, i, arr) => i === 0 || u - arr[i - 1]! > 1e-5)
    .map((u) => ({ u, top: wallTopAt(plan, wall, level, wallPoint(f, u, s)) }));
}

/**
 * Room for an opening over [u0, u1]: the lowest top along the higher of the two
 * faces. Under a sloped roof the outer face is often lower; the roof covers it there.
 */
export function openingClearance(plan: Plan, wall: Wall, level: Level, u0: number, u1: number): number {
  const faceMin = (s: number) => Math.min(...wallTopProfile(plan, wall, level, s, u0, u1).map((t) => t.top));
  return Math.max(faceMin(wall.thickness / 2), faceMin(-wall.thickness / 2));
}

// ---------------------------------------------------------------- stairs

export function stairRise(stair: Stair): number {
  return stair.parts.reduce((s, p) => s + (p.type === 'flight' ? p.risers * stair.riserHeight : 0), 0);
}

export const toVec3 = (p: Vec2, y: number): Vec3 => [p[0], y, p[1]];
