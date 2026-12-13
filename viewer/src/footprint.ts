/**
 * The house's footprint on the terrain (spec §12, docs/house-schema.md
 * "Placement on the terrain"): the outline of the lowest level, the points
 * just outside its exterior doors, ground samples under it, a plain plinth
 * under the ground floor, and cutting the terrain triangles inside it.
 *
 * Outlines are convex rings of `[x, z]` points with positive signed area
 * (tools/house/geometry.ts `signedArea`): the convex hull of the lowest
 * level's slab outlines (or of its wall corners when it has no slab). A
 * house with an L-shaped plan therefore gets a terrace at floor level in
 * its inner corner.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { bbox2, distToSegment, orient, signedArea, type Vec3 } from '../../tools/house/geometry.ts';
import type { Plan, Vec2 } from '../../tools/house/types.ts';

export interface Footprint {
  /** Convex outline of the lowest level, house-local `[x, z]`, positive signed area. */
  outline: Vec2[];
  /** Elevation of the lowest level and its slab thickness, m. */
  floor: number;
  slab: number;
  /** House-local points 0.8 m outside the lowest level's exterior doors. */
  doors: Vec2[];
}

/** Distance in front of an exterior door where the ground is taken for the entrance, m. */
export const DOOR_REACH = 0.8;

/** Convex hull (monotone chain), positive signed area; collinear points dropped. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: Vec2[]): Vec2[] => {
    const out: Vec2[] = [];
    for (const q of pts) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, q) <= 1e-12) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return orient([...half(p), ...half([...p].reverse())], 1);
}

/** The footprint of `plan`'s lowest level, or undefined when it has neither slabs nor walls. */
export function houseFootprint(plan: Plan): Footprint | undefined {
  const level = [...plan.levels].sort((a, b) => a.elevation - b.elevation)[0];
  if (!level) return undefined;
  const walls = plan.walls.filter((w) => w.level === level.id);
  let points: Vec2[] = plan.slabs.filter((s) => s.level === level.id).flatMap((s) => s.outline);
  if (points.length < 3) {
    // the four corners of every wall's rectangle
    points = walls.flatMap((w) => {
      const dx = w.end[0] - w.start[0];
      const dz = w.end[1] - w.start[1];
      const l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * (w.thickness / 2);
      const nz = (dx / l) * (w.thickness / 2);
      return [w.start, w.end].flatMap((p): Vec2[] => [
        [p[0] + nx, p[1] + nz],
        [p[0] - nx, p[1] - nz],
      ]);
    });
  }
  const outline = convexHull(points);
  if (outline.length < 3 || signedArea(outline) <= 1e-6) return undefined;
  const doors: Vec2[] = [];
  for (const o of plan.openings ?? []) {
    const w = walls.find((x) => x.id === o.wall);
    if (!w || o.type !== 'door' || o.sill > 0.05) continue;
    const dx = w.end[0] - w.start[0];
    const dz = w.end[1] - w.start[1];
    const l = Math.hypot(dx, dz);
    if (l < 1e-6) continue;
    const c: Vec2 = [w.start[0] + (dx / l) * o.offset, w.start[1] + (dz / l) * o.offset];
    // exterior: the door lies on the outline (within the wall's thickness)
    const edge = Math.min(...outline.map((a, i) => distToSegment(c, a, outline[(i + 1) % outline.length]!).dist));
    if (edge > w.thickness / 2 + 0.05) continue;
    const reach = w.thickness / 2 + DOOR_REACH;
    const sides: Vec2[] = [
      [c[0] - (dz / l) * reach, c[1] + (dx / l) * reach],
      [c[0] + (dz / l) * reach, c[1] - (dx / l) * reach],
    ];
    const outside = sides.find((p) => !insideConvex(p, outline));
    if (outside) doors.push(outside);
  }
  return { outline, floor: level.elevation, slab: level.slabThickness, doors };
}

/** Whether `p` lies inside the convex ring `poly` (positive signed area). */
export function insideConvex(p: Vec2, poly: readonly Vec2[]): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0) return false;
  }
  return true;
}

/** The convex ring `poly` moved inwards by `d` m on every edge. */
export function insetConvex(poly: readonly Vec2[], d: number): Vec2[] {
  const n = poly.length;
  // each edge's line moved inwards: point and direction
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / l;
    const uz = (b[1] - a[1]) / l;
    // inward normal of a positive ring is the left normal (−uz, ux)
    return { px: a[0] - uz * d, pz: a[1] + ux * d, ux, uz };
  });
  return lines.map((cur, i) => {
    const prev = lines[(i - 1 + n) % n]!;
    const den = prev.ux * cur.uz - prev.uz * cur.ux;
    if (Math.abs(den) < 1e-9) return [cur.px, cur.pz];
    const t = ((cur.px - prev.px) * cur.uz - (cur.pz - prev.pz) * cur.ux) / den;
    return [prev.px + prev.ux * t, prev.pz + prev.uz * t];
  });
}

