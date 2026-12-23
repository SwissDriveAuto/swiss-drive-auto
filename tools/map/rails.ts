/**
 * Rail paths: joins the railway lines of swissTLM3D to long paths and puts the stations on them.
 *
 * swissTLM3D has one line for each track (not one for each route), cut at every switch, bridge end and tunnel portal.
 * Its heights are those of the track: beside the terrain model they differ by a few centimetres, on a bridge they are
 * the height of the bridge, in a tunnel that of the tunnel. So the heights come from the lines and are only smoothed.
 *
 * At a switch the two lines that go on most straight are one path; the third ends there. What a point gets depends
 * only on the lines near it, so two blocks that read the same lines around their border cut the same point there.
 */
import type { Polygon, Rect } from '../lib/geometry.ts';
import { pad } from '../lib/geometry.ts';
import { featuresInRect, parseGpkg, type Polyline3 } from './geopackage.ts';
import { readRoads } from './road-rows.ts';
import type { ClassifyOptions, RoadLine } from './roads.ts';
import type { Origin } from './terrain.ts';
import { RAILS_FORMAT, RAILS_VERSION, type RailPath, type RailsFile, type RailSpanKind, type RailStation, type RailStop } from './world/rails-format.ts';

export interface RailLine {
  /** Flat [E, N, H, …]. */
  points: Polyline3;
  on?: RailSpanKind;
  siding: boolean;
  narrow: boolean;
}

export interface RailSource {
  lines: RailLine[];
  stops: { name: string; number?: number; e: number; n: number }[];
  platforms: Polygon[];
  /** The roads near the lines, for the level crossings. */
  roads: Pick<RoadLine, 'points' | 'width' | 'carried' | 'tunnel'>[];
}

/** The lines are read this far beyond the area, m: what a point on its edge gets must not depend on where the reading stops. */
export const RAILS_MARGIN = 1000;
/** Longest piece between two points of a path before it is simplified, m. */
const STEP = 8;
/** The heights are smoothed over this far to each side, m. */
const SMOOTH = 40;
/** A point is left out when the track without it is this near, m. */
const TOLERANCE = 0.015;
/** Lines meet at a switch at less than this angle, radians. */
const MAX_TURN = 0.45;
/** The direction of a line at its end is taken over this length, m. */
const TANGENT = 15;
/** A station serves the tracks this near, m. */
const STATION_REACH = 45;
/** A platform belongs to a track whose middle is this near to its edge, m; a gap up to `PLATFORM_GAP` is closed. */
const PLATFORM_REACH = 3.2;
const PLATFORM_GAP = 25;
const PLATFORM_SEARCH = 450;
/** A road crosses a track on the level when their lines are this near in height, m, and neither is on a bridge or in a tunnel there. */
const LEVEL = 1.2;
/** Half the width of the ballast, and what stays free beside the road, m. */
const HALF_BED = 1.7;
const CROSSING_EDGE = 0.4;

const OPTIONAL = { optional: true } as const;

