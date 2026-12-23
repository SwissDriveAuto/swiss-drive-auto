/**
 * Roof shapes. Every part is a convex outline with one or more slanting
 * planes, the lowest of which is the roof at each point: a gable has two, a
 * lean-to one, a `sloped` part one for each edge of its outline that is not a
 * gable. Where parts meet, the higher one is kept and the seam is a valley.
 */
import { bbox2, clipHalfPlane, EPS, insetConvex, orient, signedArea } from './geometry.ts';
import type { Plan, RoofPart, Side, SlopedRoof, Vec2 } from './types.ts';

/** Height of a plane: x·X + z·Z + c. */
interface Plane {
  x: number;
  z: number;
  c: number;
}

export interface RoofShape {
  /** Outline at the eave lines, and with the overhang; positive signed area. */
  core: Vec2[];
  outline: Vec2[];
  planes: Plane[];
}

/** A flat, convex piece of a roof part's underside, heights above the roof level's floor. */
export interface RoofFace {
  outline: Vec2[];
  height: (p: Vec2) => number;
}

const heightOn = (p: Plane, at: Vec2): number => p.x * at[0] + p.z * at[1] + p.c;
const minus = (a: Plane, b: Plane): Plane => ({ x: a.x - b.x, z: a.z - b.z, c: a.c - b.c });

/** Distance from each edge of a ring to its inside, as a plane of slope 1. */
function edgePlanes(ring: readonly Vec2[]): Plane[] {
  const sign = Math.sign(signedArea(ring)) || 1;
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const x = (-sign * (b[1] - a[1])) / l;
    const z = (sign * (b[0] - a[0])) / l;
    return { x, z, c: -(x * a[0] + z * a[1]) };
  });
}

const ringSegments = (ring: readonly Vec2[]): [Vec2, Vec2][] => ring.map((a, i) => [a, ring[(i + 1) % ring.length]!]);

export function isConvex(ring: readonly Vec2[]): boolean {
  const inside = edgePlanes(ring);
  return ring.length >= 3 && Math.abs(signedArea(ring)) > EPS && inside.every((e) => ring.every((p) => heightOn(e, p) > -1e-4));
}

/** The part of `ring` where each plane is the lowest (of equal ones the first). */
function lowestFaces(ring: readonly Vec2[], planes: readonly Plane[]): Vec2[][] {
  return planes.map((plane, k) => planes.reduce<Vec2[]>((poly, other, j) => (j === k ? poly : clipHalfPlane(poly, (p) => heightOn(minus(other, plane), p) - (j < k ? 1e-9 : 0))), [...ring]));
}

/** Planes of a sloped part: they rise from its edges to the ridge height at the innermost point. */
function slopedPlanes(part: SlopedRoof): Plane[] {
  const slopes = edgePlanes(part.outline).filter((_, i) => !part.gables?.includes(i));
  const depth = Math.max(0, ...lowestFaces(part.outline, slopes).flatMap((face, k) => face.map((p) => heightOn(slopes[k]!, p))));
  const pitch = depth > EPS ? (part.ridgeHeight - part.eaveHeight) / depth : 0;
  return slopes.map((s) => ({ x: s.x * pitch, z: s.z * pitch, c: s.c * pitch + part.eaveHeight }));
}

export function roofShape(part: RoofPart): RoofShape {
  if (part.type === 'sloped') {
    const core = orient(part.outline, 1);
    return { core, outline: part.overhang ? insetConvex(core, -part.overhang) : core, planes: slopedPlanes(part) };
  }
  const rect = (min: Vec2, max: Vec2): Vec2[] => orient([min, [max[0], min[1]], max, [min[0], max[1]]], 1);
  const over = (side: Side): number => (typeof part.overhang === 'number' ? part.overhang : (part.overhang?.[side] ?? 0));
  const core = rect(part.min, part.max);
  const outline = rect([part.min[0] - over('-x'), part.min[1] - over('-z')], [part.max[0] + over('+x'), part.max[1] + over('+z')]);
  /** A plane along one axis: height `h` at `v`, rising by `slope`. */
  const along = (axis: 0 | 1, slope: number, v: number, h: number): Plane => ({ x: axis === 0 ? slope : 0, z: axis === 1 ? slope : 0, c: h - slope * v });
  if (part.type === 'gable') {
    const axis = part.ridgeAxis === 'x' ? 1 : 0; // the coordinate across the ridge
    const ridge = (part.min[axis] + part.max[axis]) / 2;
    const slope = (part.ridgeHeight - part.eaveHeight) / (part.max[axis] - ridge);
    return { core, outline, planes: [along(axis, slope, ridge, part.ridgeHeight), along(axis, -slope, ridge, part.ridgeHeight)] };
  }
  const axis = part.lowSide.endsWith('x') ? 0 : 1;
  const slope = (part.highHeight - part.lowHeight) / (part.max[axis] - part.min[axis]);
  const plane = part.lowSide.startsWith('-') ? along(axis, slope, part.min[axis], part.lowHeight) : along(axis, -slope, part.max[axis], part.lowHeight);
  return { core, outline, planes: [plane] };
}

