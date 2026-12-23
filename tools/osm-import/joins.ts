/**
 * Joins the OpenStreetMap roads beyond the border to the Swiss roads that end
 * there, so a road goes on across it: one node, one height, no double piece.
 * The Swiss lines keep their place and height; only the open ones move (a
 * Swiss line gets at most a new node where an open road meets it).
 *
 * 1. **Doubles:** an open piece beside a Swiss line that runs beyond the
 *    border is the same road, drawn twice: it is left out. So is a short piece
 *    that the border cuts off at both ends and that meets no other road.
 * 2. **Pairs:** an open and a Swiss road end near each other that go on in
 *    each other's direction are the same road. The best pairs come first,
 *    each end in one pair. What is left may join a Swiss node or line close by,
 *    a lane also the carriageway that runs beside it in the same direction.
 * 3. **Place:** the open node moves onto the Swiss one, and the roads behind
 *    it with it, less and less with the distance along them. Before that, an
 *    overlap along the road is cut off, and a gap is closed with a straight piece.
 * 4. **Height:** the difference fades out along the ground roads at a
 *    drivable grade. A bridge or a tunnel takes it up evenly between its ends,
 *    so its deck stays straight: its far end keeps its height, unless the deck
 *    would be too steep.
 *
 * Works on nodes (line ends at one point), not lines, so a very short piece at
 * the border does not end the search. Motorway lines of both sides must be in
 * the state of the GeoPackage (on the carriageway's inner edge, see roads.ts).
 */
import { fade, STRUCTURE_REACH } from '../map/road-heights.ts';
import { classifyRoad, type RoadAttributes } from '../map/roads.ts';
import { NAV_FLAG } from '../map/world/nav-format.ts';
import { classifyNavRoad, type NavRoadAttributes } from '../map/world/navmap.ts';

type P = readonly [number, number];

/** What the joins need to know of a road line. */
export interface JoinRoad {
  /** Flat [E, N, H, …]. */
  line: number[];
  width: number;
  /** One carriageway, in the line's direction. */
  oneWay: boolean;
  /** On a bridge or in a tunnel: the line's own heights count, not the ground's. */
  own: boolean;
  /** In a tunnel. */
  tunnel?: boolean;
}

export interface RoadJoins {
  /** The new line of each open road, undefined for one left out; the same array where nothing changed. */
  open: (number[] | undefined)[];
  /** The Swiss lines that got a node in their middle, by index: their parts in order. */
  split: Map<number, number[][]>;
  /** Open ends joined, pieces cut off or left out (doubles, and scraps that lead nowhere), and open ends at the border that found no road. */
  joined: number;
  doubles: number;
  loose: number;
}

/** Line ends this close are one node, m (as in the build's road network), and a line shorter than `SLIVER` is no road. */
const NODE_GRID = 0.02;
export const SLIVER = 0.05;
/** An open end this close to the border was cut there, m; a Swiss road may end this far before it. */
const AT_BORDER = 0.1;
const SHORT_OF_BORDER = 10;
/** A slip road or a carriageway may start again further inside the country, as swissTLM3D ends it at the lane it leaves, m (both must be one-way). */
const SLIP_GAP = 30;
/** Most two ends of one road may lie apart, across it and along it, m, and how far they may turn. */
const ACROSS = 10;
const ALONG = 25;
const TURN = Math.PI / 4;
/** An end without a partner joins a Swiss node or line at most this far away, m. */
const SIDE = 6;
/** A one-way lane without a partner joins a carriageway beside it that runs in the same direction, up to this far away, m (a motorway line is the inner edge of its lanes); lanes that join within `MERGE_NODE` m along it share a node. */
const MERGE = 12;
const MERGE_NODE = 5;
/** Beside a bridge or a tunnel, or further than `SIDE` away, it joins only what lies at most this far over or under it, m (the open heights are estimates). So does a bridge with a road on the ground that ends further inside the country; two bridges, or two tunnels, may be as far off there as the estimate of their heights, m. A bridge never goes on in a tunnel there. */
const SIDE_HEIGHT = 3;
const DECK_HEIGHT = 8;
/** The direction of a road at its end is taken over this length, m, also across nodes. */
const CHORD = 12;
/** A double runs at most this far beside the Swiss line, m, in the same direction, for at least this share of its length. */
const BESIDE = 6;
const BESIDE_TURN = Math.PI / 6;
const BESIDE_SHARE = 0.8;
/** It may leave the Swiss line for this long, m; of a longer open line, only a double from this length on is cut off. */
const BESIDE_GAP = 10;
/** A loose piece between two cuts at the border is left out up to this length, m. */
const SCRAP = 50;
/** A move fades out over this many times its length, at least `MOVE_MIN` m; a height at this grade. */
const MOVE_RATE = 8;
const MOVE_MIN = 20;
const GRADE = 0.06;
/** How much further than the height needs a bridge's landing is looked for, m. */
const DECK_LOOK = 200;
/** Spacing of the points where a line is moved, m. */
const STEP = 5;
const CELL = 50;
/** Up to this width a line may be a path in one source and a track in the other, m. */
const TRACK = 3.4;

