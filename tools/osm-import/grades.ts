/**
 * Bridges, tunnels and the roads beside them at a grade their class allows.
 *
 * OpenStreetMap has no heights, so the import takes those of a bridge's ends
 * from the terrain. The open terrain (30 m pixels, with the bridges and trees
 * on it) shows the bank or the hillside beside a road rather than the road,
 * so a deck of a few metres could climb by a half of its length. Near a
 * bridge the map build uses the lines' own heights; these are changed here.
 * The same goes for a tunnel, whose depth at a mouth is an estimate:
 *
 * 1. **Grade:** each point gets the middle between the highest and the lowest
 *    road that stay within the grade of their class and touch the old heights
 *    from below and from above. Where the old heights are not too steep, both
 *    are the old heights, and nothing changes.
 * 2. **Limits:** the joins with the Swiss roads and the roads away from a
 *    bridge or a tunnel keep their heights, and nothing moves by more than
 *    `MOST_MOVE`. A tunnel goes up only where the hill over it leaves room, and
 *    its mouth to the ground at most. Where that leaves too little room, the road is as steep as it
 *    must be, evenly.
 * 3. **Clearance:** a bridge too near to a road or a railway under it goes up
 *    as far as that allows, and the road under it down by what is still
 *    missing (the map build digs its cutting). Both take the roads they meet
 *    with them, at the same grade.
 *    A road that goes down does not take a bridge with it that is needed over
 *    another one.
 * 4. **One surface:** roads of one layer whose lanes touch (a fork, the lanes
 *    of a customs yard) keep nearly the same height where they run side by side
 *    or cross without a node, so a car can change from one to the other. On the
 *    ground they come no further apart than they were. The map build also fades
 *    a road to the terrain by its distance from the bridge along the roads: next
 *    to one that fades sooner, a road on the ground moves by `FADE_STEP` at most.
 */
import { carriagewayShifts } from '../map/road-shift.ts';
import { fade, OPEN_REACH, OWN_REACH } from '../map/road-heights.ts';
import { BRIDGE_DECK, CUT_REACH, CUT_SLOPE } from '../map/road-network.ts';
import { classifyRoad, type RoadAttributes } from '../map/roads.ts';
import { ROAD_SHOULDERS } from '../map/types.ts';
import type { Row } from './features.ts';
import { keyOf } from './joins.ts';
import { CLEARANCE, crossing, TUNNEL_DEPTH } from './roads.ts';

/** The steepest a bridge or a road beside it may be, by the class of the road. */
export const MAX_GRADE = { motorway: 0.06, main: 0.1, minor: 0.15, path: 0.25, steps: 0.7 };
/** Along the roads this far from a bridge they keep their heights, m: beyond it the map build takes them from the terrain. */
const REACH = OPEN_REACH;
/** The most a road moves up or down from the terrain or its ramp, m; where that is not enough for the grade, it stays steeper. */
const MOST_MOVE = 8;
/** This far behind its mouth a tunnel needs its full depth under the ground, m: before that the map build opens the ground. */
const MOUTH = 20;
/** Spacing of the points on a road under a bridge, m. */
const STEP = 10;
/** Times the bridges are raised over roads that were raised themselves (or the roads under them lowered). */
const PASSES = 6;
/** A road that ends higher over the ground than this ends in the air, m. */
const IN_THE_AIR = 0.3;
/** Heights closer than this are the same, m. */
const TOLERANCE = 0.01;
/** Times two fixed points that are too close make the road between them steeper. */
const STEEPER = 200;
/** A line is straight in height when no point lies further from it than this, m. */
const STRAIGHT = 0.01;
/** Bridges of one layer whose lanes are this near or overlap are one surface, m (on the ground: where they overlap), unless their heights are further apart than `ONE_LEVEL` m. */
const GAP = 0.5;
const ONE_LEVEL = 3;
/** The cosine of the angle up to which two roads on the ground run the same way. */
const SAME_WAY = 0.8;
/** The cross slope of such a surface, and the spacing of the points where it is held, m. */
const CROSS_SLOPE = 0.03;
const BESIDE_STEP = 5;
/** The step that two roads side by side may get where the map build fades them to the terrain at different places, m; and the lengths its fade may have. */
const FADE_STEP = 0.15;
const FADES = [30, 60, 120];
const CELL = 100;
/** The build keeps the ground level with a road up to this far beside it (one and a half of its finest terrain posts), m; and the ground runs straight from a post there to the next, at most a diagonal further. */
const POSTS = 3;
const POST_GAP = 2 * Math.SQRT2;

type P = readonly [number, number];

type Ground = (e: number, n: number) => number;

const isOwn = (r: Row): boolean => r.values.kunstbaute === 'Bruecke' || r.values.kunstbaute === 'Steg';
const isPath = (r: Row): boolean => /Weg$/.test(r.values.objektart ?? '');

/** The steepest grade of a road row. */
export function maxGrade(r: Row): number {
  const kind = r.values.objektart ?? '';
  if (r.values.kunstbaute === 'Treppe') return MAX_GRADE.steps;
  if (isPath(r)) return MAX_GRADE.path;
  if (kind === 'Autobahn' || kind === 'Ausfahrt') return MAX_GRADE.motorway;
  return r.values.verkehrsbedeutung === 'k_W' ? MAX_GRADE.minor : MAX_GRADE.main;
}

/** Points joined by stretches of road, each with the most its height may change. */
class Net {
  readonly z: number[] = [];
  /** Where each point is: an order that does not depend on that of the rows. */
  readonly place: string[] = [];
  readonly links: { to: number; link: number }[][] = [];
  /** Per stretch the most the height may change along it, and its length, m. */
  readonly most: number[] = [];
  readonly length: number[] = [];
  /** The links that are no stretches of road but hold two roads side by side at one height. */
  readonly ties = new Set<number>();

