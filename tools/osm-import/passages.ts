/**
 * Roads through buildings: a building that stands over a road lets the
 * traffic pass. OpenStreetMap draws a building by the outline of its roof, so
 * the roof of a customs yard, the arch of an old town and a house with a
 * passage all look like a house across the road.
 *
 * - **Roof:** what is mapped as a roof, a customs or toll building, and a
 *   building that several carriageways of a main road run through, stands on
 *   posts beside the lanes.
 * - **Opening:** any other building over a road that is mapped as a passage or
 *   as covered, over a public road, or that is mapped as raised, keeps its
 *   walls, with an opening as wide as the road.
 * - Every other building stays solid: beside a road, at the end of a drive,
 *   and over a service road that is not mapped as a passage.
 */
import { classifyRoad, type RoadAttributes } from '../map/roads.ts';
import type { Polygon } from '../lib/geometry.ts';
import { inRing, signedArea, type Row } from './features.ts';
import type { Tags } from './pbf.ts';

type P2 = readonly [number, number];
type P3 = readonly [number, number, number];
type Ground = (e: number, n: number) => number;

/** Free height over a road under a roof or in a passage, m. */
export const HEADROOM = 4.2;
/** Space beside the lanes: to the side of a passage, and to a post, m. */
const SIDE = 0.3;
const POST_SIDE = 0.7;
/** The share of a building's plan that the lanes of a yard take at least. */
const YARD = 0.2;
/** The smallest plan of a yard that is not mapped as one, m²: a smaller one is a booth. */
const YARD_AREA = 60;
/** A road this high over the ground is a bridge, m. */
const BRIDGE = 3;
/** The length of the pieces a road is cut into, so each has its own height, m. */
const PIECE = 10;
const CELL = 100;

/** A stretch of a road as a rectangle, counter-clockwise, with the height of the road at its highest. */
export interface Lane {
  ring: P2[];
  top: number;
}

export interface Passage {
  kind: 'roof' | 'opening';
  /** The rectangles that stay free, and those that no post stands on. */
  lanes: Lane[];
  clear: Lane[];
}

interface Stretch {
  row: Row;
  a: P2;
  b: P2;
  half: number;
  top: number;
}

/** Whether a building is mapped as a roof without walls. */
export const isRoof = (t: Tags): boolean => t.building === 'roof' || t.building === 'canopy' || t.building === 'carport';
/** Whether a building is mapped as a customs or a toll yard: roofs over the lanes. */
const isYard = (t: Tags): boolean => t.barrier === 'border_control' || t.barrier === 'toll_booth';
/** Whether a building is mapped as raised over what is under it. */
const isRaised = (t: Tags): boolean => Number(t.layer ?? 0) > 0 || Number(t.min_height ?? 0) > 2 || Number(t['building:min_level'] ?? 0) > 0;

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

/** The parts of a–b outside all of the rings, and those inside one. */
export function split(a: P2, b: P2, rings: readonly (readonly P2[])[]): { inside: [number, number][]; outside: [number, number][] } {
  const inside: [number, number][] = [];
  for (const [s, t] of rings.flatMap((r) => [insideConvex(a, b, r) ?? []]).filter((x): x is [number, number] => x.length === 2).sort((x, y) => x[0] - y[0])) {
    const last = inside.at(-1);
    if (last && s <= last[1] + 1e-9) last[1] = Math.max(last[1], t);
    else inside.push([s, t]);
  }
  const outside: [number, number][] = [];
  let at = 0;
  for (const [s, t] of [...inside, [1, 1] as const]) {
    if (s - at > 1e-6) outside.push([at, s]);
    at = t;
  }
  return { inside, outside };
}

/** Where a–b crosses the sides of the rings, as sorted shares of its length. */
export function crossings(a: P2, b: P2, rings: readonly (readonly P2[])[]): number[] {
  const out: number[] = [];
  for (const r of rings)
    r.forEach((c, i) => {
      const d = r[(i + 1) % r.length]!;
      const [re, rn, se, sn] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
      const den = re * sn - rn * se;
      if (Math.abs(den) < 1e-9) return;
      const t = ((c[0] - a[0]) * sn - (c[1] - a[1]) * se) / den;
      const u = ((c[0] - a[0]) * rn - (c[1] - a[1]) * re) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u < 1) out.push(t);
    });
  return out.sort((x, y) => x - y);
}

