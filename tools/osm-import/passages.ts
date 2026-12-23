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
 *   as covered, over a public road that runs through it for some metres, or
 *   that is mapped as raised, keeps its walls, with an opening as wide as the
 *   road.
 * - **Corner:** where a public road only cuts a corner of the outline, the
 *   building ends beside the lane, so the road stays free. This comes first:
 *   the rest of the building can still have an opening for another road.
 * - Every other building stays solid: beside a road, at the end of a drive,
 *   and over a service road that is not mapped as a passage.
 */
import { pad, pointsBox, signedArea, type Polygon } from '../lib/geometry.ts';
import { buildRoadNetwork, pointAt, profileAt } from '../map/road-network.ts';
import { shiftCarriageways } from '../map/road-shift.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import { inRing, type Row } from './features.ts';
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
/** A public road goes through a building that no tag explains when its middle is inside for this long, m: a shorter one only cuts a corner of an outline that is drawn a little off. */
const THROUGH = 2;
/** The heights of the built roads are looked for along them every so much, and need the roads this far around a building, m. */
const TOP_STEP = 1;
const BUILT_REACH = 200;
/** A road this much higher than the one in a passage runs over it, m. */
const STOREY = 2.5;
/** A road mapped as covered and a copy of it from other data lie this near, m, in directions this alike (cosine). */
const SAME_ROAD = 4;
const SAME_WAY = 0.9;
const CELL = 100;

/** A stretch of a road as a rectangle, counter-clockwise, with the height of the road at its highest. */
export interface Lane {
  ring: P2[];
  top: number;
}

export interface Passage {
  /** `corner`: only its corners are in the way. */
  kind: 'roof' | 'opening' | 'corner';
  /** The rectangles that stay free, and those that no post stands on. */
  lanes: Lane[];
  clear: Lane[];
  /** The lanes that cut a corner of the building: it stops beside them (`withoutLanes`). */
  corners?: Lane[];
}

interface Stretch {
  /** The road's row and drawn line. */
  row: Row;
  line: RoadLine;
  pass: Row['pass'];
  a: P3;
  b: P3;
  half: number;
}

/** Whether a building is mapped as a roof without walls. */
export const isRoof = (t: Tags): boolean => t.building === 'roof' || t.building === 'canopy' || t.building === 'carport';
/** Whether a building is mapped as a customs or a toll yard: roofs over the lanes. */
const isYard = (t: Tags): boolean => t.barrier === 'border_control' || t.barrier === 'toll_booth';
/** Whether a building is mapped as raised over what is under it. */
const isRaised = (t: Tags): boolean => Number(t.layer ?? 0) > 0 || Number(t.min_height ?? 0) > 2 || Number(t['building:min_level'] ?? 0) > 0;

/** Kinds of building that can as well be the roof of a yard. */
const VAGUE = new Set(['yes', 'public', 'civic', 'government', 'service', 'transportation']);
/** Whether the tags leave open what a building is, and do not make it a house of some storeys. */
const saysNothing = (t: Tags): boolean => VAGUE.has(t.building ?? '') && !(Number.parseFloat(t['building:levels'] ?? '') >= 2) && !(Number.parseFloat(t.height ?? '') > 8);
/** Whether a road is mapped as a passage or as under a roof. */
export const isMapped = (pass: Row['pass']): boolean => pass === 'covered' || pass === 'passage';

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

const nodeOf = (p: P2 | P3): string => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;
const flat = (p: P3): P2 => [p[0], p[1]];

/** The groups of stretches that hang together at the nodes that count. */
function groups(list: readonly Stretch[], counts: (p: P3) => boolean = () => true): Stretch[][] {
  const at = new Map<string, Stretch[]>();
  for (const s of list) for (const p of [s.a, s.b]) if (counts(p)) (at.get(nodeOf(p)) ?? at.set(nodeOf(p), []).get(nodeOf(p))!).push(s);
  const seen = new Set<Stretch>();
  return list.flatMap((first) => {
    if (seen.has(first)) return [];
    seen.add(first);
    const group = [first];
    for (const s of group) for (const p of [s.a, s.b]) if (counts(p)) for (const o of at.get(nodeOf(p))!) if (!seen.has(o)) {
      seen.add(o);
      group.push(o);
    }
    return [group];
  });
}