/** The node of a line end. */
export const keyOf = (e: number, n: number): string => `${Math.round(e / NODE_GRID)},${Math.round(n / NODE_GRID)}`;
const dot = (a: P, b: P): number => a[0] * b[0] + a[1] * b[1];
const unit = (a: P): P => {
  const l = Math.hypot(...a);
  return l > 1e-9 ? [a[0] / l, a[1] / l] : [0, 0];
};
const angle = (a: P, b: P): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
const alike = (a: number, b: number): boolean => Math.max(a, b) <= TRACK || Math.min(a, b) >= TRACK;

/** Length of a line in plan, m. */
export const lengthOf = (l: readonly number[]): number => {
  let s = 0;
  for (let i = 3; i < l.length; i += 3) s += Math.hypot(l[i]! - l[i - 3]!, l[i + 1]! - l[i - 2]!);
  return s;
};

const reversed = (l: readonly number[]): number[] => {
  const out: number[] = [];
  for (let i = l.length - 3; i >= 0; i -= 3) out.push(l[i]!, l[i + 1]!, l[i + 2]!);
  return out;
};

/** The point s m along a line, held at its ends. */
function pointAt(l: readonly number[], s: number): [number, number, number] {
  let at = 0;
  for (let i = 0; i + 5 < l.length; i += 3) {
    const d = Math.hypot(l[i + 3]! - l[i]!, l[i + 4]! - l[i + 1]!);
    if (d > 0 && at + d >= s) {
      const t = Math.max(0, (s - at) / d);
      return [l[i]! + (l[i + 3]! - l[i]!) * t, l[i + 1]! + (l[i + 4]! - l[i + 1]!) * t, l[i + 2]! + (l[i + 5]! - l[i + 2]!) * t];
    }
    at += d;
  }
  return l.slice(-3) as [number, number, number];
}

/** The parts of a line before and after s m along it, which both hold the point there. */
function cutAt(l: readonly number[], s: number): [number[], number[]] {
  const p = pointAt(l, s);
  const [a, b]: [number[], number[]] = [[], [...p]];
  let at = 0;
  for (let i = 0; i < l.length; i += 3) {
    if (i) at += Math.hypot(l[i]! - l[i - 3]!, l[i + 1]! - l[i - 2]!);
    if (at < s - 1e-6) a.push(l[i]!, l[i + 1]!, l[i + 2]!);
    else if (at > s + 1e-6) b.push(l[i]!, l[i + 1]!, l[i + 2]!);
  }
  a.push(...p);
  return [a, b];
}

interface End {
  road: number;
  atStart: boolean;
}

/** Road lines joined at their ends. A line may be dropped or changed while it is used. */
class Graph {
  readonly nodes = new Map<string, End[]>();
  readonly lines: (number[] | undefined)[];
  readonly roads: readonly JoinRoad[];

  constructor(roads: readonly JoinRoad[]) {
    this.roads = roads;
    this.lines = roads.map((r) => (r.line.length >= 6 && lengthOf(r.line) >= SLIVER ? r.line : undefined));
    this.lines.forEach((l, road) => {
      if (l) for (const atStart of [true, false]) this.put({ road, atStart });
    });
  }

  private put(e: End): void {
    const k = this.key(e);
    const list = this.nodes.get(k);
    if (list) list.push(e);
    else this.nodes.set(k, [e]);
  }

  point({ road, atStart }: End): [number, number, number] {
    const l = this.lines[road]!;
    return l.slice(atStart ? 0 : -3, atStart ? 3 : undefined) as [number, number, number];
  }

  key(e: End): string {
    const p = this.point(e);
    return keyOf(p[0], p[1]);
  }

  far = (e: End): End => ({ road: e.road, atStart: !e.atStart });

  drop(road: number): void {
    // (a closed line has both ends at one node)
    for (const k of new Set([this.key({ road, atStart: true }), this.key({ road, atStart: false })])) {
      const rest = this.nodes.get(k)!.filter((e) => e.road !== road);
      if (rest.length) this.nodes.set(k, rest);
      else this.nodes.delete(k);
    }
    this.lines[road] = undefined;
  }

  change(road: number, line: number[]): void {
    this.drop(road);
    this.lines[road] = line;
    for (const atStart of [true, false]) this.put({ road, atStart });
  }

  /** The line from this end on. */
  from(e: End): number[] {
    const l = this.lines[e.road]!;
    return e.atStart ? l : reversed(l);
  }

