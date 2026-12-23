/**
 * The outlines of walls in plan: from the areas and lines of the cadastral
 * survey (or the lines of swissTLM3D) to rings with stations, which walls.ts
 * gives heights.
 *
 * The body of a wall lies to the left of its rings. Each point of a ring has
 * its point on the middle of the wall (`inner`): the upright face stands on
 * the ring, and the top is the strip between the ring and the middle, so the
 * two sides of a wall cover its top together and can be cut anywhere.
 *
 * What a station is does not depend on the area that is built: the points of
 * two tiles that read the same wall are the same.
 */
import type { Polygon } from '../lib/geometry.ts';
import { signedArea } from '../lib/geometry.ts';

export type P2 = [number, number];

/** A wall that the source has as a line. */
export interface WallLine {
  points: P2[];
  /** Its thickness, m. */
  width: number;
}

/** A place on the ring of a wall. */
export interface Station {
  p: P2;
  /** The point on the middle of the wall. */
  inner: P2;
  /** Across the wall, away from its body; at a corner that of the longer side. */
  out: P2;
  /** Half the thickness here, m. */
  half: number;
  /** A corner of the ring: no station that only divides a side. */
  corner: boolean;
  /** The first point of the source's own wall from here to the next station: gives it its look. */
  anchor: P2;
}

/** The stations around one ring, closed: the last one is followed by the first. */
export interface WallRing {
  stations: Station[];
}

/** The longest side between two stations, m. */
export const STATION = 1;
/** A body thicker than this gets a strip on its top along each side, and the ground fills it, m. */
export const THICKEST = 2.5;
/** The width of that strip, m. */
const RIM = 0.5;
/** What a straight side may leave out of the source's points, m. */
const STRAIGHT = 0.05;
const EPS = 1e-6;

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const at = (a: P2, d: P2, k: number): P2 => [a[0] + d[0] * k, a[1] + d[1] * k];
const lerp = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const unit = (a: P2): P2 => {
  const l = Math.hypot(a[0], a[1]);
  return l < EPS ? [0, 0] : [a[0] / l, a[1] / l];
};
const left = (d: P2): P2 => [-d[1], d[0]];

/** The points without repeated ones. */
const distinct = (pts: readonly P2[]): P2[] => pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) > 0.01);

/** Leaves out points that lie on the straight between others (Douglas-Peucker). */
export function straighten(pts: readonly P2[], tolerance = STRAIGHT): P2[] {
  if (pts.length < 3) return [...pts];
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const todo: [number, number][] = [[0, pts.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop()!;
    const d = unit(sub(pts[j]!, pts[i]!));
    let [far, worst] = [-1, tolerance];
    for (let k = i + 1; k < j; k++) {
      const v = sub(pts[k]!, pts[i]!);
      const off = d[0] || d[1] ? Math.abs(cross(d, v)) : Math.hypot(...v);
      if (off > worst) [far, worst] = [k, off];
    }
    if (far < 0) continue;
    keep[far] = 1;
    todo.push([i, far], [far, j]);
  }
  return pts.filter((_, i) => keep[i]);
}

/** The points of a closed ring, without the first one again, counter-clockwise or (a hole) clockwise. */
function ringOf(source: readonly (readonly number[])[], hole: boolean): P2[] {
  const pts = distinct(source.map((p): P2 => [p[0]!, p[1]!]));
  const [a, b] = [pts[0], pts[pts.length - 1]];
  if (pts.length > 1 && Math.hypot(a![0] - b![0], a![1] - b![1]) <= 0.01) pts.pop();
  if (pts.length < 3) return [];
  // split at the point farthest from the first, so both halves have two ends to straighten between
  let far = 1;
  const d = (p: P2) => Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1]);
  for (let i = 2; i < pts.length; i++) if (d(pts[i]!) > d(pts[far]!)) far = i;
  const ring = [...straighten(pts.slice(0, far + 1)).slice(0, -1), ...straighten([...pts.slice(far), pts[0]!]).slice(0, -1)];
  if (ring.length < 3 || Math.abs(signedArea(ring)) < 0.01) return [];
  return signedArea(ring) > 0 === hole ? ring.reverse() : ring;
}

