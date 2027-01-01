/**
 * Roofs on posts: where the posts of an open roof stand, and their shape. For the roofs of an OpenStreetMap import
 * (tools/osm-import/buildings.ts) and for the open roofs of swissBUILDINGS3D (open-roofs.ts).
 */
import { pointInPolygon } from '../house/geometry.ts';

type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

/** Space between a lane and a post, m. */
export const POST_SIDE = 0.7;
/** Half the width of a post, m. */
export const POST = 0.2;
/** How far a post goes into the ground, m. */
export const FOOT = 0.35;

/** A stretch of a road as a rectangle, counter-clockwise, with the height of the road at its highest. */
export interface Lane {
  ring: P2[];
  top: number;
}

/** The rectangle of a stretch a–b, `w` m to both sides and `far` m longer at both ends, counter-clockwise. */
export function laneRing(a: P2 | P3, b: P2 | P3, w: number, far: number): P2[] {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [de, dn] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  const to = (p: P2 | P3, along: number, right: number): P2 => [p[0] + de * along + dn * right, p[1] + dn * along - de * right];
  return [to(a, -far, w), to(b, far, w), to(b, far, -w), to(a, -far, -w)];
}

/** The part of a–b inside a convex ring (counter-clockwise), as shares of its length. */
export function insideConvex(a: P2, b: P2, ring: readonly P2[]): [number, number] | undefined {
  let [from, to] = [0, 1];
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const side = (x: P2): number => (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]);
    const [s, t] = [side(a), side(b)];
    if (s < 0 && t < 0) return undefined;
    if (s < 0) from = Math.max(from, s / (s - t));
    else if (t < 0) to = Math.min(to, s / (s - t));
  }
  return to - from > 1e-9 ? [from, to] : undefined;
}

/** Whether a point lies in a polygon and in none of its holes. */
export const within = (p: P2, polygon: readonly (readonly P2[])[]): boolean => pointInPolygon([p[0], p[1]], polygon[0]! as [number, number][]) && !polygon.slice(1).some((h) => pointInPolygon([p[0], p[1]], h as [number, number][]));

/** Whether a place lies on a lane. */
export const onLane = (p: P2, lanes: readonly Pick<Lane, 'ring'>[]): boolean => lanes.some((l) => insideConvex(p, [p[0] + 1e-3, p[1]], l.ring));

/** The distance between the posts of a roof, m: along its edge and inside it. */
const POSTS = { edge: 6, inside: 9 };
/** How far the posts stand inside the edge of the roof, m. */
const POST_INSET = 0.5;

/** Where the posts of a roof stand: at its corners, along its edge and inside it, never on a lane. `outer`: counter-clockwise. `free`: whether a place needs a post (a house can hold a side); `least`: the smallest distance between two posts, m. */
export function posts(polygon: readonly (readonly P2[])[], clear: readonly Pick<Lane, 'ring'>[], { free = () => true, least = 0 }: { free?: (p: P2) => boolean; least?: number } = {}): P2[] {
  const outer = polygon[0]!;
  const out: P2[] = [];
  const place = (p: P2, apart: number): void => {
    if (within(p, polygon) && free(p) && !onLane(p, clear) && !out.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < apart)) out.push(p);
  };
  const sides = outer.map((a, i) => {
    const b = outer[(i + 1) % outer.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { a, l, de: (b[0] - a[0]) / l, dn: (b[1] - a[1]) / l };
  });
  const on = ({ a, de, dn }: (typeof sides)[number], s: number): P2 => [a[0] + de * s - dn * POST_INSET, a[1] + dn * s + de * POST_INSET];
  // (a small roof has a post at each corner)
  for (const s of sides) for (const d of [POST_INSET, s.l - POST_INSET]) place(on(s, d), Math.max(least, Math.min(POSTS.edge / 2, s.l / 2)));
  for (const s of sides) for (let d = 1; d < s.l - 1; d++) place(on(s, d), POSTS.edge);
  const [es, ns] = [outer.map((p) => p[0]), outer.map((p) => p[1])];
  for (let e = Math.min(...es); e < Math.max(...es); e++) for (let n = Math.min(...ns); n < Math.max(...ns); n++) place([e, n], POSTS.inside);
  return out;
}

/** The four sides of a post from `z0` up to `z1`, which can be another height at each corner. */
export function postSides([e, n]: P2, z0: number, z1: (e: number, n: number) => number): P3[][] {
  const plan: P2[] = [[e - POST, n - POST], [e + POST, n - POST], [e + POST, n + POST], [e - POST, n + POST]];
  return plan.map((a, i) => {
    const b = plan[(i + 1) % 4]!;
    return [[...a, z0], [...b, z0], [...b, z1(...b)], [...a, z1(...a)]];
  });
}