/** How many carriageways run through a building from side to side. */
function carriageways(roads: readonly Stretch[], outline: readonly P2[]): number {
  return groups(roads).reduce((sum, group) => {
    // (a mouth where one piece of the road ends and the next begins is one)
    const mouths: P2[] = [];
    const ends = new Map<string, number>();
    for (const { a, b } of group) {
      for (const p of [a, b]) ends.set(nodeOf(p), (ends.get(nodeOf(p)) ?? 0) + 1);
      for (const t of crossings(flat(a), flat(b), [outline])) {
        const p: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (!mouths.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05)) mouths.push(p);
      }
    }
    // a road that never forks is one, however often it comes in
    const through = Math.floor(mouths.length / 2);
    return sum + ([...ends.values()].some((n) => n > 2) ? through : Math.min(1, through));
  }, 0);
}

/**
 * Finds how the roads run through a building. `roads`: those of the map with
 * their final heights; the ones with a `pass` can open a building, on the
 * others only no post stands. `covered`: more roads mapped as passages, whose
 * place other data takes in `roads` (the Swiss roads in a strip).
 */
export function passagesOf(roads: readonly Row[], ground: Ground, covered: readonly Row[] = []): (t: Tags, polygon: Polygon) => Passage | undefined {
  const drawn = roads.flatMap((row): { row: Row; line: RoadLine }[] => {
    const c = classifyRoad(row.values as unknown as RoadAttributes);
    if (typeof c === 'string' || !row.line || row.values.kunstbaute === 'Tunnel') return [];
    return [{ row, line: { ...c, ...(/^w\d/.test(row.values.uuid ?? '') ? { open: true } : {}), points: row.line } }];
  });
  const roofed = new Map<string, [P3, P3, Row['pass']][]>();
  const at = (v: number): number => Math.floor(v / CELL);
  /** Puts something in the cells of a box around a stretch. */
  const put = <T>(cells: Map<string, T[]>, a: P3, b: P3, reach: number, what: T): void => {
    for (let x = at(Math.min(a[0], b[0]) - reach); x <= at(Math.max(a[0], b[0]) + reach); x++)
      for (let y = at(Math.min(a[1], b[1]) - reach); y <= at(Math.max(a[1], b[1]) + reach); y++) {
        const k = `${x},${y}`;
        const list = cells.get(k);
        if (list) list.push(what);
        else cells.set(k, [what]);
      }
  };
  for (const { line, pass } of covered) if (line) for (const [a, b] of pieces(line)) put(roofed, a, b, SAME_ROAD, [a, b, pass]);
  /** How a road mapped as covered that runs where this stretch does is mapped. */
  const roofedAs = (a: P3, b: P3): Row['pass'] => {
    const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return (roofed.get(`${at(m[0])},${at(m[1])}`) ?? []).find(([c, d]) => {
      const [e, n, x, y] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
      const l = Math.hypot(x, y);
      const along = ((m[0] - c[0]) * x + (m[1] - c[1]) * y) / l;
      return Math.abs(e * x + n * y) >= SAME_WAY * l * Math.hypot(e, n) && along >= -SAME_ROAD && along <= l + SAME_ROAD && Math.abs((m[0] - c[0]) * y - (m[1] - c[1]) * x) / l <= SAME_ROAD;
    })?.[2];
  };
  const cells = new Map<string, Stretch[]>();
  // a motorway line is the edge of its lanes: the build draws them beside it
  shiftCarriageways(drawn.map((d) => d.line)).forEach(({ points, carried, width }, i) => {
    const { row, line } = drawn[i]!;
    for (const [a, b] of pieces(points)) {
      const pass = row.pass && !isMapped(row.pass) ? (roofedAs(a, b) ?? row.pass) : row.pass;
      // (a bridge high over the ground is no road under a roof)
      if (carried && !isMapped(pass) && Math.max(a[2], b[2]) - Math.max(ground(a[0], a[1]), ground(b[0], b[1])) > BRIDGE) continue;
      put(cells, a, b, width + 2, { row, line, pass, a, b, half: width / 2 });
    }
  });
  const nearBox = (minE: number, minN: number, maxE: number, maxN: number): Set<Stretch> => {
    const out = new Set<Stretch>();
    for (let x = at(minE); x <= at(maxE); x++) for (let y = at(minN); y <= at(maxN); y++) for (const s of cells.get(`${x},${y}`) ?? []) out.add(s);
    return out;
  };
  /** The highest point of a road along a stretch, before the build smooths it. */
  const highest = ({ a, b, line }: Stretch): number => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
    return Math.max(...Array.from({ length: n + 1 }, (_, k) => {
      const [e, no, h] = [0, 1, 2].map((c) => a[c]! + ((b[c]! - a[c]!) * k) / n) as [number, number, number];
      return line.carried ? h : Math.max(ground(e, no), Number.isFinite(h) ? h : -Infinity);
    }));
  };
  /** A stretch as a rectangle, `side` m wider than the road on both sides; longer at its ends, for the bends and for walls it meets at an angle. */
  const lane = (s: Stretch, side: number): Lane => {
    const { a, b, half } = s;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [de, dn] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const [w, far] = [half + side, half + 0.5];
    const to = (p: P3, along: number, right: number): P2 => [p[0] + de * along + dn * right, p[1] + dn * along - de * right];
    return { ring: [to(a, -far, w), to(b, far, w), to(b, far, -w), to(a, -far, -w)], top: highest(s) };
  };
  /** The lanes with the height of the roads as the map build makes them: smoothed, with their cross-fall. */
  const built = (lanes: readonly Lane[]): Lane[] => {
    const box = pad(pointsBox(lanes.flatMap((l) => l.ring.flatMap((p) => [p[0], p[1], 0]))), BUILT_REACH);
    const lines = new Set([...nearBox(box.minE, box.minN, box.maxE, box.maxN)].map((s) => s.line));
    const net = buildRoadNetwork([...lines], box, { heightAt: ground });
    const tops = lanes.map(() => -Infinity);
    for (const l of net.lines)
      for (let s = 0, n = Math.ceil(l.length / TOP_STEP), k = 0; k <= n; k++, s = (l.length * k) / n) {
        const p = pointAt(l, s);
        const on = lanes.flatMap((x, i) => (insideConvex(p, [p[0] + 1e-3, p[1]], x.ring) ? [i] : []));
        if (!on.length) continue;
        const { h, b } = profileAt(l.profile, s);
        const top = h + Math.abs(b) * l.hw;
        for (const i of on) if (top <= lanes[i]!.top + STOREY) tops[i] = Math.max(tops[i]!, top);
      }
    return lanes.map((l, i) => ({ ...l, top: tops[i]! > -Infinity ? tops[i]! : l.top }));
  };

  return (t, polygon) => {
    const outer = polygon[0]!;
    const [es, ns] = [outer.map((p) => p[0]), outer.map((p) => p[1])];
    const near = nearBox(Math.min(...es), Math.min(...ns), Math.max(...es), Math.max(...ns));
    const roof = isRoof(t);
    if (!near.size) return roof ? { kind: 'roof', lanes: [], clear: [] } : undefined;
    const rings = polygon.map((r) => r.slice(0, -1));
    /** How much of a stretch lies in the building, m. */
    const inside = ({ a, b }: Stretch): number => {
      const cuts = [0, ...crossings(flat(a), flat(b), rings), 1];
      const mid = (i: number): number => (cuts[i]! + cuts[i + 1]!) / 2;
      return Math.hypot(b[0] - a[0], b[1] - a[1]) * cuts.slice(1).reduce((sum, to, i) => (within([a[0] + (b[0] - a[0]) * mid(i), a[1] + (b[1] - a[1]) * mid(i)], rings) ? sum + to - cuts[i]! : sum), 0);
    };
    const lengths = new Map([...near].flatMap((s) => { const l = s.pass ? inside(s) : 0; return l > 0.01 ? [[s, l] as const] : []; }));
    const mapped = roof || isYard(t) || isRaised(t);
    // what goes on inside the building with one that passes is part of the passage
    const ways = groups([...lengths.keys()], (p) => within(flat(p), rings));
    const passes = (g: readonly Stretch[]): boolean => mapped || g.some((s) => isMapped(s.pass)) || g.reduce((sum, s) => sum + (s.pass === 'public' ? lengths.get(s)! : 0), 0) >= THROUGH;
    const passing = ways.filter(passes).flat();
    const cutting = ways.filter((g) => !passes(g) && g.some((s) => s.pass === 'public')).flat();
    if (!passing.length && !cutting.length && !roof) return undefined;
    /** With the stretches where a road that leaves the building goes on along its wall: its lane is free as well. A drive is no part of the street that it leaves, and opens nothing of its own. */
    const goingOn = (first: readonly Stretch[], not: readonly Stretch[]): Set<Stretch> => {
      const out = new Set(first);
      for (const s of out) {
        const nodes = [nodeOf(s.a), nodeOf(s.b)];
        for (const o of near)
          if (o.pass && !out.has(o) && !not.includes(o) && (o.pass !== 'service' || (s.pass !== 'public' && !lengths.has(o))) && (nodes.includes(nodeOf(o.a)) || nodes.includes(nodeOf(o.b))) && touches(lane(o, 0).ring, rings)) out.add(o);
      }
      return out;
    };
    const list = goingOn(passing, cutting);
    const corners = cutting.length ? { corners: [...goingOn(cutting, [...list])].map((s) => lane(s, SIDE)) } : {};
    if (!passing.length && !roof) return { kind: 'corner', lanes: [], clear: [], ...corners };
    const isMain = (s: Stretch): boolean => !!s.row.values.verkehrsbedeutung && s.row.values.verkehrsbedeutung !== 'k_W';
    const paved = [...list].reduce((sum, s) => sum + (isMain(s) ? (lengths.get(s) ?? 0) * 2 * s.half : 0), 0);
    const area = Math.abs(signedArea(rings[0]!));
    const yard = isYard(t) || (saysNothing(t) && !passing.some((s) => s.pass === 'passage') && area >= YARD_AREA && paved >= YARD * area && carriageways([...near].filter((s) => s.pass && isMain(s)), rings[0]!) >= 2);
    const kind = roof || yard ? 'roof' : 'opening';
    return { kind, lanes: list.size ? built([...list].map((s) => lane(s, SIDE))) : [], clear: kind === 'roof' ? [...near].map((s) => lane(s, POST_SIDE)) : [], ...corners };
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

/** A piece of the edges of a building and of the lanes through it, with what lies on both sides of it. */
interface Piece {
  a: P2;
  b: P2;
  left: { house: boolean; lane: boolean };
  right: { house: boolean; lane: boolean };
}
/** Points nearer than this are one, and a point this near a line lies on it, m. */
const SNAP = 0.01;

/**
 * The edges of a building and of the lanes, cut where they meet, each piece
 * once. Lines that run a few millimetres apart (a road with a node a little off
 * its line, a wall at the edge of a lane) become one first, so what lies on
 * both sides of a piece is never in doubt. `rings`: the outline, then the holes.
 */
function piecesOf(rings: readonly (readonly P2[])[], lanes: readonly (readonly P2[])[]): Piece[] {
  // (near the origin, where the numbers are precise)
  const o = rings[0]![0]!;
  const points: P2[] = [];
  const idOf = (p: P2): number => {
    const i = points.findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < SNAP);
    return i < 0 ? points.push(p) - 1 : i;
  };
  let paths = [...rings, ...lanes].map((r) => r.map((p) => idOf([p[0] - o[0], p[1] - o[1]])));
  const next = (path: readonly number[], i: number): number => path[(i + 1) % path.length]!;
  // a line that takes in a point moves a little, and may then meet another
  for (let more = true, n = 0; more && n < 10; n++) {
    more = false;
    const lines = paths.flatMap((path) => path.map((a, i): [P2, P2] => [points[a]!, points[next(path, i)]!]));
    const known = points.length;
    paths = paths.map((path) =>
      path.flatMap((from, i) => {
        const to = next(path, i);
        const [a, b] = [points[from]!, points[to]!];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (from === to || l === 0) return [];
        const [de, dn] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        const place = (p: P2): [number, number] => [de * (p[0] - a[0]) + dn * (p[1] - a[1]), de * (p[1] - a[1]) - dn * (p[0] - a[0])];
        const on = new Set<number>();
        for (let k = 0; k < known; k++) {
          const [along, off] = place(points[k]!);
          if (Math.abs(off) < SNAP && along > 0 && along < l) on.add(k);
        }
        for (const [c, d] of lines) {
          const [[u, s], [v, t]] = [place(c), place(d)];
          if (s < 0 === t < 0) continue;
          const along = u + ((v - u) * s) / (s - t);
          if (along > 0 && along < l) on.add(idOf([a[0] + de * along, a[1] + dn * along]));
        }
        on.delete(from);
        on.delete(to);
        if (on.size) more = true;
        return [from, ...[...on].sort((x, y) => place(points[x]!)[0] - place(points[y]!)[0])];
      }),
    );
  }
  const drawn = paths.map((path) => path.map((k) => points[k]!));
  const [house, free] = [drawn.slice(0, rings.length), drawn.slice(rings.length).filter((r) => r.length > 2)];
  const at = (p: P2): Piece['left'] => ({ house: within(p, house), lane: free.some((r) => within(p, [r])) });
  const seen = new Set<string>();
  return paths.flatMap((path) =>
    path.flatMap((from, i): Piece[] => {
      const to = next(path, i);
      const key = `${Math.min(from, to)},${Math.max(from, to)}`;
      if (from === to || seen.has(key)) return [];
      seen.add(key);
      const [a, b] = [points[from]!, points[to]!];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) / 1e-5;
      const side = (k: number): P2 => [(a[0] + b[0]) / 2 - (k * (b[1] - a[1])) / l, (a[1] + b[1]) / 2 + (k * (b[0] - a[0])) / l];
      const back = (p: P2): P2 => [p[0] + o[0], p[1] + o[1]];
      return [{ a: back(a), b: back(b), left: at(side(1)), right: at(side(-1)) }];
    }),
  );
}