/** The railways of an extracted swissTLM3D GeoPackage in `rect`: without funiculars and lines out of use. */
export function readRails(gpkg: string, rect: Rect, roadOpts: ClassifyOptions = {}): RailSource {
  const lines: RailLine[] = [];
  const funiculars: Polyline3[] = [];
  for (const r of featuresInRect(gpkg, 'tlm_oev_eisenbahn', ['objektart', 'kunstbaute', 'anschlussgleis', 'auf_strasse', 'ausser_betrieb', 'standseilbahn'], rect, 'geom', OPTIONAL)) {
    if (r.ausser_betrieb === 'Wahr' || !(r.geom instanceof Uint8Array)) continue;
    const parts = parseGpkg(r.geom).lines.filter((l) => l.length >= 6);
    if (r.standseilbahn === 'Wahr') {
      funiculars.push(...parts);
      continue;
    }
    const on: RailSpanKind | undefined = r.kunstbaute === 'Tunnel' ? 'tunnel' : r.kunstbaute === 'Bruecke' ? 'bridge' : r.auf_strasse === 'Wahr' ? 'street' : undefined;
    for (const points of parts) lines.push({ points, ...(on ? { on } : {}), siding: r.anschlussgleis === 'Wahr', narrow: r.objektart === 'Schmalspur' });
  }
  const stops: RailSource['stops'] = [];
  for (const r of featuresInRect(gpkg, 'tlm_oev_haltestelle', ['objektart', 'name', 'dienststellen_nummer'], rect, 'geom', OPTIONAL)) {
    if (r.objektart !== 'Haltestelle Bahn' || typeof r.name !== 'string' || !(r.geom instanceof Uint8Array)) continue;
    const p = parseGpkg(r.geom).points[0];
    if (!p) continue;
    // the stop of a funicular beside a railway station
    const [far, near] = [lines.map((l) => l.points), funiculars].map((ls) => Math.min(Infinity, ...ls.map((l) => nearestOn(l, p[0], p[1]).d)));
    if (near! < far!) continue;
    stops.push({ name: r.name, ...(typeof r.dienststellen_nummer === 'number' ? { number: r.dienststellen_nummer } : {}), e: p[0], n: p[1] });
  }
  const platforms = featuresInRect(gpkg, 'tlm_bauten_verkehrsbaute_ply', ['objektart'], rect, 'geom', OPTIONAL).flatMap((r) => (r.objektart === 'Perron' && r.geom instanceof Uint8Array ? parseGpkg(r.geom).polygons : []));
  // (no railway, no crossings)
  const roads = lines.length ? readRoads(gpkg, rect, { ...roadOpts, tunnels: true }).lines.filter((r) => !r.connector) : [];
  return { lines, stops, platforms, roads };
}

/** The place on a line nearest to a point: its distance and the distance along the line. */
function nearestOn(l: ArrayLike<number>, e: number, n: number): { d: number; s: number } {
  let best = Infinity;
  let at = 0;
  let s = 0;
  for (let i = 3; i < l.length; i += 3) {
    const dx = l[i]! - l[i - 3]!;
    const dy = l[i + 1]! - l[i - 2]!;
    const len = Math.hypot(dx, dy);
    const t = len ? Math.min(1, Math.max(0, ((e - l[i - 3]!) * dx + (n - l[i - 2]!) * dy) / (len * len))) : 0;
    const d = Math.hypot(e - l[i - 3]! - dx * t, n - l[i - 2]! - dy * t);
    if (d < best) {
      best = d;
      at = s + len * t;
    }
    s += len;
  }
  return { d: best, s: at };
}

/** A line with its direction in a path. */
interface Piece {
  line: number;
  reversed: boolean;
}
/** The end of a line: 0 its first point, 1 its last. */
interface End {
  line: number;
  end: 0 | 1;
}

const pointAt = (l: Polyline3, end: 0 | 1): [number, number, number] => (end ? [l[l.length - 3]!, l[l.length - 2]!, l[l.length - 1]!] : [l[0]!, l[1]!, l[2]!]);

/** The direction from the end of a line into it, over the first `TANGENT` m. */
function inward(l: Polyline3, end: 0 | 1): number {
  const [e0, n0] = pointAt(l, end);
  const n = l.length / 3;
  let i = 1;
  for (; i < n - 1; i++) {
    const k = 3 * (end ? n - 1 - i : i);
    if (Math.hypot(l[k]! - e0, l[k + 1]! - n0) >= TANGENT) break;
  }
  const k = 3 * (end ? n - 1 - i : i);
  return Math.atan2(l[k + 1]! - n0, l[k]! - e0);
}

/** How far two line ends at one point are from going straight on into each other, radians. */
function turn(a: number, b: number): number {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.abs(Math.PI - (d > Math.PI ? 2 * Math.PI - d : d));
}