  point(z: number, place: string): number {
    this.links.push([]);
    this.place.push(place);
    return this.z.push(z) - 1;
  }

  join(a: number, b: number, length: number, grade: number): number {
    const link = this.most.push(length * grade) - 1;
    this.length.push(length);
    this.links[a]!.push({ to: b, link });
    this.links[b]!.push({ to: a, link });
    return link;
  }

  /**
   * The highest surface under the heights `from` (by point) that is nowhere
   * steeper than allowed: at each point the least of them plus the way there.
   * With `sign` −1 the lowest surface over them.
   */
  surface(from: ReadonlyMap<number, number>, sign: 1 | -1): Float64Array {
    const { z } = this.ways(from, sign);
    return sign === 1 ? z : z.map((v) => -v);
  }

  /** The same, times `sign`, and the stretch each point got its height over (−1: its own). */
  ways(from: ReadonlyMap<number, number>, sign: 1 | -1): { z: Float64Array; by: Int32Array } {
    const out = new Float64Array(this.z.length).fill(Infinity);
    const by = new Int32Array(this.z.length).fill(-1);
    // a binary heap of [height, point]
    const heap: [number, number][] = [];
    const push = (v: number, p: number): void => {
      let i = heap.push([v, p]) - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (heap[up]![0] <= heap[i]![0]) break;
        [heap[up], heap[i]] = [heap[i]!, heap[up]!];
        i = up;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0]!;
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          let least = i;
          for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && heap[k]![0] < heap[least]![0]) least = k;
          if (least === i) break;
          [heap[least], heap[i]] = [heap[i]!, heap[least]!];
          i = least;
        }
      }
      return top;
    };
    for (const [p, v] of from) {
      out[p] = sign * v;
      push(sign * v, p);
    }
    while (heap.length) {
      const [v, p] = pop();
      if (v > out[p]!) continue;
      for (const { to, link } of this.links[p]!) {
        const w = v + this.most[link]!;
        if (w >= out[to]! - 1e-9) {
          // of two ways as good the one over the point that comes first by its place, so the order of the rows does not matter
          // (from a lower point only: over stretches that must be level two points could lead to each other)
          if (w > out[to]! + 1e-9 || by[to]! < 0 || by[to] === link || v >= out[to]! - 1e-9) continue;
          const last = this.other(to, by[to]!);
          if (out[last]! >= out[to]! - 1e-9 || this.before(p, link, last, by[to]!)) by[to] = link;
          continue;
        }
        out[to] = w;
        by[to] = link;
        push(w, to);
      }
    }
    return { z: out, by };
  }

  /** Whether a stretch from point `a` comes before another from `b`. */
  private before(a: number, linkA: number, b: number, linkB: number): boolean {
    return this.place[a] === this.place[b] ? this.most[linkA]! < this.most[linkB]! : this.place[a]! < this.place[b]!;
  }

  /** The point at the other end of a stretch. */
  other(p: number, link: number): number {
    return this.links[p]!.find((l) => l.link === link)!.to;
  }
}

const lengthsOf = (line: readonly number[]): number[] => {
  const out = [0];
  for (let i = 3; i < line.length; i += 3) out.push(out.at(-1)! + Math.hypot(line[i]! - line[i - 3]!, line[i + 1]! - line[i - 2]!));
  return out;
};

/** A road line with the lengths along it, m. */
interface Road {
  row: Row;
  line: number[];
  at: number[];
  /** Its nodes. */
  ends: [string, string];
  /** A bridge; and one, its ramp or a tunnel, which the map build takes at its own heights. */
  deck: boolean;
  own: boolean;
  tunnel: boolean;
  /** Where it runs under a bridge, m along it (roads on the ground only). */
  under: number[];
  /** It lies beside another road (`besides`), and has a point every `BESIDE_STEP` m for it. */
  beside?: boolean;
}

const lengthOf = (r: Road): number => r.at.at(-1)!;

/** Whether the heights of a line go evenly from its first to its last point. */
function isStraight({ line, at }: Road): boolean {
  const [z0, z1, length] = [line[2]!, line.at(-1)!, at.at(-1)!];
  return at.every((s, i) => Math.abs(line[i * 3 + 2]! - z0 - ((z1 - z0) * s) / length) <= STRAIGHT);
}

/** How much of its own height a road on the ground has in the map build at a distance from a bridge, with a fade of `length` m. */
const shown = (distance: number, length: number): number => fade((distance - OWN_REACH) / length);

/** The value at `s` between those at the stations `at`. */
function between(at: readonly number[], s: number, value: (i: number) => number): number {
  let i = 0;
  while (i < at.length - 2 && at[i + 1]! < s) i++;
  const step = at[i + 1]! - at[i]!;
  const t = step > 0 ? Math.max(0, Math.min(1, (s - at[i]!) / step)) : 0;
  return value(i) + (value(i + 1) - value(i)) * t;
}

/** Points every `STEP` m on the ground where a road goes under a bridge, as its own nodes may lie far apart. */
function follow(r: Road, ground: Ground): void {
  const line: number[] = [];
  for (let i = 0; i + 3 < r.line.length; i += 3) {
    const [e0, n0, h0, e1, n1, h1] = r.line.slice(i, i + 6) as [number, number, number, number, number, number];
    const [s0, s1] = [r.at[i / 3]!, r.at[i / 3 + 1]!];
    const steps = r.under.some((s) => s > s0 - REACH && s < s1 + REACH) ? Math.max(1, Math.ceil((s1 - s0) / STEP)) : 1;
    const [over0, over1] = [h0 - ground(e0, n0), h1 - ground(e1, n1)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const [e, n] = [e0 + (e1 - e0) * t, n0 + (n1 - n0) * t];
      line.push(e, n, k ? ground(e, n) + over0 + (over1 - over0) * t : h0);
    }
  }
  r.line = [...line, ...r.line.slice(-3)];
  r.at = lengthsOf(r.line);
}