  /** The direction in which a road leaves its end: to a point `CHORD` m along it, over the straightest line at each node. */
  leaving(end: End): P {
    const o = this.point(end);
    const seen = new Set([end.road]);
    let left = CHORD;
    let e = end;
    for (;;) {
      const l = this.from(e);
      const length = lengthOf(l);
      const p = pointAt(l, left);
      const d = unit([p[0] - o[0], p[1] - o[1]]);
      if (length >= left) return d;
      left -= length;
      const next = this.nodes.get(this.key(this.far(e)))!.filter((x) => !seen.has(x.road));
      if (!next.length) return d;
      const turn = (x: End): number => {
        const q = pointAt(this.from(x), Math.min(3, left));
        return angle(d, unit([q[0] - p[0], q[1] - p[1]]));
      };
      e = next.reduce((a, b) => (turn(b) < turn(a) ? b : a));
      seen.add(e.road);
    }
  }

  /** Distance along the roads (those that `use` takes) from a node to those within `reach` m. */
  distances(from: string, reach: number, use: (road: JoinRoad) => boolean = () => true): Map<string, number> {
    const out = new Map<string, number>();
    const open = new Map([[from, 0]]);
    while (open.size) {
      let [key, d] = ['', Infinity];
      for (const [k, v] of open) if (v < d) [key, d] = [k, v];
      open.delete(key);
      out.set(key, d);
      for (const e of this.nodes.get(key) ?? []) {
        if (!use(this.roads[e.road]!)) continue;
        const k = this.key(this.far(e));
        const to = d + lengthOf(this.lines[e.road]!);
        if (to <= reach && !out.has(k) && to < (open.get(k) ?? Infinity)) open.set(k, to);
      }
    }
    return out;
  }
}

/** Where a point lies beside a Swiss line. */
interface Beside {
  road: number;
  /** Length along the line, and that of the whole line, m. */
  s: number;
  length: number;
  distance: number;
  p: P;
  h: number;
  dir: P;
  /** Whether it is beside the line, not before its start or after its end. */
  within: boolean;
}

/** The Swiss lines by the 50 m cells their segments meet. */
class Lines {
  private readonly cells = new Map<string, { road: number; s: number; length: number; a: P; b: P; h: P; first: boolean; last: boolean }[]>();

  constructor(graph: Graph) {
    graph.lines.forEach((l, road) => {
      if (!l) return;
      const length = lengthOf(l);
      let s = 0;
      for (let i = 0; i + 5 < l.length; i += 3) {
        const [a, b]: [P, P] = [[l[i]!, l[i + 1]!], [l[i + 3]!, l[i + 4]!]];
        const seg = { road, s, length, a, b, h: [l[i + 2]!, l[i + 5]!] as const, first: i === 0, last: i + 8 >= l.length };
        for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x * CELL <= Math.max(a[0], b[0]); x++)
          for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y * CELL <= Math.max(a[1], b[1]); y++) {
            const list = this.cells.get(`${x},${y}`);
            if (list) list.push(seg);
            else this.cells.set(`${x},${y}`, [seg]);
          }
        s += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
    });
  }

  /** The nearest point of each segment within `reach` m. */
  near(p: P, reach: number): Beside[] {
    const segs = new Set<{ road: number; s: number; length: number; a: P; b: P; h: P; first: boolean; last: boolean }>();
    for (let x = Math.floor((p[0] - reach) / CELL); x * CELL <= p[0] + reach; x++) for (let y = Math.floor((p[1] - reach) / CELL); y * CELL <= p[1] + reach; y++) for (const s of this.cells.get(`${x},${y}`) ?? []) segs.add(s);
    const out: Beside[] = [];
    for (const g of segs) {
      const ab: P = [g.b[0] - g.a[0], g.b[1] - g.a[1]];
      const l2 = dot(ab, ab);
      if (!l2) continue;
      const raw = dot([p[0] - g.a[0], p[1] - g.a[1]], ab) / l2;
      const t = Math.max(0, Math.min(1, raw));
      const q: P = [g.a[0] + ab[0] * t, g.a[1] + ab[1] * t];
      const distance = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (distance <= reach) out.push({ road: g.road, s: g.s + t * Math.sqrt(l2), length: g.length, distance, p: q, h: g.h[0] + (g.h[1] - g.h[0]) * t, dir: unit(ab), within: !(g.first && raw < 0) && !(g.last && raw > 1) });
    }
    return out;
  }
}

/**
 * How far an open line (from its end at the border) runs beside a Swiss one,
 * m: the same road, drawn twice; and where to `leave` that one, before the two part.
 */