/** The lines as chains, and the nodes where more than two ends meet (the switches). */
export function joinLines(lines: readonly RailLine[]): { chains: Piece[][]; isSwitch: (p: readonly number[]) => boolean } {
  const key = (p: readonly number[]): string => `${Math.round(p[0]! * 20)},${Math.round(p[1]! * 20)},${Math.round(p[2]! / 2)}`;
  const nodes = new Map<string, End[]>();
  lines.forEach((l, line) => {
    for (const end of [0, 1] as const) {
      const k = key(pointAt(l.points, end));
      const list = nodes.get(k);
      if (list) list.push({ line, end });
      else nodes.set(k, [{ line, end }]);
    }
  });
  const next = new Map<string, End>();
  const id = (e: End): string => `${e.line}:${e.end}`;
  for (const ends of nodes.values()) {
    const pairs: { a: End; b: End; cost: number }[] = [];
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        const [a, b] = [ends[i]!, ends[j]!];
        const [la, lb] = [lines[a.line]!, lines[b.line]!];
        if (a.line === b.line || la.narrow !== lb.narrow) continue;
        const t = turn(inward(la.points, a.end), inward(lb.points, b.end));
        // a track of the line goes on in one before it goes into a siding
        if (t < MAX_TURN) pairs.push({ a, b, cost: t + (la.siding !== lb.siding ? 1 : 0) });
      }
    // (equal costs in the order of the places, which is the same in every block)
    const order = (p: { a: End; b: End }): string => [p.a, p.b].map((e) => pointAt(lines[e.line]!.points, e.end ? 0 : 1).join()).sort().join();
    pairs.sort((p, q) => p.cost - q.cost || (order(p) < order(q) ? -1 : 1));
    for (const { a, b } of pairs) {
      if (next.has(id(a)) || next.has(id(b))) continue;
      next.set(id(a), b);
      next.set(id(b), a);
    }
  }
  const used = new Set<number>();
  const chains: Piece[][] = [];
  const walk = (line: number, reversed: boolean): Piece[] => {
    const out: Piece[] = [];
    let at: Piece | undefined = { line, reversed };
    while (at && !used.has(at.line)) {
      used.add(at.line);
      out.push(at);
      const n: End | undefined = next.get(id({ line: at.line, end: at.reversed ? 0 : 1 }));
      at = n && { line: n.line, reversed: n.end === 1 };
    }
    return out;
  };
  // from the open ends first; what is left are rings
  lines.forEach((_, i) => {
    if (!next.has(`${i}:0`)) chains.push(walk(i, false));
    else if (!next.has(`${i}:1`)) chains.push(walk(i, true));
  });
  lines.forEach((_, i) => chains.push(walk(i, false)));
  return { chains: chains.filter((c) => c.length), isSwitch: (p) => (nodes.get(key(p))?.length ?? 0) > 2 };
}

interface Vertex {
  e: number;
  n: number;
  h: number;
  /** What the track to the next vertex lies on. */
  on?: RailSpanKind | undefined;
  siding: boolean;
  /** Never left out: a switch, or where what carries the track changes. */
  keep: boolean;
  isSwitch: boolean;
}

/** The points of a chain, each once. */
function verticesOf(lines: readonly RailLine[], chain: readonly Piece[], isSwitch: (p: readonly number[]) => boolean): Vertex[] {
  const out: Vertex[] = [];
  for (const { line, reversed } of chain) {
    const l = lines[line]!;
    const n = l.points.length / 3;
    for (let k = 0; k < n; k++) {
      const i = 3 * (reversed ? n - 1 - k : k);
      const at = { e: l.points[i]!, n: l.points[i + 1]!, h: l.points[i + 2]!, on: l.on, siding: l.siding };
      const last = out.at(-1);
      if (last && Math.hypot(last.e - at.e, last.n - at.n) < 0.05) {
        // the end of the line before: from here on it is this line
        if (last.on !== l.on) last.keep = true;
        Object.assign(last, { on: l.on, siding: l.siding });
        continue;
      }
      const sw = (k === 0 || k === n - 1) && isSwitch([at.e, at.n, at.h]);
      out.push({ ...at, keep: sw, isSwitch: sw });
    }
  }
  return out;
}