const flip = ({ a, b, left, right }: Piece): Piece => ({ a: b, b: a, left: right, right: left });

/** What a building keeps of its plan at least when the lanes cut a corner off. */
const KEPT = 0.75;

/** A building without the lanes that cut a corner of it, as closed rings; undefined where it would lose too much, or fall apart. */
export function withoutLanes(polygon: Polygon, lanes: readonly (readonly P2[])[]): Polygon | undefined {
  const solid = (x: Piece['left']): boolean => x.house && !x.lane;
  // the building on the left of its edges, so its outline runs counter-clockwise and its holes clockwise
  const edges = piecesOf(polygon.map((r) => r.slice(0, -1)), lanes).filter((x) => solid(x.left) !== solid(x.right)).map((x) => (solid(x.left) ? x : flip(x)));
  // (the points where pieces meet are the same numbers)
  const from = new Map<string, Piece[]>();
  for (const x of edges) from.set(x.a.join(), [...(from.get(x.a.join()) ?? []), x]);
  const rings: [number, number][][] = [];
  for (const left = new Set(edges); left.size; ) {
    const ring: [number, number][] = [];
    let x: Piece | undefined = left.values().next().value;
    while (x && left.delete(x)) {
      ring.push([...x.a]);
      const next: Piece[] = from.get(x.b.join()) ?? [];
      if (next.length !== 1) return undefined;
      x = next[0];
    }
    rings.push(ring);
  }
  const areas = rings.map((r) => signedArea(r));
  const outer = areas.findIndex((v) => v > 0);
  if (rings.length !== polygon.length || areas.filter((v) => v > 0).length !== 1 || areas[outer]! < KEPT * Math.abs(signedArea(polygon[0]!.slice(0, -1)))) return undefined;
  return [rings[outer]!, ...rings.filter((_, i) => i !== outer)].map((r) => [...r, r[0]!]);
}