/** Two points of roads side by side (their numbers on the lines), and the most their heights may differ, m. */
interface Beside {
  a: Road;
  i: number;
  b: Road;
  j: number;
  length: number;
  most: number;
}

/** The points of those roads that are `used` and of one layer that lie side by side; their lines get the points for it. `apart`: whether one is a bridge over the other. */
function besides(all: readonly Road[], used: ReadonlySet<Road>, apart: (a: Road, b: Road) => boolean): Beside[] {
  const drawn = all.map(({ row }) => {
    const c = classifyRoad(row.values as unknown as RoadAttributes);
    return typeof c === 'string' ? { half: 0, axisOffset: 0 } : { half: c.width / 2, axisOffset: c.axisOffset };
  });
  // a motorway line is the inner edge of its lanes: how far to the right the build draws them, along the line
  const shifts = carriagewayShifts(all.map(({ line }, i) => ({ points: line, axisOffset: drawn[i]!.axisOffset })));
  const own = [...all.keys()].filter((i) => used.has(all[i]!));
  const roads = own.map((i) => all[i]!);
  const lanes = own.map((i) => ({ half: drawn[i]!.half, shift: shifts[i] }));
  const sampled = roads.map(({ line }) => {
    const out: number[] = [];
    for (let i = 0; i + 3 < line.length; i += 3) {
      const [a, b] = [line.slice(i, i + 3), line.slice(i + 3, i + 6)];
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) / BESIDE_STEP));
      for (let k = 0; k < steps; k++) out.push(...a.map((v, c) => v + ((b[c]! - v) * k) / steps));
    }
    return [...out, ...line.slice(-3)];
  });
  /** The middle of the lanes at each point, with the direction of the road and the height. */
  const middles = sampled.map((l, r) => {
    const at = lengthsOf(l);
    return at.map((s, i) => {
      const [from, to] = [Math.max(0, i - 1) * 3, Math.min(l.length / 3 - 1, i + 1) * 3];
      const [de, dn] = [l[to]! - l[from]!, l[to + 1]! - l[from + 1]!];
      const d = Math.hypot(de, dn) || 1;
      const right = lanes[r]!.shift?.at(s) ?? 0;
      return { e: l[i * 3]! + (dn / d) * right, n: l[i * 3 + 1]! - (de / d) * right, h: l[i * 3 + 2]!, de: de / d, dn: dn / d };
    });
  });
  const size = 2 * Math.max(0, ...lanes.map((l) => l.half)) + GAP + BESIDE_STEP;
  const cell = (v: number): number => Math.floor(v / size);
  const grid = new Map<string, [number, number][]>();
  middles.forEach((l, r) =>
    l.forEach(({ e, n }, i) => {
      const k = `${cell(e)},${cell(n)}`;
      grid.set(k, [...(grid.get(k) ?? []), [r, i]]);
    }),
  );
  /** (A ramp goes up to a bridge of any layer.) */
  const level = (a: Road, b: Road): boolean => (a.row.layer ?? 0) === (b.row.layer ?? 0) || (a.own && b.own && !!(a.row.ramp || b.row.ramp) && !apart(a, b));
  const out: Beside[] = [];
  middles.forEach((l, r) => {
    const a = roads[r]!;
    l.forEach(({ e, n, h, de, dn }, i) => {
      for (let x = cell(e) - 1; x <= cell(e) + 1; x++)
        for (let y = cell(n) - 1; y <= cell(n) + 1; y++)
          for (const [q, j] of grid.get(`${x},${y}`) ?? []) {
            const b = roads[q]!;
            if (q === r || !level(a, b)) continue;
            const o = middles[q]![j]!;
            const along = Math.abs((o.e - e) * de + (o.n - n) * dn);
            const side = Math.abs((o.e - e) * dn - (o.n - n) * de);
            // on the ground only lanes that run the same way: a road under a bridge passes close to the bank of the road above
            if (!(a.own && b.own) && Math.abs(de * o.de + dn * o.dn) < SAME_WAY) continue;
            // (in line after a shared node it is the next stretch of the same road)
            if (along > BESIDE_STEP / 2 || side > lanes[r]!.half + lanes[q]!.half + (a.own && b.own ? GAP : 0) || (side < 1 && b.ends.some((k) => a.ends.includes(k))) || Math.abs(o.h - h) > ONE_LEVEL) continue;
            const most = side * CROSS_SLOPE + along * Math.max(maxGrade(a.row), maxGrade(b.row));
            // on the ground they follow the terrain: they come no further apart than there
            out.push({ a, i, b, j, length: Math.max(TOLERANCE, Math.hypot(along, side)), most: a.own && b.own ? most : Math.max(most, Math.abs(o.h - h)) });
          }
    });
  });
  for (const r of new Set(out.flatMap(({ a, b }) => [a, b]))) {
    r.line = sampled[roads.indexOf(r)]!;
    r.at = lengthsOf(r.line);
    r.beside = true;
  }
  return out;
}

/**
 * The road rows with the bridges, and the roads near and under them, no
 * steeper than `maxGrade`. `rails`: the railway rows a bridge must clear.
 * `fixed` says whether a node keeps its height, or a point `inside` a row;
 * `ground` is the height of the terrain the map shows. Rows that do not change are returned as they are.
 */
