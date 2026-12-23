/**
 * Moves the rings of roundabouts to the middle of their road.
 *
 * swissTLM3D draws the ring of a roundabout along the edge of its central
 * island, not along the middle of the ring road (measured against the
 * cadastral survey of a canton: the edge of the island lies 0.25 m from the
 * line in the median; where it lies 1 to 3 m further in, the survey counts
 * the paved rim of the island as road). So the line is moved outwards by half
 * the drawn width, and the roads that meet the ring end where they reach it:
 *
 * - **Every node of the ring keeps its lines.** It moves to the place where
 *   its widest road reaches the moved ring, so the topology is the same for
 *   the road network, the map, the route graph and the addresses.
 * - **A line that lies within the ring road** (the two short arms of a
 *   splitter island, for example) is gone, and the lines behind it end on the
 *   ring.
 *   Where these arms do not let all traffic through both ways (only the exit
 *   lies within the ring road, for example), the route graph keeps them as
 *   short edges: else a route could enter the ring through its exit.
 * - **Lines on the island** (a path across it) are longer, up to the ring.
 *
 * road-rows.ts applies this to the rows of the road table for all readers.
 */
import { pointInPolygon } from '../house/geometry.ts';
import { pointsBox, signedArea, type Rect } from '../lib/geometry.ts';
import { footOf } from '../lib/polyline.ts';
import type { Polyline3 } from './geopackage.ts';
import { NAV_FLAG } from './world/nav-format.ts';

type P2 = [number, number];
type P3 = [number, number, number];

/** What the move needs of a line. */
export interface RingLine {
  /** One id per line: a line that is cut into pieces has one for each. */
  id: string;
  points: Polyline3;
  /** The drawn width, m. */
  width: number;
  /** Who may use it and in which direction (`NAV_FLAG`); not given: everybody, both ways. */
  flags?: number;
}

/** A new end of a line: what lies `cut` metres from its old end is gone, and the line starts at `at`. */
export interface NewEnd {
  cut: number;
  at: P3;
  /** The same for the route graph, where it differs. */
  graph?: { cut: number; at: P3 };
}

/** What happens to a line at a moved ring: a new course (a piece of the ring), new ends, or nothing left of it. */
export interface LineChange {
  points?: Polyline3;
  /** The width of the whole ring, for a piece of it. */
  width?: number;
  ends?: [NewEnd | undefined, NewEnd | undefined];
  gone?: true;
  /** What the route graph keeps of a line that is gone. */
  link?: Polyline3;
}

/** Two nodes of a ring stay at least this far apart, m, or as near as they were. */
const NODE_GAP = 2;
/** The least length of a line that is left between two rings, m. */
const LEAST = 0.5;
const NODE_GRID = 0.05;
/** So far outside the ring lies a junction that only the route graph keeps, m, and each further one of the same node. */
const GRAPH_GAP = 0.5;
/** A corner of the ring closer than this to a node is the node, m: no hook of a few centimetres. */
const CORNER = 0.4;

export const nodeKey = (e: number, n: number): string => `${Math.round(e / NODE_GRID)},${Math.round(n / NODE_GRID)}`;
export const endKeys = (p: Polyline3): [string, string] => [nodeKey(p[0]!, p[1]!), nodeKey(p[p.length - 3]!, p[p.length - 2]!)];
const reversed = (p: Polyline3): Polyline3 => Array.from({ length: p.length }, (_, i) => p[p.length - 3 - 3 * Math.floor(i / 3) + (i % 3)]!);
const pointsOf = (p: Polyline3): P3[] => {
  const out: P3[] = [];
  for (let i = 0; i + 2 < p.length; i += 3) {
    const q: P3 = [p[i]!, p[i + 1]!, p[i + 2]!];
    const last = out[out.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-3) out.push(q);
  }
  return out;
};
const lengthOf = (p: readonly P3[]): number => p.reduce((s, q, i) => (i ? s + far(q, p[i - 1]!) : 0), 0);
const between = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

