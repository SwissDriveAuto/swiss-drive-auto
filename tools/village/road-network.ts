/**
 * The road network of the square, in LV95 (E, N): the swissTLM3D lines
 * joined at their shared end points (nodes), with a smoothed driving
 * profile per line and the geometry of the junctions.
 *
 * - **Nodes:** line ends at the same point (to 2 cm) form a node. Lines are
 *   split at an inner vertex where another line ends there (a T at a vertex)
 *   and at bends sharper than 60°. A node of one line end is a dead end
 *   (round cap) or a tunnel portal (square end); two ends that continue
 *   within 60° are a join (both ribbons end with the same mitred edge);
 *   anything else is a junction.
 * - **Junctions:** the ribbons meeting at a junction are trimmed back to
 *   where their edges meet the neighbouring ribbon's edge, and the hole is
 *   filled with one patch polygon (arm ends, the corner points between arms,
 *   an arc where arms leave a gap of more than 210°), so nothing overlaps.
 * - **Profile:** the terrain under the centreline every ~2 m (from a 2 m
 *   height grid, so the chunks' detail does not matter), extended beyond the
 *   line ends by a straight-line fit of its own last 2σ, smoothed with a Gaussian (σ from 4 m on
 *   narrow roads to 8 m on wide ones); the cross-fall (bank) is the terrain's
 *   own slope across the road, smoothed and limited to 5 %. Bridges use the
 *   line's own heights, lightly smoothed, without bank; tunnels (world
 *   packages) their own heights smoothed like a road's, without bank. At
 *   every node the lines meeting there are pinned to one height: a bridge's
 *   or a tunnel's own where one ends there (a tunnel portal: the road outside
 *   fades to the tunnel's height), else the mean weighted by width² (short stubs less), with a
 *   smoothstep correction that fades out over 15–24 m. A junction is one
 *   plane, sloped like its main roads: the arms follow it up to their trim
 *   (so the patch is flat and a steep side path does not warp it) and fade
 *   back to their own profiles beyond. The
 *   profile is then thinned to knots where linear interpolation stays within
 *   1 cm. The car rides on this profile and the ribbons are built from it, so
 *   both agree; small terrain errors, the 2–8 m terrain posts and chunk
 *   seams no longer shake the car, while real crests and slopes stay.
 */
import type { Rect } from '../lib/geometry.ts';
import type { Polyline3 } from './geopackage.ts';
import { clipPolyline, type MarkingStyle, type RoadLine } from './roads.ts';
import type { TerrainPosts } from './terrain.ts';
import { ROAD_SHOULDERS, type RoadSurface } from './types.ts';

export type P2 = [number, number];

/** Steepest cross-fall of a road, as a slope. */
export const MAX_BANK = 0.05;
/** A turn sharper than this between two lines (or inside one) makes a junction patch instead of a mitre. */
const SHARP_TURN = Math.PI / 3;
const NODE_GRID = 0.02;
/** Spacing of the profile samples, m (at most). */
const PROFILE_STEP = 2;
/** Height (and bank × half width) error of the thinned profile, m. */
const PROFILE_TOLERANCE = 0.01;

export type NodeKind = 'end' | 'portal' | 'join' | 'junction';

export interface LineEnd {
  line: number;
  atStart: boolean;
}

/** A corner of a junction patch: position, road height, lateral coordinate (|u|, for the soft edge) and half width there. */
export interface PatchPoint {
  p: P2;
  h: number;
  u: number;
  hw: number;
}

export interface NetNode {
  p: P2;
  ends: LineEnd[];
  kind: NodeKind;
  /** Road height at the node after pinning, m. */
  h: number;
  /** Junctions: the patch outline, counter-clockwise (seen from above with north up), fanned from the node. */
  patch?: PatchPoint[];
  /** Junctions: the best surface of the lines meeting there. */
  surface?: RoadSurface;
  /**
   * Whether a bridge or a tunnel line ends here. Set on the nodes of a network shard
   * (world package), whose `ends` may name only the lines in the shard;
   * otherwise it is read from the lines at the node.
   */
  bridge?: boolean;
}

/** Driving profile of a line: knots along it (arc length s from its start), road height h on the centreline and bank b (slope towards the line's left). */
export interface Profile {
  s: number[];
  h: number[];
  b: number[];
}

export interface NetLine {
  kind: string;
  surface: RoadSurface;
  width: number;
  carried: boolean;
  /** In a tunnel: the profile follows the line's own heights, the terrain is not fitted to it. */
  tunnel?: boolean;
  /** The tunnel's name, where the data has one. */
  name?: string;
  markings: MarkingStyle;
  /** Half the road's width, and the drawn half width with the shoulder, m. */
  hw: number;
  ext: number;
  pts: P2[];
  /** The source line's heights at `pts` (NaN where it has none). */
  zs: number[];
  /** Arc length at each point. */
  cum: number[];
  length: number;
  /** Node index at each end, or −1 where the line was cut by the network's area. */
  nodes: [number, number];
  /** Length trimmed off each end by a junction patch, m. */
  trim: [number, number];
  /** At a join: the mitred lateral unit offset (towards the line's left) at that end. */
  joinOffset: [P2 | undefined, P2 | undefined];
  profile: Profile;
}