/** How far a ray from `p` along `d` runs in the body until it meets one of the rings, m. */
function depth(p: P2, d: P2, rings: readonly P2[][]): number {
  let best = Infinity;
  for (const r of rings)
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!;
      const e = sub(r[(i + 1) % r.length]!, a);
      const k = cross(d, e);
      if (Math.abs(k) < EPS) continue;
      const w = sub(a, p);
      const t = cross(w, e) / k;
      const u = cross(w, d) / k;
      if (t > 1e-3 && t < best && u >= -EPS && u <= 1 + EPS) best = t;
    }
  return best;
}

/** Divides the sides of a ring; `inner` has the middle at its corners, and `half` the half thickness at each place of a side. */
function stationsOf(ring: readonly P2[], inner: readonly P2[], place: (p: P2, side: number, t: number, into: P2) => { inner: P2; half: number }, halfAt: (corner: number) => number, anchor: (side: number) => P2): Station[] {
  const n = ring.length;
  const dirs = ring.map((p, i) => unit(sub(ring[(i + 1) % n]!, p)));
  const lengths = ring.map((p, i) => Math.hypot(...sub(ring[(i + 1) % n]!, p)));
  const out: Station[] = [];
  for (let i = 0; i < n; i++) {
    const before = (i + n - 1) % n;
    const into = left(dirs[i]!);
    const main = left(dirs[lengths[before]! > lengths[i]! ? before : i]!);
    out.push({ p: ring[i]!, inner: inner[i]!, out: [-main[0], -main[1]], half: halfAt(i), corner: true, anchor: anchor(i) });
    const parts = Math.ceil(lengths[i]! / STATION - EPS);
    for (let k = 1; k < parts; k++) {
      const p = lerp(ring[i]!, ring[(i + 1) % n]!, k / parts);
      out.push({ p, ...place(p, i, k / parts, into), out: [-into[0], -into[1]], corner: false, anchor: anchor(i) });
    }
  }
  return out;
}

/** The rings of a wall that the source has as an area. */
export function areaRings(polygon: Polygon): WallRing[] {
  const rings = polygon.map((r, i) => ringOf(r, i > 0)).filter((r) => r.length);
  if (!rings.length || signedArea(rings[0]!) <= 0) return [];
  const anchor = [...rings[0]![0]!] as P2;
  /** From a side straight into the body, to the middle of a thin wall or over the rim of a thick one. */
  const inward = (p: P2, into: P2): { inner: P2; half: number } => {
    const d = depth(p, into, rings);
    const half = d > THICKEST ? RIM : d / 2;
    return { inner: at(p, into, half), half };
  };
  return rings.map((ring) => {
    const n = ring.length;
    const corners = ring.map((p, i) => {
      const a = unit(sub(p, ring[(i + n - 1) % n]!));
      const b = unit(sub(ring[(i + 1) % n]!, p));
      const la = left(a);
      const lb = left(b);
      const bisector = unit([la[0] + lb[0], la[1] + lb[1]]);
      const into = bisector[0] || bisector[1] ? bisector : unit([-a[0], -a[1]]);
      const d = depth(p, into, rings);
      // along the bisector a wall of one thickness is longer by this
      const slant = Math.max(0.35, dot(into, lb));
      const reach = Math.min(d / 2, (d * slant > THICKEST ? RIM : THICKEST / 2) / slant);
      return { inner: at(p, into, reach), half: reach * slant };
    });
    return { stations: stationsOf(ring, corners.map((c) => c.inner), (p, _s, _t, into) => inward(p, into), (i) => corners[i]!.half, () => anchor) };
  });
}

/** A line shorter than this that goes on in another one is no wall of its own, m. */
const SHORT = 2;
const lengthOf = (l: readonly P2[]): number => l.slice(1).reduce((sum, p, i) => sum + Math.hypot(...sub(p, l[i]!)), 0);

const endKey = (p: P2): string => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;

