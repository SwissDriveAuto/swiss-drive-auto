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
 *   building ends beside the lane, so the road stays free.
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
/** Lines nearer than this are the same, m. */
const MM = 1e-3;

/** A stretch of a road as a rectangle, counter-clockwise, with the height of the road at its highest. */
export interface Lane {
  ring: P2[];
  top: number;
}

export interface Passage {
  /** `corner`: the building stops beside the lanes (`withoutLanes`). */
  kind: 'roof' | 'opening' | 'corner';
  /** The rectangles that stay free, and those that no post stands on. */
  lanes: Lane[];
  clear: Lane[];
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
  const roofed = new Map<string, [P3, P3][]>();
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
  for (const { line } of covered) if (line) for (const [a, b] of pieces(line)) put(roofed, a, b, SAME_ROAD, [a, b]);
  /** Whether a road mapped as covered runs where this stretch does. */
  const isRoofed = (a: P3, b: P3): boolean => {
    const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return (roofed.get(`${at(m[0])},${at(m[1])}`) ?? []).some(([c, d]) => {
      const [e, n, x, y] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
      const l = Math.hypot(x, y);
      const along = ((m[0] - c[0]) * x + (m[1] - c[1]) * y) / l;
      return Math.abs(e * x + n * y) >= SAME_WAY * l * Math.hypot(e, n) && along >= -SAME_ROAD && along <= l + SAME_ROAD && Math.abs((m[0] - c[0]) * y - (m[1] - c[1]) * x) / l <= SAME_ROAD;
    });
  };
  const cells = new Map<string, Stretch[]>();
  // a motorway line is the edge of its lanes: the build draws them beside it
  shiftCarriageways(drawn.map((d) => d.line)).forEach(({ points, carried, width }, i) => {
    const { row, line } = drawn[i]!;
    for (const [a, b] of pieces(points)) {
      const pass = row.pass && row.pass !== 'covered' && isRoofed(a, b) ? 'covered' : row.pass;
      // (a bridge high over the ground is no road under a roof)
      if (carried && pass !== 'covered' && Math.max(a[2], b[2]) - Math.max(ground(a[0], a[1]), ground(b[0], b[1])) > BRIDGE) continue;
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
    const passing = ways.filter((g) => mapped || g.some((s) => s.pass === 'covered') || g.reduce((sum, s) => sum + (s.pass === 'public' ? lengths.get(s)! : 0), 0) >= THROUGH).flat();
    const corner = !passing.length && !roof;
    if (corner) passing.push(...ways.filter((g) => g.some((s) => s.pass === 'public')).flat());
    if (!passing.length && !roof) return undefined;
    // where a road that leaves the building goes on along its wall, its lane is free as well
    const list = new Set(passing);
    for (const s of list) {
      const nodes = [nodeOf(s.a), nodeOf(s.b)];
      for (const o of near) if (o.pass && !list.has(o) && (nodes.includes(nodeOf(o.a)) || nodes.includes(nodeOf(o.b))) && touches(lane(o, 0).ring, rings)) list.add(o);
    }
    if (corner) return { kind: 'corner', lanes: [...list].map((s) => lane(s, SIDE)), clear: [] };
    const isMain = (s: Stretch): boolean => !!s.row.values.verkehrsbedeutung && s.row.values.verkehrsbedeutung !== 'k_W';
    const paved = [...list].reduce((sum, s) => sum + (isMain(s) ? (lengths.get(s) ?? 0) * 2 * s.half : 0), 0);
    const area = Math.abs(signedArea(rings[0]!));
    const yard = isYard(t) || (area >= YARD_AREA && paved >= YARD * area && carriageways([...near].filter((s) => s.pass && isMain(s)), rings[0]!) >= 2);
    const kind = roof || yard ? 'roof' : 'opening';
    return { kind, lanes: list.size ? built([...list].map((s) => lane(s, SIDE))) : [], clear: kind === 'roof' ? [...near].map((s) => lane(s, POST_SIDE)) : [] };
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

interface Side {
  a: P2;
  b: P2;
  /** Both sides of it lie in the building. */
  within: boolean;
}

/** The edges of a part of a building, with the part on their right: `part` says whether a place in the building belongs to it. Coordinates near the origin, where a millimetre is well within the precision. */
function edgesOf(house: readonly (readonly P2[])[], free: readonly (readonly P2[])[], part: (inLane: boolean) => boolean): Side[] {
  const taken = (p: P2): boolean => within(p, house) && part(free.some((l) => insideConvex(p, [p[0] + 1e-6, p[1]], l)));
  const all = [...house, ...free].flatMap((r) => r.map((a, i): [P2, P2] => [a, r[(i + 1) % r.length]!])).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > MM);
  const edges = new Map<string, Side>();
  for (const [a, b] of all) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [de, dn] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const cuts = new Set([0, l]);
    for (const [c, d] of all) {
      const [s, t] = [c, d].map((p) => de * (p[1] - a[1]) - dn * (p[0] - a[0])) as [number, number];
      // where the ends of a line beside it are, or where one crosses it
      for (const [p, off] of [[c, s], [d, t]] as const) if (Math.abs(off) < MM) cuts.add(de * (p[0] - a[0]) + dn * (p[1] - a[1]));
      if (Math.abs(s) >= MM && Math.abs(t) >= MM && s < 0 !== t < 0) {
        const u = s / (s - t);
        cuts.add(de * (c[0] + (d[0] - c[0]) * u - a[0]) + dn * (c[1] + (d[1] - c[1]) * u - a[1]));
      }
    }
    const sorted = [...cuts].filter((c) => c >= 0 && c <= l).sort((x, y) => x - y);
    const on = (v: number, off = 0): P2 => [a[0] + de * v - dn * off, a[1] + dn * v + de * off];
    for (let i = 0; i + 1 < sorted.length; i++) {
      if (sorted[i + 1]! - sorted[i]! < MM) continue;
      const mid = (sorted[i]! + sorted[i + 1]!) / 2;
      const [left, right] = [on(mid, 2 * MM), on(mid, -2 * MM)];
      if (taken(left) === taken(right)) continue;
      const [p, q] = taken(right) ? [on(sorted[i]!), on(sorted[i + 1]!)] : [on(sorted[i + 1]!), on(sorted[i]!)];
      // two lanes can share an edge
      edges.set([p, q].map(placeOf).join(' '), { a: p, b: q, within: within(left, house) && within(right, house) });
    }
  }
  return [...edges.values()];
}

const placeOf = (p: P2): string => `${Math.round(p[0] / 5 / MM)},${Math.round(p[1] / 5 / MM)}`;

/** Rings and lanes moved near the origin, and the way back. */
function near0(rings: readonly (readonly P2[])[], lanes: readonly (readonly P2[])[]): { house: P2[][]; free: P2[][]; back: (p: P2) => [number, number] } {
  const o = lanes[0]?.[0] ?? [0, 0];
  const local = (r: readonly P2[]): P2[] => r.map((p) => [p[0] - o[0], p[1] - o[1]]);
  return { house: rings.map(local), free: lanes.map(local), back: (p) => [p[0] + o[0], p[1] + o[1]] };
}

/** What a building keeps of its plan at least when the lanes cut a corner off. */
const KEPT = 0.75;

/** A building without the lanes that cut a corner of it, as closed rings; undefined where it would lose too much, or fall apart. */
export function withoutLanes(polygon: Polygon, lanes: readonly (readonly P2[])[]): Polygon | undefined {
  const { house, free, back } = near0(polygon.map((r) => r.slice(0, -1)), lanes);
  // the building on the left of its edges, so its outline runs counter-clockwise and its holes clockwise
  const from = new Map<string, Side[]>();
  const edges = edgesOf(house, free, (inLane) => !inLane).map((x): Side => ({ ...x, a: x.b, b: x.a }));
  for (const x of edges) from.set(placeOf(x.a), [...(from.get(placeOf(x.a)) ?? []), x]);
  const rings: P2[][] = [];
  for (const left = new Set(edges); left.size; ) {
    const ring: P2[] = [];
    let x: Side | undefined = left.values().next().value;
    while (x && left.delete(x)) {
      ring.push(x.a);
      const next: Side[] = from.get(placeOf(x.b)) ?? [];
      if (next.length !== 1) return undefined;
      x = next[0];
    }
    rings.push(ring);
  }
  const areas = rings.map((r) => signedArea(r));
  const outer = areas.findIndex((v) => v > 0);
  if (rings.length !== polygon.length || areas.filter((v) => v > 0).length !== 1 || areas[outer]! < KEPT * Math.abs(signedArea(house[0]!))) return undefined;
  return [rings[outer]!, ...rings.filter((_, i) => i !== outer)].map((r) => [...r, r[0]!].map(back));
}

/**
 * The part of a building that the lanes take: their union, cut by its outline
 * and holes. `sides`: its edges inside the building, with the lanes on their
 * right; `parts`: the whole of it in pieces without holes, counter-clockwise.
 */
export function footprint(rings: readonly (readonly P2[])[], lanes: readonly (readonly P2[])[]): { sides: [[number, number], [number, number]][]; parts: [number, number][][] } {
  const { house, free, back } = near0(rings, lanes);
  const list = edgesOf(house, free, (inLane) => inLane);
  // in strips from west to east, each between two of the edges
  const es = [...new Set(list.flatMap((e) => [e.a[0], e.b[0]]))].sort((x, y) => x - y);
  const parts: [number, number][][] = [];
  for (let i = 0; i + 1 < es.length; i++) {
    const [w, e] = [es[i]!, es[i + 1]!];
    if (e - w < MM) continue;
    const over = (x: { a: P2; b: P2 }, v: number): number => x.a[1] + ((x.b[1] - x.a[1]) * (v - x.a[0])) / (x.b[0] - x.a[0]);
    const m = (w + e) / 2;
    const across = list.filter((x) => x.a[0] < m !== x.b[0] < m).sort((x, y) => over(x, m) - over(y, m));
    for (let k = 0; k + 1 < across.length; k += 2) {
      const [low, high] = [across[k]!, across[k + 1]!];
      const corners: P2[] = [[w, over(low, w)], [e, over(low, e)], [e, over(high, e)], [w, over(high, w)]];
      parts.push(corners.map(back));
    }
  }
  return { sides: list.filter((x) => x.within).map((x) => [back(x.a), back(x.b)]), parts };
}