function double(road: JoinRoad, line: readonly number[], swiss: Lines, roads: readonly JoinRoad[]): { end: number; leave: number } {
  const length = lengthOf(line);
  const step = Math.min(2, length / 2);
  const beside: { s: number; distance: number }[] = [];
  let [seen, last] = [0, 0];
  let end = 0;
  for (let s = step / 2; s < length && s - end <= BESIDE_GAP; s += step) {
    const p = pointAt(line, s);
    const [a, b] = [pointAt(line, s - 1), pointAt(line, s + 1)];
    const d = unit([b[0] - a[0], b[1] - a[1]]);
    const same = (x: Beside): boolean => {
      const o = roads[x.road]!;
      if (!x.within || !alike(o.width, road.width)) return false;
      const turn = angle(d, x.dir);
      return turn <= BESIDE_TURN || (Math.PI - turn <= BESIDE_TURN && !(o.oneWay && road.oneWay));
    };
    seen++;
    const distance = Math.min(...swiss.near([p[0], p[1]], BESIDE).filter(same).map((x) => x.distance));
    if (distance === Infinity) continue;
    beside.push({ s, distance });
    if (beside.length < BESIDE_SHARE * seen) continue;
    end = Math.min(length, s + step / 2);
    last = beside.length - 1;
  }
  while (last > 0 && beside[last]!.distance > beside[last - 1]!.distance + 0.1) last--;
  return { end, leave: beside[last]?.s ?? 0 };
}

/** Where an open node goes. */
interface Join {
  key: string;
  to: [number, number, number];
  /** Whether a Swiss bridge or tunnel ends there. */
  own: boolean;
  /** Direction in which the road goes on abroad, when it is the same road (a pair). */
  out?: P;
}

/**
 * Joins `open` roads (cut at the border, outside it) to the `swiss` ones.
 * `toBorder(p, reach)` is the distance to the border, Infinity beyond
 * `reach`; `ground` the height of the terrain the map shows.
 */