type Line = [[number, number], [number, number]];

/**
 * How the lanes cut a building. `solid` and `open`: its outline (and holes)
 * beside the lanes and where they pass, with the building on the left. `sides`:
 * the edges of the lanes in the building, with the lanes on the right. `parts`:
 * what the lanes take of it, in pieces without holes, counter-clockwise.
 */
export function footprint(rings: readonly (readonly P2[])[], lanes: readonly (readonly P2[])[]): { solid: Line[]; open: Line[]; sides: Line[]; parts: [number, number][][] } {
  const all = piecesOf(rings, lanes);
  const lineOf = (x: Piece): Line => [[...x.a], [...x.b]];
  const outline = all.filter((x) => x.left.house !== x.right.house).map((x) => (x.left.house ? x : flip(x)));
  const taken = (x: Piece['left']): boolean => x.house && x.lane;
  const edges = all.filter((x) => taken(x.left) !== taken(x.right));
  // in strips from west to east, each between the edges on its south and north side
  const es = [...new Set(edges.flatMap((x) => [x.a[0], x.b[0]]))].sort((x, y) => x - y);
  const parts: [number, number][][] = [];
  for (let i = 0; i + 1 < es.length; i++) {
    const [w, e] = [es[i]!, es[i + 1]!];
    const over = (x: Piece, v: number): number => x.a[1] + ((x.b[1] - x.a[1]) * (v - x.a[0])) / (x.b[0] - x.a[0]);
    const m = (w + e) / 2;
    let low: Piece | undefined;
    for (const x of edges.filter((k) => k.a[0] < m !== k.b[0] < m).sort((p, q) => over(p, m) - over(q, m))) {
      // (the north side of a line that runs to the east is its left)
      const north = taken(x.a[0] < x.b[0] ? x.left : x.right);
      if (north) low = x;
      else if (low) {
        parts.push([[w, over(low, w)], [e, over(low, e)], [e, over(x, e)], [w, over(x, w)]]);
        low = undefined;
      }
    }
  }
  return {
    // (a wall at the edge of a lane has the lane on one side only)
    solid: outline.filter((x) => !x.left.lane || !x.right.lane).map(lineOf),
    open: outline.filter((x) => x.left.lane && x.right.lane).map(lineOf),
    sides: edges.filter((x) => x.left.house && x.right.house).map((x) => lineOf(taken(x.right) ? x : flip(x))),
    parts,
  };
}
