/**
 * Where the road of the route graph is drawn (pure, no DOM). The graph keeps the lines of the data, and swissTLM3D draws
 * a carriageway of a motorway, a divided street or a ramp on its left edge; the build draws the road beside that line
 * (tools/map/road-shift.ts, tools/map/street-shift.ts). A road of OpenStreetMap, and a divided street in a package built
 * before those were moved, is drawn on its line. So the drawn lines say where the road is, and only where none is
 * loaded the class of the road does.
 */
import { CLASS_OF, NAV_CLASSES, NAV_FLAG, type NavClass } from '../../tools/map/world/nav-format.ts';
import type { RoadCentreline, RoadLinesFile } from '../../tools/map/types.ts';
import type { RoadNetwork, Segment } from './roadnet.ts';
import { pointAlong, type NavGraph, type Route, type Snap } from './route.ts';

/** The graph lines are simplified by up to 1 m, both are rounded, m. */
const SIDE = 1.5;
/** The ground under a road line and the height of its graph line differ by less than this; more is a road over or under it, m. */
const HEIGHT = 6;
/** The graph line of a motorway's or an expressway's carriageway runs this far inside its left edge (tools/map/road-shift.ts), m. */
const INNER_EDGE = 0.5;
/** Drawn lines within this distance of a graph line are looked at, m: more than half the widest carriageway. */
const REACH = 12;
/** The usual widths of the roads that have a carriageway for each direction (`ROAD_WIDTHS` in tools/map/roads.ts), m. */
export const CARRIAGEWAY_WIDTHS: Readonly<Partial<Record<NavClass, number>>> = { motorway: 11, expressway: 9, ramp: 6, road10: 11, road8: 9, road6: 7, road4: 5, road3: 3.4 };

/** A road that meets a carriageway is drawn to its middle: so much shorter than its graph line, m. */
const SHORT = 6;
/** A thing on a road stands at most this far from the line of its graph, m. */
const UNDER = 8;

/** A way in plan, x east and z south, m. */
export type Way = [x: number, z: number];

/** A point of a graph line with what is needed to find the drawn road there. */
export interface GraphSpot {
  x: number;
  z: number;
  y: number;
  /** The direction of the line (unit). */
  ux: number;
  uz: number;
  cls: NavClass;
  oneway: boolean;
  /** How far inside its left edge the line of a separated carriageway runs; undefined for other roads, which are drawn on their line. */
  inside: number | undefined;
}

/** A piece of a drawn road line. */
export type Piece = Pick<Segment, 'ax' | 'ay' | 'az' | 'bx' | 'by' | 'bz' | 'half' | 'kind'>;

/** The spot of the graph at `along` on `edge`; not at the ends of the edge, where the next road is as near, but with `exact` there too (in the direction of the edge a little before its end). */
export function spotAt(g: NavGraph, { edge, along: wanted }: Pick<Snap, 'edge' | 'along'>, exact = false): GraphSpot | undefined {
  const length = g.planLength[edge]!;
  const inset = Math.min(2, length / 2);
  const along = Math.max(inset, Math.min(length - inset, wanted));
  const [x, z, y] = g.pointAt(edge, exact ? wanted : along);
  const [a, b] = [g.pointAt(edge, Math.max(0, along - 1)), g.pointAt(edge, Math.min(length, along + 1))];
  const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!run) return undefined;
  const cls = NAV_CLASSES[g.cls[edge]!]!;
  const flags = g.flags[edge]!;
  const oneway = !!(flags & NAV_FLAG.oneway);
  const inside = !oneway || flags & NAV_FLAG.roundabout ? undefined : cls === 'motorway' || cls === 'expressway' ? INNER_EDGE : 0;
  return { x, z, y, ux: (b[0] - a[0]) / run, uz: (b[1] - a[1]) / run, cls, oneway, inside };
}

/** Whether a drawn line of this kind may be a road of this class (the access road of a motorway is a road6 of the graph). */
export const isOfClass = (kind: string | undefined, cls: NavClass): boolean => kind !== undefined && (CLASS_OF[kind] === cls || (cls === 'road6' && kind === 'Zufahrt'));