const underside = (shape: RoofShape, p: Vec2): number => Math.min(...shape.planes.map((h) => heightOn(h, p)));

/** Underside height of a roof part above the roof level floor at (x, z); the slope continues into the overhang. */
export const roofPartHeight = (part: RoofPart, x: number, z: number): number => underside(roofShape(part), [x, z]);

/**
 * Absolute (house-local Y) roof underside at (x, z): the highest part covering
 * the point, or undefined. For a wall, `under` is the point of its centre line:
 * the parts whose eave lines enclose that point count, not the overhang of a
 * higher roof beside them.
 */
export function roofUnderside(plan: Plan, p: Vec2, under?: Vec2): number | undefined {
  const level = plan.levels.find((l) => l.id === plan.roof?.level);
  if (!plan.roof || !level) return undefined;
  if (under) {
    const own = plan.roof.parts.map(roofShape).filter((s) => edgePlanes(s.core).every((e) => heightOn(e, under) >= -1e-4));
    if (own.length) return level.elevation + Math.max(...own.map((s) => underside(s, p)));
  }
  let best: number | undefined;
  for (const part of plan.roof.parts) {
    const shape = roofShape(part);
    const { min, max } = bbox2(shape.outline);
    if (p[0] < min[0] - EPS || p[0] > max[0] + EPS || p[1] < min[1] - EPS || p[1] > max[1] + EPS) continue;
    if (!edgePlanes(shape.outline).every((e) => heightOn(e, p) >= -EPS)) continue;
    const h = level.elevation + underside(shape, p);
    if (best === undefined || h > best) best = h;
  }
  return best;
}

const area = (ring: readonly Vec2[]): number => (ring.length < 3 ? 0 : Math.abs(signedArea(ring)));
const MIN_AREA = 1e-6;

/** `poly` without the convex region where all of `region` are ≥ 0, as convex pieces. */
function subtract(poly: Vec2[], region: readonly Plane[]): Vec2[][] {
  const inside = region.reduce<Vec2[]>((rest, h) => clipHalfPlane(rest, (p) => heightOn(h, p)), poly);
  if (area(inside) < MIN_AREA) return [poly];
  const out: Vec2[][] = [];
  let rest = poly;
  for (const h of region) {
    const piece = clipHalfPlane(rest, (p) => -heightOn(h, p));
    if (area(piece) > MIN_AREA) out.push(piece);
    rest = clipHalfPlane(rest, (p) => heightOn(h, p));
  }
  return out;
}

/**
 * The faces of each roof part, without what lies under another part: inside
 * the eave lines of a part that is higher there. (Its overhang does not count:
 * a lower roof goes on under it up to the wall.)
 */
export function roofFaces(parts: readonly RoofPart[]): RoofFace[][] {
  const shapes = parts.map(roofShape);
  return shapes.map((shape, n) =>
    lowestFaces(shape.outline, shape.planes).flatMap((face, k) => {
      const plane = shape.planes[k]!;
      let pieces = area(face) > MIN_AREA ? [face] : [];
      shapes.forEach((other, m) => {
        if (m === n) return;
        // of two equal roofs the first stays
        const margin = m < n ? 1e-6 : -1e-6;
        const region = [...edgePlanes(other.core), ...other.planes.map((h) => ({ ...minus(h, plane), c: h.c - plane.c + margin }))];
        pieces = pieces.flatMap((p) => subtract(p, region));
      });
      return pieces.map((outline) => ({ outline, height: (p: Vec2) => heightOn(plane, p) }));
    }),
  );
}

/** Eave lines of the parts, as segments: there the roof over a wall may change to another part. */
export function roofSteps(plan: Plan): [Vec2, Vec2][] {
  const parts = plan.roof?.parts ?? [];
  return parts.length < 2 ? [] : parts.flatMap((p) => ringSegments(roofShape(p).core));
}

/** Lines where the height of the roof changes its slope or ends, as segments. */
export function roofBreaks(plan: Plan): [Vec2, Vec2][] {
  const parts = plan.roof?.parts ?? [];
  const rings = [...parts.map((p) => roofShape(p).outline), ...roofFaces(parts).flat().map((f) => f.outline)];
  return rings.flatMap(ringSegments);
}