export function limitGrades(rows: readonly Row[], rails: readonly Row[], ground: Ground, fixed: (node: string, inside?: Row) => boolean = () => false): Row[] {
  const roads = new Map<Row, Road>();
  for (const row of rows) {
    const { line } = row;
    if (!line || line.length < 6 || !line.every(Number.isFinite)) continue;
    const ends: [string, string] = [keyOf(line[0]!, line[1]!), keyOf(line.at(-3)!, line.at(-2)!)];
    const tunnel = row.values.kunstbaute === 'Tunnel';
    roads.set(row, { row, line, at: lengthsOf(line), ends, deck: isOwn(row) && !row.ramp, own: isOwn(row) || tunnel, tunnel, under: [] });
  }
  const open = [...roads.values()].filter((r) => !r.tunnel);
  const crossed = crossings(open, rails);
  for (const { lower, sLower } of crossed) if (lower && !lower.own) lower.under.push(sLower);
  for (const r of roads.values()) if (r.under.length) follow(r, ground);

  // ---- the distance of the nodes along the roads from the next bridge, ramp or tunnel, or from where they are under one
  const roadsAt = new Map<string, Road[]>();
  for (const r of roads.values()) for (const k of new Set(r.ends)) roadsAt.set(k, [...(roadsAt.get(k) ?? []), r]);
  const near = new Map<string, number>();
  const todo: string[] = [];
  const reach = (k: string, d: number): void => {
    if (d >= REACH || d >= (near.get(k) ?? Infinity)) return;
    near.set(k, d);
    todo.push(k);
  };
  const used = new Set<Road>();
  for (const r of roads.values()) {
    if (!r.own && !r.under.length) continue;
    used.add(r);
    if (r.own) for (const k of r.ends) reach(k, 0);
    for (const s of r.under) reach(r.ends[0], s), reach(r.ends[1], lengthOf(r) - s);
  }
  for (const k of todo)
    for (const r of roadsAt.get(k)!) {
      used.add(r);
      for (const to of r.ends) reach(to, near.get(k)! + lengthOf(r));
    }

  const over = new Map<Road, Set<Road>>();
  for (const { upper, lower } of crossed) if (lower) over.set(upper, (over.get(upper) ?? new Set()).add(lower));
  const pairs = besides(open, used, (a, b) => !!(over.get(a)?.has(b) || over.get(b)?.has(a)));

  // ---- the points: the nodes, and those between them, but for a deck, which stays straight
  const net = new Net();
  const pins = new Set<number>();
  /** How far each point on the ground is from a bridge along the roads, m, and how far it may move. */
  const distance: number[] = [];
  const room = new Map<number, number>();
  /** How far each point of a tunnel may go up, m. */
  const up = new Map<number, number>();
  const outside = new Set(open.flatMap((r) => r.ends));
  const nodes = new Map<string, number>();
  const pointsOf = new Map<Road, { points: number[]; at: number[] }>();
  for (const r of used) {
    const { line, at, ends } = r;
    const whole = lengthOf(r);
    const node = (k: string, z: number): number => {
      let p = nodes.get(k);
      if (p === undefined) {
        nodes.set(k, (p = net.point(z, k)));
        distance[p] = near.get(k) ?? Infinity;
        if (fixed(k) || !near.has(k)) pins.add(p);
      }
      return p;
    };
    const held = (k: number): boolean => fixed(keyOf(line[k * 3]!, line[k * 3 + 1]!), r.row);
    const straight = r.own && !r.beside && isStraight(r) && !at.some((_, k) => k > 0 && k < at.length - 1 && held(k));
    const inner = straight ? [] : at.slice(1, -1).map((s, k) => {
      const p = net.point(line[k * 3 + 5]!, `${line[k * 3 + 3]},${line[k * 3 + 4]}`);
      const away = Math.min((near.get(ends[0]) ?? Infinity) + s, (near.get(ends[1]) ?? Infinity) + whole - s, ...r.under.map((u) => Math.abs(u - s)));
      distance[p] = r.own ? 0 : away;
      if ((!r.own && away >= REACH) || held(k + 1)) pins.add(p);
      return p;
    });
    const points = [node(ends[0], line[2]!), ...inner, node(ends[1], line.at(-1)!)];
    const stations = straight ? [0, whole] : at;
    pointsOf.set(r, { points, at: stations });
    for (let k = 1; k < points.length; k++) net.join(points[k - 1]!, points[k]!, Math.max(TOLERANCE, stations[k]! - stations[k - 1]!), maxGrade(r.row));
  }
  for (const [r, { points, at }] of pointsOf) {
    if (!r.tunnel) continue;
    const line = withPoints(r.line, STEP);
    const whole = lengthOf(r);
    /** How much more than it needs the ground lies over the tunnel where that must be closed, with the way from its start. */
    const over = lengthsOf(line).flatMap((s, k) => (Math.min(s, whole - s) >= Math.min(MOUTH, whole / 2 - STEP / 2) ? [{ s, by: Math.max(0, ground(line[k * 3]!, line[k * 3 + 1]!) - TUNNEL_DEPTH - line[k * 3 + 2]!) }] : []));
    points.forEach((p, k) => {
      const [e, n, h] = k === 0 ? line : k === points.length - 1 ? line.slice(-3) : r.line.slice(k * 3, k * 3 + 3);
      // a mouth at a road outside goes up to the ground at most, the rest stays under it
      const key = keyOf(e!, n!);
      const mouth = nodes.get(key) === p ? outside.has(key) : Math.min(at[k]!, whole - at[k]!) < MOUTH;
      const top = ground(e!, n!) - (mouth ? 0 : TUNNEL_DEPTH);
      // the half of the tunnel at this point: the other end moves the rest
      const near = over.filter(({ s }) => Math.abs(s - at[k]!) <= whole / 2 + STEP / 2);
      up.set(p, Math.min(up.get(p) ?? Infinity, Math.max(0, top - h!), ...near.map((o) => o.by)));
    });
  }
  for (const { a, i, b, j, length, most } of pairs) {
    const ends = [pointsOf.get(a)!.points[i]!, pointsOf.get(b)!.points[j]!] as const;
    if (ends[0] === ends[1] || ends.every((p) => pins.has(p))) continue;
    net.ties.add(net.join(...ends, length, most / length));
    if (a.own && b.own) continue;
    // both move alike, but the build shows less of it where the way from the bridge is longer
    const [p, q] = distance[ends[0]]! <= distance[ends[1]]! ? ends : [ends[1], ends[0]];
    const less = Math.max(...FADES.map((l) => shown(distance[p]!, l) - (pins.has(q) ? 0 : shown(distance[q]!, l))));
    room.set(p, Math.min(room.get(p) ?? MOST_MOVE, FADE_STEP / Math.max(less, 1e-3)));
  }
  /** How low and how high each point may go. */
  const bound = (sign: number): Map<number, number> => new Map(net.z.map((v, p) => [p, pins.has(p) ? v : v + sign * Math.min(room.get(p) ?? MOST_MOVE, sign === 1 ? (up.get(p) ?? Infinity) : Infinity)]));
  const [lowest, highest] = [bound(-1), bound(1)];
  for (let pass = 0; pass < STEEPER && steeper(net, lowest, highest); pass++);

  // ---- the grade; then bridges go up where they come too low, and the roads under them down where that is not enough
  const all = new Map(net.z.entries());
  const [high, low, most, least] = [net.surface(all, 1), net.surface(all, -1), net.surface(highest, 1), net.surface(lowest, -1)];
  const kept = (v: number, p: number): number => Math.min(most[p]!, Math.max(least[p]!, v));
  let z = high.map((v, p) => kept((v + low[p]!) / 2, p));
  const heightOf = (r: Road, s: number): number => {
    const { points, at } = pointsOf.get(r)!;
    return between(at, s, (i) => z[points[i]!]!);
  };
  /** How much a bridge lacks to be clear of what is under it, m. */
  const lacks = ({ upper, sUpper, lower, sLower, p, clear }: Crossing): number => (lower ? heightOf(lower, sLower) : ground(...p)) + clear - heightOf(upper, sUpper);
  /** The points at both ends of the stretch of a road with a place `s` m along it. */
  const around = (r: Road, s: number): [number, number] => {
    const { points, at } = pointsOf.get(r)!;
    // (a crossing at the last station lies on the last stretch)
    const after = at.findIndex((v) => v > s);
    const i = after < 0 ? at.length - 2 : Math.max(0, after - 1);
    return [points[i]!, points[i + 1]!];
  };
  /** Moves the roads at the crossings by what is lacking, and the roads from there with them at their grade. */
  const move = (sign: 1 | -1, places: (c: Crossing) => [Road, number] | undefined): boolean => {
    const to = new Map<number, number>();
    /** How low the bridges may come over what they cross. */
    const needed = new Map<number, number>();
    for (const c of crossed) {
      const place = places(c);
      const by = lacks(c);
      for (const p of around(c.upper, c.sUpper)) needed.set(p, Math.max(needed.get(p) ?? -Infinity, z[p]! + Math.min(0, by)));
      if (!place || !(by > TOLERANCE)) continue;
      for (const p of around(...place)) to.set(p, sign * Math.max(sign * (to.get(p) ?? -sign * Infinity), sign * z[p]! + by));
    }
    if (!to.size) return false;
    const cone = net.surface(to, sign === 1 ? -1 : 1);
    const hold = sign === -1 ? net.surface(needed, -1) : undefined;
    const before = z;
    z = z.map((v, p) => {
      const moved = kept(sign * Math.max(sign * v, sign * cone[p]!), p);
      return hold ? Math.min(v, Math.max(moved, hold[p]!)) : moved;
    });
    return z.some((v, p) => Math.abs(v - before[p]!) > TOLERANCE);
  };
  for (let pass = 0; pass < PASSES && move(1, (c) => [c.upper, c.sUpper]); pass++);
  for (let pass = 0; pass < PASSES && move(-1, (c) => (c.lower && !c.lower.deck ? [c.lower, c.sLower] : undefined)); pass++);

  return rows.map((row) => {
    const r = roads.get(row);
    const has = r && pointsOf.get(r);
    if (!has || has.points.every((p) => Math.abs(z[p]! - net.z[p]!) < TOLERANCE)) return row;
    const line = [...r.line];
    r.at.forEach((s, k) => (line[k * 3 + 2] = heightOf(r, s)));
    return { ...row, line };
  });
}