/** Whether a point lies in a polygon and in none of its holes. */
export const within = (p: P2, polygon: readonly (readonly P2[])[]): boolean => inRing([p[0], p[1]], polygon[0]! as [number, number][]) && !polygon.slice(1).some((h) => inRing([p[0], p[1]], h as [number, number][]));

/** A line in pieces of `PIECE` m at most. */
function* pieces(line: readonly number[]): Generator<[P3, P3]> {
  for (let i = 0; i + 3 < line.length; i += 3) {
    const l = Math.hypot(line[i + 3]! - line[i]!, line[i + 4]! - line[i + 1]!);
    if (l < 0.01) continue;
    const n = Math.ceil(l / PIECE);
    const at = (k: number): P3 => [0, 1, 2].map((c) => line[i + c]! + ((line[i + 3 + c]! - line[i + c]!) * k) / n) as unknown as P3;
    for (let k = 0; k < n; k++) yield [at(k), at(k + 1)];
  }
}

/** Whether a side of an outline lies partly in a convex ring. */
const touches = (ring: readonly P2[], outline: readonly (readonly P2[])[]): boolean => outline.some((r) => r.some((p, i) => insideConvex(p, r[(i + 1) % r.length]!, ring)));

/** Finds how the roads run through a building. `roads`: the open data's, with their final heights. */
export function passagesOf(roads: readonly Row[], ground: Ground): (t: Tags, polygon: Polygon) => Passage | undefined {
  const cells = new Map<string, Stretch[]>();
  for (const row of roads) {
    const c = classifyRoad(row.values as unknown as RoadAttributes);
    const { line } = row;
    if (typeof c === 'string' || !line || row.values.kunstbaute === 'Tunnel') continue;
    // (a motorway line is the edge of its lanes: both sides are taken as far as they may lie)
    const half = c.width / 2 + c.axisOffset;
    const reach = 2 * half + 2;
    const at = (v: number): number => Math.floor(v / CELL);
    for (const [a, b] of pieces(line)) {
      const height = ([e, n, h]: P3): number => (c.carried ? h : Math.max(ground(e, n), Number.isFinite(h) ? h : -Infinity));
      const top = Math.max(height(a), height(b));
      // (a bridge high over the ground is no road under a roof)
      if (c.carried && row.pass !== 'covered' && top - Math.max(ground(a[0], a[1]), ground(b[0], b[1])) > BRIDGE) continue;
      const s: Stretch = { row, a: [a[0], a[1]], b: [b[0], b[1]], half, top };
      for (let x = at(Math.min(a[0], b[0]) - reach); x <= at(Math.max(a[0], b[0]) + reach); x++)
        for (let y = at(Math.min(a[1], b[1]) - reach); y <= at(Math.max(a[1], b[1]) + reach); y++) {
          const k = `${x},${y}`;
          const list = cells.get(k);
          if (list) list.push(s);
          else cells.set(k, [s]);
        }
    }
  }
  /** A stretch as a rectangle, `side` m wider than the road on both sides; longer at its ends, for the bends and for walls it meets at an angle. */
  const lane = ({ a, b, half, top }: Stretch, side: number): Lane => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [de, dn] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const [w, far] = [half + side, half + 0.5];
    const at = (p: P2, along: number, right: number): P2 => [p[0] + de * along + dn * right, p[1] + dn * along - de * right];
    return { ring: [at(a, -far, w), at(b, far, w), at(b, far, -w), at(a, -far, -w)], top };
  };
  const nodeOf = (p: P2): string => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;

  return (t, polygon) => {
    const outer = polygon[0]!;
    const [es, ns] = [outer.map((p) => p[0]), outer.map((p) => p[1])];
    const near = new Set<Stretch>();
    const at = (v: number): number => Math.floor(v / CELL);
    for (let x = at(Math.min(...es)); x <= at(Math.max(...es)); x++) for (let y = at(Math.min(...ns)); y <= at(Math.max(...ns)); y++) for (const s of cells.get(`${x},${y}`) ?? []) near.add(s);
    const roof = isRoof(t);
    if (!near.size) return roof ? { kind: 'roof', lanes: [], clear: [] } : undefined;
    const rings = polygon.map((r) => r.slice(0, -1));
    const through = [...near].filter((s) => s.row.pass && (within(s.a, rings) || within(s.b, rings) || crossings(s.a, s.b, rings).length > 0));
    const raised = isRaised(t);
    const passing = new Set(through.filter((s) => roof || isYard(t) || raised || s.row.pass !== 'service'));
    // what goes on inside the building with one that passes
    for (let more = passing.size > 0; more; ) {
      const nodes = new Set([...passing].flatMap((s) => [s.a, s.b]).filter((p) => within(p, rings)).map(nodeOf));
      const next = through.filter((s) => !passing.has(s) && (nodes.has(nodeOf(s.a)) || nodes.has(nodeOf(s.b))));
      for (const s of next) passing.add(s);
      more = next.length > 0;
    }
    if (!passing.size && !roof) return undefined;
    // the next stretch of a road that leaves the building along its wall: its lane is free as well
    const nodes = new Set([...passing].flatMap((s) => [nodeOf(s.a), nodeOf(s.b)]));
    const beside = [...near].filter((s) => s.row.pass && !passing.has(s) && (nodes.has(nodeOf(s.a)) || nodes.has(nodeOf(s.b))) && touches(lane(s, 0).ring, rings));
    const list = [...passing, ...beside];
    const main = list.filter((s) => s.row.values.verkehrsbedeutung && s.row.values.verkehrsbedeutung !== 'k_W');
    const mouths = main.reduce((n, s) => n + crossings(s.a, s.b, rings).length, 0);
    const paved = main.reduce((sum, s) => {
      const at = [0, ...crossings(s.a, s.b, rings), 1];
      const l = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      return at.slice(1).reduce((v, to, i) => (within([s.a[0] + ((s.b[0] - s.a[0]) * (at[i]! + to)) / 2, s.a[1] + ((s.b[1] - s.a[1]) * (at[i]! + to)) / 2], rings) ? v + (to - at[i]!) * l * 2 * s.half : v), sum);
    }, 0);
    const area = Math.abs(signedArea(rings[0]!));
    const yard = isYard(t) || (area >= YARD_AREA && mouths >= 4 && paved >= YARD * area);
    const kind = roof || yard ? 'roof' : 'opening';
    return { kind, lanes: list.map((s) => lane(s, SIDE)), clear: kind === 'roof' ? [...near].map((s) => lane(s, POST_SIDE)) : [] };
  };
}

