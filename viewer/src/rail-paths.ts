/**
 * The railway tracks of a world package (`yourmap-rails` files, tools/map/world/rails-format.ts) as the viewer uses them:
 * the paths in the world frame, and the place and the direction at a distance along one. Pure: no three.js.
 */
import { isFormat } from '../../tools/lib/format-id.ts';
import { RAILS_FORMAT, RAILS_VERSION, STREET_RAMP, type RailPath, type RailsFile, type RailSpanKind } from '../../tools/map/world/rails-format.ts';

/** Checks a parsed rails file. */
export function checkRails(v: unknown): RailsFile {
  const f = v as RailsFile;
  if (!f || !isFormat(f.format, RAILS_FORMAT) || f.version !== RAILS_VERSION || !Array.isArray(f.paths) || !Array.isArray(f.stations)) throw new Error('rails: not a rails file');
  return f;
}

/** A line with heights and the distance along it, m. */
export interface Line {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** Horizontal distance from the first point. */
  s: Float64Array;
  length: number;
}

/** A place on a line and the unit direction of growing `s` in plan; `slope`: the rise per metre. */
export interface Place {
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
  slope: number;
}

export interface Track extends Line, Pick<RailPath, 'kind' | 'narrow' | 'spans' | 'switches'> {}

export interface StationStop {
  track: number;
  at: number;
  platform?: [from: number, to: number];
}

export interface Station {
  name: string;
  /** The number in the timetable data. */
  number?: number;
  stops: StationStop[];
}

/** The part of a line that a distance lies on: the index of its first point. */
export function segmentAt(s: Float64Array, d: number): number {
  let lo = 0;
  let hi = s.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid]! <= d) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The unit direction at a point of the line: between those of the parts on both sides, the shorter one counting more. */
function directionAt(l: Line, i: number): [number, number] {
  const last = l.s.length - 1;
  const part = (k: number): [number, number, number] => {
    const d = l.s[k + 1]! - l.s[k]! || 1e-9;
    return [(l.x[k + 1]! - l.x[k]!) / d, (l.z[k + 1]! - l.z[k]!) / d, d];
  };
  const p = part(Math.max(0, i - 1));
  const q = part(Math.min(last - 1, i));
  const w = q[2] / (p[2] + q[2]);
  return [p[0] * w + q[0] * (1 - w), p[1] * w + q[1] * (1 - w)];
}

/** The place at `d` m along a line (held at its ends); the direction turns evenly from point to point. */
export function placeOn(l: Line, d: number, out: Place = { x: 0, y: 0, z: 0, dx: 1, dz: 0, slope: 0 }): Place {
  const at = Math.min(l.length, Math.max(0, d));
  const i = segmentAt(l.s, at);
  const len = l.s[i + 1]! - l.s[i]! || 1e-9;
  const t = (at - l.s[i]!) / len;
  const [ax, az] = directionAt(l, i);
  const [bx, bz] = directionAt(l, i + 1);
  const dx = ax + (bx - ax) * t;
  const dz = az + (bz - az) * t;
  const n = Math.hypot(dx, dz) || 1;
  out.x = l.x[i]! + (l.x[i + 1]! - l.x[i]!) * t;
  out.y = l.y[i]! + (l.y[i + 1]! - l.y[i]!) * t;
  out.z = l.z[i]! + (l.z[i + 1]! - l.z[i]!) * t;
  out.dx = dx / n;
  out.dz = dz / n;
  out.slope = (l.y[i + 1]! - l.y[i]!) / len;
  return out;
}

/** A line through points `[x, y, z, …]`, each point once. */
export function lineOf(p: ArrayLike<number>): Line {
  const n = p.length / 3;
  const l = { x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n), s: new Float64Array(n), length: 0 };
  for (let i = 0; i < n; i++) {
    l.x[i] = p[3 * i]!;
    l.y[i] = p[3 * i + 1]!;
    l.z[i] = p[3 * i + 2]!;
    if (i) l.s[i] = l.s[i - 1]! + Math.hypot(l.x[i]! - l.x[i - 1]!, l.z[i]! - l.z[i - 1]!);
  }
  l.length = l.s[n - 1] ?? 0;
  return l;
}

/** What a line lies on at `d`. */
export function spanAt(spans: RailPath['spans'], d: number): RailSpanKind | undefined {
  for (const [from, to, kind] of spans) if (d >= from && d < to) return kind;
  return undefined;
}

/** The top of the rail over the path (the ground at the track), m; on a street it lies flush (a road can be some centimetres higher than the track in the data). */
export const RAIL_TOP = 0.36;
const STREET_TOP = 0.08;

/** How far the track lies lower than elsewhere at `d`, m: at a level crossing and in a street. */
export function sinkAt(spans: RailPath['spans'], d: number): number {
  let near = STREET_RAMP;
  for (const [from, to, kind] of spans) if (kind === 'street') near = Math.min(near, Math.max(from - d, 0, d - to));
  return (RAIL_TOP - STREET_TOP) * (1 - near / STREET_RAMP);
}