/** Points on the outline every `spacing` m (corners included) and on a grid of that spacing inside it. */
export function samplePolygon(poly: readonly Vec2[], spacing: number): Vec2[] {
  const out: Vec2[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / spacing));
    for (let s = 0; s < steps; s++) out.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
  });
  const { min, max } = bbox2(poly);
  for (let x = min[0] + spacing / 2; x < max[0]; x += spacing) for (let z = min[1] + spacing / 2; z < max[1]; z += spacing) if (insideConvex([x, z], poly)) out.push([x, z]);
  return out;
}

export interface GroundStats {
  min: number;
  median: number;
  max: number;
}

export function groundStats(heights: readonly number[]): GroundStats | undefined {
  if (!heights.length) return undefined;
  const s = [...heights].sort((a, b) => a - b);
  const m = s.length >> 1;
  return { min: s[0]!, median: s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2, max: s[s.length - 1]! };
}

/** The ground floor sits this far above the ground it is set from, m (a threshold, not buried). */
export const FLOOR_CLEARANCE = 0.15;

/**
 * Height of house-local y = 0 from the terrain: the highest ground in front
 * of an exterior door of the lowest level (so one walks in level), or
 * without such doors the median ground under the footprint (the house is
 * cut into the slope as much as it stands out of it), plus the clearance.
 */
export function groundFloorHeight(under: GroundStats, atDoors: readonly number[]): number {
  return (atDoors.length ? Math.max(...atDoors) : under.median) + FLOOR_CLEARANCE;
}

/**
 * A plain prism under the outline (any ring with positive signed area, in
 * the frame it is given) from `top` down to `bottom`: the sides and the top,
 * faces outwards and up.
 */
export function plinthGeometry(outline: readonly Vec2[], top: number, bottom: number): BufferGeometry {
  const pos: number[] = [];
  const n = outline.length;
  for (let i = 0; i < n; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % n]!;
    // the left normal of a→b points into a positive ring: wind the side so its normal is the right one
    pos.push(a[0], top, a[1], b[0], bottom, b[1], a[0], bottom, a[1]);
    pos.push(a[0], top, a[1], b[0], top, b[1], b[0], bottom, b[1]);
  }
  for (let i = 1; i + 1 < n; i++) {
    const a = outline[0]!;
    const b = outline[i]!;
    const c = outline[i + 1]!;
    pos.push(a[0], top, a[1], c[0], top, c[1], b[0], top, b[1]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

/** Clips the polygon `poly` (x, y, z points, convex) to the half-plane where `side(x, z) >= 0`, interpolating y. */
function clipHalf(poly: readonly Vec3[], side: (x: number, z: number) => number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const sp = side(p[0], p[2]);
    const sq = side(q[0], q[2]);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
    }
  }
  return out;
}

/**
 * The parts of triangle `tri` (world x, y, z) that lie outside the convex
 * ring `poly` (world x, z), as convex polygons; the part inside is dropped.
 */
export function clipOutside(tri: readonly Vec3[], poly: readonly Vec2[]): Vec3[][] {
  const out: Vec3[][] = [];
  let rest: Vec3[] = [...tri];
  for (let i = 0; i < poly.length && rest.length >= 3; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    // left of a→b is inside a positive ring
    const left = (x: number, z: number) => (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
    const outside = clipHalf(rest, (x, z) => -left(x, z));
    if (outside.length >= 3 && Math.abs(signedArea(outside.map((p): Vec2 => [p[0], p[2]]))) > 1e-9) out.push(outside);
    rest = clipHalf(rest, left);
  }
  return out;
}

/**
 * A copy of the world-space `geometry` with the terrain inside the convex
 * ring `poly` removed: triangles that cross the outline are cut along it,
 * so the ground outside stays whole. Non-indexed positions only.
 */
export function cutGeometry(geometry: BufferGeometry, poly: readonly Vec2[]): BufferGeometry {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const { min, max } = bbox2(poly);
  const out: number[] = [];
  const v = (k: number): Vec3 => {
    const i = index ? index.getX(k) : k;
    return [pos.getX(i), pos.getY(i), pos.getZ(i)];
  };
  for (let t = 0; t + 2 < count; t += 3) {
    const tri = [v(t), v(t + 1), v(t + 2)];
    const away =
      Math.max(tri[0]![0], tri[1]![0], tri[2]![0]) < min[0] ||
      Math.min(tri[0]![0], tri[1]![0], tri[2]![0]) > max[0] ||
      Math.max(tri[0]![2], tri[1]![2], tri[2]![2]) < min[1] ||
      Math.min(tri[0]![2], tri[1]![2], tri[2]![2]) > max[1];
    const pieces = away ? [tri] : clipOutside(tri, poly);
    for (const p of pieces) for (let k = 1; k + 1 < p.length; k++) out.push(...p[0]!, ...p[k]!, ...p[k + 1]!);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(out), 3));
  return g;
}