/** A piece of a ring; `flip`: its line runs clockwise. */
export interface Piece {
  line: RingLine;
  flip: boolean;
}

/** The closed rings among the lines of roundabouts, each counter-clockwise. A line that closes no ring is in none. */
export function closedRings(lines: readonly RingLine[]): Piece[][] {
  const at = new Map<string, RingLine[]>();
  const sorted = [...lines].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const l of sorted) for (const k of new Set(endKeys(l.points))) (at.get(k) ?? at.set(k, []).get(k)!).push(l);
  const used = new Set<RingLine>();
  const out: Piece[][] = [];
  for (const first of sorted) {
    if (used.has(first)) continue;
    const ring: Piece[] = [{ line: first, flip: false }];
    const [start, end] = endKeys(first.points);
    let now = end;
    while (now !== start) {
      const free = (at.get(now) ?? []).filter((l) => !used.has(l) && !ring.some((p) => p.line === l));
      // (the traffic goes one way round: a line that starts here goes on)
      const line = free.find((l) => endKeys(l.points)[0] === now) ?? free[0];
      if (!line) break;
      const [a, b] = endKeys(line.points);
      ring.push({ line, flip: a !== now });
      now = a === now ? b : a;
    }
    if (now !== start) continue;
    for (const p of ring) used.add(p.line);
    const area = signedArea(ring.flatMap(({ line, flip }) => pointsOf(flip ? reversed(line.points) : line.points).map(([e, n]): P2 => [e, n])));
    out.push(area < 0 ? ring.reverse().map((p) => ({ ...p, flip: !p.flip })) : ring);
  }
  return out;
}

/** A closed line (without its first point again), by the distance along it. */
class Loop {
  readonly points: P3[];
  readonly from: number[] = [];
  readonly length: number;

  constructor(points: P3[]) {
    this.points = points;
    let l = 0;
    for (const [i, p] of points.entries()) {
      this.from.push(l);
      l += far(p, points[(i + 1) % points.length]!);
    }
    this.length = l;
  }

  at(s: number): P3 {
    const x = ((s % this.length) + this.length) % this.length;
    const i = this.from.findLastIndex((f) => f <= x);
    const [a, b] = [this.points[i]!, this.points[(i + 1) % this.points.length]!];
    return between(a, b, (x - this.from[i]!) / (far(a, b) || 1));
  }

  /** The line from `a` on, `length` metres, with its ends as given. */
  part(a: number, length: number, first: P3, last: P3): Polyline3 {
    const start = ((a % this.length) + this.length) % this.length;
    const inside = [0, this.length].flatMap((turn) => this.from.map((f, i) => ({ s: f + turn, p: this.points[i]! }))).filter(({ s }) => s > start + CORNER && s < start + length - CORNER);
    return [...first, ...inside.flatMap(({ p }) => p), ...last];
  }

  /** Where a segment first crosses the loop. */
  crossing(a: P3, b: P3): { t: number; s: number } | undefined {
    let best: { t: number; s: number } | undefined;
    const [de, dn] = [b[0] - a[0], b[1] - a[1]];
    for (const [i, p] of this.points.entries()) {
      const q = this.points[(i + 1) % this.points.length]!;
      const [fe, fn] = [q[0] - p[0], q[1] - p[1]];
      const d = de * fn - dn * fe;
      if (d === 0) continue;
      const t = ((p[0] - a[0]) * fn - (p[1] - a[1]) * fe) / d;
      const u = ((p[0] - a[0]) * dn - (p[1] - a[1]) * de) / d;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && (!best || t < best.t)) best = { t, s: this.from[i]! + u * far(p, q) };
    }
    return best;
  }
}