/** Joins lines that go on in each other (two ends at one place) to one: their corners then have no gap. Each side keeps the first point of its source line. */
export function joinLines(lines: readonly WallLine[]): { points: P2[]; anchors: P2[]; width: number; closed: boolean }[] {
  const clean = lines.map((l) => ({ ...l, points: straighten(distinct(l.points)) })).filter((l) => l.points.length > 1);
  const ends = new Map<string, number[]>();
  clean.forEach((l, i) => {
    for (const p of [l.points[0]!, l.points[l.points.length - 1]!]) (ends.get(endKey(p)) ?? ends.set(endKey(p), []).get(endKey(p))!).push(i);
  });
  const used = new Set<number>();
  const next = (p: P2, from: number): number | undefined => {
    const here = ends.get(endKey(p))!;
    const other = here.length === 2 ? here.find((i) => i !== from) : undefined;
    return other === undefined || used.has(other) || clean[other]!.width !== clean[from]!.width ? undefined : other;
  };
  return clean.flatMap((first, start) => {
    if (used.has(start)) return [];
    used.add(start);
    let points = [...first.points];
    let anchors = first.points.slice(1).map(() => first.points[0]!);
    for (let side = 0; side < 2; side++) {
      for (let i: number | undefined = start; ; ) {
        const tip = points[points.length - 1]!;
        i = next(tip, i);
        if (i === undefined) break;
        used.add(i);
        const l = clean[i]!.points;
        const more = endKey(l[0]!) === endKey(tip) ? l : [...l].reverse();
        points.push(...more.slice(1));
        // (a short end looks as the wall that it ends)
        const own = lengthOf(l) < SHORT ? anchors[anchors.length - 1]! : l[0]!;
        if (lengthOf(first.points) < SHORT && anchors.every((a) => a === first.points[0])) anchors = anchors.map(() => own);
        anchors.push(...more.slice(1).map(() => own));
      }
      points = points.reverse();
      anchors = anchors.reverse();
    }
    const closed = points.length > 3 && endKey(points[0]!) === endKey(points[points.length - 1]!);
    return [{ points: closed ? points.slice(0, -1) : points, anchors, width: first.width, closed }];
  });
}

/** The rings of walls that the source has as lines: each with its thickness, flat at its ends. */
export function lineRings(lines: readonly WallLine[]): WallRing[] {
  return joinLines(lines).flatMap(({ points, anchors, width, closed }) => {
    const n = points.length;
    const h = width / 2;
    /** The corner beside a point of the line, to its left (1) or right (−1). */
    const beside = (i: number, side: number): P2 => {
      const d0 = i || closed ? unit(sub(points[i]!, points[(i + n - 1) % n]!)) : undefined;
      const d1 = i < n - 1 || closed ? unit(sub(points[(i + 1) % n]!, points[i]!)) : undefined;
      const [a, b] = [left((d0 ?? d1)!), left((d1 ?? d0)!)];
      const m = unit([a[0] + b[0], a[1] + b[1]]);
      // (a sharp turn gets a short corner, not a long point)
      return at(points[i]!, m, (side * h) / Math.max(0.5, dot(m, b)));
    };
    const ring = (order: number[], side: number, wrap: boolean): WallRing => {
      const sides = wrap ? [...order.map((i) => [i, side] as const)] : [...order.map((i) => [i, side] as const), ...[...order].reverse().map((i) => [i, -side] as const)];
      const outline = sides.map(([i, s]) => beside(i, s));
      const middle = sides.map(([i]) => points[i]!);
      const anchor = (k: number): P2 => {
        const [i, j] = [sides[k]![0], sides[(k + 1) % sides.length]![0]];
        // (the side from the last point to the first of a closed line has the last anchor)
        return anchors[Math.abs(i - j) > 1 ? n - 1 : Math.min(i, j, anchors.length - 1)]!;
      };
      const place = (_p: P2, k: number, t: number) => ({ inner: lerp(middle[k]!, middle[(k + 1) % sides.length]!, t), half: h });
      return { stations: stationsOf(outline, middle, place, () => h, anchor) };
    };
    const all = points.map((_, i) => i);
    if (!closed) return [ring(all, -1, false)];
    const back = [...all].reverse();
    // counter-clockwise the body is left of the outer side, which is right of the line
    return [ring(all, -1, true), ring(back, 1, true)];
  });
}