/** Points on a smooth curve through the vertices, at most `STEP` apart: the lines have a corner of up to a few degrees at each vertex. */
function curve(v: readonly Vertex[]): Vertex[] {
  const out: Vertex[] = [];
  for (let i = 0; i + 1 < v.length; i++) {
    const [a, b] = [v[i]!, v[i + 1]!];
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    // the tangent at a vertex by the segments on both sides, the shorter one counting more (centred differences)
    const chord = (k: number): [number, number, number] => {
      const [f, t] = [v[k]!, v[k + 1]!];
      const d = Math.hypot(t.e - f.e, t.n - f.n);
      return [(t.e - f.e) / d, (t.n - f.n) / d, d];
    };
    const tangent = (k: number): [number, number] => {
      if (k > 0 && k < v.length - 1) {
        const [p, q] = [chord(k - 1), chord(k)];
        const w = q[2] / (p[2] + q[2]);
        return [p[0] * w + q[0] * (1 - w), p[1] * w + q[1] * (1 - w)];
      }
      // at an end the curve goes on bending as at the next vertex
      const c = chord(k ? k - 1 : 0);
      if (v.length < 3) return [c[0], c[1]];
      const t = tangent(k ? k - 1 : 1);
      return [2 * c[0] - t[0], 2 * c[1] - t[1]];
    };
    const [ta, tb] = [tangent(i), tangent(i + 1)];
    const n = Math.max(1, Math.ceil(len / STEP));
    out.push(a);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const h00 = (1 + 2 * t) * (1 - t) ** 2;
      const h10 = t * (1 - t) ** 2 * len;
      const h01 = t * t * (3 - 2 * t);
      const h11 = t * t * (t - 1) * len;
      out.push({ e: h00 * a.e + h10 * ta[0] + h01 * b.e + h11 * tb[0], n: h00 * a.n + h10 * ta[1] + h01 * b.n + h11 * tb[1], h: a.h + (b.h - a.h) * t, on: a.on, siding: a.siding, keep: false, isSwitch: false });
    }
  }
  out.push(v.at(-1)!);
  return out;
}

/** The distance along the points, m. */
function lengths(v: readonly { e: number; n: number }[]): number[] {
  let s = 0;
  return v.map((p, i) => (i ? (s += Math.hypot(p.e - v[i - 1]!.e, p.n - v[i - 1]!.n)) : 0));
}

/** The heights as weighted means over `SMOOTH` m to each side, less near an end so that it keeps its height. */
export function smoothHeights(v: readonly Vertex[]): number[] {
  const s = lengths(v);
  const total = s.at(-1)!;
  return v.map((p, i) => {
    const reach = Math.min(SMOOTH, s[i]!, total - s[i]!);
    if (reach <= 0) return p.h;
    let sum = 0;
    let weight = 0;
    // each point stands for the track half way to its neighbours; symmetrical, so the direction of the path does not matter
    for (const step of [-1, 1])
      for (let k = step < 0 ? i : i + 1; k >= 0 && k < v.length && Math.abs(s[k]! - s[i]!) < reach; k += step) {
        const w = (1 - Math.abs(s[k]! - s[i]!) / reach) * ((s[Math.min(k + 1, v.length - 1)]! - s[Math.max(k - 1, 0)]!) / 2);
        sum += w * v[k]!.h;
        weight += w;
      }
    return sum / weight;
  });
}

const CELL = 1000;
/** The pieces of a path in `area` and in the 1 km cells for which `inside` holds, cut exactly on their edges. */
function clip(v: readonly Vertex[], area: Rect, inside: (e: number, n: number) => boolean): Vertex[][] {
  const edges = { e: [area.minE, area.maxE], n: [area.minN, area.maxN] };
  const out: Vertex[][] = [];
  let cur: Vertex[] | undefined;
  const add = (p: Vertex): void => {
    const last = cur!.at(-1);
    if (last && Math.hypot(last.e - p.e, last.n - p.n) < 0.02) cur!.pop();
    cur!.push(p);
  };
  for (let i = 0; i + 1 < v.length; i++) {
    const [a, b] = [v[i]!, v[i + 1]!];
    const cuts = [0, 1];
    for (const axis of ['e', 'n'] as const) {
      const [lo, hi] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
      if (hi === lo) continue;
      const at = edges[axis].filter((c) => c > lo && c < hi);
      for (let c = Math.ceil(lo / CELL) * CELL; c <= hi; c += CELL) at.push(c);
      cuts.push(...at.map((c) => (c - a[axis]) / (b[axis] - a[axis])));
    }
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [t0, t1] = [cuts[k]!, cuts[k + 1]!];
      if (t1 - t0 < 1e-9) continue;
      const at = (t: number): Vertex => (t <= 0 ? a : t >= 1 ? b : { ...a, e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, h: a.h + (b.h - a.h) * t, keep: false, isSwitch: false });
      const m = at((t0 + t1) / 2);
      if (!inside(m.e, m.n)) {
        cur = undefined;
        continue;
      }
      if (!cur) out.push((cur = [at(t0)]));
      add(at(t1));
    }
  }
  return out.filter((p) => p.length > 1);
}