/** The parts of a track between its points, cut also where what carries it changes and where it begins to come down to a street. */
export function partsOf(t: Track): [from: number, to: number][] {
  const at = t.spans.flatMap(([a, b, kind]) => (kind === 'street' ? [a - STREET_RAMP, a, b, b + STREET_RAMP] : [a, b]));
  const cuts = [...new Set([...t.s, ...at])].filter((d) => d >= 0 && d <= t.length).sort((a, b) => a - b);
  return cuts.slice(1).flatMap((b, i): [number, number][] => (b - cuts[i]! < 0.02 ? [] : [[cuts[i]!, b]]));
}

/** The horizontal segments whose ballast keeps parked cars and lamps away. */
export function* ballastSegments(t: Track): IterableIterator<readonly [number, number, number, number]> {
  for (const [a, b] of partsOf(t)) {
    if (spanAt(t.spans, (a + b) / 2)) continue;
    const q = placeOn(t, a);
    const r = placeOn(t, b);
    yield [q.x, q.z, r.x, r.z];
  }
}

/** The squares in which `RailNet.onBallast` looks tracks up, m. */
const CELL = 32;

export class RailNet {
  readonly tracks: Track[] = [];
  readonly stations: Station[] = [];
  /** The pieces of track that lie on ballast on the ground, by the squares they meet: `[x0, z0, x1, z1, …]`; of the first `laid` tracks. */
  private readonly ballast = new Map<string, number[]>();
  private laid = 0;

  constructor(files: readonly RailsFile[]) {
    for (const f of files) this.add(f);
  }

  /** Adds the tracks of another block, after those already here; a station on the border of two blocks becomes one. Throws, and adds nothing, when the file is broken. */
  add(f: RailsFile): void {
    const first = this.tracks.length;
    const tracks = f.paths.map((p): Track => {
      if (!Array.isArray(p.points) || p.points.length < 6 || p.points.length % 3 || !p.points.every(Number.isFinite) || !Array.isArray(p.spans) || !Array.isArray(p.switches)) throw new Error('rails: a path without points');
      const points = new Float64Array(p.points.length);
      for (let i = 0; i < points.length; i += 3) {
        points[i] = p.points[i]! / 100 + f.x0;
        points[i + 1] = p.points[i + 1]! / 100;
        points[i + 2] = p.points[i + 2]! / 100 + f.z0;
      }
      return { ...lineOf(points), kind: p.kind, ...(p.narrow ? { narrow: true as const } : {}), spans: p.spans, switches: p.switches };
    });
    for (const st of f.stations) if (!st.stops?.length || !st.stops.every((s) => tracks[s.path] && Number.isFinite(s.at))) throw new Error('rails: a station without a track');
    this.tracks.push(...tracks);
    const before = this.stations.slice();
    for (const st of f.stations) {
      const stops = st.stops.map(({ path, ...o }) => ({ track: first + path, ...o }));
      const same = before.find((s) => s.name === st.name && s.number === st.number && this.near(s.stops[0]!, stops[0]!));
      if (same) same.stops.push(...stops);
      else this.stations.push({ name: st.name, ...(st.number ? { number: st.number } : {}), stops });
    }
  }

  private near(a: StationStop, b: StationStop): boolean {
    const [p, q] = [placeOn(this.tracks[a.track]!, a.at), placeOn(this.tracks[b.track]!, b.at)];
    return Math.hypot(p.x - q.x, p.z - q.z) < 200;
  }

  /** Whether (x, z) lies within `reach` m (up to 5) of the middle of a track on the ground: not on a bridge, in a tunnel or in a street. */
  onBallast(x: number, z: number, reach: number): boolean {
    if (this.laid < this.tracks.length) {
      const all = this.ballast;
      for (const t of this.tracks.slice(this.laid))
        for (const p of ballastSegments(t)) {
          const from = (a: number, b: number): number => Math.floor((Math.min(a, b) - 5) / CELL);
          const to = (a: number, b: number): number => Math.floor((Math.max(a, b) + 5) / CELL);
          for (let cx = from(p[0], p[2]); cx <= to(p[0], p[2]); cx++)
            for (let cz = from(p[1], p[3]); cz <= to(p[1], p[3]); cz++) {
              const key = `${cx},${cz}`;
              const list = all.get(key);
              if (list) list.push(...p);
              else all.set(key, [...p]);
            }
        }
      this.laid = this.tracks.length;
    }
    const l = this.ballast.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (!l) return false;
    for (let i = 0; i < l.length; i += 4) {
      const [ax, az, dx, dz] = [l[i]!, l[i + 1]!, l[i + 2]! - l[i]!, l[i + 3]! - l[i + 1]!];
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - ax - dx * u, z - az - dz * u) < reach) return true;
    }
    return false;
  }
}