/** A counter-clockwise loop moved outwards, with mitred corners. */
function outwards(points: readonly P3[], by: number): P3[] {
  const n = points.length;
  const normal = (a: P3, b: P3): P2 => {
    const l = far(a, b);
    return [(b[1] - a[1]) / l, (a[0] - b[0]) / l];
  };
  return points.map((p, i): P3 => {
    const [a, b] = [normal(points[(i + n - 1) % n]!, p), normal(p, points[(i + 1) % n]!)];
    const [me, mn] = [a[0] + b[0], a[1] + b[1]];
    const l = Math.hypot(me, mn) || 1;
    const k = by / Math.max((me * b[0] + mn * b[1]) / l, 0.7);
    return [p[0] + (me / l) * k, p[1] + (mn / l) * k, p[2]];
  });
}

/** One width for the whole ring: that of its longest part. */
export function ringWidth(ring: readonly Piece[]): number {
  const lengths = new Map<number, number>();
  for (const { line } of ring) lengths.set(line.width, (lengths.get(line.width) ?? 0) + lengthOf(pointsOf(line.points)));
  return [...lengths].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0];
}

/** An end of a line that starts at a node of the ring, or at one that is within the ring road. */
interface Arm {
  line: RingLine;
  end: 0 | 1;
  /** How far along the line it reaches the moved ring, and where on the ring; none for a line on the island. */
  exit?: { cut: number; s: number };
}

/** How far around a ring the lines are needed that it can change, m. */
export const ringBox = (ring: readonly Piece[]): Rect => {
  const reach = Math.max(...ring.map((p) => p.line.width)) + 2;
  const boxes = ring.map((p) => pointsBox(p.line.points));
  return { minE: Math.min(...boxes.map((b) => b.minE)) - reach, minN: Math.min(...boxes.map((b) => b.minN)) - reach, maxE: Math.max(...boxes.map((b) => b.maxE)) + reach, maxN: Math.max(...boxes.map((b) => b.maxN)) + reach };
};

/**
 * What moves with a ring (from `closedRings`): the changes of its own lines
 * and of `others`, the lines around it, by their id. `others` may hold lines
 * of other rings: `isRing` says which, so that a short road between two rings
 * stays.
 */