/** A lane that leaves a carriageway takes this long to come to its own height, m, and the points on it are this far apart. */
const LEAVE = 40;
const LANE_STEP = 3;

/**
 * The road rows with each narrow one-way road that lies on a wider
 * carriageway of the same direction at the height of that carriageway (the
 * lanes of a customs yard, often drawn over the motorway they come from).
 * `limitGrades` holds such roads together only as far as their fixed ends
 * allow; beside a border these are close, and a lane would stand out of the
 * motorway. Where the lane leaves the carriageway, the difference fades out
 * along `LEAVE` m; its ends keep their heights, so the roads there still meet.
 */
export function onCarriageways(rows: readonly Row[]): Row[] {
  const roads = rows.flatMap((row) => {
    const c = isOwn(row) && row.values.richtungsgetrennt === 'Wahr' && row.line && row.line.length >= 6 ? classifyRoad(row.values as unknown as RoadAttributes) : 'none';
    return typeof c === 'string' ? [] : [{ row, half: c.width / 2, axisOffset: c.axisOffset }];
  });
  const shifts = carriagewayShifts(roads.map(({ row, axisOffset }) => ({ points: row.line!, axisOffset })));
  // the middle of the lanes, as the build draws them
  const middles = roads.map(({ row }, r) => {
    const l = row.line!;
    return lengthsOf(l).flatMap((s, i) => {
      const [from, to] = [Math.max(0, i - 1) * 3, Math.min(l.length / 3 - 1, i + 1) * 3];
      const [de, dn] = [l[to]! - l[from]!, l[to + 1]! - l[from + 1]!];
      const right = (shifts[r]?.at(s) ?? 0) / (Math.hypot(de, dn) || 1);
      return [l[i * 3]! + dn * right, l[i * 3 + 1]! - de * right, l[i * 3 + 2]!];
    });
  });
  const grid = new Map<string, [road: number, segment: number][]>();
  const widest = 2 * Math.max(0, ...roads.map((r) => r.half));
  const cell = (v: number): number => Math.floor(v / CELL);
  middles.forEach((l, r) => {
    for (let i = 0; i + 3 < l.length; i += 3)
      for (let x = cell(Math.min(l[i]!, l[i + 3]!) - widest); x <= cell(Math.max(l[i]!, l[i + 3]!) + widest); x++)
        for (let y = cell(Math.min(l[i + 1]!, l[i + 4]!) - widest); y <= cell(Math.max(l[i + 1]!, l[i + 4]!) + widest); y++) {
          const k = `${x},${y}`;
          grid.set(k, [...(grid.get(k) ?? []), [r, i]]);
        }
  });
  const changed = new Map<Row, Row>();
  roads.forEach(({ row, half }, r) => {
    const line = withPoints(row.line!, LANE_STEP);
    const at = lengthsOf(line);
    /** How far the carriageway under each point is above it; undefined where there is none. */
    const by = at.map((_, i) => {
      const [e, n, h] = line.slice(i * 3, i * 3 + 3) as [number, number, number];
      const [from, to] = [Math.max(0, i - 1) * 3, Math.min(at.length - 1, i + 1) * 3];
      const [de, dn] = [line[to]! - line[from]!, line[to + 1]! - line[from + 1]!];
      let best: { side: number; by: number } | undefined;
      for (const [q, k] of grid.get(`${cell(e)},${cell(n)}`) ?? []) {
        const wide = roads[q]!;
        if (wide.half <= half || (wide.row.layer ?? 0) !== (row.layer ?? 0)) continue;
        const [a, b] = [middles[q]!.slice(k, k + 3), middles[q]!.slice(k + 3, k + 6)] as [number[], number[]];
        const [we, wn] = [b[0]! - a[0]!, b[1]! - a[1]!];
        const length = Math.hypot(we, wn);
        if (!length || (we * de + wn * dn) / (length * (Math.hypot(de, dn) || 1)) < SAME_WAY) continue;
        const t = ((e - a[0]!) * we + (n - a[1]!) * wn) / length ** 2;
        if (t < 0 || t > 1) continue;
        const side = Math.hypot(a[0]! + we * t - e, a[1]! + wn * t - n);
        const up = a[2]! + (b[2]! - a[2]!) * t - h;
        if (side <= wide.half + half && Math.abs(up) <= ONE_LEVEL && !(best && best.side <= side)) best = { side, by: up };
      }
      return best?.by;
    });
    const on = by.flatMap((v, i) => (v === undefined ? [] : [i]));
    if (!on.some((i) => Math.abs(by[i]!) > TOLERANCE)) return;
    const whole = at.at(-1)!;
    // the ends keep their heights; between two stretches on a carriageway the difference goes from one to the other
    const known = new Map<number, number>(on.map((i) => [at[i]!, by[i]!]));
    const [first, last] = [at[on[0]!]!, at[on.at(-1)!]!];
    if (first > LEAVE) known.set(first - LEAVE, 0);
    if (whole - last > LEAVE) known.set(last + LEAVE, 0);
    known.set(0, 0).set(whole, 0);
    const stations = [...known.keys()].sort((a, b) => a - b);
    const values = stations.map((s) => known.get(s)!);
    at.forEach((s, i) => (line[i * 3 + 2] = line[i * 3 + 2]! + between(stations, s, (k) => values[k]!)));
    changed.set(row, { ...row, line });
  });
  return rows.map((row) => changed.get(row) ?? row);
}