/** The nearest point of a drawn piece to the spot, as the way to it, and how far it is from where the spot's road may be drawn; undefined when it is another road. `short`: the drawn road may end this far before the spot, m. */
export function besideSpot(s: GraphSpot, p: Piece, short = 0): { way: Way; off: number } | undefined {
  if (!isOfClass(p.kind, s.cls)) return undefined;
  const [dx, dz] = [p.bx - p.ax, p.bz - p.az];
  const len = Math.hypot(dx, dz);
  if (!len) return undefined;
  const cos = (dx * s.ux + dz * s.uz) / len;
  if ((s.oneway ? cos : Math.abs(cos)) < 0.8) return undefined;
  const t = ((s.x - p.ax) * dx + (s.z - p.az) * dz) / (len * len);
  const f = Math.max(0, Math.min(1, t));
  const [ox, oz] = [p.ax + f * dx - s.x, p.az + f * dz - s.z];
  if (Math.abs(p.ay + f * (p.by - p.ay) - s.y) > HEIGHT) return undefined;
  // it is drawn to the right of its graph line, less far where it comes back to it, or not at all in an older package
  const right = oz * s.ux - ox * s.uz;
  const reach = s.inside === undefined ? 0 : Math.max(0, Math.min(right, p.half - s.inside));
  const off = Math.hypot(ox + s.uz * reach, oz - s.ux * reach);
  const past = Math.min(short, Math.abs(t - f) * len);
  return Math.sqrt(Math.max(0, off * off - past * past)) > SIDE ? undefined : { way: [ox, oz], off };
}

/** The way from the graph line to the middle of the road drawn for that point, among the pieces that `each` gives; undefined when none is this road. */
function drawnWay(g: NavGraph, at: Pick<Snap, 'edge' | 'along'>, each: (spot: GraphSpot, fn: (p: Piece) => void) => void): Way | undefined {
  const spot = spotAt(g, at, true);
  if (!spot) return undefined;
  let best: { way: Way; off: number } | undefined;
  each(spot, (p) => {
    const hit = besideSpot(spot, p, spot.inside === undefined ? SHORT : 0);
    if (hit && (!best || hit.off < best.off)) best = hit;
  });
  return best?.way;
}

/** The pieces of a road line of a file. */
export function* piecesOf({ kind, width, points: p }: RoadCentreline): Generator<Piece> {
  for (let i = 3; i < p.length; i += 3) yield { kind, half: width / 2, ax: p[i - 3]!, ay: p[i - 2]!, az: p[i - 1]!, bx: p[i]!, by: p[i + 1]!, bz: p[i + 2]! };
}

/** The way from a point of the graph to the middle of its road, by the lines of files (`WorldStreamer.roadLinesAt`). */
export const wayInFiles = (g: NavGraph, at: Pick<Snap, 'edge' | 'along'>, files: readonly RoadLinesFile[]): Way | undefined =>
  drawnWay(g, at, (_, fn) => {
    for (const { lines } of files) for (const line of lines) for (const p of piecesOf(line)) fn(p);
  });

/** The same by the roads loaded around the player. */
export const wayInNetwork = (g: NavGraph, at: Pick<Snap, 'edge' | 'along'>, roads: RoadNetwork): Way | undefined => drawnWay(g, at, (s, fn) => roads.forEachNear(s.x, s.z, REACH, fn));

/** The way to the middle of a road that is not loaded, by its class. */
export function usualWay(g: NavGraph, at: Pick<Snap, 'edge' | 'along'>): Way {
  const s = spotAt(g, at);
  const right = s?.inside === undefined ? 0 : (CARRIAGEWAY_WIDTHS[s.cls] ?? 0) / 2 - s.inside;
  return right > 0 ? [-s!.uz * right, s!.ux * right] : [0, 0];
}

/** The point of the graph for something that stands on a road by car: on its line, or in the middle of the carriageway beside it, where another road may cross. With a heading not on a one-way road that runs against it. */
export function roadUnder(g: NavGraph, x: number, z: number, yaw?: number): Snap | undefined {
  let best: Snap | undefined;
  let least = Infinity;
  for (const s of g.projections(x, z, UNDER)) {
    if (!g.usable(s.edge, 'car')) continue;
    const spot = spotAt(g, s);
    if (yaw !== undefined && spot?.oneway && spot.ux * -Math.sin(yaw) + spot.uz * -Math.cos(yaw) < 0) continue;
    const way = usualWay(g, s);
    const d = Math.min(s.distance, Math.hypot(s.x + way[0] - x, s.z + way[1] - z));
    if (d < least) [best, least] = [s, d];
  }
  return best ?? g.nearest(x, z, 'car', 300, yaw);
}