export function moveRing(ring: readonly Piece[], others: readonly RingLine[], isRing: (id: string) => boolean): Map<string, LineChange> {
  const out = new Map<string, LineChange>();
  const courses = ring.map(({ line, flip }) => pointsOf(flip ? reversed(line.points) : line.points));
  // the vertices, and which of them is the first of each piece
  const vertices: P3[] = [];
  const firsts: number[] = [];
  for (const c of courses) {
    firsts.push(vertices.length);
    vertices.push(...c.slice(0, -1));
  }
  if (vertices.length < 3) return out;
  const width = ringWidth(ring);
  const island = vertices.map(([e, n]): P2 => [e, n]);
  const moved = outwards(vertices, width / 2);
  // (where the ring bends inwards, the moved corners cross over: those too close to the island go)
  const closed = [...island, island[0]!];
  const kept = moved.filter((p) => footOf(closed, [p[0], p[1]]).d > width / 2 - 0.1);
  if (kept.length < 3) return out;
  const loop = new Loop(kept);
  const road = [...loop.points, loop.points[0]!].map(([e, n]): P2 => [e, n]);
  const at0 = (i: number): number => footOf(road, [moved[i]![0], moved[i]![1]]).s;
  const s0 = at0(0) % loop.length;
  const nodes = firsts.map((i) => ({ key: nodeKey(vertices[i]![0], vertices[i]![1]), s: s0 + ((at0(i) - s0 + loop.length) % loop.length) }));
  if (nodes.some((x, i) => i > 0 && x.s < nodes[i - 1]!.s)) return out;

  /** Whether all of a line lies within the ring road: from the island (whose edge it may touch) to its outer edge. */
  const withinRoad = (pts: readonly P3[]): boolean =>
    pts.every((p, i) => {
      const n = i ? Math.ceil(far(pts[i - 1]!, p)) : 1;
      return Array.from({ length: n }, (_, k) => (i ? between(pts[i - 1]!, p, (k + 1) / n) : p)).every(([e, m]) => footOf(road, [e, m]).d <= width / 2 || (pointInPolygon([e, m], road) && !(pointInPolygon([e, m], island) && footOf(closed, [e, m]).d > CORNER)));
    });

  // ---- the lines that end at the ring, and those behind the ones that are within the ring road
  const own = new Set(ring.map((p) => p.line.id));
  const atNode = new Map<string, { line: RingLine; end: 0 | 1 }[]>();
  /** The nodes of rings beside this one. */
  const foreign = new Set<string>();
  for (const line of others) {
    if (own.has(line.id) || line.points.length < 6) continue;
    const keys = endKeys(line.points);
    if (isRing(line.id)) for (const k of keys) foreign.add(k);
    else for (const end of [0, 1] as const) (atNode.get(keys[end]) ?? atNode.set(keys[end], []).get(keys[end])!).push({ line, end });
  }
  /** The first node of the ring that each node within the ring road hangs on, and the arms of each node of the ring. */
  const group = new Map<string, number>();
  for (const [i, { key }] of nodes.entries()) if (!group.has(key)) group.set(key, i);
  const arms = new Map<string, Arm[]>();
  /** Those of them on the outer half of the ring road. */
  const outerNodes = new Set<string>();
  const gone = new Set<string>();
  const absorbed: RingLine[] = [];
  for (const key of group.keys()) {
    // (the keys that are added below come here too)
    const found: Arm[] = [];
    arms.set(key, found);
    for (const { line, end } of atNode.get(key) ?? []) {
      if (gone.has(line.id)) continue;
      const pts = pointsOf(end ? reversed(line.points) : line.points);
      if (pts.length < 2) continue;
      const first = between(pts[0]!, pts[1]!, Math.min(1, 0.5 / far(pts[0]!, pts[1]!)));
      if (pointInPolygon([first[0], first[1]], island)) {
        found.push({ line, end });
        continue;
      }
      let cut = 0;
      let exit: Arm['exit'];
      for (let i = 0; i + 1 < pts.length && !exit; i++) {
        const x = loop.crossing(pts[i]!, pts[i + 1]!);
        const l = far(pts[i]!, pts[i + 1]!);
        if (x) exit = { cut: cut + x.t * l, s: x.s };
        cut += l;
      }
      const other = endKeys(line.points)[end ? 0 : 1];
      if (!foreign.has(other) && withinRoad(pts)) {
        // what meets at its other end meets the ring
        if (exit) found.push({ line, end, exit });
        gone.add(line.id);
        absorbed.push(line);
        if (!group.has(other)) {
          group.set(other, group.get(key)!);
          const last = pts[pts.length - 1]!;
          if (!pointInPolygon([last[0], last[1]], road)) outerNodes.add(other);
        }
        continue;
      }
      // behind a node on the outer half of the ring road, a line is outside the moved ring from its start
      if (!exit && outerNodes.has(key)) exit = { cut: Math.min(NODE_GAP, cut / 2), s: footOf(road, [pts[0]![0], pts[0]![1]]).s };
      // a short road to the ring beside this one
      if (!exit && foreign.has(other)) exit = { cut: 0, s: nodes[group.get(key)!]!.s };
      found.push({ line, end, ...(exit ? { exit } : {}) });
    }
  }

  // ---- where each node of the ring goes: to its widest road, or stays beside its old place
  const near = (s: number, to: number): number => s + Math.round((to - s) / loop.length) * loop.length;
  const target = nodes.map((node, i) => {
    const all = [...arms].flatMap(([key, a]) => (group.get(key) === i ? a : [])).flatMap((a) => (a.exit && a.exit.cut > 0 ? [{ width: a.line.width, s: near(a.exit.s, node.s) }] : []));
    const widest = Math.max(...all.map((a) => a.width));
    const wide = all.filter((a) => a.width === widest);
    return wide.length ? wide.reduce((s, a) => s + a.s, 0) / wide.length : node.s;
  });
  const places = nodes.map((node, i) => near(target[i]!, node.s));
  // in their old order, with room between them
  const spanOf = (i: number, p: readonly number[]): number => (i + 1 < p.length ? p[i + 1]! : p[0]! + loop.length) - p[i]!;
  const old = nodes.map((x) => x.s);
  const wanted = nodes.map((_, i) => Math.min(NODE_GAP, spanOf(i, old)));
  const ordered = (): boolean => nodes.every((_, i) => spanOf(i, places) >= wanted[i]! - 0.01);
  for (let round = 0; nodes.length > 1 && round < 50 && !ordered(); round++)
    for (let i = 0; i < nodes.length; i++) {
      const lack = wanted[i]! - spanOf(i, places);
      if (lack <= 0) continue;
      places[i]! -= lack / 2;
      places[(i + 1) % nodes.length]! += lack / 2;
    }
  if (!ordered()) for (const [i, x] of nodes.entries()) places[i] = x.s;

  // ---- the pieces of the ring, and the ends of the roads
  const at = places.map((s) => loop.at(s));
  for (const [i, { line, flip }] of ring.entries()) {
    const span = nodes.length > 1 ? spanOf(i, places) : loop.length;
    const points = loop.part(places[i]!, span, at[i]!, at[(i + 1) % nodes.length]!);
    out.set(line.id, { points: flip ? reversed(points) : points, width });
  }
  const graphAt = new Map<string, P3>();
  for (const i of closedTo(new Set(nodes.map((x) => x.key)), absorbed, (key) => (atNode.get(key) ?? []).filter((x) => !gone.has(x.line.id))).flatMap((key) => group.get(key)!)) {
    // (all junctions that hang on this node, each a little further out)
    const [a, b] = [loop.at(places[i]! - 0.5), loop.at(places[i]! + 0.5)];
    const l = far(a, b) || 1;
    [...group].filter(([key, node]) => node === i && !nodes.some((x) => x.key === key)).forEach(([key], k) => {
      const d = (GRAPH_GAP * (k + 1)) / l;
      graphAt.set(key, [at[i]![0] + (b[1] - a[1]) * d, at[i]![1] - (b[0] - a[0]) * d, at[i]![2]]);
    });
  }
  for (const line of absorbed) {
    const keys = endKeys(line.points);
    const [a, b] = keys.map((k) => graphAt.get(k) ?? at[group.get(k)!]!) as [P3, P3];
    out.set(line.id, { gone: true, ...(keys.some((k) => graphAt.has(k)) ? { link: [...a, ...b] } : {}) });
  }
  for (const [key, list] of arms)
    for (const { line, end, exit } of list) {
      if (gone.has(line.id)) continue;
      const place = at[group.get(key)!]!;
      let cut = exit?.cut ?? 0;
      const left = lengthOf(pointsOf(line.points)) - cut;
      if (exit && cut > 0) {
        // where the road does not reach the ring at its node, it turns there over a longer way
        const aside = far(place, loop.at(exit.s));
        if (aside > NODE_GRID) cut += Math.min(2 * aside + 1, left / 2);
      }
      const change = out.get(line.id) ?? {};
      const ends = change.ends ?? [undefined, undefined];
      const apart = graphAt.get(key);
      ends[end] = { cut, at: place, ...(apart ? { graph: { cut: Math.max(cut, Math.min((exit?.cut ?? 0) + left / 2, cut + 2 * far(apart, place))), at: apart } } : {}) };
      out.set(line.id, { ends });
    }
  return out;
}

