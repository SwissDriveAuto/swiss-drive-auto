/**
 * Derived quantities shared by `validate` and `build`: level order, default
 * wall heights, roof heights, wall frames and wall top profiles.
 */
import { add2, distToSegment, EPS, len2, scale2, sub2, type Vec3 } from './geometry.ts';
import type { Level, Plan, RoofPart, Side, Stair, Vec2, Wall } from './types.ts';

export const JOIN_TOLERANCE = 0.01;
/** Spacing of extra samples along a wall top under a roof, metres. */
const ROOF_SAMPLE_STEP = 0.5;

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

// ---------------------------------------------------------------- roof

export function overhangOf(part: RoofPart, side: Side): number {
  const o = part.overhang;
  if (o === undefined) return 0;
  if (typeof o === 'number') return o;
  return o[side] ?? 0;
}

/** Roof part rectangle including the overhang. */
export function roofPartRect(part: RoofPart): { min: Vec2; max: Vec2 } {
  return {
    min: [part.min[0] - overhangOf(part, '-x'), part.min[1] - overhangOf(part, '-z')],
    max: [part.max[0] + overhangOf(part, '+x'), part.max[1] + overhangOf(part, '+z')],
  };
}

/** Underside height of a roof part above the roof level floor at (x, z); the slope continues into the overhang. */
export function roofPartHeight(part: RoofPart, x: number, z: number): number {
  if (part.type === 'gable') {
    const axis = part.ridgeAxis === 'x' ? 1 : 0; // the coordinate across the ridge
    const lo = part.min[axis];
    const hi = part.max[axis];
    const half = (hi - lo) / 2;
    const c = (lo + hi) / 2;
    const v = axis === 1 ? z : x;
    return part.ridgeHeight - ((part.ridgeHeight - part.eaveHeight) * Math.abs(v - c)) / half;
  }
  const alongX = part.lowSide === '-x' || part.lowSide === '+x';
  const lo = alongX ? part.min[0] : part.min[1];
  const hi = alongX ? part.max[0] : part.max[1];
  const v = alongX ? x : z;
  let t = (v - lo) / (hi - lo);
  if (part.lowSide === '+x' || part.lowSide === '+z') t = 1 - t;
  return part.lowHeight + (part.highHeight - part.lowHeight) * t;
}

function inRect(p: Vec2, r: { min: Vec2; max: Vec2 }): boolean {
  return p[0] >= r.min[0] - EPS && p[0] <= r.max[0] + EPS && p[1] >= r.min[1] - EPS && p[1] <= r.max[1] + EPS;
}

/** Absolute (house-local Y) roof underside at (x, z): the highest part covering the point, or undefined. */
export function roofUnderside(plan: Plan, p: Vec2): number | undefined {
  const roof = plan.roof;
  if (!roof) return undefined;
  const level = levelMap(plan).get(roof.level);
  if (!level) return undefined;
  let best: number | undefined;
  for (const part of roof.parts) {
    if (!inRect(p, roofPartRect(part))) continue;
    const h = level.elevation + roofPartHeight(part, p[0], p[1]);
    if (best === undefined || h > best) best = h;
  }
  return best;
}

/** Lines x = c (axis 0) and z = c (axis 1) where the roof height function has kinks or ends. */
function roofBreakLines(plan: Plan): { axis: 0 | 1; c: number }[] {
  const lines: { axis: 0 | 1; c: number }[] = [];
  for (const part of plan.roof?.parts ?? []) {
    const r = roofPartRect(part);
    lines.push({ axis: 0, c: r.min[0] }, { axis: 0, c: r.max[0] }, { axis: 1, c: r.min[1] }, { axis: 1, c: r.max[1] });
    if (part.type === 'gable') {
      const axis = part.ridgeAxis === 'x' ? 1 : 0;
      lines.push({ axis, c: (part.min[axis] + part.max[axis]) / 2 });
    }
  }
  return lines;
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

export interface WallEnd {
  /** How far the wall is extended beyond this end to close a corner with a joined wall. */
  extend: number;
  /** True when this end lies inside or on another wall, so its end face is hidden. */
  covered: boolean;
}

/**
 * Simple joins: an end lying on another wall's centre line is extended by half
 * that wall's thickness (closes L-corners); an end inside another wall is
 * covered and gets no end face. Overlaps are accepted.
 */
export function wallEnds(plan: Plan, wall: Wall): [WallEnd, WallEnd] {
  const others = plan.walls.filter((w) => w !== wall && w.level === wall.level && len2(sub2(w.end, w.start)) > EPS);
  const endInfo = (p: Vec2): WallEnd => {
    let extend = 0;
    let covered = false;
    for (const o of others) {
      const { dist } = distToSegment(p, o.start, o.end);
      if (dist <= JOIN_TOLERANCE) extend = Math.max(extend, o.thickness / 2);
      if (dist <= o.thickness / 2 + JOIN_TOLERANCE) covered = true;
    }
    return { extend, covered };
  };
  return [endInfo(wall.start), endInfo(wall.end)];
}

/** Nominal wall height above its level floor (before roof clipping); Infinity for "roof". */
export function nominalWallHeight(plan: Plan, wall: Wall, level: Level): number {
  if (wall.height === 'roof') return Infinity;
  return wall.height ?? defaultWallHeight(plan, level);
}

/** Wall top above the level floor at plan point p. */
export function wallTopAt(plan: Plan, wall: Wall, level: Level, p: Vec2): number {
  const nominal = nominalWallHeight(plan, wall, level);
  const roof = roofUnderside(plan, p);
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
    const base = wallPoint(f, 0, s);
    for (const { axis, c } of roofBreakLines(plan)) {
      const d = f.dir[axis];
      if (Math.abs(d) < EPS) continue;
      const u = (c - base[axis]) / d;
      if (u > u0 && u < u1) us.add(u);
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