/** The distance between the posts of a roof, m: along its edge and inside it. */
const POSTS = { edge: 6, inside: 9 };
/** How far the posts stand inside the edge of the roof, m. */
const POST_INSET = 0.5;

/** Where the posts of a roof stand: at its corners, along its edge and inside it, never on a lane. `outer`: counter-clockwise. */
export function posts(polygon: readonly (readonly P2[])[], clear: readonly Lane[]): P2[] {
  const outer = polygon[0]!;
  const out: P2[] = [];
  const place = (p: P2, apart: number): void => {
    if (within(p, polygon) && !clear.some((l) => insideConvex(p, [p[0] + 1e-3, p[1]], l.ring)) && !out.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < apart)) out.push(p);
  };
  const sides = outer.map((a, i) => {
    const b = outer[(i + 1) % outer.length]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { a, l, de: (b[0] - a[0]) / l, dn: (b[1] - a[1]) / l };
  });
  const on = ({ a, de, dn }: (typeof sides)[number], s: number): P2 => [a[0] + de * s - dn * POST_INSET, a[1] + dn * s + de * POST_INSET];
  // (a small roof has a post at each corner)
  for (const s of sides) for (const d of [POST_INSET, s.l - POST_INSET]) place(on(s, d), Math.min(POSTS.edge / 2, s.l / 2));
  for (const s of sides) for (let d = 1; d < s.l - 1; d++) place(on(s, d), POSTS.edge);
  const [es, ns] = [outer.map((p) => p[0]), outer.map((p) => p[1])];
  for (let e = Math.min(...es); e < Math.max(...es); e++) for (let n = Math.min(...ns); n < Math.max(...ns); n++) place([e, n], POSTS.inside);
  return out;
}

/** The part of a ring inside a convex one (counter-clockwise). */
export function clip(ring: readonly P2[], by: readonly P2[]): P2[] {
  let out = [...ring];
  for (let i = 0; i < by.length && out.length; i++) {
    const [p, q] = [by[i]!, by[(i + 1) % by.length]!];
    const side = (x: P2): number => (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]);
    out = out.flatMap((a, k): P2[] => {
      const b = out[(k + 1) % out.length]!;
      const [s, t] = [side(a), side(b)];
      const cut: P2[] = s < 0 !== t < 0 ? [[a[0] + ((b[0] - a[0]) * s) / (s - t), a[1] + ((b[1] - a[1]) * s) / (s - t)]] : [];
      return s < 0 ? cut : [a, ...cut];
    });
  }
  return out;
}