export interface RoadNetwork {
  lines: NetLine[];
  nodes: NetNode[];
}

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const len = (a: P2): number => Math.hypot(a[0], a[1]);
const unit = (a: P2): P2 => {
  const l = len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
/** Left normal of a direction (E, N): turned 90° counter-clockwise. */
export const leftOf = (d: P2): P2 => [-d[1], d[0]];

// ------------------------------------------------------------------ line geometry

function makeLine(src: Omit<RoadLine, 'points' | 'axisOffset'>, pts: P2[], zs: number[]): NetLine {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + len(sub(pts[i]!, pts[i - 1]!)));
  const hw = src.width / 2;
  return {
    kind: src.kind,
    surface: src.surface,
    width: src.width,
    carried: src.carried,
    ...(src.tunnel ? { tunnel: true } : {}),
    ...(src.name ? { name: src.name } : {}),
    markings: src.markings,
    hw,
    ext: hw + ROAD_SHOULDERS[src.surface],
    pts,
    zs,
    cum,
    length: cum[cum.length - 1]!,
    nodes: [-1, -1],
    trim: [0, 0],
    joinOffset: [undefined, undefined],
    profile: { s: [], h: [], b: [] },
  };
}

/** Index of the segment holding arc length s (0 … pts.length − 2). */
export function segmentAt(line: NetLine, s: number): number {
  const c = line.cum;
  let lo = 0;
  let hi = c.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (c[mid]! <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function pointAt(line: NetLine, s: number): P2 {
  const i = segmentAt(line, s);
  const a = line.pts[i]!;
  const b = line.pts[i + 1]!;
  const l = line.cum[i + 1]! - line.cum[i]!;
  const t = l > 0 ? (s - line.cum[i]!) / l : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function directionAt(line: NetLine, s: number): P2 {
  const i = segmentAt(line, s);
  return unit(sub(line.pts[i + 1]!, line.pts[i]!));
}

/**
 * Centre and lateral offset of the station at arc length s: the left edge is
 * centre + offset · ext, the right edge centre − offset · ext. The offset is
 * the left normal, mitred at inner vertices and at joins.
 */
export function stationAt(line: NetLine, s: number): { c: P2; off: P2 } {
  const c = pointAt(line, s);
  if (s <= 0 && line.joinOffset[0]) return { c, off: line.joinOffset[0] };
  if (s >= line.length && line.joinOffset[1]) return { c, off: line.joinOffset[1] };
  const i = segmentAt(line, s);
  const n1 = leftOf(unit(sub(line.pts[i + 1]!, line.pts[i]!)));
  const k = s === line.cum[i] ? i : s === line.cum[i + 1] ? i + 1 : -1;
  if (k > 0 && k < line.pts.length - 1) {
    const n0 = leftOf(unit(sub(line.pts[k]!, line.pts[k - 1]!)));
    const n2 = leftOf(unit(sub(line.pts[k + 1]!, line.pts[k]!)));
    const m = unit(add(n0, n2));
    if (len(m) > 0) return { c, off: mul(m, 1 / Math.max(dot(m, n2), 0.5)) };
  }
  return { c, off: n1 };
}

/** Road height and bank at arc length s (linear between the knots, held beyond the ends). */
export function profileAt(p: Profile, s: number): { h: number; b: number } {
  const n = p.s.length;
  if (n === 0) return { h: 0, b: 0 };
  if (s <= p.s[0]!) return { h: p.h[0]!, b: p.b[0]! };
  if (s >= p.s[n - 1]!) return { h: p.h[n - 1]!, b: p.b[n - 1]! };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p.s[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const t = (s - p.s[lo]!) / (p.s[hi]! - p.s[lo]!);
  return { h: p.h[lo]! + (p.h[hi]! - p.h[lo]!) * t, b: p.b[lo]! + (p.b[hi]! - p.b[lo]!) * t };
}

/** Road surface height at arc length s and lateral offset u (towards the left), held flat beyond the drawn edge. */
export function surfaceAt(line: NetLine, s: number, u: number): number {
  const { h, b } = profileAt(line.profile, s);
  return h + b * Math.max(-line.ext, Math.min(line.ext, u));
}

/** Closest point of the line to p: arc length, lateral offset (left positive) and distance. */
export function projectOnLine(line: NetLine, p: P2, from = 0, to = line.pts.length - 1): { s: number; u: number; d: number } {
  let best = { s: 0, u: 0, d: Infinity };
  for (let i = Math.max(0, from); i < Math.min(to, line.pts.length - 1); i++) {
    const a = line.pts[i]!;
    const ab = sub(line.pts[i + 1]!, a);
    const l2 = dot(ab, ab);
    if (l2 === 0) continue;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
    const q = add(a, mul(ab, t));
    const d = len(sub(p, q));
    if (d < best.d) best = { s: line.cum[i]! + t * Math.sqrt(l2), u: cross(ab, sub(p, a)) / Math.sqrt(l2), d };
  }
  return best;
}

// ------------------------------------------------------------------ building the network

/** The line shifted `d` m to its right, with mitred vertices; `endNormals` replace the end normals (to keep shared ends together). */
function offsetLine(pts: P2[], d: number, endNormals: [P2 | undefined, P2 | undefined]): P2[] {
  const n = pts.length;
  const normals = pts.map((_, k): P2 => {
    if (k === 0 && endNormals[0]) return endNormals[0];
    if (k === n - 1 && endNormals[1]) return endNormals[1];
    const n0 = k > 0 ? leftOf(unit(sub(pts[k]!, pts[k - 1]!))) : undefined;
    const n1 = k < n - 1 ? leftOf(unit(sub(pts[k + 1]!, pts[k]!))) : undefined;
    if (!n0) return n1!;
    if (!n1) return n0;
    const m = unit(add(n0, n1));
    return mul(m, 1 / Math.max(dot(m, n1), 0.5));
  });
  return pts.map((p, k) => sub(p, mul(normals[k]!, d)));
}

interface RawLine {
  src: RoadLine;
  pts: P2[];
  zs: number[];
  cut: [boolean, boolean];
}

const keyOf = (p: P2): string => `${Math.round(p[0] / NODE_GRID)},${Math.round(p[1] / NODE_GRID)}`;

/** Splits the lines at inner vertices where another line ends, and at bends sharper than SHARP_TURN. */
function splitLines(lines: RawLine[]): RawLine[] {
  const ends = new Set<string>();
  for (const l of lines) {
    ends.add(keyOf(l.pts[0]!));
    ends.add(keyOf(l.pts[l.pts.length - 1]!));
  }
  const out: RawLine[] = [];
  for (const l of lines) {
    let from = 0;
    for (let k = 1; k < l.pts.length - 1; k++) {
      const d0 = unit(sub(l.pts[k]!, l.pts[k - 1]!));
      const d1 = unit(sub(l.pts[k + 1]!, l.pts[k]!));
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(d0, d1))));
      if (turn > SHARP_TURN || ends.has(keyOf(l.pts[k]!))) {
        out.push({ src: l.src, pts: l.pts.slice(from, k + 1), zs: l.zs.slice(from, k + 1), cut: [from === 0 ? l.cut[0] : false, false] });
        from = k;
      }
    }
    out.push({ src: l.src, pts: l.pts.slice(from), zs: l.zs.slice(from), cut: [from === 0 ? l.cut[0] : false, l.cut[1]] });
  }
  return out;
}

/** The lines as 2D points without repeats (closer than 1 cm), with their heights. */
function toRaw(src: RoadLine, piece: { points: Polyline3; cutStart: boolean; cutEnd: boolean }): RawLine | undefined {
  const pts: P2[] = [];
  const zs: number[] = [];
  for (let i = 0; i < piece.points.length; i += 3) {
    const p: P2 = [piece.points[i]!, piece.points[i + 1]!];
    if (pts.length && len(sub(p, pts[pts.length - 1]!)) < 0.01) continue;
    pts.push(p);
    zs.push(piece.points[i + 2]!);
  }
  return pts.length >= 2 ? { src, pts, zs, cut: [piece.cutStart, piece.cutEnd] } : undefined;
}

/** Shifts the motorway lines (axisOffset) to their carriageway's centre, keeping continuing lines joined. */
function applyAxisOffsets(lines: RoadLine[]): RoadLine[] {
  const shifted = lines.filter((l) => l.axisOffset !== 0);
  if (!shifted.length) return lines;
  const endNormal = (l: RoadLine, atStart: boolean): P2 => {
    const p = l.points;
    const n = p.length / 3;
    const [i, j] = atStart ? [0, 1] : [n - 2, n - 1];
    return leftOf(unit([p[j * 3]! - p[i * 3]!, p[j * 3 + 1]! - p[i * 3 + 1]!]));
  };
  const at = new Map<string, { line: RoadLine; atStart: boolean }[]>();
  for (const l of shifted) {
    const n = l.points.length / 3;
    for (const [atStart, k] of [
      [true, 0],
      [false, n - 1],
    ] as const) {
      const key = keyOf([l.points[k * 3]!, l.points[k * 3 + 1]!]);
      at.set(key, [...(at.get(key) ?? []), { line: l, atStart }]);
    }
  }
  return lines.map((l) => {
    if (l.axisOffset === 0) return l;
    const pts: P2[] = [];
    const zs: number[] = [];
    for (let i = 0; i < l.points.length; i += 3) {
      pts.push([l.points[i]!, l.points[i + 1]!]);
      zs.push(l.points[i + 2]!);
    }
    const ends: [P2 | undefined, P2 | undefined] = [undefined, undefined];
    for (const [e, atStart] of [
      [0, true],
      [1, false],
    ] as const) {
      const own = endNormal(l, atStart);
      const others = (at.get(keyOf(atStart ? pts[0]! : pts[pts.length - 1]!)) ?? []).filter((o) => o.line !== l && o.atStart !== atStart && o.line.axisOffset === l.axisOffset);
      if (others.length !== 1) continue;
      const m = unit(add(own, endNormal(others[0]!.line, others[0]!.atStart)));
      ends[e] = mul(m, 1 / Math.max(dot(m, own), 0.5));
    }
    const moved = offsetLine(pts, l.axisOffset, ends);
    return { ...l, points: moved.flatMap((p, k) => [p[0], p[1], zs[k]!]) };
  });
}

export interface NetworkOptions {
  /** Terrain height at (E, N), e.g. from a 2 m grid; NaN where unknown. */
  heightAt: (e: number, n: number) => number;
  /** Tunnel ends (E, N): a dead end there is square. */
  portals?: readonly P2[];
  /** How far the thinned profile may miss the smoothed one, m (default 1 cm; the national roads, on coarse heights, use more). */
  profileTolerance?: number;
}

/** Builds the network of `lines` inside `area` (the square plus a margin, so the profiles near its edge see beyond it). */
export function buildRoadNetwork(lines: readonly RoadLine[], area: Rect, opts: NetworkOptions): RoadNetwork {
  const raw: RawLine[] = [];
  for (const src of applyAxisOffsets([...lines]))
    for (const piece of clipPolyline(src.points, area)) {
      const r = toRaw(src, piece);
      if (r) raw.push(r);
    }
  const split = splitLines(raw);
  const net: RoadNetwork = { lines: [], nodes: [] };
  for (const r of split) {
    const own = r.zs.every(Number.isFinite);
    const carried = r.src.carried && own;
    // a tunnel without heights of its own cannot be placed under the terrain: it is left out
    if (r.src.tunnel && !own) continue;
    const line = makeLine({ ...r.src, carried }, r.pts, r.zs);
    if (line.length < 0.05) continue;
    (line as NetLine & { cut?: [boolean, boolean] }).cut = r.cut;
    net.lines.push(line);
  }

  // ---- nodes
  const byKey = new Map<string, number>();
  net.lines.forEach((line, i) => {
    const cut = (line as NetLine & { cut?: [boolean, boolean] }).cut!;
    delete (line as NetLine & { cut?: [boolean, boolean] }).cut;
    for (const atStart of [true, false]) {
      if (cut[atStart ? 0 : 1]) continue;
      const p = atStart ? line.pts[0]! : line.pts[line.pts.length - 1]!;
      const key = keyOf(p);
      let n = byKey.get(key);
      if (n === undefined) {
        n = net.nodes.push({ p, ends: [], kind: 'end', h: 0 }) - 1;
        byKey.set(key, n);
      }
      net.nodes[n]!.ends.push({ line: i, atStart });
      line.nodes[atStart ? 0 : 1] = n;
    }
  });
  const portals = opts.portals ?? [];
  for (const node of net.nodes) {
    if (node.ends.length === 1) {
      const ext = net.lines[node.ends[0]!.line]!.ext;
      node.kind = portals.some((q) => len(sub(q, node.p)) <= ext + 2) ? 'portal' : 'end';
    } else if (node.ends.length === 2) {
      const [a, b] = node.ends.map((e) => outward(net, e));
      const turn = Math.acos(Math.max(-1, Math.min(1, -dot(a!, b!))));
      node.kind = turn <= SHARP_TURN ? 'join' : 'junction';
    } else node.kind = 'junction';
  }
  for (const node of net.nodes) if (node.kind === 'join') setJoinOffsets(net, node);

  // ---- junction plan views (the trims), then the profiles
  const junctions = new Map<NetNode, JunctionGeometry>();
  for (const node of net.nodes) if (node.kind === 'junction') junctions.set(node, junctionGeometry(net, node));
  const dense = net.lines.map((l) => denseProfile(l, opts.heightAt));
  pinProfiles(net, dense);
  net.lines.forEach((l, i) => (l.profile = thinProfile(dense[i]!, l.ext, opts.profileTolerance ?? PROFILE_TOLERANCE)));
  for (const node of net.nodes) {
    const e = node.ends[0]!;
    const l = net.lines[e.line]!;
    node.h = profileAt(l.profile, e.atStart ? 0 : l.length).h;
  }

  // ---- junction patches
  for (const [node, g] of junctions) junctionPatch(node, g);
  return net;
}

/** Unit direction leaving `node` along the line of end e (towards a point up to 3 m along it, so a tiny first segment does not decide). */
function outward(net: RoadNetwork, e: LineEnd): P2 {
  const l = net.lines[e.line]!;
  const a = Math.min(3, l.length / 2);
  return e.atStart ? unit(sub(pointAt(l, a), l.pts[0]!)) : unit(sub(pointAt(l, l.length - a), l.pts[l.pts.length - 1]!));
}

/** Both lines of a join end with the same mitred offset (in their own left sense). */
function setJoinOffsets(net: RoadNetwork, node: NetNode): void {
  const [e1, e2] = node.ends as [LineEnd, LineEnd];
  // travelling along e1's line into the node and out along e2's
  const tIn = mul(outward(net, e1), -1);
  const tOut = outward(net, e2);
  const nIn = leftOf(tIn);
  const nOut = leftOf(tOut);
  const m = unit(add(nIn, nOut));
  const off = len(m) > 0 ? mul(m, 1 / Math.max(dot(m, nOut), 0.5)) : nOut;
  // a line whose own direction is the travel direction keeps the travel's left
  net.lines[e1.line]!.joinOffset[e1.atStart ? 0 : 1] = e1.atStart ? mul(off, -1) : off;
  net.lines[e2.line]!.joinOffset[e2.atStart ? 0 : 1] = e2.atStart ? off : mul(off, -1);
}

// ------------------------------------------------------------------ profiles

interface Dense {
  /** Sample spacing, m; samples at k · step for k = 0 … n (the last one at the line's length). */
  step: number;
  h: number[];
  b: number[];
}

/** Gaussian width of the profile smoothing, m. */
export const smoothingSigma = (line: Pick<NetLine, 'width' | 'carried'>): number => (line.carried ? 2 : Math.max(4, Math.min(8, line.width)));

/** Whether a line keeps its own heights (a bridge or a tunnel): it holds the height at its ends, and the terrain is not fitted to it. */
export const ownHeights = (line: Pick<NetLine, 'carried' | 'tunnel'>): boolean => line.carried || !!line.tunnel;

function gaussian(values: number[], sigmaSamples: number, pad: number): number[] {
  const r = Math.ceil(3 * sigmaSamples);
  const w = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-(((k - r) / sigmaSamples) ** 2) / 2));
  const out: number[] = [];
  for (let i = pad; i < values.length - pad; i++) {
    let sum = 0;
    let ws = 0;
    for (let k = -r; k <= r; k++) {
      const v = values[i + k];
      if (v === undefined || !Number.isFinite(v)) continue;
      sum += v * w[k + r]!;
      ws += w[k + r]!;
    }
    out.push(ws > 0 ? sum / ws : 0);
  }
  return out;
}