export function joinRoads(swiss: readonly JoinRoad[], open: readonly JoinRoad[], toBorder: (p: P, reach: number) => number, ground: (e: number, n: number) => number): RoadJoins {
  const own = new Graph(swiss);
  const net = new Graph(open);
  const beside = new Lines(own);
  const stats = { joined: 0, doubles: 0, loose: 0 };

  // ---- the ends at the border, without the doubles there (behind one, the next road ends)
  const ends = new Set<string>();
  for (const [key, list] of net.nodes) {
    const p = net.point(list[0]!);
    if (toBorder([p[0], p[1]], AT_BORDER) <= AT_BORDER) ends.add(key);
  }
  for (const key of ends)
    for (const e of [...(net.nodes.get(key) ?? [])]) {
      const line = net.lines[e.road];
      if (!line) continue;
      const from = net.from(e);
      const length = lengthOf(from);
      const { end, leave } = double(open[e.road]!, from, beside, swiss);
      // up to its far end, where the next road is then close enough to join
      const whole = length - end <= 2 && end >= BESIDE_SHARE * length;
      if (!whole && leave < BESIDE_GAP) continue;
      let next = net.key(net.far(e));
      if (whole) net.drop(e.road);
      else {
        const rest = cutAt(from, leave)[1];
        net.change(e.road, e.atStart ? rest : reversed(rest));
        next = keyOf(rest[0]!, rest[1]!);
      }
      stats.doubles++;
      if (net.nodes.has(next)) ends.add(next);
    }
  for (const key of ends) if (!net.nodes.has(key)) ends.delete(key);

  // ---- pairs of ends that go on in each other's direction
  const swissEnds = new Map<string, string[]>();
  const inland = new Set<string>();
  for (const [key, list] of own.nodes) {
    const p = own.point(list[0]!);
    const d = toBorder([p[0], p[1]], SLIP_GAP);
    if (d > AT_BORDER && !(list.length === 1 && (d <= SHORT_OF_BORDER || (d <= SLIP_GAP && swiss[list[0]!.road]!.oneWay)))) continue;
    if (d > SHORT_OF_BORDER) inland.add(key);
    const cell = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
    swissEnds.set(cell, [...(swissEnds.get(cell) ?? []), key]);
  }
  const joins = new Map<string, Join>();
  const taken = new Set<string>();
  const holds = (key: string): boolean => own.nodes.get(key)!.some((e) => swiss[e.road]!.own);
  const pairs: { key: string; to: string; out: P; same: boolean; cost: number }[] = [];
  for (const key of ends) {
    const arms = net.nodes.get(key)!.map((e) => ({ road: open[e.road]!, atStart: e.atStart, d: net.leaving(e) }));
    const p = net.point(net.nodes.get(key)![0]!);
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (const to of swissEnds.get(`${Math.floor(p[0] / CELL) + x},${Math.floor(p[1] / CELL) + y}`) ?? []) {
          const q = own.point(own.nodes.get(to)![0]!);
          const gap: P = [q[0] - p[0], q[1] - p[1]];
          if (Math.hypot(...gap) > ACROSS + SLIP_GAP) continue;
          let best: { out: P; same: boolean; cost: number } | undefined;
          for (const e of own.nodes.get(to)!) {
            const [o, d] = [swiss[e.road]!, own.leaving(e)];
            for (const a of arms) {
              // both leave the border, away from each other; of two carriageways one arrives and one goes on
              const turn = angle(a.d, [-d[0], -d[1]]);
              if (turn > TURN || (a.road.oneWay && o.oneWay && a.atStart === e.atStart) || (inland.has(to) && !a.road.oneWay)) continue;
              const out = unit([a.d[0] - d[0], a.d[1] - d[1]]);
              const along = dot(gap, out);
              const across = Math.abs(gap[0] * out[1] - gap[1] * out[0]);
              if (across > ACROSS || Math.abs(along) > (inland.has(to) ? SLIP_GAP : ALONG)) continue;
              // an end further inside may belong to a road under or over this one
              const off = Math.abs(q[2] - p[2]);
              const unlike = a.road.own && o.own && !a.road.tunnel !== !o.tunnel;
              if (inland.has(to) && unlike) continue;
              const mixed = unlike || a.road.own !== o.own;
              if (inland.has(to) && off > (mixed ? SIDE_HEIGHT : DECK_HEIGHT)) continue;
              const same = alike(a.road.width, o.width);
              // a bridge beside a road on the ground or a tunnel: rather each with its own kind
              const level = mixed && off > SIDE_HEIGHT ? ACROSS : 0;
              const cost = across + 0.3 * Math.abs(along) + 4 * turn + 0.2 * Math.abs(a.road.width - o.width) + level;
              if (!best || (same === best.same ? cost < best.cost : same)) best = { out, same, cost };
            }
          }
          if (best) pairs.push({ key, to, ...best });
        }
  }
  // a road goes on as a path only when no road is left for it
  pairs.sort((a, b) => Number(b.same) - Number(a.same) || a.cost - b.cost || (a.key < b.key ? -1 : a.key > b.key ? 1 : a.to < b.to ? -1 : 1));
  for (const { key, to, out } of pairs) {
    if (joins.has(key) || taken.has(to)) continue;
    taken.add(to);
    joins.set(key, { key, to: own.point(own.nodes.get(to)![0]!), own: holds(to), out });
  }

  // ---- the others: at a Swiss node or line close by (a side road, a second lane)
  const nodesAt = new Map<number, { s: number; p: [number, number, number] }[]>();
  for (const key of ends) {
    if (joins.has(key)) continue;
    const list = net.nodes.get(key)!;
    const p = net.point(list[0]!);
    const width = Math.max(...list.map((e) => open[e.road]!.width));
    const structure = list.some((e) => open[e.road]!.own);
    /** Whether all of them run against the traffic of a carriageway, in its line. */
    const against = (x: Beside): boolean =>
      list.every((e) => {
        const d = net.leaving(e);
        return open[e.road]!.oneWay && angle(e.atStart ? d : [-d[0], -d[1]], x.dir) > Math.PI - TURN;
      });
    /** Whether one of them is a lane that runs beside a carriageway, with its traffic. */
    const merges = (x: Beside): boolean =>
      swiss[x.road]!.oneWay &&
      list.some((e) => {
        const d = net.leaving(e);
        return open[e.road]!.oneWay && angle(e.atStart ? d : [-d[0], -d[1]], x.dir) <= BESIDE_TURN;
      });
    // a road never ends on a path, nor one bridge on the road under it
    const near = beside.near([p[0], p[1]], MERGE).filter((x) => {
      const o = swiss[x.road]!;
      if (x.distance > SIDE && !merges(x)) return false;
      if (o.oneWay && against(x)) return false;
      return (o.width >= width || alike(o.width, width)) && (!(structure || o.own || x.distance > SIDE) || Math.abs(x.h - p[2]) <= SIDE_HEIGHT);
    });
    if (!near.length) {
      stats.loose++;
      continue;
    }
    const x = near.reduce((a, b) => (b.distance < a.distance ? b : a));
    const line = own.lines[x.road]!;
    const atStart = x.s < x.length / 2;
    if (Math.min(x.s, x.length - x.s) < 1.5) {
      const end = { road: x.road, atStart };
      joins.set(key, { key, to: own.point(end), own: holds(own.key(end)) });
      continue;
    }
    const at = nodesAt.get(x.road) ?? [];
    let node = at.find((o) => Math.abs(o.s - x.s) < (x.distance > SIDE ? MERGE_NODE : 1.5));
    if (!node) at.push((node = { s: x.s, p: pointAt(line, x.s) }));
    nodesAt.set(x.road, at);
    joins.set(key, { key, to: node.p, own: swiss[x.road]!.own });
  }
  for (const key of [...ends]) {
    const list = net.nodes.get(key);
    if (joins.has(key) || list?.length !== 1) continue;
    const far = net.key(net.far(list[0]!));
    if (!ends.has(far) || joins.has(far) || net.nodes.get(far)!.length !== 1 || lengthOf(net.lines[list[0]!.road]!) > SCRAP) continue;
    net.drop(list[0]!.road);
    stats.doubles++;
    stats.loose -= 2;
  }
  const split = new Map<number, number[][]>();
  for (const [road, at] of nodesAt) {
    const parts: number[][] = [];
    let [rest, done] = [own.lines[road]!, 0];
    for (const { s } of at.sort((a, b) => a.s - b.s)) {
      const [a, b] = cutAt(rest, s - done);
      parts.push(a);
      [rest, done] = [b, s];
    }
    split.set(road, [...parts, rest]);
  }
  stats.joined = joins.size;

  const moved = moveOnto([...joins.values()], net, ends, ground);
  return { open: moved, split, ...stats };
}

