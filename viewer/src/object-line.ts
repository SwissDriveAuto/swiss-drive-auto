/**
 * The geometry of a line of points on the map (pure; object-doc.ts `PlacedLine`): where the single objects along it
 * stand, how a continuous piece is cut into stretches, and what a pointer hits. World frame, as object-plot.ts: x east,
 * z south, headings in degrees clockwise from north. A path is a list of points with the way back in it, when the line is
 * closed (`pathOf`). Points on the same place count once.
 */
import { lengthOf, pathOf, type Size } from './object-doc.ts';
import type { Plot } from './object-plot.ts';

export type Point = readonly [x: number, z: number];

/** Nearer points are the same place, m: places are saved to the centimetre. */
const SAME = 0.005;

/** A straight part of a path. */
interface Leg {
  a: Point;
  b: Point;
  /** From the path's start to its own, m. */
  from: number;
  length: number;
  /** Its direction. */
  ux: number;
  uz: number;
}

function legsOf(path: readonly Point[]): Leg[] {
  const legs: Leg[] = [];
  let [a, from] = [path[0], 0];
  for (const b of path.slice(1)) {
    const length = Math.hypot(b[0] - a![0], b[1] - a![1]);
    if (length < SAME) continue;
    legs.push({ a: a!, b, from, length, ux: (b[0] - a![0]) / length, uz: (b[1] - a![1]) / length });
    from += length;
    a = b;
  }
  return legs;
}

/** Whether a path comes back to its start. */
const isRing = (path: readonly Point[]): boolean => path.length > 3 && Math.hypot(path[0]![0] - path.at(-1)![0], path[0]![1] - path.at(-1)![1]) < SAME;

const headingOf = ({ ux, uz }: Pick<Leg, 'ux' | 'uz'>): number => (Math.atan2(ux, -uz) * 180) / Math.PI;

/** The direction in which a line starts, degrees. */
export const startHeading = (path: readonly Point[]): number => legsOf(path).slice(0, 1).map(headingOf)[0] ?? 0;

/** How single objects stand along a line. */
export interface Row {
  every: number;
  size: Size;
  heading: number;
  /** The heading counts from the direction of the line at each object. */
  along: boolean;
}

/** The plots of the objects of a row: the first on the first point, then one after each `every` m of the way, around the corners too. At most `max`. */
export function rowPlots(path: readonly Point[], { every, size, heading, along }: Row, max: number): Plot[] {
  const legs = legsOf(path);
  const last = legs.at(-1);
  if (!last || !(every > 0)) return [];
  const length = last.from + last.length;
  // (the last of a closed row does not stand in the first)
  const n = Math.min(max, isRing(path) ? Math.max(1, Math.round(length / every)) : Math.floor(length / every + 1e-6) + 1);
  const out: Plot[] = [];
  let i = 0;
  for (let k = 0; k < n; k++) {
    const s = Math.min(k * every, length);
    while (i + 1 < legs.length && s >= legs[i + 1]!.from - 1e-6) i++;
    const leg = legs[i]!;
    const t = s - leg.from;
    out.push({ x: leg.a[0] + leg.ux * t, z: leg.a[1] + leg.uz * t, heading: along ? heading + headingOf(leg) : heading, size });
  }
  return out;
}

// ------------------------------------------------------------------ a continuous piece

/** Where the cross-section of a continuous piece stands. */
export interface Station {
  x: number;
  z: number;
  /** What 1 m to the right of the line is there; longer in the mitre of a corner. */
  rx: number;
  rz: number;
  /** No other cross-section stands nearer to it than this along the line, m: the inner side of a corner is shorter. */
  keep: number;
}