function denseProfile(line: NetLine, heightAt: (e: number, n: number) => number): Dense {
  const n = Math.max(1, Math.ceil(line.length / PROFILE_STEP));
  const step = line.length / n;
  const sigma = smoothingSigma(line);
  const pad = Math.ceil((3 * sigma) / step);
  const zAt = (s: number): number => {
    const i = segmentAt(line, s);
    const l = line.cum[i + 1]! - line.cum[i]!;
    const t = l > 0 ? Math.max(0, Math.min(1, (s - line.cum[i]!) / l)) : 0;
    return line.zs[i]! + (line.zs[i + 1]! - line.zs[i]!) * t;
  };
  const w = Math.max(line.hw, 1.5);
  const hs: number[] = [];
  const bs: number[] = [];
  const own = ownHeights(line);
  for (let k = 0; k <= n; k++) {
    const s = k * step;
    if (own) {
      hs.push(zAt(s));
      bs.push(0);
      continue;
    }
    const p = pointAt(line, s);
    const nrm = leftOf(directionAt(line, s));
    let h = heightAt(p[0], p[1]);
    if (!Number.isFinite(h)) h = Number.isFinite(line.zs[0]!) ? zAt(s) : Number.NaN;
    hs.push(h);
    const l = heightAt(p[0] + nrm[0] * w, p[1] + nrm[1] * w);
    const r = heightAt(p[0] - nrm[0] * w, p[1] - nrm[1] * w);
    bs.push(Number.isFinite(l) && Number.isFinite(r) ? (l - r) / (2 * w) : Number.NaN);
  }
  // Beyond the ends the line's own trend continues (a straight-line fit over its last 2σ):
  // the terrain past an end (a valley under the next bridge, a slope beside the junction)
  // must not bend the road's end towards it.
  const fit = Math.max(1, Math.min(n, Math.round((2 * sigma) / step)));
  const trend = (atStart: boolean): ((k: number) => number) => {
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    let m = 0;
    for (let j = 0; j <= fit; j++) {
      const k = atStart ? j : n - j;
      const v = hs[k]!;
      if (!Number.isFinite(v)) continue;
      sx += k;
      sy += v;
      sxx += k * k;
      sxy += k * v;
      m++;
    }
    if (m === 0) return () => Number.NaN;
    const den = m * sxx - sx * sx;
    const slope = m > 1 && den > 0 ? (m * sxy - sx * sy) / den : 0;
    return (k) => sy / m + slope * (k - sx / m);
  };
  const before = trend(true);
  const after = trend(false);
  const hold = (atStart: boolean): number => {
    for (let j = 0; j <= n; j++) {
      const v = bs[atStart ? j : n - j]!;
      if (Number.isFinite(v)) return v;
    }
    return Number.NaN;
  };
  const b0 = hold(true);
  const b1 = hold(false);
  for (let k = 1; k <= pad; k++) {
    // a tunnel continues its grade (so smoothing keeps the height at its portals), a bridge holds its end height
    hs.unshift(line.carried ? hs[0]! : before(-k));
    hs.push(line.carried ? hs[hs.length - 1]! : after(n + k));
    bs.unshift(own ? 0 : b0);
    bs.push(own ? 0 : b1);
  }
  const h = gaussian(hs, sigma / step, pad);
  const b = gaussian(bs, sigma / step, pad).map((v) => Math.max(-MAX_BANK, Math.min(MAX_BANK, v)));
  return { step, h, b };
}

