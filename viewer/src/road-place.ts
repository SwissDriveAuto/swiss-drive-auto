/**
 * A place on a road that is saved and found again (pure, no DOM): a stretch of a road as its line in the map's own
 * coordinates (LV95 east, north and height, m), without the number of its edge in the road graph and without the
 * origin of the world, which both change with the start block and with a rebuild. A place across a road (a crossing) is
 * a short stretch too.
 *
 * `findStretch` looks for the road under the line in the graph of today: it follows, from the start of the line, the
 * edge that runs along it, then the next one. So a road that got a new junction in its middle, or whose line moved a
 * little, is found; a part of the line without a road beside it is not, and stays in the saved stretch.
 */
import { NAV_CLASSES, NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import type { NavGraph } from './route.ts';

/** The world's origin: x = east − e0, z = n0 − north. */
export interface Origin {
  e0: number;
  n0: number;
}

/** A saved stretch of one road. */
export interface Stretch {
  /** Its line: at least two [east, north, height] points, m. */
  line: [number, number, number][];
  /** The road's class when it was saved (`NAV_CLASSES`), to tell it from another road beside it. */
  cls: string;
  /** Its `NAV_FLAG` bits when it was saved. */
  flags: number;
}

/** A piece of an edge that a part of a stretch lies on: `lo`–`hi` along the edge, `from`–`to` along the stretch's line, m in plan. */
export interface Found {
  edge: number;
  lo: number;
  hi: number;
  from: number;
  to: number;
  /** The line runs in the direction of the edge. */
  forward: boolean;
}

/** A road line may have moved this far to the side since it was saved, m (graph lines are simplified by up to 1 m). */
export const SIDE_TOLERANCE = 3;
/** … and this far up or down: more is a road over or under it. */
const HEIGHT_TOLERANCE = 4;
/** Distance between the points of the line that are compared with a road, m. */
const STEP = 4;
/** Pieces shorter than this are left out, m. */
const SLIVER = 0.05;

type Point = readonly [x: number, z: number, y: number];

/** A line with the distance of each point along it. */
class Track {
  readonly points: readonly Point[];
  readonly at: number[] = [0];
  constructor(points: readonly Point[]) {
    this.points = points;
    for (let i = 1; i < points.length; i++) this.at.push(this.at[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  }
  get length(): number {
    return this.at.at(-1)!;
  }
  point(s: number): Point {
    let i = 1;
    while (i < this.points.length - 1 && this.at[i]! < s) i++;
    const [a, b] = [this.points[i - 1]!, this.points[i]!];
    const len = this.at[i]! - this.at[i - 1]!;
    const t = len > 0 ? Math.max(0, Math.min(1, (s - this.at[i - 1]!) / len)) : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  /** The point nearest to (x, z) between `lo` and `hi` along the line. */
  nearest(x: number, z: number, lo: number, hi: number): { along: number; distance: number } {
    let best = { along: lo, distance: Infinity };
    for (let i = 1; i < this.points.length; i++) {
      const [s0, s1] = [this.at[i - 1]!, this.at[i]!];
      if (s1 < lo || s0 > hi || s1 === s0) continue;
      const [a, b] = [this.points[i - 1]!, this.points[i]!];
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const t = ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz);
      const along = Math.max(lo, s0, Math.min(hi, s1, s0 + t * (s1 - s0)));
      const u = (along - s0) / (s1 - s0);
      const distance = Math.hypot(x - a[0] - dx * u, z - a[1] - dz * u);
      if (distance < best.distance) best = { along, distance };
    }
    return best;
  }
}

/** A distance along an edge to the millimetre, so that pieces that met still meet; its ends exactly. */
const tidy = (d: number, length: number): number => (d < 0.02 ? 0 : d > length - 0.02 ? length : Math.round(d * 1000) / 1000);

/** To the centimetre (`+ 0`: no −0, which JSON does not keep). */
const cm = (v: number): number => Math.round(v * 100) / 100 + 0;

const trackOf = (s: Pick<Stretch, 'line'>, o: Origin): Track => new Track(s.line.map(([e, n, h]) => [e - o.e0, o.n0 - n, h]));

/** The stretch of edge `edge` between `lo` and `hi`, its line in the direction of the edge or (`forward` false) against it. */
export function stretchOf(g: NavGraph, o: Origin, edge: number, lo: number, hi: number, forward: boolean): Stretch {
  const flat: number[] = [];
  g.slice(edge, forward ? lo : hi, forward ? hi : lo, flat);
  const line: Stretch['line'] = [];
  for (let i = 0; i < flat.length; i += 3) line.push([cm(o.e0 + flat[i]!), cm(o.n0 - flat[i + 1]!), cm(flat[i + 2]!)]);
  return { line, cls: NAV_CLASSES[g.cls[edge]!]!, flags: g.flags[edge]! };
}

/** The part of a stretch between `from` and `to` along its line. */
export function partOf(s: Stretch, from: number, to: number): Stretch {
  const t = trackOf(s, { e0: 0, n0: 0 });
  const inner = t.points.filter((_, i) => t.at[i]! > from + 0.01 && t.at[i]! < to - 0.01);
  return { ...s, line: [t.point(from), ...inner, t.point(to)].map(([x, z, y]) => [cm(x), cm(-z), cm(y)]) };
}

/** The length of a stretch in plan, m. */
export const stretchLength = (s: Stretch): number => trackOf(s, { e0: 0, n0: 0 }).length;

/** Follows an edge along the line from `from`, in the direction `dir` from `along`: how far, and how well it fits. */
function follow(track: Track, road: Track, from: number, along: number, dir: 1 | -1): { to: number; along: number; off: number } | undefined {
  let [s, d] = [from, along];
  let off = 0;
  let n = 0;
  const ends = dir > 0 ? road.length : 0;
  while (s < track.length) {
    const next = Math.min(track.length, s + STEP);
    const step = next - s;
    const [x, z, y] = track.point(next);
    const reach = d + dir * (step * 1.5 + 0.5);
    const hit = road.nearest(x, z, Math.max(0, Math.min(d, reach)), Math.min(road.length, Math.max(d, reach)));
    if (Math.abs(ends - hit.along) < 0.01) {
      // the end of the edge: the line goes on along the next one from beside it
      const [ex, ez, ey] = road.point(ends);
      const p = track.nearest(ex, ez, s, next);
      if (p.distance <= SIDE_TOLERANCE && Math.abs(track.point(p.along)[2] - ey) <= HEIGHT_TOLERANCE) return { to: p.along, along: ends, off: (off + p.distance) / (n + 1) };
      break;
    }
    // beside the line, at its height and in its direction
    if (hit.distance > SIDE_TOLERANCE || Math.abs(road.point(hit.along)[2] - y) > HEIGHT_TOLERANCE || Math.abs(hit.along - d) < step * 0.6 - 0.5) break;
    [s, d] = [next, hit.along];
    off += hit.distance;
    n++;
  }
  return n ? { to: s, along: d, off: off / n } : undefined;
}

/** The roads of today under a saved stretch, in the order of its line; empty when no road is there any more. */
export function findStretch(g: NavGraph, o: Origin, stretch: Stretch): Found[] {
  const track = trackOf(stretch, o);
  const roads = new Map<number, Track>();
  const road = (e: number): Track => {
    let t = roads.get(e);
    if (!t) {
      const points: Point[] = [];
      for (let i = g.start[e]!; i < g.start[e + 1]!; i++) points.push([g.px[i]!, g.pz[i]!, g.py[i]!]);
      roads.set(e, (t = new Track(points)));
    }
    return t;
  };
  const out: Found[] = [];
  for (let s = 0; s < track.length - SLIVER; ) {
    const [x, z, y] = track.point(s);
    let best: (Found & { score: number }) | undefined;
    for (const p of g.projections(x, z, SIDE_TOLERANCE)) {
      // a road does not become a footpath: that is another line beside it
      if ((g.flags[p.edge]! ^ stretch.flags) & NAV_FLAG.car) continue;
      const r = road(p.edge);
      if (Math.abs(r.point(p.along)[2] - y) > HEIGHT_TOLERANCE) continue;
      const other = (NAV_CLASSES[g.cls[p.edge]!] === stretch.cls ? 0 : 1) + ((g.flags[p.edge]! ^ stretch.flags) & NAV_FLAG.tunnel ? 2 : 0);
      // the two ends of a ring are one point
      const starts = g.from[p.edge] === g.to[p.edge] && Math.min(p.along, r.length - p.along) < SIDE_TOLERANCE ? [0, r.length] : [p.along];
      for (const along of starts)
        for (const dir of [1, -1] as const) {
          const run = follow(track, r, s, along, dir);
          if (!run || run.to - s < SLIVER || Math.abs(run.along - along) < SLIVER) continue;
          // the nearest line of the same kind; one that leaves again soon only touches here
          const score = run.off + other + 3 / (run.to - s);
          if (!best || score < best.score) best = { edge: p.edge, lo: Math.min(along, run.along), hi: Math.max(along, run.along), from: s, to: run.to, forward: dir > 0, score };
        }
    }
    if (best) {
      const { score: _, ...found } = best;
      const { length } = road(found.edge);
      out.push({ ...found, lo: tidy(found.lo, length), hi: tidy(found.hi, length) });
      s = found.to;
    } else s += 1;
  }
  return out;
}