/** Distance between the places of a route where its drawn road is looked for, m. */
const STATION = 4;
/** So many places without a drawn road (in a junction, on a connector) are led from the one before to the one after. */
const GAP = 8;
/** A road drawn at least this far beside its line turns off elsewhere than the line does, m. */
const BESIDE = 0.3;

/** A route's line in the middle of the drawn roads. Each place is looked for once, and those not found again when other roads are loaded. */
export class DrawnRoute {
  private readonly g: NavGraph;
  private readonly route: Route;
  private readonly roads: RoadNetwork | undefined;
  /** The distance along the route at the start of each piece. */
  private readonly starts: number[] = [];
  private readonly ways: (Way | undefined)[] = [];
  /** `RoadNetwork.changes` when a place was looked for. */
  private readonly looked: number[] = [];

  constructor(g: NavGraph, route: Route, roads: RoadNetwork | undefined) {
    this.g = g;
    this.route = route;
    this.roads = roads;
    let s = 0;
    for (const p of route.pieces) {
      this.starts.push(s);
      s += Math.abs(p.d1 - p.d0);
    }
  }

  /** Changes when `line` may answer something else. */
  get version(): number {
    return this.roads?.changes ?? 0;
  }

  /** The point of the graph at distance `s` along the route. */
  private at(s: number): Pick<Snap, 'edge' | 'along'> {
    let [lo, hi] = [0, this.starts.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= s) lo = mid;
      else hi = mid - 1;
    }
    const p = this.route.pieces[lo]!;
    const d = Math.min(Math.max(0, s - this.starts[lo]!), Math.abs(p.d1 - p.d0));
    return { edge: p.edge, along: p.d1 >= p.d0 ? p.d0 + d : p.d0 - d };
  }

  private drawn(k: number): Way | undefined {
    if (k < 0 || k > Math.ceil(this.route.length / STATION) || !this.roads) return undefined;
    if (this.ways[k] || this.looked[k] === this.version) return this.ways[k];
    this.looked[k] = this.version;
    return (this.ways[k] = wayInNetwork(this.g, this.at(k * STATION), this.roads));
  }

  /** The way to the middle at station `k`: the drawn one, that of the stations beside it, or the usual one. */
  private wayAt(k: number): Way {
    const own = this.drawn(k);
    if (own) return own;
    let [a, b] = [1, 1];
    while (a <= GAP && !this.drawn(k - a)) a++;
    while (b <= GAP && !this.drawn(k + b)) b++;
    const [before, after] = [this.drawn(k - a), this.drawn(k + b)];
    if (before && after) return mix(before, after, a / (a + b));
    return before ?? after ?? usualWay(this.g, this.at(k * STATION));
  }

  /** The point at distance `s`: [x, z, y], y the height of the graph line. */
  point(s: number): [number, number, number] {
    const [x, z, y] = pointAlong(this.route, s);
    if (!this.route.pieces.length) return [x, z, y];
    const f = Math.max(0, Math.min(this.route.length, s)) / STATION;
    const k = Math.floor(f);
    const way = f === k ? this.wayAt(k) : mix(this.wayAt(k), this.wayAt(k + 1), f - k);
    return [x + way[0], z + way[1], y];
  }

  /** The points from `s0` to `s1`: the stations and, on roads that are drawn on their line, its corners. */
  line(s0: number, s1: number): [number, number, number][] {
    const { cum } = this.route;
    const ss = [s0];
    const beside = (k: number): boolean => Math.hypot(...this.wayAt(k)) >= BESIDE;
    let i = 0;
    while (i < cum.length && cum[i]! <= s0) i++;
    for (let k = Math.floor(s0 / STATION); k * STATION < s1; k++) {
      if (k * STATION > s0) ss.push(k * STATION);
      const next = Math.min(s1, (k + 1) * STATION);
      const first = i;
      while (i < cum.length && cum[i]! < next) i++;
      if (i > first && !beside(k) && !beside(k + 1)) for (let j = first; j < i; j++) ss.push(cum[j]!);
    }
    ss.push(s1);
    // (the last metres of a road that is drawn shorter are one place)
    const out: [number, number, number][] = [];
    for (const p of ss.map((s) => this.point(s))) {
      const last = out.at(-1);
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.1) out.push(p);
    }
    return out;
  }
}

const mix = (a: Way, b: Way, t: number): Way => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
