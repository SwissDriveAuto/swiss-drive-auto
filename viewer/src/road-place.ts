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
  /** The road is one-way and the line runs against its traffic. */
  against?: true;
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
/** … and this far where nothing is within `SIDE_TOLERANCE` and only one road like the saved one is near (a build with a newer shape of the road). */
export const FAR_TOLERANCE = 10;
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
  /** The number of the point that ends the segment at `s`. */
  private segment(s: number): number {
    let [lo, hi] = [1, this.points.length - 1];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.at[mid]! < s) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  point(s: number): Point {
    const i = this.segment(s);
    const [a, b] = [this.points[i - 1]!, this.points[i]!];
    const len = this.at[i]! - this.at[i - 1]!;
    const t = len > 0 ? Math.max(0, Math.min(1, (s - this.at[i - 1]!) / len)) : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  /** The point nearest to (x, z) between `lo` and `hi` along the line. */
  nearest(x: number, z: number, lo: number, hi: number): { along: number; distance: number } {
    let best = { along: lo, distance: Infinity };
    for (let i = this.segment(lo); i < this.points.length && this.at[i - 1]! <= hi; i++) {
      const [s0, s1] = [this.at[i - 1]!, this.at[i]!];
      if (s1 === s0) continue;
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
  const flags = g.flags[edge]!;
  return { line, cls: NAV_CLASSES[g.cls[edge]!]!, flags, ...(!forward && flags & NAV_FLAG.oneway ? { against: true as const } : {}) };
}

/** The part of a stretch between `from` and `to` along its line. */
export function partOf(s: Stretch, from: number, to: number): Stretch {
  const t = trackOf(s, { e0: 0, n0: 0 });
  const inner = t.points.filter((_, i) => t.at[i]! > from + 0.01 && t.at[i]! < to - 0.01);
  return { ...s, line: [t.point(from), ...inner, t.point(to)].map(([x, z, y]) => [cm(x), cm(-z), cm(y)]) };
}

/** The length of a stretch in plan, m. */
export const stretchLength = (s: Stretch): number => trackOf(s, { e0: 0, n0: 0 }).length;

interface Run {
  from: number;
  to: number;
  along: number;
  /** The mean distance to the side, m. */
  off: number;
  /** The edge or the line ended; else the edge left the line. */
  whole: boolean;
}

/** Whether the two lines point the same way over the run (not told by a ring, which ends where it starts). */
function sameWay(track: Track, road: Track, r: Run, start: number): boolean {
  const [a, b, c, d] = [track.point(r.from), track.point(r.to), road.point(start), road.point(r.along)];
  const [ux, uz, vx, vz] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const [u, v] = [Math.hypot(ux, uz), Math.hypot(vx, vz)];
  if (Math.min(u, v) < Math.abs(r.along - start) / 2) return true;
  return ux * vx + uz * vz > 0.7 * u * v;
}

/** Follows an edge from `start`, in the direction `dir`, along the line from `from`; undefined when it does not run along it. */
function follow(track: Track, road: Track, from: number, start: number, dir: 1 | -1, side: number): Run | undefined {
  const [x0, z0] = road.point(start);
  const first = track.point(from);
  let [s, d] = [from, start];
  let off = Math.hypot(x0 - first[0], z0 - first[1]);
  let n = 1;
  let whole = true;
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
      if (p.distance <= side && Math.abs(track.point(p.along)[2] - ey) <= HEIGHT_TOLERANCE) {
        [s, d] = [p.along, ends];
        off += p.distance;
        n++;
      } else whole = false;
      break;
    }
    // beside the line, at its height and in its direction
    if (hit.distance > side || Math.abs(road.point(hit.along)[2] - y) > HEIGHT_TOLERANCE || Math.abs(hit.along - d) < step * 0.6 - 0.5) {
      whole = false;
      break;
    }
    [s, d] = [next, hit.along];
    off += hit.distance;
    n++;
  }
  const run = { from, to: s, along: d, off: off / n, whole };
  // one that leaves again at once only touches here
  if (s - from < (whole ? SLIVER : SIDE_TOLERANCE) || Math.abs(d - start) < SLIVER || !sameWay(track, road, run, start)) return undefined;
  return run;
}

/** The roads of today under a saved stretch, in the order of its line; empty when no road is there any more. */
export function findStretch(g: NavGraph, o: Origin, stretch: Stretch, far = FAR_TOLERANCE): Found[] {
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
  const oneway = stretch.flags & NAV_FLAG.oneway;
  /** The best piece from `s` on; `alone`: only when no other road like the saved one is near. */
  const next = (s: number, side: number, alone: boolean): Found | undefined => {
    const [x, z, y] = track.point(s);
    let best: (Found & { score: number }) | undefined;
    for (const p of g.projections(x, z, side)) {
      const differs = g.flags[p.edge]! ^ stretch.flags;
      // a road does not become a footpath: that is another line beside it
      if (differs & NAV_FLAG.car) continue;
      const r = road(p.edge);
      if (Math.abs(r.point(p.along)[2] - y) > HEIGHT_TOLERANCE) continue;
      const other = (NAV_CLASSES[g.cls[p.edge]!] === stretch.cls ? 0 : 1) + (differs & NAV_FLAG.oneway ? 1 : 0) + (differs & NAV_FLAG.tunnel ? 2 : 0);
      if (alone && other) continue;
      // the two ends of a ring are one point
      const starts = g.from[p.edge] === g.to[p.edge] && Math.min(p.along, r.length - p.along) < side ? [0, r.length] : [p.along];
      for (const along of starts) {
        // an edge that starts farther on begins there, not here
        const [ex, ez] = r.point(along);
        const from = along === 0 || along === r.length ? track.nearest(ex, ez, s, Math.min(track.length, s + side)).along : s;
        for (const dir of [1, -1] as const) {
          // never the opposite carriageway
          if (oneway && !(differs & NAV_FLAG.oneway) && dir > 0 === !!stretch.against) continue;
          const run = follow(track, r, from, along, dir, side);
          if (!run) continue;
          if (alone && best && best.edge !== p.edge) return undefined;
          // the nearest line of the same kind that starts here and does not leave again soon
          const score = run.off + other + (from - s) + (run.whole ? 0 : 3 / (run.to - from));
          if (!best || score < best.score) best = { edge: p.edge, lo: Math.min(along, run.along), hi: Math.max(along, run.along), from, to: run.to, forward: dir > 0, score };
        }
      }
    }
    if (!best) return undefined;
    const { score: _, ...found } = best;
    const { length } = road(found.edge);
    return { ...found, lo: tidy(found.lo, length), hi: tidy(found.hi, length) };
  };
  const walk = (from: number, to: number, side: number, alone: boolean): Found[] => {
    const out: Found[] = [];
    for (let s = from; s < to - SLIVER; ) {
      const found = next(s, side, alone);
      if (found && found.from < to) out.push(found);
      s = found ? Math.max(found.to, s + SLIVER) : s + 1;
    }
    return out;
  };
  const near = walk(0, track.length, SIDE_TOLERANCE, false);
  if (far <= SIDE_TOLERANCE) return near;
  // where no road is left on the line: the same road with a newer shape beside it
  const out: Found[] = [];
  let s = 0;
  for (const f of [...near, undefined]) {
    const to = f?.from ?? track.length;
    if (to - s > SIDE_TOLERANCE) out.push(...walk(s, to, far, true).filter((q) => q.to <= to + SIDE_TOLERANCE));
    if (f) {
      out.push(f);
      s = f.to;
    }
  }
  return out;
}
