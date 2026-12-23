/** Rectangles in any direction (pure): the places of parked cars and of sports pitches. */
import { clipHalfPlane } from '../house/geometry.ts';
import { signedArea } from './geometry.ts';
import { distance, type P } from './polyline.ts';

export type V = readonly [number, number];
export const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1];
export const plus = (p: V, a: V, s: number, b: V = [0, 0], t = 0): V => [p[0] + a[0] * s + b[0] * t, p[1] + a[1] * s + b[1] * t];

/** A rectangle: its middle, the unit vector along it, and half its length and width. */
export interface Box {
  at: V;
  dir: V;
  half: V;
}
export const left = ([e, n]: V): V => [-n, e];
/** Its corners, the middles of its sides and its middle. */
export const pointsOf = ({ at, dir, half }: Box): V[] => [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => plus(at, dir, a * half[0], left(dir), b * half[1])));
/** A place seen from a rectangle: along it and to its left. */
export const inFrame = ({ at, dir }: Box, p: P): V => {
  const d: V = [p[0] - at[0], p[1] - at[1]];
  return [dot(d, dir), dot(d, left(dir))];
};
/** Whether a place is in a rectangle that is `more` larger on each side. */
export const covers = (car: Box, p: P, more: number): boolean => {
  const [s, t] = inFrame(car, p);
  return Math.abs(s) < car.half[0] + more && Math.abs(t) < car.half[1] + more;
};
/** Whether a part of the segment from a to b is in a rectangle that is `more` larger on each side. */
export function crosses(car: Box, a: P, b: P, more = 0): boolean {
  const [p, q] = [inFrame(car, a), inFrame(car, b)];
  let [from, to] = [0, 1];
  for (const i of [0, 1] as const) {
    const [h, d] = [car.half[i] + more, q[i] - p[i]];
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p[i]) >= h) return false;
      continue;
    }
    const [t0, t1] = [(-h - p[i]) / d, (h - p[i]) / d];
    [from, to] = [Math.max(from, Math.min(t0, t1)), Math.min(to, Math.max(t0, t1))];
  }
  return from < to;
}
/** Whether two rectangles share ground: no side of one has all of the other beyond it. */
export function overlap(a: Box, b: Box): boolean {
  const d: V = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
  const reach = (o: Box, axis: V): number => o.half[0] * Math.abs(dot(o.dir, axis)) + o.half[1] * Math.abs(dot(left(o.dir), axis));
  return [a.dir, left(a.dir), b.dir, left(b.dir)].every((axis) => Math.abs(dot(d, axis)) < reach(a, axis) + reach(b, axis));
}

/** The smallest rectangle round a ring, along one of its edges. */
export function boxOf(ring: readonly P[]): Box | undefined {
  let best: Box | undefined;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const l = distance(a, b);
    if (l < 0.3) continue;
    const dir: V = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const [s, t] = [dir, left(dir)].map((axis) => ring.map((p) => dot([p[0] - a[0], p[1] - a[1]], axis)));
    const [s0, s1, t0, t1] = [Math.min(...s!), Math.max(...s!), Math.min(...t!), Math.max(...t!)];
    const half: V = [(s1 - s0) / 2, (t1 - t0) / 2];
    if (!best || half[0] * half[1] < best.half[0] * best.half[1] - 1e-6) best = { at: plus(a, dir, (s0 + s1) / 2, left(dir), (t0 + t1) / 2), dir, half };
  }
  return best && best.half[1] > best.half[0] ? { at: best.at, dir: left(best.dir), half: [best.half[1], best.half[0]] } : best;
}

/** The outline of a rectangle. */
export const ringOf = ({ at, dir, half }: Box): [number, number][] => [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, b]) => [at[0] + dir[0] * a! * half[0] - dir[1] * b! * half[1], at[1] + dir[1] * a! * half[0] + dir[0] * b! * half[1]]);

/** How much of a ring lies in a rectangle, m². */
export function areaIn(ring: readonly P[], box: Box): number {
  let rest = ring.map(([e, n]): [number, number] => [e, n]);
  for (const [axis, half] of [[box.dir, box.half[0]], [left(box.dir), box.half[1]]] as const)
    for (const s of [1, -1]) rest = clipHalfPlane(rest, (p) => half - s * dot([p[0] - box.at[0], p[1] - box.at[1]], axis));
  return Math.abs(signedArea([...rest, ...rest.slice(0, 1)]));
}