/** Lets the road between two points that cannot come close enough in height be as steep as it must; whether there were such two. */
function steeper(net: Net, lowest: ReadonlyMap<number, number>, highest: ReadonlyMap<number, number>): boolean {
  const { z, by } = net.ways(highest, 1);
  let found = false;
  /** The grade a way needs. */
  const need = (p: number, height: number): number => {
    let [length, q] = [0, p];
    for (let k = 0; by[q]! >= 0 && k <= net.most.length; k++) {
      length += net.length[by[q]!]!;
      q = net.other(q, by[q]!);
    }
    return (height - highest.get(q)!) / length;
  };
  // the steepest first: what it needs may be enough for the others, and the order of the rows does not matter
  const todo = [...lowest].flatMap(([p, height]) => (z[p]! < height - 1e-6 && by[p]! >= 0 ? [{ p, height, need: need(p, height) }] : []));
  todo.sort((a, b) => b.need - a.need || (net.place[a.p]! < net.place[b.p]! ? -1 : net.place[a.p]! > net.place[b.p]! ? 1 : 0));
  /** The links of a way, and how much more it climbs than they allow. */
  const way = (p: number, height: number): { links: number[]; lacks: number } => {
    const links: number[] = [];
    let q = p;
    for (; by[q]! >= 0 && links.length <= net.most.length; q = net.other(q, by[q]!)) links.push(by[q]!);
    const rise = height - highest.get(q)!;
    return { links, lacks: rise - links.reduce((s, l) => s + net.most[l]!, 0) };
  };
  // two roads side by side come apart before a road gets steeper
  for (const { p, height } of todo) {
    const { links, lacks } = way(p, height);
    const ties = links.filter((l) => net.ties.has(l));
    if (!ties.length || lacks <= 1e-6) continue;
    for (const l of ties) net.most[l] = net.most[l]! + lacks / ties.length + 1e-6;
    found = true;
  }
  // (the ways then change, so the roads wait for the next pass)
  if (found) return true;
  for (const { p, height } of todo) {
    // (a way that an earlier pair made steeper already is looked at again in the next pass)
    const { links, lacks } = way(p, height);
    if (lacks <= 1e-6) continue;
    // the flattest stretches first, up to the one grade that is enough
    links.sort((a, b) => net.most[a]! / net.length[a]! - net.most[b]! / net.length[b]!);
    let [length, left, grade] = [0, lacks, 0];
    links.forEach((l, i) => {
      const next = i + 1 < links.length ? net.most[links[i + 1]!]! / net.length[links[i + 1]!]! : Infinity;
      if (left <= 0) return;
      length += net.length[l]!;
      const own = Math.max(grade, net.most[l]! / net.length[l]!);
      grade = Math.min(next, own + left / length);
      left -= (grade - own) * length;
    });
    for (const l of links) net.most[l] = Math.max(net.most[l]!, net.length[l]! * grade * (1 + 1e-9));
    found = true;
  }
  return found;
}