/**
 * Pins the profiles of the lines meeting at each node to one height. At a
 * join or a bridge end: a common height and bank, as a correction fading out
 * along each line. At a junction: one plane through the node, sloped like its
 * main roads (the widest, paved first), which the arms follow exactly up to
 * where the junction patch trims them (so the patch is that plane) and fade
 * back from to their own profiles.
 */
function pinProfiles(net: RoadNetwork, dense: Dense[]): void {
  const endValue = (d: Dense, atStart: boolean, arr: 'h' | 'b'): number => (atStart ? d[arr][0]! : d[arr][d[arr].length - 1]!);
  const sampleAt = (values: number[], step: number, s: number): number => {
    const x = Math.max(0, Math.min(values.length - 1, s / step));
    const k = Math.min(values.length - 2, Math.floor(x));
    return k < 0 ? values[0]! : values[k]! + (values[k + 1]! - values[k]!) * (x - k);
  };
  /** Per line end: up to `hold` m from the node the profile becomes the target, beyond it the difference fades out. */
  interface Pin {
    hold: number;
    h: (s: number) => number;
    b: (s: number) => number;
  }
  const pins = new Map<string, Pin>();
  const id = (line: number, atStart: boolean) => `${line}:${atStart ? 0 : 1}`;
  for (const node of net.nodes) {
    if (node.ends.length < 2) continue;
    // a bridge's or tunnel's own heights hold its ends; otherwise wide and long roads weigh more than tracks and stubs
    const carried = node.ends.filter((e) => ownHeights(net.lines[e.line]!));
    const votes = carried.length > 0 ? carried : node.ends;
    let sum = 0;
    let weights = 0;
    for (const e of votes) {
      const line = net.lines[e.line]!;
      const wgt = line.width ** 2 * Math.min(1, line.length / (2 * smoothingSigma(line)));
      sum += wgt * endValue(dense[e.line]!, e.atStart, 'h');
      weights += wgt;
    }
    const h0 = sum / weights;
    if (node.kind === 'junction') {
      const g = junctionGrade(net, dense, node, carried.length > 0 ? carried : undefined);
      for (const e of node.ends) {
        const line = net.lines[e.line]!;
        pins.set(id(e.line, e.atStart), {
          hold: line.trim[e.atStart ? 0 : 1],
          h: (s) => h0 + dot(g, sub(pointAt(line, s), node.p)),
          b: (s) => dot(g, leftOf(directionAt(line, s))),
        });
      }
      continue;
    }
    let bank: (e: LineEnd) => number = () => 0;
    if (node.kind === 'join') {
      const [e1, e2] = node.ends as [LineEnd, LineEnd];
      // bank in the travel frame (into the node along e1, out along e2)
      const b1 = endValue(dense[e1.line]!, e1.atStart, 'b') * (e1.atStart ? -1 : 1);
      const b2 = endValue(dense[e2.line]!, e2.atStart, 'b') * (e2.atStart ? 1 : -1);
      const avg = (b1 + b2) / 2;
      bank = (e) => (e === e1 ? (e1.atStart ? -avg : avg) : e2.atStart ? avg : -avg);
    }
    for (const e of node.ends) {
      const b = bank(e);
      pins.set(id(e.line, e.atStart), { hold: 0, h: () => h0, b: () => b });
    }
  }
  // smoothstep fade: the correction adds no kink where it ends, and leaves the line's own grade at the hold point
  const fade = (x: number): number => (x >= 1 ? 0 : x <= 0 ? 1 : 1 - x * x * (3 - 2 * x));
  net.lines.forEach((line, i) => {
    const d = dense[i]!;
    const n = d.h.length - 1;
    for (const arr of ['h', 'b'] as const) {
      const orig = d[arr].slice();
      for (const atStart of [true, false]) {
        const pin = pins.get(id(i, atStart));
        if (!pin) continue;
        const target = arr === 'h' ? pin.h : pin.b;
        const sHold = atStart ? pin.hold : line.length - pin.hold;
        const c = target(sHold) - sampleAt(orig, d.step, sHold);
        const ramp = Math.max(1e-6, Math.min(Math.max(15, 3 * smoothingSigma(line)), line.length - pin.hold));
        for (let k = 0; k <= n; k++) {
          const s = k * d.step;
          const dist = atStart ? s : line.length - s;
          d[arr][k] = d[arr][k]! + (dist <= pin.hold ? target(s) - orig[k]! : c * fade((dist - pin.hold) / ramp));
        }
      }
    }
  });
}