/** Leaves out the points that the track does not need. */
function simplify(v: readonly Vertex[]): Vertex[] {
  const keep = new Set([0, v.length - 1]);
  v.forEach((p, i) => p.keep && keep.add(i));
  const walk = (a: number, b: number): void => {
    const [p, q] = [v[a]!, v[b]!];
    const [de, dn, dh] = [q.e - p.e, q.n - p.n, q.h - p.h];
    const len2 = de * de + dn * dn || 1e-9;
    let worst = TOLERANCE;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const r = v[i]!;
      const t = Math.min(1, Math.max(0, ((r.e - p.e) * de + (r.n - p.n) * dn) / len2));
      const d = Math.hypot(r.e - p.e - de * t, r.n - p.n - dn * t, r.h - p.h - dh * t);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at < 0) return;
    keep.add(at);
    walk(a, at);
    walk(at, b);
  };
  const fixed = [...keep].sort((a, b) => a - b);
  for (let i = 0; i + 1 < fixed.length; i++) walk(fixed[i]!, fixed[i + 1]!);
  return [...keep].sort((a, b) => a - b).map((i) => v[i]!);
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** What to know about the paths of a build: also the steepest 100 m of the tracks of the line, a check of the heights. */
export interface RailsCounts {
  paths: number;
  length: number;
  tunnel: number;
  bridge: number;
  tunnels: number;
  stations: number;
  /** Share of the main standard-gauge track, in the open and in tunnels, whose slope over 100 m is above 3 %, and the steepest one. */
  steep: number;
  steepest: number;
}

/** The rail paths of `area`, cut where `inside` ends (tested in 1 km cells); undefined without any. */
export function buildRails(src: RailSource, area: Rect, origin: Origin, inside: (e: number, n: number) => boolean = () => true): { file: RailsFile; counts: RailsCounts } | undefined {
  const { chains, isSwitch } = joinLines(src.lines);
  const within = (e: number, n: number): boolean => e > area.minE && e < area.maxE && n > area.minN && n < area.maxN && inside(e, n);
  const corner = { e: area.minE, n: area.maxN };
  const roads = roadIndex(src.roads);
  const paths: RailPath[] = [];
  /** The points of each path as the file has them, in E and N. */
  const drawn: number[][] = [];
  for (const chain of chains) {
    const narrow = src.lines[chain[0]!.line]!.narrow;
    const raw = verticesOf(src.lines, chain, isSwitch);
    if (raw.length < 2) continue;
    const fine = curve(raw);
    const heights = smoothHeights(fine);
    for (const piece of clip(fine.map((p, i) => ({ ...p, h: heights[i]! })), area, within)) {
      const v = simplify(piece).map((p) => ({ ...p, x: Math.round((p.e - corner.e) * 100), z: Math.round((corner.n - p.n) * 100), y: Math.round(p.h * 100) }));
      const s = lengths(v.map((p) => ({ e: p.x / 100, n: p.z / 100 })));
      const total = s.at(-1)!;
      if (total < 1) continue;
      const spans: RailPath['spans'] = [];
      let sidings = 0;
      for (let i = 0; i + 1 < v.length; i++) {
        if (v[i]!.siding) sidings += s[i + 1]! - s[i]!;
        const on = v[i]!.on;
        const last = spans.at(-1);
        if (!on) continue;
        if (last && last[2] === on && last[1] === round(s[i]!)) last[1] = round(s[i + 1]!);
        else spans.push([round(s[i]!), round(s[i + 1]!), on]);
      }
      const line = v.flatMap((p) => [corner.e + p.x / 100, corner.n - p.z / 100, p.y / 100]);
      addCrossings(spans, crossingsOf(line, roads), total);
      paths.push({ points: v.flatMap((p) => [p.x, p.y, p.z]), kind: sidings > total / 2 ? 'siding' : 'main', ...(narrow ? { narrow: true as const } : {}), spans, switches: v.flatMap((p, i) => (p.isSwitch ? [round(s[i]!)] : [])) });
      drawn.push(line);
    }
  }
  if (!paths.length) return undefined;
  const stations: RailStation[] = [];
  for (const { name, number, e, n } of src.stops) {
    if (!within(e, n)) continue;
    const near = drawn.map((p, path) => ({ path, ...nearestOn(p, e, n) })).filter((q) => q.d <= STATION_REACH).sort((a, b) => a.d - b.d);
    // the tracks of the railway the stop belongs to, beside it: not one that ends on the way to it
    const own = near.filter((q) => paths[q.path]!.narrow === paths[near[0]!.path]!.narrow && paths[q.path]!.kind === 'main');
    const stops = own.map((q): RailStop => {
      const platform = platformAt(drawn[q.path]!, q.s, src.platforms);
      return { path: q.path, at: round(q.s), ...(platform ? { platform } : {}) };
    });
    if (stops.length) stations.push({ name, ...(number ? { number } : {}), stops });
  }
  const file: RailsFile = { format: RAILS_FORMAT, version: RAILS_VERSION, x0: corner.e - origin.e0, z0: origin.n0 - corner.n, paths, stations };
  return { file, counts: countRails(file, drawn) };
}