/**
 * The junctions within the ring road that a route must not take for the ring
 * itself: the arms that tie them to it (`absorbed`) do not let the traffic of
 * the lines behind them (`behind`) through in all its directions.
 */
function closedTo(ring: ReadonlySet<string>, absorbed: readonly RingLine[], behind: (key: string) => readonly { line: RingLine; end: 0 | 1 }[]): string[] {
  const closed = new Set<string>();
  const usable = (line: RingLine, mode: number, forward: boolean): boolean =>
    line.flags === undefined || ((line.flags & mode) !== 0 && (forward || mode !== NAV_FLAG.car || (line.flags & NAV_FLAG.oneway) === 0));
  const inner = new Set(absorbed.flatMap((l) => endKeys(l.points)).filter((k) => !ring.has(k)));
  for (const mode of [NAV_FLAG.car, NAV_FLAG.foot])
    for (const outwards of [true, false]) {
      // where the traffic gets to from the ring, or comes from to the ring
      const reached = new Set(ring);
      for (let size = -1; size !== reached.size; ) {
        size = reached.size;
        for (const line of absorbed) {
          const [a, b] = endKeys(line.points);
          if (usable(line, mode, outwards) && reached.has(a)) reached.add(b);
          if (usable(line, mode, !outwards) && reached.has(b)) reached.add(a);
        }
      }
      for (const key of inner) if (!reached.has(key) && behind(key).some(({ line, end }) => usable(line, mode, (end === 0) === outwards))) closed.add(key);
    }
  return [...closed];
}