/**
 * Slope vector (dh/dE, dh/dN) of the plane a junction lies in: fitted to the
 * main roads' profiles over the first metres from the node (a bridge's when
 * one ends there), with a little ridge so a direction no main road runs in
 * stays level; at most 30 %.
 */
function junctionGrade(net: RoadNetwork, dense: Dense[], node: NetNode, only?: LineEnd[]): P2 {
  const rank = (l: NetLine) => (l.surface === 'paved' ? 1000 : 0) + l.width;
  const ends = only ?? node.ends;
  const top = Math.max(...ends.map((e) => rank(net.lines[e.line]!)));
  let sxx = 1;
  let sxy = 0;
  let syy = 1;
  let sxh = 0;
  let syh = 0;
  for (const e of ends) {
    const line = net.lines[e.line]!;
    if (rank(line) < top) continue;
    const d = dense[e.line]!;
    const n = d.h.length - 1;
    const reach = Math.min(0.9 * line.length, Math.max(6, 2 * line.trim[e.atStart ? 0 : 1]));
    const h0 = e.atStart ? d.h[0]! : d.h[n]!;
    for (let k = 1; k * d.step <= reach; k++) {
      const s = e.atStart ? k * d.step : line.length - k * d.step;
      const [x, y] = sub(pointAt(line, s), node.p);
      const h = d.h[e.atStart ? k : n - k]! - h0;
      sxx += x * x;
      sxy += x * y;
      syy += y * y;
      sxh += x * h;
      syh += y * h;
    }
  }
  const det = sxx * syy - sxy * sxy;
  let g: P2 = [(syy * sxh - sxy * syh) / det, (sxx * syh - sxy * sxh) / det];
  const l = len(g);
  if (l > 0.3) g = mul(g, 0.3 / l);
  return g;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Keeps the knots where linear interpolation between kept knots would miss the height (or bank × ext) by more than the tolerance (Douglas–Peucker). */
function thinProfile(d: Dense, ext: number, tolerance: number): Profile {
  const n = d.h.length - 1;
  const keep = new Uint8Array(n + 1);
  keep[0] = keep[n] = 1;
  const stack: [number, number][] = [[0, n]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const t = (k - a) / (b - a);
      const eh = Math.abs(d.h[k]! - (d.h[a]! + (d.h[b]! - d.h[a]!) * t));
      const eb = Math.abs(d.b[k]! - (d.b[a]! + (d.b[b]! - d.b[a]!) * t)) * ext;
      const e = Math.max(eh, eb);
      if (e > worst) {
        worst = e;
        at = k;
      }
    }
    if (at >= 0 && worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const p: Profile = { s: [], h: [], b: [] };
  for (let k = 0; k <= n; k++) {
    if (!keep[k]) continue;
    p.s.push(r2(k === n ? n * d.step : k * d.step));
    p.h.push(r2(d.h[k]!));
    p.b.push(r4(d.b[k]!));
  }
  return p;
}

// ------------------------------------------------------------------ junctions

/** Plan view of a junction: its arms sorted by angle, each trimmed back to where it meets its neighbours, and the gaps between them. */
interface JunctionGeometry {
  arms: { e: LineEnd; line: NetLine; d: P2; n: P2; h: number; angle: number; trim: number }[];
  gaps: ({ kind: 'x'; ti: number; tj: number; p: P2 } | { kind: 'straight' } | { kind: 'arc'; from: number; sweep: number; r: number })[];
}

/** Trims the lines meeting at junction `node` (sets their `trim`) and returns the junction's plan view. */
function junctionGeometry(net: RoadNetwork, node: NetNode): JunctionGeometry {
  const arms = node.ends.map((e) => {
    const line = net.lines[e.line]!;
    const d = outward(net, e);
    return { e, line, d, n: leftOf(d), h: line.ext, angle: Math.atan2(d[1], d[0]), trim: 0 };
  });
  arms.sort((a, b) => a.angle - b.angle);
  const widest = Math.max(...arms.map((a) => a.h));
  const maxTrim = (a: (typeof arms)[number]) => Math.min(0.45 * a.line.length, 3 * widest + 2);
  const gaps: JunctionGeometry['gaps'] = [];
  const m = arms.length;
  for (let i = 0; i < m; i++) {
    const a = arms[i]!;
    const b = arms[(i + 1) % m]!;
    let theta = b.angle - a.angle;
    if (theta <= 1e-9) theta += 2 * Math.PI;
    if (theta < (150 * Math.PI) / 180) {
      // left edge of a: node + n_a·h_a + t·d_a; right edge of b: node − n_b·h_b + t'·d_b
      const rhs = sub(mul(b.n, -b.h), mul(a.n, a.h));
      const det = cross(a.d, mul(b.d, -1));
      if (Math.abs(det) > 1e-9) {
        const t = cross(rhs, mul(b.d, -1)) / det;
        const t2 = cross(a.d, rhs) / det;
        if (t >= 0 && t2 >= 0) {
          gaps.push({ kind: 'x', ti: t, tj: t2, p: add(node.p, add(mul(a.n, a.h), mul(a.d, t))) });
          continue;
        }
      }
      gaps.push({ kind: 'straight' });
    } else if (theta > (210 * Math.PI) / 180) {
      const from = Math.atan2(a.n[1], a.n[0]);
      const to = Math.atan2(-b.n[1], -b.n[0]);
      let sweep = to - from;
      while (sweep <= 0) sweep += 2 * Math.PI;
      gaps.push({ kind: 'arc', from, sweep, r: Math.max(a.h, b.h) });
    } else gaps.push({ kind: 'straight' });
  }
  for (let i = 0; i < m; i++) {
    const g = gaps[i]!;
    if (g.kind !== 'x') continue;
    arms[i]!.trim = Math.max(arms[i]!.trim, g.ti);
    arms[(i + 1) % m]!.trim = Math.max(arms[(i + 1) % m]!.trim, g.tj);
  }
  for (const a of arms) a.trim = Math.min(a.trim, maxTrim(a));
  for (let i = 0; i < m; i++) {
    const g = gaps[i]!;
    // a corner beyond a clamped arm end would run along that arm: connect the arm ends instead
    if (g.kind === 'x' && (g.ti > arms[i]!.trim + 1e-6 || g.tj > arms[(i + 1) % m]!.trim + 1e-6)) gaps[i] = { kind: 'straight' };
  }
  for (const a of arms) a.line.trim[a.e.atStart ? 0 : 1] = a.trim;
  return { arms, gaps };
}

/** Builds the patch outline of junction `node` from its plan view and the lines' final profiles. */
function junctionPatch(node: NetNode, { arms, gaps }: JunctionGeometry): void {
  const m = arms.length;

  // the patch outline, counter-clockwise: per arm its right corner, centre and left corner, then the gap to the next arm
  const nearest = (p: P2): number => {
    let best = { d: Infinity, h: node.h };
    for (const a of arms) {
      const pr = projectOnLine(a.line, p);
      if (pr.d < best.d) best = { d: pr.d, h: surfaceAt(a.line, pr.s, pr.u) };
    }
    return best.h;
  };
  const outline: PatchPoint[] = [];
  arms.forEach((a, i) => {
    const s = a.e.atStart ? a.trim : a.line.length - a.trim;
    const st = stationAt(a.line, s);
    const left = add(st.c, mul(st.off, a.h));
    const right = sub(st.c, mul(st.off, a.h));
    // the line's own left is the arm's left when the arm leaves along the line's direction
    const [armRight, armLeft, uRight, uLeft] = a.e.atStart ? [right, left, -a.h, a.h] : [left, right, a.h, -a.h];
    outline.push({ p: armRight, h: surfaceAt(a.line, s, uRight), u: a.h, hw: a.line.hw });
    outline.push({ p: st.c, h: surfaceAt(a.line, s, 0), u: 0, hw: a.line.hw });
    outline.push({ p: armLeft, h: surfaceAt(a.line, s, uLeft), u: a.h, hw: a.line.hw });
    const g = gaps[i]!;
    const b = arms[(i + 1) % m]!;
    const hw = (a.line.hw + b.line.hw) / 2;
    const u = (a.h + b.h) / 2;
    if (g.kind === 'x') outline.push({ p: g.p, h: (surfaceAt(a.line, projectOnLine(a.line, g.p).s, a.e.atStart ? a.h : -a.h) + surfaceAt(b.line, projectOnLine(b.line, g.p).s, b.e.atStart ? -b.h : b.h)) / 2, u, hw });
    else if (g.kind === 'arc') {
      const k = Math.max(1, Math.ceil(g.sweep / (Math.PI / 6)));
      for (let j = 1; j < k; j++) {
        const ang = g.from + (g.sweep * j) / k;
        const p = add(node.p, [Math.cos(ang) * g.r, Math.sin(ang) * g.r]);
        outline.push({ p, h: nearest(p), u, hw });
      }
    }
  });
  node.patch = outline;
  const rank: Record<RoadSurface, number> = { paved: 3, track: 2, path: 1 };
  node.surface = arms.map((a) => a.line.surface).reduce((x, y) => (rank[y] > rank[x] ? y : x));
}

// ------------------------------------------------------------------ terrain under the roads

/** Steepness of the profile at a line end (absolute slope over its first or last 2 m). */
function endGrade(line: NetLine, atStart: boolean): number {
  const d = Math.min(2, line.length);
  const [a, b] = atStart ? [0, d] : [line.length - d, line.length];
  return d > 0 ? Math.abs(profileAt(line.profile, b).h - profileAt(line.profile, a).h) / d : 0;
}

export interface FitOptions {
  /** How far below the road surface the terrain is put, m (default 4 cm plus 1 cm per metre of post spacing, as coarse posts cut corners of a curved road). */
  sink?: number;
  /** Posts this far beyond the drawn width are set to the road (default half a post spacing; the national base's coarse posts use a whole one, so a 16 m grid holds the road's edge too). */
  insideReach?: number;
}

/**
 * Fits the terrain posts to the roads, so the terrain never pokes through a
 * road and a road never floats far above it: posts within the drawn width
 * plus half a post spacing of a road (bridges excepted) are set just below
 * its surface (lowered or raised), posts up to one and a half spacings
 * further out are only lowered (to the road's plane, its cross-fall carried
 * on), so no terrain triangle under the drawn road rises above it. Where
 * roads overlap, the lowest wins.
 * Returns the number of posts changed. The result depends only on the post
 * positions, so neighbouring chunks agree on their shared edge.
 */
export function fitTerrainToRoads(posts: TerrainPosts, net: RoadNetwork, opts: FitOptions = {}): number {
  const r = posts.rect;
  const sx = (r.maxE - r.minE) / posts.nx;
  const sy = (r.maxN - r.minN) / posts.ny;
  const spacing = Math.max(sx, sy);
  const sink = opts.sink ?? 0.04 + 0.01 * spacing;
  const insideReach = opts.insideReach ?? spacing / 2;
  const count = (posts.nx + 1) * (posts.ny + 1);
  const inside = new Float64Array(count).fill(Infinity);
  const band = new Float64Array(count).fill(Infinity);
  for (const line of net.lines) {
    if (ownHeights(line)) continue;
    const reach = line.ext + 1.5 * spacing;
    // past an end the terrain is fitted only where the road stops (a dead end, a tunnel mouth) or meets
    // other roads on the ground (the junction patch, the next ribbon); under a bridge and inside a tunnel's portal it is left alone
    const endKind = (n: number): NodeKind => net.nodes[n]?.kind ?? 'join'; // a line cut at the area's edge goes on
    const onBridge = (n: number) => {
      const node = net.nodes[n];
      return node?.bridge ?? node?.ends.some((e) => { const l = net.lines[e.line]; return !!l && ownHeights(l); }) ?? false;
    };
    const fitsPast = [line.nodes[0], line.nodes[1]].map((n) => !onBridge(n));
    const dropsPast = [line.nodes[0], line.nodes[1]].map((n) => endKind(n) === 'end' || endKind(n) === 'portal');
    for (let i = 0; i + 1 < line.pts.length; i++) {
      const a = line.pts[i]!;
      const b = line.pts[i + 1]!;
      const i0 = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - reach - r.minE) / sx));
      const i1 = Math.min(posts.nx, Math.floor((Math.max(a[0], b[0]) + reach - r.minE) / sx));
      const j0 = Math.max(0, Math.ceil((r.maxN - Math.max(a[1], b[1]) - reach) / sy));
      const j1 = Math.min(posts.ny, Math.floor((r.maxN - Math.min(a[1], b[1]) + reach) / sy));
      if (i0 > i1 || j0 > j1) continue;
      const ab = sub(b, a);
      const l = len(ab);
      if (l === 0) continue;
      for (let j = j0; j <= j1; j++)
        for (let k = i0; k <= i1; k++) {
          const p = posts.post(k, j);
          const ap = sub(p, a);
          const t = Math.max(0, Math.min(1, dot(ap, ab) / (l * l)));
          const d = len(sub(ap, mul(ab, t)));
          if (d > reach) continue;
          const k0 = profileAt(line.profile, line.cum[i]! + t * l);
          // beyond a line end the posts go down with the road's grade there, so the end is not buried
          const along = dot(ap, ab) / l;
          const beyond = i === 0 && along < 0 ? -along : i === line.pts.length - 2 && along > l ? along - l : 0;
          const end = i === 0 && along < 0 ? 0 : 1;
          if (beyond > 0 && !fitsPast[end]) continue;
          const target = k0.h + k0.b * (cross(ab, ap) / l) - sink - (beyond > 0 && dropsPast[end] ? beyond * endGrade(line, end === 0) : 0);
          const idx = j * (posts.nx + 1) + k;
          if (d <= line.ext + insideReach) inside[idx] = Math.min(inside[idx]!, target);
          else band[idx] = Math.min(band[idx]!, target);
        }
    }
  }
  let changed = 0;
  const hs = posts.heights;
  for (let i = 0; i < count; i++) {
    let h = hs[i]!;
    if (inside[i]! < Infinity) h = inside[i]!;
    if (band[i]! < h) h = band[i]!;
    if (h !== hs[i]) {
      hs[i] = h;
      changed++;
    }
  }
  return changed;
}