/** A part of a continuous piece that is drawn as one mesh. In a run each cross-section goes on to the next; the ends of a run are closed. */
export interface Stretch {
  runs: { stations: Station[]; startCap: boolean; endCap: boolean }[];
  /** Its middle and how far it reaches from there, m. */
  x: number;
  z: number;
  radius: number;
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** A stretch is about this long, m: what is out of sight or far away is not drawn, and other terrain changes only a part of the line. */
const STRETCH = 60;
/** Corners up to a right angle are mitred (the tangent of half their angle); at sharper ones both parts go on over the corner. */
const MITRE = 1.001;

/**
 * Cuts a path into stretches. `width`: how wide the piece is. `every`: a cross-section stands at least at each end of a
 * straight part and at most about this far apart, evenly (the posts of a fence); without it only where a stretch ends.
 */
export function stretchesOf(path: readonly Point[], width: number, every = STRETCH / 2): Stretch[] {
  const legs = legsOf(path);
  const half = width / 2;
  const ring = isRing(path);
  /** The mitre between two parts of the path, if there is room for it. */
  const mitre = (p: Leg | undefined, q: Leg | undefined): { x: number; z: number; keep: number } | undefined => {
    if (!p || !q) return undefined;
    const cos = p.ux * q.ux + p.uz * q.uz;
    // the tangent of half the angle by which the path turns
    const tan = Math.sqrt(Math.max(0, 1 - cos) / Math.max(1e-9, 1 + cos));
    const keep = tan * half;
    if (tan > MITRE || keep > Math.min(p.length, q.length) / 2) return undefined;
    const [x, z] = [-(p.uz + q.uz), p.ux + q.ux];
    return { x: x / (1 + cos), z: z / (1 + cos), keep };
  };
  const runs: Station[][] = [];
  legs.forEach((leg, i) => {
    const { a, b, ux, uz, length } = leg;
    const [start, end] = [mitre(legs[i - 1] ?? (ring ? legs.at(-1) : undefined), leg), mitre(leg, legs[i + 1] ?? (ring ? legs[0] : undefined))];
    /** Beyond a corner without a mitre the part goes on, so that no gap is left. */
    const over = (there: boolean): number => (there ? half : 0);
    const [lead, tail] = [over(!start && (i > 0 || ring)), over(!end && (i < legs.length - 1 || ring))];
    if (!start || !runs.length) runs.push([{ x: a[0] - ux * lead, z: a[1] - uz * lead, rx: start?.x ?? -uz, rz: start?.z ?? ux, keep: start?.keep ?? 0 }]);
    const run = runs.at(-1)!;
    // (a last part of a few centimetres is no part of its own)
    const n = Math.max(1, Math.ceil(length / every - 0.05));
    for (let k = 1; k < n; k++) run.push({ x: a[0] + (ux * length * k) / n, z: a[1] + (uz * length * k) / n, rx: -uz, rz: ux, keep: 0 });
    run.push({ x: b[0] + ux * tail, z: b[1] + uz * tail, rx: end?.x ?? -uz, rz: end?.z ?? ux, keep: end?.keep ?? 0 });
  });
  // a closed one without a sharp corner at its start has no ends
  const joined = ring && !!mitre(legs.at(-1), legs[0]);

  const out: Stretch[] = [];
  let [parts, size]: [Stretch['runs'], number] = [[], 0];
  const close = (): void => {
    const all = parts.flatMap((r) => r.stations);
    const side = all.flatMap((s) => [-half, half].map((d) => [s.x + s.rx * d, s.z + s.rz * d] as const));
    const [xs, zs] = [side.map((p) => p[0]), side.map((p) => p[1])];
    const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    const [x, z] = [(box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2];
    out.push({ runs: parts, x, z, radius: Math.hypot(box.maxX - x, box.maxZ - z), box });
    [parts, size] = [[], 0];
  };
  runs.forEach((stations, r) => {
    let from = 0;
    const cut = (to: number): void => {
      parts.push({ stations: stations.slice(from, to + 1), startCap: from === 0 && !(joined && r === 0), endCap: to === stations.length - 1 && !(joined && r === runs.length - 1) });
      from = to;
    };
    for (let k = 1; k < stations.length; k++) {
      size += Math.hypot(stations[k]!.x - stations[k - 1]!.x, stations[k]!.z - stations[k - 1]!.z);
      if (size < STRETCH) continue;
      cut(k);
      close();
    }
    if (from < stations.length - 1) cut(stations.length - 1);
  });
  if (parts.length) close();
  return out;
}

// ------------------------------------------------------------------ the pointer

/** The nearest place of a path to (x, z): how far away it is, and after which point it lies. */
export function nearestOn(path: readonly Point[], x: number, z: number): { distance: number; after: number } {
  let best = { distance: Infinity, after: 0 };
  for (let i = 0; i + 1 < path.length; i++) {
    const [[ax, az], [bx, bz]] = [path[i]!, path[i + 1]!];
    const [dx, dz] = [bx - ax, bz - az];
    const long = dx * dx + dz * dz;
    const t = long ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / long)) : 0;
    const distance = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (distance < best.distance) best = { distance, after: i };
  }
  return best;
}

/** Handles are this big and this far from the object, in pixels. */
export const HANDLE = { reach: 11, away: 26 } as const;
/** What is smaller than this on the screen has no handles on it, which would cover it: a drag moves it, pixels. */
export const SMALL = 4 * HANDLE.reach;

/** What a drag of a picked line changes: the whole, a point, or a new point that goes in at `index`. */
export type LineGrab = { kind: 'move' } | { kind: 'point' | 'new'; index: number };
type Handle = Exclude<LineGrab, { kind: 'move' }> & { x: number; z: number };

/** The handles of a line at `mpp` m per pixel: its points, and one between two points that are not close together on the screen. */
export function lineHandles(points: readonly Point[], closed: boolean | undefined, mpp: number): Handle[] {
  const path = pathOf(points, closed);
  if (lengthOf(path) < SMALL * mpp) return [];
  const between = path.slice(1).flatMap(([x, z], i): Handle[] => {
    const [ax, az] = path[i]!;
    return Math.hypot(x - ax, z - az) < SMALL * mpp ? [] : [{ kind: 'new', index: i + 1, x: (ax + x) / 2, z: (az + z) / 2 }];
  });
  // (the points last: drawn on top)
  return [...between, ...points.map(([x, z], index): Handle => ({ kind: 'point', index, x, z }))];
}

/** What a press at (x, z) takes of a picked line that is `width` m wide. */
export function lineGrab(points: readonly Point[], closed: boolean | undefined, width: number, x: number, z: number, mpp: number): LineGrab | undefined {
  const near = lineHandles(points, closed, mpp)
    .map((h) => ({ h, d: Math.hypot(h.x - x, h.z - z) }))
    .filter(({ d }) => d < HANDLE.reach * mpp)
    // the nearest, a point before a new one
    .sort((a, b) => Number(a.h.kind === 'new') - Number(b.h.kind === 'new') || a.d - b.d)[0]?.h;
  if (near) return { kind: near.kind, index: near.index };
  return nearestOn(pathOf(points, closed), x, z).distance < Math.max(width / 2, HANDLE.reach * mpp) ? { kind: 'move' } : undefined;
}

/** The points after a drag by (dx, dz). */
export function pulledLine(points: readonly Point[], grab: LineGrab, dx: number, dz: number): Point[] {
  const by = ([x, z]: Point): Point => [x + dx, z + dz];
  if (grab.kind === 'move') return points.map(by);
  if (grab.kind === 'point') return points.map((p, i) => (i === grab.index ? by(p) : p));
  const [a, b] = [points[grab.index - 1]!, points[grab.index % points.length]!];
  return points.toSpliced(grab.index, 0, by([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]));
}