/** The changes of one line at the rings of both its ends. */
export function joinChanges(a: LineChange | undefined, b: LineChange): LineChange {
  if (!a) return b;
  if (a.gone || b.gone) {
    const link = a.link ?? b.link;
    return { gone: true, ...(link ? { link } : {}) };
  }
  if (a.points || b.points) return a.points ? a : b;
  return { ends: [a.ends?.[0] ?? b.ends?.[0], a.ends?.[1] ?? b.ends?.[1]] };
}

/** The course of a line after its change, undefined where nothing of it is left. `graph`: for the route graph, which keeps every connection. */
export function changedLine(points: Polyline3, { points: course, ends: moved, gone, link }: LineChange, graph = false): Polyline3 | undefined {
  if (gone) return graph ? link : undefined;
  const ends = graph && moved ? moved.map((e) => e && (e.graph ?? e)) : moved;
  if (course || !ends) return course ?? points;
  const pts = pointsOf(points);
  const from = pts.map(() => 0);
  for (let i = 1; i < pts.length; i++) from[i] = from[i - 1]! + far(pts[i]!, pts[i - 1]!);
  const length = from[from.length - 1]!;
  const [start, end] = [ends[0]?.cut ?? 0, length - (ends[1]?.cut ?? 0)];
  const [a, b] = [ends[0]?.at ?? pts[0]!, ends[1]?.at ?? pts[pts.length - 1]!];
  if (end - start < LEAST) return (graph ? nodeKey(a[0], a[1]) === nodeKey(b[0], b[1]) : far(a, b) < LEAST) ? undefined : [...a, ...b];
  const at = (s: number): P3 => {
    const i = Math.max(1, from.findIndex((f) => f >= s));
    return between(pts[i - 1]!, pts[i]!, (s - from[i - 1]!) / (from[i]! - from[i - 1]!));
  };
  const middle = [...(start > 0 ? [at(start)] : []), ...pts.filter((_, i) => from[i]! > start + 0.05 && from[i]! < end - 0.05), ...(end < length ? [at(end)] : [])];
  // (a line on the island goes on from its old end)
  if (ends[0] && start === 0) middle.unshift(pts[0]!);
  if (ends[1] && end === length) middle.push(pts[pts.length - 1]!);
  const line = [a, ...middle.filter((p) => far(p, a) > NODE_GRID && far(p, b) > NODE_GRID), b];
  return line.flat();
}