/** Where a bridge runs over a road or a railway: how far along both, m, and the place. */
interface Crossing {
  upper: Road;
  sUpper: number;
  /** The road under it; none for a railway. */
  lower?: Road;
  sLower: number;
  p: P;
  /** The free height wanted, m. */
  clear: number;
}

function crossings(roads: readonly Road[], rails: readonly Row[]): Crossing[] {
  const cells = function* (l: readonly number[], i: number): Generator<string> {
    for (let x = Math.floor(Math.min(l[i]!, l[i + 3]!) / CELL); x * CELL <= Math.max(l[i]!, l[i + 3]!); x++) for (let y = Math.floor(Math.min(l[i + 1]!, l[i + 4]!) / CELL); y * CELL <= Math.max(l[i + 1]!, l[i + 4]!); y++) yield `${x},${y}`;
  };
  const decks = roads.filter((r) => r.deck);
  /** The segments below, by the cells that a bridge meets. */
  const grid = new Map<string, { line: readonly number[]; i: number; at: readonly number[]; layer: number; clear: number; road?: Road }[]>();
  for (const { line } of decks) for (let i = 0; i + 3 < line.length; i += 3) for (const c of cells(line, i)) grid.set(c, []);
  const put = (line: readonly number[], at: readonly number[], layer: number, clear: number, road?: Road): void => {
    for (let i = 0; i + 3 < line.length; i += 3) for (const c of cells(line, i)) grid.get(c)?.push({ line, i, at, layer, clear, ...(road ? { road } : {}) });
  };
  for (const r of roads) put(r.line, r.at, r.row.layer ?? 0, isPath(r.row) ? CLEARANCE.foot : CLEARANCE.road, r);
  // (a railway has no height of its own: on a bridge it is a storey higher per layer, as in roads.ts)
  for (const r of rails) if (r.line && r.values.kunstbaute !== 'Tunnel') put(r.line, lengthsOf(r.line), r.layer ?? 0, CLEARANCE.rail * Math.max(1, (r.layer ?? 0) + 1));
  const out: Crossing[] = [];
  const point = (l: readonly number[], i: number): P => [l[i]!, l[i + 1]!];
  for (const upper of decks)
    for (let i = 0; i + 3 < upper.line.length; i += 3) {
      const [a, b] = [point(upper.line, i), point(upper.line, i + 3)];
      for (const o of new Set([...cells(upper.line, i)].flatMap((c) => grid.get(c)!))) {
        if (o.layer >= (upper.row.layer ?? 1) || o.road?.ends.some((e) => upper.ends.includes(e))) continue;
        const [c, d] = [point(o.line, o.i), point(o.line, o.i + 3)];
        const [t, u] = [crossing(a, b, c, d), crossing(c, d, a, b)];
        if (t === undefined || u === undefined) continue;
        const along = (at: readonly number[], k: number, share: number): number => at[k]! + (at[k + 1]! - at[k]!) * share;
        out.push({ upper, sUpper: along(upper.at, i / 3, t), ...(o.road ? { lower: o.road } : {}), sLower: along(o.at, o.i / 3, u), p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], clear: o.clear });
      }
    }
  return out;
}

/** A line with a point every `step` m at least. */
function withPoints(line: readonly number[], step: number): number[] {
  const out = line.slice(0, 3);
  for (let i = 3; i < line.length; i += 3) {
    const [a, b] = [line.slice(i - 3, i), line.slice(i, i + 3)];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) / step));
    for (let k = 1; k < n; k++) out.push(...a.map((v, c) => v + ((b[c]! - v) * k) / n));
    out.push(...b);
  }
  return out;
}

/**
 * A ramp as a road on the ground; with `down` its end there comes down as
 * steeply as its class allows, from its other end on. Where the ground drops
 * faster than that, the road stays over it, but never over the ramp it was.
 */
function grounded(row: Row, ground: Ground, down?: 'start' | 'end'): Row {
  const { ramp: _, ...rest } = row;
  const line = down ? withPoints(row.line!, STEP) : row.line!;
  if (down) {
    const at = lengthsOf(line);
    const grade = maxGrade(row);
    const old = at.map((_, i) => line[i * 3 + 2]!);
    // the lowest road that is nowhere steeper, over the ground and from the height of the other end
    const low = at.map((_, i) => Math.min(old[i]!, ground(line[i * 3]!, line[i * 3 + 1]!)));
    const other = down === 'end' ? 0 : at.length - 1;
    low[other] = old[other]!;
    for (let i = 1; i < at.length; i++) low[i] = Math.max(low[i]!, low[i - 1]! - grade * (at[i]! - at[i - 1]!));
    for (let i = at.length - 2; i >= 0; i--) low[i] = Math.max(low[i]!, low[i + 1]! - grade * (at[i + 1]! - at[i]!));
    low.forEach((h, i) => (line[i * 3 + 2] = Math.min(old[i]!, h)));
  }
  return { ...rest, line, values: { ...row.values, kunstbaute: 'Keine' } };
}