/** A node that moves, with the distances from it along the roads. */
interface Move {
  join: Join;
  key: string;
  by: P;
  reach: number;
  near: Map<string, number>;
}

/** A node whose ground roads rise by `rise` m, fading out over `reach` m along them. */
interface Rise {
  key: string;
  rise: number;
  reach: number;
  near: Map<string, number>;
}

/** The sum of what the sources give, each by its weight (all of it where one has the weight 1). */
function blend<T>(list: readonly T[], weight: (x: T) => number, value: (x: T) => number): number {
  let [sum, total] = [0, 0];
  for (const x of list) {
    const w = weight(x);
    sum += w * value(x);
    total += w;
  }
  return sum / Math.max(1, total);
}

/** The distance from a source to the point s m along a line of `length` m between two nodes. */
const distanceOn = (near: ReadonlyMap<string, number>, [a, b]: readonly [string, string], s: number, length: number): number => Math.min((near.get(a) ?? Infinity) + s, (near.get(b) ?? Infinity) + length - s);

/** Each source fades out before the next one. */
function limit(list: readonly { key: string; reach: number; near: ReadonlyMap<string, number> }[]): void {
  for (const s of list) for (const o of list) if (o !== s) s.reach = Math.min(s.reach, s.near.get(o.key) ?? Infinity);
}

const weightAt = (d: number, reach: number): number => fade(d / Math.max(reach, 1e-6));

/** The sources by the roads that have an end in their reach. */
function byRoad<T extends { near: ReadonlyMap<string, number> }>(net: Graph, list: readonly T[]): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const x of list)
    for (const key of x.near.keys())
      for (const { road } of net.nodes.get(key)!) {
        const have = out.get(road);
        if (!have) out.set(road, [x]);
        else if (!have.includes(x)) have.push(x);
      }
  return out;
}

/** The open lines with the nodes of the joins moved onto their targets, and the roads behind them after them. */
function moveOnto(joins: Join[], net: Graph, ends: ReadonlySet<string>, ground: (e: number, n: number) => number): (number[] | undefined)[] {
  const joined = new Set(joins.map((j) => j.key));
  const moves: Move[] = [];
  for (const j of joins) {
    const key = j.out ? alongside(j.key, j.to, j.out, net, joined, ground) : j.key;
    if (key !== j.key) {
      joined.delete(j.key);
      joined.add(key);
    }
    const p = net.point(net.nodes.get(key)![0]!);
    const by: P = [j.to[0] - p[0], j.to[1] - p[1]];
    moves.push({ join: j, key, by, reach: Math.max(MOVE_MIN, MOVE_RATE * Math.hypot(...by)), near: new Map() });
  }
  // near a Swiss bridge or tunnel the build takes the lines' own heights: they follow the ground closely there
  for (const m of moves) m.near = net.distances(m.key, m.join.own ? Math.max(m.reach, STRUCTURE_REACH) : m.reach);
  limit(moves);
  const movesOf = byRoad(net, moves);
  const { rises, decks } = heights(moves, net, movesOf, ends, ground);
  const risesOf = byRoad(net, rises);
  const target = new Map(moves.map((m) => [m.key, m]));

  return net.lines.map((line, road) => {
    if (!line) return undefined;
    const keys = [net.key({ road, atStart: true }), net.key({ road, atStart: false })] as const;
    const [moving, rising] = [movesOf.get(road) ?? [], risesOf.get(road) ?? []];
    const { own } = net.roads[road]!;
    const [deck0, deck1] = [decks.get(keys[0]) ?? 0, decks.get(keys[1]) ?? 0];
    if (!moving.length && !(own ? deck0 || deck1 : rising.length)) return line;
    const length = lengthOf(line);
    const out: number[] = [];
    /** Puts the point s m along the line where it goes; `over`: its height over the ground. */
    const put = (e: number, n: number, h: number, over: number, s: number): void => {
      const weight = (m: Move): number => weightAt(distanceOn(m.near, keys, s, length), m.reach);
      const to: P = [e + blend(moving, weight, (m) => m.by[0]), n + blend(moving, weight, (m) => m.by[1])];
      out.push(...to, own ? h + deck0 + (deck1 - deck0) * (s / length) : ground(...to) + over + blend(rising, (r) => weightAt(distanceOn(r.near, keys, s, length), r.reach), (r) => r.rise));
    };
    let s = 0;
    for (let i = 0; i < line.length; i += 3) {
      const [e0, n0, h0] = line.slice(i, i + 3) as [number, number, number];
      // what the import put a line over or under its ground (near a bridge) stays
      const over0 = h0 - ground(e0, n0);
      if (i + 3 >= line.length) {
        put(e0, n0, h0, over0, length);
        break;
      }
      const [e1, n1, h1] = line.slice(i + 3, i + 6) as [number, number, number];
      const l = Math.hypot(e1 - e0, n1 - n0);
      const over1 = h1 - ground(e1, n1);
      const count = Math.max(1, Math.ceil(l / STEP));
      for (let k = 0; k < count; k++) {
        const t = k / count;
        put(e0 + (e1 - e0) * t, n0 + (n1 - n0) * t, h0 + (h1 - h0) * t, over0 + (over1 - over0) * t, s + l * t);
      }
      s += l;
    }
    // on the very point of the Swiss end
    for (const [k, atStart] of [[keys[0], true], [keys[1], false]] as const) {
      const to = target.get(k)?.join.to;
      if (!to) continue;
      out.splice(atStart ? 0 : -3, 3, ...to);
    }
    return lengthOf(out) >= SLIVER ? out : undefined;
  });
}

