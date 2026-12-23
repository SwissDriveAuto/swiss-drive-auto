import type { Vec2 } from './types.ts';

export type Vec3 = [number, number, number];

export const EPS = 1e-6;

export const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const add2 = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const scale2 = (a: Vec2, s: number): Vec2 => [a[0] * s, a[1] * s];
export const dot2 = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];
export const len2 = (a: Vec2): number => Math.hypot(a[0], a[1]);

export const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function normalize3(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l < EPS ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Signed area of a ring of [a, b] points: Σ(a_i b_{i+1} − a_{i+1} b_i) / 2.
 * For a ring with positive area, the outward normal of edge p→q is (dq_b, −dq_a).
 */
export function signedArea(ring: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
}

/** Returns the ring with the requested orientation sign (+1 positive area, −1 negative). */
export function orient(ring: readonly Vec2[], sign: 1 | -1): Vec2[] {
  const r = [...ring];
  return Math.sign(signedArea(r)) === sign ? r : r.reverse();
}

export function pointInPolygon(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Distance from point p to segment ab, and the parameter t ∈ [0, 1] of the closest point. */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): { dist: number; t: number } {
  const ab = sub2(b, a);
  const l2 = dot2(ab, ab);
  const t = l2 < EPS ? 0 : Math.max(0, Math.min(1, dot2(sub2(p, a), ab) / l2));
  return { dist: len2(sub2(p, add2(a, scale2(ab, t)))), t };
}

export function bbox2(points: readonly Vec2[]): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Infinity, Infinity];
  const max: Vec2 = [-Infinity, -Infinity];
  for (const p of points) {
    min[0] = Math.min(min[0], p[0]);
    min[1] = Math.min(min[1], p[1]);
    max[0] = Math.max(max[0], p[0]);
    max[1] = Math.max(max[1], p[1]);
  }
  return { min, max };
}

/** The convex ring `poly` (positive signed area) moved inwards by `d` m on every edge; outwards when `d` is negative. (Also right for a ring with inner corners while `d` is small against its edges.) */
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

/** The part of a convex ring where the linear function `side` is ≥ 0. */
export function clipHalfPlane(poly: readonly Vec2[], side: (p: Vec2) => number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const sp = side(p);
    const sq = side(q);
    if (sp >= 0) out.push(p);
    if (sp >= 0 !== sq >= 0 && sp !== 0 && sq !== 0) out.push(add2(p, scale2(sub2(q, p), sp / (sp - sq))));
  }
  return out;
}

export const round = (v: number, digits = 3): number => {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