/**
 * The road rows without an end in the air: where a road ends more than
 * `IN_THE_AIR` m over the ground and nothing goes on. A ramp there becomes a
 * road on the ground, which goes down as steeply as its class allows; the map
 * build fills the terrain up to it. So does a ramp where only ways for walkers
 * go on, at its height. A bridge to nowhere is left out, back to where it
 * meets a road (but not one for walkers, which often ends at a building, nor
 * one that goes on from a bridge outside the rows: that would then end in the
 * air). `goesOn`: whether a road that is not among the rows can go on at a
 * node: one of the country, or one outside the area whose roads were read;
 * 'bridge' where that is or may be a bridge that would end there.
 * `keep`: whether a row stays as it is, as another import has it too.
 */
export function landEnds(rows: readonly Row[], ground: Ground, goesOn: (node: string, e: number, n: number) => boolean | 'bridge' = () => false, keep: (row: Row) => boolean = () => false): Row[] {
  const out: (Row | undefined)[] = [...rows];
  const at = new Map<string, number[]>();
  const nodes = ({ line }: Row): [string, string] => [keyOf(line![0]!, line![1]!), keyOf(line!.at(-3)!, line!.at(-2)!)];
  const forWalkers = (r: Row): boolean => !!r.foot || isPath(r) || r.values.kunstbaute === 'Steg';
  const inTheAir = (line: readonly number[], i: number): boolean => line[i + 2]! - ground(line[i]!, line[i + 1]!) > IN_THE_AIR;
  rows.forEach((r, i) => {
    if (r.line && r.line.length >= 6) for (const k of nodes(r)) at.set(k, [...(at.get(k) ?? []), i]);
  });
  const todo = [...at.keys()];
  for (const k of todo) {
    const list = at.get(k)!;
    const roads = list.filter((i) => !forWalkers(rows[i]!));
    const [i] = list.length === 1 ? list : roads.length === 1 ? roads : [];
    const row = i === undefined ? undefined : out[i];
    if (i === undefined || !row || !isOwn(row)) continue;
    const line = row.line!;
    const [first, last] = nodes(row);
    const [from, other] = first === k ? [0, line.length - 3] : [line.length - 3, 0];
    if (goesOn(k, line[from]!, line[from + 1]!) || !inTheAir(line, from) || keep(row)) continue;
    const alone = list.length === 1;
    if (row.ramp) out[i] = grounded(row, ground, alone && first !== last ? (from ? 'end' : 'start') : undefined);
    else if (alone && !forWalkers(row) && !(goesOn(from ? first : last, line[other]!, line[other + 1]!) === 'bridge' && inTheAir(line, other))) {
      out[i] = undefined;
      for (const n of [first, last]) {
        at.set(n, at.get(n)!.filter((x) => x !== i));
        todo.push(n);
      }
    }
  }
  return out.filter((r) => !!r);
}

/**
 * The ground as the map build shows it beside the graded roads, where that is
 * lower than `ground`: it digs down to a road, with a slope beside it, and
 * under a bridge that lies in a hillside.
 */
export function dugGround(rows: readonly Row[], ground: Ground): Ground {
  const reach = (half: number): number => half + POSTS + POST_GAP;
  const cells = new Map<string, { line: readonly number[]; i: number; half: number; deck: boolean }[]>();
  for (const row of rows) {
    const c = classifyRoad(row.values as unknown as RoadAttributes);
    const { line } = row;
    if (typeof c === 'string' || !line || !line.every(Number.isFinite) || row.values.kunstbaute === 'Tunnel') continue;
    const half = c.width / 2 + ROAD_SHOULDERS[c.surface];
    const far = reach(half) + c.axisOffset + (c.carried ? 0 : CUT_REACH);
    for (let i = 0; i + 3 < line.length; i += 3) {
      const down = c.carried ? BRIDGE_DECK : 0;
      if (line[i + 2]! - down >= ground(line[i]!, line[i + 1]!) - TOLERANCE && line[i + 5]! - down >= ground(line[i + 3]!, line[i + 4]!) - TOLERANCE) continue;
      const at = (v: number): number => Math.floor(v / CELL);
      for (let x = at(Math.min(line[i]!, line[i + 3]!) - far); x <= at(Math.max(line[i]!, line[i + 3]!) + far); x++)
        for (let y = at(Math.min(line[i + 1]!, line[i + 4]!) - far); y <= at(Math.max(line[i + 1]!, line[i + 4]!) + far); y++) {
          const k = `${x},${y}`;
          // (a motorway line is the edge of its lanes: both sides are taken as far as the lanes may lie)
          (cells.get(k) ?? cells.set(k, []).get(k)!).push({ line, i, half: half + c.axisOffset, deck: c.carried });
        }
    }
  }
  return (e, n) => {
    let h = ground(e, n);
    for (const { line, i, half, deck } of cells.get(`${Math.floor(e / CELL)},${Math.floor(n / CELL)}`) ?? []) {
      const [a, b] = [line.slice(i, i + 3), line.slice(i + 3, i + 6)] as [number[], number[]];
      const [de, dn] = [b[0]! - a[0]!, b[1]! - a[1]!];
      const t = Math.max(0, Math.min(1, ((e - a[0]!) * de + (n - a[1]!) * dn) / (de * de + dn * dn || 1)));
      const beside = Math.max(0, Math.hypot(e - a[0]! - de * t, n - a[1]! - dn * t) - reach(half));
      if (beside > (deck ? 0 : CUT_REACH)) continue;
      h = Math.min(h, a[2]! + (b[2]! - a[2]!) * t - (deck ? BRIDGE_DECK : 0) + beside * CUT_SLOPE);
    }
    return h;
  };
}