/**
 * Makes the road from node `key` start beside `to`, where the Swiss one ends:
 * cuts off what overlaps it, as far as no other road ends there, or carries it
 * on straight over a gap. Returns the node where it starts then.
 */
function alongside(key: string, to: readonly [number, number, number], out: P, net: Graph, joined: ReadonlySet<string>, ground: (e: number, n: number) => number): string {
  for (;;) {
    const list = net.nodes.get(key)!;
    const p = net.point(list[0]!);
    const over = dot([to[0] - p[0], to[1] - p[1]], out);
    if (Math.abs(over) < 1 || list.length !== 1) return key;
    const e = list[0]!;
    const line = net.from(e);
    const length = lengthOf(line);
    let rest: number[];
    if (over < 0) {
      const q: P = [p[0] + out[0] * over, p[1] + out[1] * over];
      // a deck goes on at its own grade, so it stays straight
      const h = net.roads[e.road]!.own ? p[2] + ((line.at(-1)! - p[2]) / length) * over : p[2] + ground(...q) - ground(p[0], p[1]);
      rest = [...q, h, ...line];
    } else if (over < length - 1) rest = cutAt(line, over)[1];
    else {
      const far = net.key(net.far(e));
      if (joined.has(far) || net.nodes.get(far)!.length !== 2) return key;
      net.drop(e.road);
      key = far;
      continue;
    }
    const next = keyOf(rest[0]!, rest[1]!);
    // another road ends there: it must not become one with this one
    if (net.nodes.has(next)) return key;
    net.change(e.road, e.atStart ? rest : reversed(rest));
    return next;
  }
}

/** Where the ground roads rise, and how much each end of the bridges and tunnels does. */
function heights(moves: readonly Move[], net: Graph, movesOf: ReadonlyMap<number, Move[]>, atBorder: ReadonlySet<string>, ground: (e: number, n: number) => number): { rises: Rise[]; decks: Map<string, number> } {
  const onGround = (r: JoinRoad): boolean => !r.own;
  const endsAt = (key: string): End[] => net.nodes.get(key)!;
  const lands = (key: string): boolean => endsAt(key).some((e) => !net.roads[e.road]!.own);
  /** Where a deck comes to the ground: at a road there, or where nothing goes on (but not where the border cut it). */
  const shore = (key: string): boolean => lands(key) || (endsAt(key).length === 1 && !atBorder.has(key));
  const heightOf = (key: string): number => net.point(endsAt(key)[0]!)[2];
  /** How much higher the ground is where a node moves to: the ground roads there rise by it already. */
  const climb = (key: string): number => {
    const p = net.point(endsAt(key)[0]!);
    const list = [...new Set(endsAt(key).flatMap((e) => movesOf.get(e.road) ?? []))];
    const weight = (m: Move): number => weightAt(m.near.get(key) ?? Infinity, m.reach);
    return ground(p[0] + blend(list, weight, (m) => m.by[0]), p[1] + blend(list, weight, (m) => m.by[1])) - ground(p[0], p[1]);
  };
  /** The nodes with a height of their own, and how much it rises: the joins, and where a bridge from one lands. */
  const fixed = new Map(moves.map((m) => [m.key, m.join.to[2] - heightOf(m.key)]));
  const landings = new Map<string, number>();
  for (const { key, join } of moves) {
    const rise = fixed.get(key)!;
    for (const [far, d] of net.distances(key, Math.abs(rise) / GRADE + DECK_LOOK, (r) => r.own)) {
      if (fixed.has(far) || !shore(far)) continue;
      // no more than it takes for a deck that is not too steep
      const step = join.to[2] - heightOf(far);
      const over = Math.sign(step) === Math.sign(rise) ? Math.sign(rise) * Math.min(Math.abs(rise), Math.max(0, Math.abs(step) - GRADE * d)) : 0;
      if (Math.abs(over) >= Math.abs(landings.get(far) ?? 0)) landings.set(far, over);
    }
  }
  for (const [key, rise] of landings) fixed.set(key, rise);
  const rises: Rise[] = [];
  for (const [key, own] of fixed) {
    if (!lands(key)) continue;
    const rise = own - climb(key);
    const reach = Math.max(MOVE_MIN, (1.5 * Math.abs(rise)) / GRADE);
    rises.push({ key, rise, reach, near: net.distances(key, reach, onGround) });
  }
  limit(rises);
  const near = new Map<string, Rise[]>();
  for (const r of rises) for (const key of r.near.keys()) near.set(key, [...(near.get(key) ?? []), r]);
  const riseAt = (key: string): number => blend(near.get(key) ?? [], (r) => weightAt(r.near.get(key)!, r.reach), (r) => r.rise) + climb(key);
  return { rises, decks: deckRises(net, (key) => fixed.get(key) ?? (lands(key) ? riseAt(key) : undefined)) };
}