/** A piece of a road's line, with half its width. */
interface RoadPiece {
  a: [number, number, number];
  b: [number, number, number];
  half: number;
}
const ROAD_CELL = 100;

/** The pieces of the roads on the ground, by the squares of `ROAD_CELL` m that they meet. */
function roadIndex(roads: RailSource['roads']): Map<string, RoadPiece[]> {
  const out = new Map<string, RoadPiece[]>();
  for (const { points: p, width, carried, tunnel } of roads) {
    if (carried || tunnel) continue;
    for (let i = 3; i < p.length; i += 3) {
      const piece: RoadPiece = { a: [p[i - 3]!, p[i - 2]!, p[i - 1]!], b: [p[i]!, p[i + 1]!, p[i + 2]!], half: width / 2 };
      for (const k of cellsOf(piece.a, piece.b)) (out.get(k) ?? out.set(k, []).get(k)!).push(piece);
    }
  }
  return out;
}

function* cellsOf(a: readonly number[], b: readonly number[]): Generator<string> {
  const at = (v: number): number => Math.floor(v / ROAD_CELL);
  for (let x = at(Math.min(a[0]!, b[0]!)); x <= at(Math.max(a[0]!, b[0]!)); x++) for (let y = at(Math.min(a[1]!, b[1]!)); y <= at(Math.max(a[1]!, b[1]!)); y++) yield `${x},${y}`;
}

/** Where roads cross a track on the level: the parts of the track that lie in the road, with the corners of its ballast. */
function crossingsOf(line: readonly number[], roads: ReadonlyMap<string, RoadPiece[]>): [number, number][] {
  const out: [number, number][] = [];
  let s = 0;
  for (let i = 3; i < line.length; i += 3) {
    const [a, b] = [line.slice(i - 3, i), line.slice(i, i + 3)];
    const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
    const len = Math.hypot(dx, dy);
    for (const r of new Set([...cellsOf(a, b)].flatMap((k) => roads.get(k) ?? []))) {
      const [rx, ry] = [r.b[0] - r.a[0], r.b[1] - r.a[1]];
      const cross = dx * ry - dy * rx;
      const sin = Math.abs(cross) / (len * Math.hypot(rx, ry) || 1);
      if (sin < 0.17) continue;
      const [ox, oy] = [r.a[0] - a[0]!, r.a[1] - a[1]!];
      const t = (ox * ry - oy * rx) / cross;
      const u = (ox * dy - oy * dx) / cross;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      if (Math.abs(a[2]! + (b[2]! - a[2]!) * t - r.a[2] - (r.b[2] - r.a[2]) * u) > LEVEL) continue;
      const half = (r.half + CROSSING_EDGE + HALF_BED * Math.sqrt(1 - sin * sin)) / sin;
      out.push([s + len * t - half, s + len * t + half]);
    }
    s += len;
  }
  return out;
}