/**
 * How much each end of the bridges and tunnels rises: as `fixed` says at a
 * join and where one lands, and in between evenly by the length, so a deck of
 * several lines stays as straight as it was.
 */
function deckRises(net: Graph, fixed: (key: string) => number | undefined): Map<string, number> {
  const rise = new Map<string, number>();
  const links = new Map<string, { to: string; w: number }[]>();
  net.lines.forEach((l, road) => {
    if (!l || !net.roads[road]!.own) return;
    const [a, b] = [net.key({ road, atStart: true }), net.key({ road, atStart: false })];
    for (const [from, to] of [[a, b], [b, a]] as const) links.set(from, [...(links.get(from) ?? []), { to, w: 1 / Math.max(lengthOf(l), SLIVER) }]);
  });
  for (const key of links.keys()) {
    const v = fixed(key);
    if (v !== undefined) rise.set(key, v);
  }
  // the free nodes that something moves
  const free = [...rise].filter(([, v]) => v).map(([k]) => k);
  const reached = new Set(free);
  for (const k of free) for (const { to } of links.get(k)!) if (!rise.has(to) && !reached.has(to)) free.push(to), reached.add(to);
  const list = free.filter((k) => !rise.has(k));
  const at = new Map(list.map((k, i) => [k, i]));
  const sum = (k: string, value: (l: { to: string; w: number }) => number): number => links.get(k)!.reduce((s, l) => s + value(l), 0);
  // at each of them Σ w · (its rise − the neighbour's) = 0: solved by conjugate gradients
  const weight = list.map((k) => sum(k, (l) => l.w));
  const x = list.map(() => 0);
  const rest = list.map((k) => sum(k, (l) => l.w * (rise.get(l.to) ?? 0)));
  const scaled = (): number[] => rest.map((v, i) => v / weight[i]!);
  const product = (a: readonly number[], b: readonly number[]): number => a.reduce((s, v, i) => s + v * b[i]!, 0);
  let way = scaled();
  let size = product(rest, way);
  for (let pass = 0; pass < 4 * list.length && size > 1e-12; pass++) {
    const q = list.map((k, i) => weight[i]! * way[i]! - sum(k, (l) => l.w * (at.has(l.to) ? way[at.get(l.to)!]! : 0)));
    const step = size / product(way, q);
    for (let i = 0; i < x.length; i++) {
      x[i]! += step * way[i]!;
      rest[i]! -= step * q[i]!;
    }
    const z = scaled();
    const next = product(rest, z);
    way = z.map((v, i) => v + (next / size) * way[i]!);
    size = next;
  }
  list.forEach((k, i) => rise.set(k, x[i]!));
  return rise;
}

/** What the joins need of a road row, or undefined for a line they leave alone (not drawn, or a connector). */
export function joinRoadOf(values: Record<string, unknown>, line: number[]): JoinRoad | undefined {
  const c = classifyRoad(values as unknown as RoadAttributes, { tunnels: true });
  if (typeof c === 'string' || c.connector) return undefined;
  const nav = classifyNavRoad(values as unknown as NavRoadAttributes);
  return { line, width: c.width, oneWay: !!nav && !!(nav.flags & NAV_FLAG.oneway), own: c.carried || !!c.tunnel, ...(c.tunnel ? { tunnel: true } : {}) };
}