/** Marks the level crossings as `street`, where the track is on the ground; crossings that touch are one. */
function addCrossings(spans: RailPath['spans'], crossings: [number, number][], total: number): void {
  const joined: [number, number][] = [];
  for (const [a, b] of crossings.map(([a, b]): [number, number] => [Math.max(0, a), Math.min(total, b)]).sort((p, q) => p[0] - q[0])) {
    const last = joined.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else joined.push([a, b]);
  }
  const carried = [...spans];
  for (const [a, b] of joined) {
    // what is left of the crossing beside the bridges, tunnels and streets of the track
    let from = a;
    for (const [p, q] of carried) {
      if (q <= from || p >= b) continue;
      if (p > from) spans.push([round(from), round(p), 'street']);
      from = q;
    }
    if (from < b - 0.1) spans.push([round(from), round(b), 'street']);
  }
  spans.sort((p, q) => p[0] - q[0]);
}

/** Distance from a point to a polygon (0 inside). */
function polygonDistance(poly: Polygon, e: number, n: number): number {
  let inside = false;
  let best = Infinity;
  for (const ring of poly)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j]!;
      const [bx, by] = ring[i]!;
      if (ay > n !== by > n && e < ((bx - ax) * (n - ay)) / (by - ay) + ax) inside = !inside;
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = len2 ? Math.min(1, Math.max(0, ((e - ax) * (bx - ax) + (n - ay) * (by - ay)) / len2)) : 0;
      best = Math.min(best, Math.hypot(e - ax - (bx - ax) * t, n - ay - (by - ay) * t));
    }
  return inside ? 0 : best;
}

/** The part of a track around `s` that lies beside a platform. */
function platformAt(line: readonly number[], at: number, platforms: readonly Polygon[]): [number, number] | undefined {
  const step = 5;
  const runs: [number, number][] = [];
  let s = 0;
  for (let i = 3; i < line.length; i += 3) {
    const [ax, ay, bx, by] = [line[i - 3]!, line[i - 2]!, line[i]!, line[i + 1]!];
    const len = Math.hypot(bx - ax, by - ay);
    for (let q = Math.ceil(s / step) * step; q < s + len; q += step) {
      if (Math.abs(q - at) > PLATFORM_SEARCH) continue;
      const t = (q - s) / len;
      const [e, n] = [ax + (bx - ax) * t, ay + (by - ay) * t];
      if (!platforms.some((p) => polygonDistance(p, e, n) <= PLATFORM_REACH)) continue;
      const last = runs.at(-1);
      if (last && q - last[1] <= PLATFORM_GAP) last[1] = q;
      else runs.push([q, q]);
    }
    s += len;
  }
  const near = (r: [number, number]): number => Math.max(0, r[0] - at, at - r[1]);
  const best = runs.filter((r) => r[1] - r[0] >= 20 && near(r) < 150).sort((a, b) => near(a) - near(b))[0];
  return best;
}

function countRails(file: RailsFile, drawn: readonly (readonly number[])[]): RailsCounts {
  const c: RailsCounts = { paths: file.paths.length, length: 0, tunnel: 0, bridge: 0, tunnels: 0, stations: file.stations.length, steep: 0, steepest: 0 };
  let checked = 0;
  file.paths.forEach((p, k) => {
    const line = drawn[k]!;
    const v = Array.from({ length: line.length / 3 }, (_, i) => ({ e: line[3 * i]!, n: line[3 * i + 1]!, h: line[3 * i + 2]! }));
    const s = lengths(v);
    c.length += s.at(-1)!;
    for (const [from, to, on] of p.spans) {
      if (on === 'tunnel') c.tunnels++;
      if (on !== 'street') c[on] += to - from;
    }
    if (p.kind !== 'main' || p.narrow) return;
    for (let i = 0, j = 0; i < v.length; i++) {
      while (j < v.length - 1 && s[j]! - s[i]! < 100) j++;
      if (s[j]! - s[i]! < 100) break;
      const slope = Math.abs(v[j]!.h - v[i]!.h) / (s[j]! - s[i]!);
      const len = s[i + 1]! - s[i]!;
      checked += len;
      if (slope > 0.03) c.steep += len;
      c.steepest = Math.max(c.steepest, slope);
    }
  });
  c.steep = checked ? c.steep / checked : 0;
  return c;
}

/** The rails of an area read from the GeoPackage. */
export const railsOf = (gpkg: string, area: Rect, origin: Origin, inside?: (e: number, n: number) => boolean, roadOpts?: ClassifyOptions): ReturnType<typeof buildRails> =>
  buildRails(readRails(gpkg, pad(area, RAILS_MARGIN), roadOpts), area, origin, inside);
