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
 * - **Carriageways** are moved from their line to their middle
 *   (road-shift.ts), and back to it before a road that is not.
 * - **Connectors** of swissTLM3D are merged into the lines they join
 *   (road-connectors.ts). A ramp shares the edge of its carriageway on a
 *   taper, a line of its own that lies on the carriageway's surface; its
 *   start is a join of one end (square, no cap, nothing trimmed).
 * - **Overlaps:** a ramp that still covers the edge of the road it joins, or
 *   of another ramp of the same junction, stays on that road's surface until
 *   the two part (road-overlaps.ts).
 * - **Junctions:** the ribbons meeting at a junction are trimmed back to
 *   where their edges meet the neighbouring ribbon's edge, and the hole is
 *   filled with one patch polygon (arm ends, the corner points between arms,
 *   an arc where arms leave a gap of more than 210°), so nothing overlaps.
 * - **Decks:** a road over another one that the data does not mark as a
 *   bridge gets a deck there (road-decks.ts), and a motorway where it lies
 *   above the terrain (road-off-terrain.ts).
 * - **Profile:** the terrain under the centreline every ~2 m (from a 2 m
 *   height grid, so the chunks' detail does not matter), near bridges,
 *   tunnels and under decks the line's own heights (road-heights.ts), smoothed with a
 *   Gaussian (σ from 4 m on narrow roads to 8 m on wide ones). A road is
 *   smoothed as one across its nodes: beyond a line end the samples go on
 *   along the line it continues on (the other line of a join, the through
 *   road of a junction: the straightest pair of arms within 60°, the wider
 *   and the same class first); where it stops they continue a straight-line
 *   fit of the line's own last 2σ. The cross-fall (bank) is the terrain's own
 *   slope across the road, smoothed over twice the σ, limited to 5 % and to a
 *   change of 0.5 % per metre, and continued across nodes in the direction of
 *   travel. Bridges use the line's own heights, lightly smoothed, without
 *   bank; tunnels (world packages) their own heights smoothed like a road's,
 *   without bank. At every node the lines meeting there are pinned to one
 *   height: a bridge's or a tunnel's own where one ends there, else the mean
 *   weighted by width² (short stubs less), with a smoothstep correction that
 *   fades out over 15–24 m. A junction is one plane that continues its
 *   through road (its grade along it and its bank across; a crossing of
 *   near-equal roads keeps both grades), else one fitted to its main roads;
 *   the arms follow the plane up to their trim (so the patch is flat) and
 *   bend back to their own profiles beyond with a continuous grade, over a
 *   vertical curve of at least TRANSITION_RADIUS. The profile is then
 *   thinned to knots where linear interpolation stays within 1 cm. The car
 *   rides on this profile and the ribbons are built from it, so both agree;
 *   small terrain errors, the 2–8 m terrain posts and chunk seams no longer
 *   shake the car, while real crests and slopes stay.
 */
import type { Rect } from '../lib/geometry.ts';
import type { Polyline3 } from './geopackage.ts';
import { goreAreas, mergeConnectors, type GoreSide, type Taper } from './road-connectors.ts';
import { taperLanes, type Widening } from './lane-tapers.ts';
import { splitDecks, type RawLine, type Span } from './road-decks.ts';
import { fade, ownHeightAt, ownHeightWeights } from './road-heights.ts';
import { openingsOf, type Opening } from './road-openings.ts';
import type { Lanes } from './road-lanes.ts';
import { armOrder, armPairs, CARRIAGEWAYS, chainFrom, followOverlap, FOLLOW_MAX, OVERLAP_REACH, clearOf, curveAt, neighbours, RETURN_MAX, softReach, heightsOf, surfaceOf, type Chain, type Heights, type Others } from './road-overlaps.ts';
import { shiftCarriageways } from './road-shift.ts';
import { laySlipLanes, type Slip } from './slip-lanes.ts';
import { centreStreets } from './street-shift.ts';
import { classWidthOf, clipPolyline, type ClippedLine, type MarkingStyle, type RoadLine } from './roads.ts';
import type { TerrainPosts } from './terrain.ts';
import { fitBores, flareAt, mostFlare, takeLanes, taperToTunnels, type Flare } from './tunnel-lanes.ts';
import { tubeSection, type TubeSection } from './tunnels.ts';
import { ROAD_SHOULDERS, type RoadSurface } from './types.ts';

export type P2 = [number, number];

/** Steepest cross-fall of a road, as a slope. */
export const MAX_BANK = 0.05;
/** Steepest change of a road's own cross-fall along it, per metre (0 to 5 % over 10 m). */
export const MAX_BANK_RATE = 0.005;
/** The cross-fall is smoothed over this many times the height's σ (the terrain beside a road is noisier than under it). */
const BANK_SMOOTHING = 2;
/**
 * Smallest radius of the vertical curve over which a junction arm bends from
 * the junction's plane back to its own grade, m (at 50 km/h about 3 m/s²; a
 * car leaves the ground over a crest only above about 87 km/h). Through roads
 * keep their own grade through the junction and need no bend.
 */
export const TRANSITION_RADIUS = 60;
/** A second through road at a junction shapes its plane when it is paved like the main one, at least this share of its width and at most 2 m narrower (neighbouring classes of street). */
const EQUAL_WIDTH = 0.6;
/** Steepest change of the cross-fall where an arm turns from the junction's plane to its own, per metre. */
const TRANSITION_BANK_RATE = 0.01;
/** A turn sharper than this between two lines (or inside one) makes a junction patch instead of a mitre. */
export const SHARP_TURN = Math.PI / 3;
const NODE_GRID = 0.02;
/** Spacing of the profile samples, m (at most). */
const PROFILE_STEP = 2;
/** Slope (rise per metre) of the cutting from a road up to higher ground beside it, and how far past the road's band it reaches, m. */
export const CUT_SLOPE = 1;
export const CUT_REACH = 12;
/** A road's own heights this far from the terrain, m: from the first on the terrain is less and less the road's surface, from the second on not at all. */
const OFF_TERRAIN = [0.5, 1.5] as const;
/** Open links at most this long with tunnel lines at both ends belong to the tunnel, m. */
const TUNNEL_LINK = 5;
/** Depth of a bridge deck (its drawn side faces), m: the terrain is kept at least this far under a deck. */
export const BRIDGE_DECK = 0.8;
/** Height (and bank × half width) error of the thinned profile, m. */
const PROFILE_TOLERANCE = 0.01;

/** `gore`: no node of the roads but a piece of the area between a ramp and its carriageway. */
export type NodeKind = 'end' | 'portal' | 'join' | 'junction' | 'gore';

export interface LineEnd {
  line: number;
  atStart: boolean;
}

/** A corner of a junction patch: position, road height, lateral coordinate (|u|, for the soft edge) and half width there. Of a gore: u from its middle, signed, and v along it. */
export interface PatchPoint {
  p: P2;
  h: number;
  u: number;
  hw: number;
  v?: number;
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
  /** The width of its class, where the drawn one was measured. */
  classWidth?: number;
  carried: boolean;
  /** In a tunnel: the profile follows the line's own heights, the terrain is not fitted to it. */
  tunnel?: boolean;
  /** The tunnel's name, where the data has one. */
  name?: string;
  /** A road of the OpenStreetMap import (roads.ts). */
  open?: boolean;
  /** A low tunnel's flat roof, this high over the deck, m (tunnel-roofs.ts). */
  roof?: number;
  /** In a tunnel: the room between the verge and the wall, m, where it is not TUBE_WALKWAY (tunnel-lanes.ts). */
  walkway?: number;
  /** Per end: how the road widens towards the tunnel that it goes on in there (tunnel-lanes.ts, `flareAt`). */
  flare?: [Flare | undefined, Flare | undefined];
  /** Where the lanes change: how its width goes over into that of the next line (lane-tapers.ts, `flareAt`). */
  widening?: Widening;
  /** Its last lanes are slip lanes (slip-lanes.ts). */
  slip?: Slip;
  /** Where the width changes at its start, for a slip lane: past the node or before it. */
  change?: 1 | -1;
  /** A ramp beside its gore, on the surface of its carriageway: the side of the ramp that the gore is on. */
  gore?: GoreSide;
  /** Its width is from OpenStreetMap: from its lanes, or a tagged one. */
  mapped?: true;
  /** Where its width comes from, when not from its class. */
  widthSource?: 'survey' | 'osm';
  /** The road comes from OpenStreetMap (roads.ts). */
  osm?: boolean;
  /** One carriageway of a divided street, drawn from its line to the right (street-shift.ts). */
  leftEdge?: true;
  /** The lanes that are painted, where OpenStreetMap counts them. */
  lanes?: Lanes;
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
  /** Where its edges run across a road it merges with (road-openings.ts). */
  openings?: Opening[];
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
/** The tube of a tunnel line. */
export const tubeOf = (l: NetLine): TubeSection => tubeSection(l.width, l.ext - l.hw, l.roof, l.walkway);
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
    ...(src.classWidth !== undefined ? { classWidth: src.classWidth } : {}),
    carried: src.carried,
    ...(src.tunnel ? { tunnel: true } : {}),
    ...(src.name ? { name: src.name } : {}),
    ...(src.open ? { open: true } : {}),
    ...(src.walkway !== undefined ? { walkway: src.walkway } : {}),
    ...(src.widthSource === 'lanes' || src.widthSource === 'tagged' ? { mapped: true, widthSource: 'osm' as const } : src.widthSource ? { widthSource: 'survey' as const } : {}),
    ...(src.osm ? { osm: true } : {}),
    ...(src.leftEdge ? { leftEdge: true } : {}),
    ...(src.lanes ? { lanes: src.lanes } : {}),
    ...(src.slip ? { slip: src.slip } : {}),
    ...(src.change ? { change: src.change } : {}),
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
        out.push({ src: l.src, pts: l.pts.slice(from, k + 1), zs: l.zs.slice(from, k + 1), cut: [from === 0 ? l.cut[0] : false, false], beyond: [from === 0 ? (l.beyond?.[0] ?? 0) : 0, 0] });
        from = k;
      }
    }
    out.push({ src: l.src, pts: l.pts.slice(from), zs: l.zs.slice(from), cut: [from === 0 ? l.cut[0] : false, l.cut[1]], beyond: [from === 0 ? (l.beyond?.[0] ?? 0) : 0, l.beyond?.[1] ?? 0] });
  }
  return out;
}

/** The lines as 2D points without repeats (closer than 1 cm), with their heights. */
function toRaw(src: RoadLine, piece: ClippedLine): RawLine | undefined {
  const pts: P2[] = [];
  const zs: number[] = [];
  for (let i = 0; i < piece.points.length; i += 3) {
    const p: P2 = [piece.points[i]!, piece.points[i + 1]!];
    if (pts.length && len(sub(p, pts[pts.length - 1]!)) < 0.01) continue;
    pts.push(p);
    zs.push(piece.points[i + 2]!);
  }
  return pts.length >= 2 ? { src, pts, zs, cut: [piece.cutStart, piece.cutEnd], beyond: piece.beyond } : undefined;
}

export interface NetworkOptions {
  /** Terrain height at (E, N), e.g. from a 2 m grid; NaN where unknown. */
  heightAt: (e: number, n: number) => number;
  /** The same where the heights are detailed enough to tell where a motorway leaves the ground (road-off-terrain.ts), else NaN; without it all are. */
  detailedAt?: (e: number, n: number) => number;
  /** Roads that are not part of the network but that its carriageways meet: they say where a carriageway lies (road-shift.ts). */
  beside?: readonly RoadLine[];
  /** Tunnel ends (E, N): a dead end there is square. */
  portals?: readonly P2[];
  /** How far the thinned profile may miss the smoothed one, m (default 1 cm; the national roads, on coarse heights, use more). */
  profileTolerance?: number;
}

/** Builds the network of `source` (its slip lanes laid, their connectors merged into the lines they join) inside `area` (the square plus a margin, so the profiles near its edge see beyond it). */
export function buildRoadNetwork(source: readonly RoadLine[], area: Rect, opts: NetworkOptions): RoadNetwork {
  const { lines } = laySlipLanes(source);
  const raw: RawLine[] = [];
  const centred = centreStreets([...lines, ...(opts.beside ?? [])]);
  const merged = mergeConnectors(centred.slice(0, lines.length), shiftCarriageways(centred).slice(0, lines.length));
  for (const src of merged.lines)
    for (const piece of clipPolyline(src.points, area)) {
      const r = toRaw(src, piece);
      if (r) raw.push(r);
    }
  const split = splitDecks(splitLines(raw), opts.heightAt, keyOf, opts.detailedAt, new Map(merged.tapers.flatMap((t) => t.pieces.map((p) => [p, t.hosts]))));
  const net: RoadNetwork = { lines: [], nodes: [] };
  /** The lines of the network made from each source line. */
  const madeFrom = new Map<RoadLine, number[]>();
  /** Where lines of the network run under a road that the data does not mark as a bridge. */
  const under = new Map<number, Span[]>();
  /** Where they leave the terrain. */
  const off = new Map<number, Span[]>();
  /** The decks of a motorway that the data does not mark. */
  const inferred = new Set<number>();
  for (const r of split) {
    const own = r.zs.every(Number.isFinite);
    const carried = (r.src.carried || !!r.deck) && own;
    // a tunnel without heights of its own cannot be placed under the terrain: it is left out
    if (r.src.tunnel && !own) continue;
    const line = makeLine({ ...r.src, carried }, r.pts, r.zs);
    if (line.length < 0.05) continue;
    (line as NetLine & { cut?: [boolean, boolean] }).cut = r.cut;
    const made = net.lines.push(line) - 1;
    if (r.under) under.set(made, r.under);
    if (r.off) off.set(made, r.off);
    if (r.deck && line.carried && r.src.motorway) inferred.add(made);
    madeFrom.set(r.src, [...(madeFrom.get(r.src) ?? []), made]);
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
  const square = new Set(merged.square.map(keyOf));
  for (const node of net.nodes) {
    if (node.ends.length === 1 && square.has(keyOf(node.p))) node.kind = 'join';
    else if (node.ends.length === 1) {
      const ext = net.lines[node.ends[0]!.line]!.ext;
      node.kind = portals.some((q) => len(sub(q, node.p)) <= ext + 2) ? 'portal' : 'end';
    } else if (node.ends.length === 2) {
      const [a, b] = node.ends.map((e) => outward(net, e));
      const turn = Math.acos(Math.max(-1, Math.min(1, -dot(a!, b!))));
      node.kind = turn <= SHARP_TURN ? 'join' : 'junction';
    } else node.kind = 'junction';
  }
  for (const node of net.nodes) if (node.kind === 'join' && node.ends.length === 2) setJoinOffsets(net, node);
  // a short open link between tunnel lines is part of the tunnel: swissTLM3D joins a tunnel's carriageways
  // inside the mountain with pieces of a metre or two that are not marked as tunnel, which made portals there
  const tunnelAt = (n: number, self: number): NetLine | undefined => (n >= 0 ? net.nodes[n]!.ends.map((e) => net.lines[e.line]!).find((o, k) => o.tunnel && net.nodes[n]!.ends[k]!.line !== self) : undefined);
  net.lines.forEach((l, i) => {
    if (l.tunnel || l.carried || l.length > TUNNEL_LINK || !l.zs.every(Number.isFinite)) return;
    const a = tunnelAt(l.nodes[0], i);
    const b = tunnelAt(l.nodes[1], i);
    if (!a || !b) return;
    l.tunnel = true;
    const name = a.name ?? b.name;
    if (name !== undefined) l.name = name;
    const walkway = a.walkway ?? b.walkway;
    if (walkway !== undefined) l.walkway = walkway;
    takeLanes(l, a, b);
  });
  fitBores(net);

  // ---- junction plan views (the trims), then the profiles
  const junctions = new Map<NetNode, JunctionGeometry>();
  /** Per arm of a junction: how far it follows the junction's plane. */
  const holds = new Map<string, number>();
  for (const node of net.nodes) {
    if (node.kind !== 'junction') continue;
    const plan = junctionGeometry(net, node, (l) => l.ext);
    junctions.set(node, plan);
    for (const { e, line, trim } of plan.arms) line.trim[e.atStart ? 0 : 1] = trim;
    // a measured width does not make the level part of a junction longer: on a slope that would break the grade of its roads more
    const level = node.ends.some((e) => net.lines[e.line]!.classWidth !== undefined) ? junctionGeometry(net, node, (l) => l.ext - l.hw + classWidthOf(l) / 2) : plan;
    for (const { e, line, trim } of level.arms) holds.set(endId(e), Math.min(trim, line.trim[e.atStart ? 0 : 1]));
  }
  widenGores(net, merged.tapers, madeFrom);
  taperLanes(net);
  taperToTunnels(net);
  const through = new Map<NetNode, [LineEnd, LineEnd][]>();
  for (const node of net.nodes) if (node.kind === 'join' || node.kind === 'junction') through.set(node, throughPairs(net, node));
  const next = continuations(through);
  // a deck that the data does not mark is no change of the road: it is smoothed over its ends
  for (const node of net.nodes) {
    const [a, b] = node.ends as [LineEnd, LineEnd];
    if (node.kind !== 'join' || node.ends.length !== 2 || !(inferred.has(a.line) || inferred.has(b.line))) continue;
    if ([a, b].some(({ line }) => !inferred.has(line) && (ownHeights(net.lines[line]!) || !net.lines[line]!.zs.every(Number.isFinite)))) continue;
    next.set(endId(a), b);
    next.set(endId(b), a);
  }
  const ownWeight = ownHeightWeights(net, under, off, opts.heightAt);
  const ground = (i: number, s: number, w: number): [number, number] => (ownHeights(net.lines[i]!) ? [ownHeightAt(net.lines[i]!, s), Number.NaN] : groundAt(net.lines[i]!, s, w, ownWeight(i, s), opts.heightAt));
  const dense = net.lines.map((l, i) => {
    const pad = profilePad(l);
    return denseProfile(net, i, ground, [chainBeyond(net, next, { line: i, atStart: true }, pad), chainBeyond(net, next, { line: i, atStart: false }, pad)]);
  });
  pinProfiles(net, dense, through, holds);
  layTapers(net, dense, smoothedHeights(net, ground, next), merged.tapers, madeFrom, through, next);
  net.lines.forEach((l, i) => (l.profile = thinProfile(dense[i]!, l.ext, opts.profileTolerance ?? PROFILE_TOLERANCE)));
  for (const node of net.nodes) {
    const e = node.ends[0]!;
    const l = net.lines[e.line]!;
    node.h = profileAt(l.profile, e.atStart ? 0 : l.length).h;
  }

  // ---- junction patches
  for (const [node, g] of junctions) junctionPatch(node, g);
  const inArea = (p: P2): boolean => p[0] >= area.minE && p[0] <= area.maxE && p[1] >= area.minN && p[1] <= area.maxN;
  for (const t of merged.tapers) if (t.gore) net.nodes.push(...gorePatches(net, t, t.hosts.flatMap((h) => madeFrom.get(h) ?? []), t.pieces.flatMap((p) => madeFrom.get(p) ?? [])).filter((n) => inArea(n.p)));

  // ---- the edges that open where roads merge: a ramp and its carriageway, the arms of a junction
  const merging = new Map<number, Set<number>>();
  const meet = (a: number, b: number): void => {
    for (const [i, j] of [[a, b], [b, a]] as const) if (i !== j) merging.set(i, (merging.get(i) ?? new Set()).add(j));
  };
  const made = (srcs: readonly RoadLine[]): number[] => srcs.flatMap((s) => madeFrom.get(s) ?? []);
  for (const t of merged.tapers) for (const a of made([...t.pieces, t.tail])) for (const b of made(t.hosts)) meet(a, b);
  for (const node of junctions.keys()) for (const a of node.ends) for (const b of node.ends) meet(a.line, b.line);
  // also of one that lies outside the area (its other arms may not even be read), so a road is painted the same in the next block
  const meeting = new Map<string, RoadLine[]>();
  for (const l of merged.lines) if (madeFrom.has(l)) for (const i of [0, l.points.length - 3]) {
    const p: P2 = [l.points[i]!, l.points[i + 1]!];
    if (p[0] >= area.minE && p[0] <= area.maxE && p[1] >= area.minN && p[1] <= area.maxN) continue;
    const k = keyOf(p);
    meeting.set(k, [...(meeting.get(k) ?? []), l]);
  }
  for (const arms of meeting.values()) for (const a of made(arms)) for (const b of made(arms)) meet(a, b);
  // the tip where two roads part can lie beside the line either goes on as
  const goesOnAs = (i: number): number[] => net.lines[i]!.nodes.flatMap((n) => (n >= 0 && net.nodes[n]!.kind === 'join' ? net.nodes[n]!.ends.map((e) => e.line) : [])).filter((j) => j !== i);
  for (const [a, others] of [...merging].map(([i, o]) => [i, [...o]] as const)) for (const b of others) for (const c of goesOnAs(b)) if (!goesOnAs(a).includes(c)) meet(a, c);
  for (const [i, others] of merging) {
    const openings = openingsOf(net.lines[i]!, [...others].map((o) => net.lines[o]!));
    if (openings.length) net.lines[i]!.openings = openings;
  }
  return net;
}

/** Gives the ramps beside their gores the width that they have there: from that of the slip lanes to their own (lane-tapers.ts goes on from there). */
function widenGores(net: RoadNetwork, tapers: readonly Taper<RoadLine>[], madeFrom: ReadonlyMap<RoadLine, number[]>): void {
  for (const { gore, pieces } of tapers) {
    if (!gore) continue;
    const path = gore.stations.map((x) => x.middle);
    const line = { pts: path, cum: path.reduce<number[]>((c, p, i) => [...c, i ? c[i - 1]! + len(sub(p, path[i - 1]!)) : 0], []) } as NetLine;
    for (const i of pieces.flatMap((p) => madeFrom.get(p) ?? [])) {
      const l = net.lines[i]!;
      const n = Math.max(1, Math.ceil(l.length / 5));
      l.gore = gore.side;
      l.widening = Array.from({ length: n + 1 }, (_, k): [number, number] => {
        const s = (l.length * k) / n;
        return [s, gore.widthAt(projectOnLine(line, pointAt(l, s)).s / line.cum[line.cum.length - 1]!) / 2 - l.hw];
      });
    }
  }
}

/** The surface between a ramp and its carriageway, as patches on theirs: from the edge line of the one to that of the other. */
function gorePatches(net: RoadNetwork, taper: Taper<RoadLine>, hosts: readonly number[], pieces: readonly number[]): NetNode[] {
  if (!hosts.length || !pieces.length) return [];
  const heights: Heights = (line, arr, s) => profileAt(net.lines[line]!.profile, s)[arr];
  const on = (roads: readonly number[], p: P2): number => surfaceOf(net, heights, roads, p, [1, 0]).h;
  // (also on the deck of a bridge that the data does not mark, road-decks.ts: it is drawn after the roads on the ground)
  const decks = hosts.map((i) => net.lines[i]!).filter((l) => l.carried);
  const onDeck = (p: P2): boolean => decks.some((l) => { const at = projectOnLine(l, p); return at.s > 0 && at.s < l.length && at.d < l.ext + flareAt(l, at.s); });
  return goreAreas(taper).map(({ carried, corners }): NetNode => {
    const patch = corners.map(({ p, u, v, ramp }): PatchPoint => ({ p, h: on(ramp ? pieces : hosts, p), u, v, hw: Math.abs(u) }));
    const mean = (of: (q: PatchPoint) => number): number => patch.reduce((sum, q) => sum + of(q), 0) / patch.length;
    return { p: [mean((q) => q.p[0]), mean((q) => q.p[1])], ends: [], kind: 'gore', h: mean((q) => q.h), patch, surface: 'paved', bridge: carried || corners.some(({ p }) => onDeck(p)) };
  });
}

/** Unit direction leaving `node` along the line of end e (towards a point up to 3 m along it, so a tiny first segment does not decide). */
export function outward(net: RoadNetwork, e: LineEnd): P2 {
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

export interface Dense {
  /** Sample spacing, m; samples at k · step for k = 0 … n (the last one at the line's length). */
  step: number;
  h: number[];
  b: number[];
}

/** Gaussian width of the profile smoothing, m. */
export const smoothingSigma = (line: Pick<NetLine, 'width' | 'classWidth' | 'carried'>): number => (line.carried ? 2 : Math.max(4, Math.min(8, classWidthOf(line))));

/** Whether a line keeps its own heights (a bridge or a tunnel): it holds the height at its ends, and the terrain is not fitted to it. */
export const ownHeights = (line: Pick<NetLine, 'carried' | 'tunnel'>): boolean => line.carried || !!line.tunnel;

/** Rank of a road at a junction: paved first, then the wider class (a measured width differs a little from line to line, which must not change what goes through). */
const roadRank = (l: NetLine): number => (l.surface === 'paved' ? 1000 : 0) + classWidthOf(l);

const endId = (e: LineEnd): string => `${e.line}:${e.atStart ? 0 : 1}`;

/**
 * The pairs of ground roads (not bridges or tunnels) that continue each other
 * through a node, best first: at a join its two lines; at a junction the
 * through roads, i.e. pairs of arms within 60° of straight on, taken greedily
 * by the lower rank of the two (paved, then wide), the same class and width,
 * then the straighter. A side road that ends at the junction is in no pair.
 */
function throughPairs(net: RoadNetwork, node: NetNode): [LineEnd, LineEnd][] {
  const ends = node.ends.filter((e) => !ownHeights(net.lines[e.line]!));
  const dirs = ends.map((e) => outward(net, e));
  const cands: { i: number; j: number; rank: number; same: boolean; turn: number }[] = [];
  for (let i = 0; i < ends.length; i++)
    for (let j = i + 1; j < ends.length; j++) {
      const turn = Math.acos(Math.max(-1, Math.min(1, -dot(dirs[i]!, dirs[j]!))));
      if (turn > SHARP_TURN) continue;
      const a = net.lines[ends[i]!.line]!;
      const b = net.lines[ends[j]!.line]!;
      cands.push({ i, j, rank: Math.min(roadRank(a), roadRank(b)), same: a.kind === b.kind && classWidthOf(a) === classWidthOf(b), turn });
    }
  cands.sort((x, y) => y.rank - x.rank || Number(y.same) - Number(x.same) || x.turn - y.turn);
  const used = new Set<number>();
  const out: [LineEnd, LineEnd][] = [];
  for (const c of cands) {
    if (used.has(c.i) || used.has(c.j)) continue;
    used.add(c.i);
    used.add(c.j);
    out.push([ends[c.i]!, ends[c.j]!]);
  }
  return out;
}

/** Per line end, the end of the line the road continues on through its node (both ways). */
function continuations(through: Map<NetNode, [LineEnd, LineEnd][]>): Map<string, LineEnd> {
  const next = new Map<string, LineEnd>();
  for (const pairs of through.values())
    for (const [a, b] of pairs) {
      next.set(endId(a), b);
      next.set(endId(b), a);
    }
  return next;
}

/** Samples beyond a line end needed by the smoothing, m. */
const profilePad = (line: NetLine): number => 3 * smoothingSigma(line) * (ownHeights(line) ? 1 : BANK_SMOOTHING) + PROFILE_STEP;

/** The roads that go on from line end e, in order, each with the end it is entered at, out to about `length` m (none where the road stops). */
function chainBeyond(net: RoadNetwork, next: Map<string, LineEnd>, e: LineEnd, length: number): LineEnd[] {
  const out: LineEnd[] = [];
  let total = 0;
  let cur = next.get(endId(e));
  const seen = new Set<number>();
  while (cur && total < length && !seen.has(cur.line)) {
    seen.add(cur.line);
    out.push(cur);
    total += net.lines[cur.line]!.length;
    cur = next.get(endId({ line: cur.line, atStart: !cur.atStart }));
  }
  return out;
}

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

/**
 * Limits the change between neighbouring values to `max`, symmetrically: the
 * mean of the largest such sequence below the values and the smallest above
 * them (values that already change slowly enough stay as they are).
 */
export function limitRate(values: number[], max: number): number[] {
  const n = values.length;
  const lo = values.slice();
  const hi = values.slice();
  for (let k = 1; k < n; k++) {
    lo[k] = Math.min(lo[k]!, lo[k - 1]! + max);
    hi[k] = Math.max(hi[k]!, hi[k - 1]! - max);
  }
  for (let k = n - 2; k >= 0; k--) {
    lo[k] = Math.min(lo[k]!, lo[k + 1]! + max);
    hi[k] = Math.max(hi[k]!, hi[k + 1]! - max);
  }
  return lo.map((v, k) => (v + hi[k]!) / 2);
}

/** Straight-line fit over `values[from … to]` (finite ones), as a function of the index; NaN when there are none. */
function lineFit(values: number[], from: number, to: number): (k: number) => number {
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let m = 0;
  for (let k = Math.max(0, from); k <= Math.min(values.length - 1, to); k++) {
    const v = values[k]!;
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
}

/**
 * Height and cross-fall (towards the line's left) under a ground road at arc
 * length s: the terrain's, or as far as `own` says (road-heights.ts) the
 * line's own height. The terrain's cross-fall holds where it is the road's
 * surface, not where the two differ (OFF_TERRAIN). `w`: how far to each side
 * the terrain's slope is measured.
 */
function groundAt(line: NetLine, s: number, w: number, own: number, heightAt: (e: number, n: number) => number): [number, number] {
  const p = pointAt(line, s);
  const left = leftOf(directionAt(line, s));
  const l = heightAt(p[0] + left[0] * w, p[1] + left[1] * w);
  const r = heightAt(p[0] - left[0] * w, p[1] - left[1] * w);
  const h = heightAt(p[0], p[1]);
  const bank = Number.isFinite(l) && Number.isFinite(r) ? (l - r) / (2 * w) : Number.NaN;
  if (own <= 0 && Number.isFinite(h)) return [h, bank];
  const z = ownHeightAt(line, s);
  if (!Number.isFinite(h)) return [z, bank];
  const off = Math.max(0, Math.min(1, (Math.abs(z - h) - OFF_TERRAIN[0]) / (OFF_TERRAIN[1] - OFF_TERRAIN[0])));
  return [h + (z - h) * own, off < 1 ? bank * (1 - own * off) : 0];
}

/**
 * The smoothed profile of a line every ≤ 2 m. Ground roads: the heights and
 * the cross-fall of `ground` (the terrain's, near structures the line's own);
 * beyond each end the samples go on along the road it continues on (a join,
 * the through road of a junction), so a road is smoothed as one across its
 * nodes, and where it stops they continue its own trend. Bridges and tunnels:
 * their own heights.
 */
function denseProfile(net: RoadNetwork, i: number, ground: (line: number, s: number, w: number) => [number, number], beyond: [LineEnd[], LineEnd[]]): Dense {
  const line = net.lines[i]!;
  const n = Math.max(1, Math.ceil(line.length / PROFILE_STEP));
  const step = line.length / n;
  const sigma = smoothingSigma(line);
  const own = ownHeights(line);
  const sigmaB = own ? sigma : BANK_SMOOTHING * sigma;
  const pad = Math.ceil((3 * Math.max(sigma, sigmaB)) / step);
  const w = Math.max(line.hw, 1.5);
  const hs: number[] = [];
  const bs: number[] = [];
  for (let k = 0; k <= n; k++) {
    const [h, b] = own ? [ownHeightAt(line, k * step), 0] : ground(i, k * step, w);
    hs.push(h);
    bs.push(b);
  }
  // beyond each end: the roads it continues on (in the sense of this line's left), as far as they go
  const ahead = (chain: LineEnd[], atStart: boolean): [number[], number[]] => {
    const h: number[] = [];
    const b: number[] = [];
    let c = 0;
    let at = 0;
    for (let k = 1; k <= pad; k++) {
      const d = k * step;
      while (c < chain.length && at + net.lines[chain[c]!.line]!.length < d) at += net.lines[chain[c++]!.line]!.length;
      const e = chain[c];
      if (!e) break;
      const [hh, bb] = ground(e.line, e.atStart ? d - at : net.lines[e.line]!.length - (d - at), w);
      h.push(hh);
      b.push(e.atStart === atStart ? -bb : bb);
    }
    return [h, b];
  };
  const [hBefore, bBefore] = ahead(beyond[0], true);
  const [hAfter, bAfter] = ahead(beyond[1], false);
  const H = [...Array<number>(pad - hBefore.length).fill(Number.NaN), ...hBefore.reverse(), ...hs, ...hAfter, ...Array<number>(pad - hAfter.length).fill(Number.NaN)];
  const B = [...Array<number>(pad - bBefore.length).fill(Number.NaN), ...bBefore.reverse(), ...bs, ...bAfter, ...Array<number>(pad - bAfter.length).fill(Number.NaN)];
  // where the samples stop: a bridge holds its end height; a road or tunnel continues its trend over its last 2σ
  // (the terrain past an end, a valley under the next bridge or a slope beside a dead end, must not bend it)
  const fit = Math.max(1, Math.min(n, Math.round((2 * sigma) / step)));
  const first = pad - hBefore.length;
  const last = pad + n + hAfter.length;
  const before = lineFit(H, first, first + fit);
  const after = lineFit(H, last - fit, last);
  for (let k = 0; k < first; k++) H[k] = line.carried ? H[first]! : before(k);
  for (let k = last + 1; k < H.length; k++) H[k] = line.carried ? H[last]! : after(k);
  const firstB = B.findIndex(Number.isFinite);
  const lastB = B.findLastIndex(Number.isFinite);
  for (let k = 0; k < B.length; k++) if (own || firstB < 0) B[k] = 0;
  else if (k < firstB) B[k] = B[firstB]!;
  else if (k > lastB) B[k] = B[lastB]!;
  const h = gaussian(H, sigma / step, pad);
  const b = gaussian(B, sigmaB / step, pad).map((v) => Math.max(-MAX_BANK, Math.min(MAX_BANK, v)));
  return { step, h, b: own ? b : limitRate(b, MAX_BANK_RATE * step) };
}

/**
 * The smoothed heights and cross-falls at a place, from samples at fixed
 * distances from it: exactly the same in every block, where a dense profile
 * has its samples elsewhere on a road that the network cuts. For decisions.
 */
function smoothedHeights(net: RoadNetwork, ground: (line: number, s: number, w: number) => [number, number], next: ReadonlyMap<string, LineEnd>): Heights {
  return (i, arr, s) => {
    const line = net.lines[i]!;
    const which = arr === 'h' ? 0 : 1;
    if (which && ownHeights(line)) return 0;
    const sigma = smoothingSigma(line) * (which ? BANK_SMOOTHING : 1);
    const w = Math.max(line.hw, 1.5);
    /** Past an end the road it goes on as; where it stops a deck holds its height and another road its trend. */
    const sample = (x: number): number => {
      let cur: LineEnd = { line: i, atStart: true };
      let at = x;
      let flip = 1;
      if (x < 0) {
        const on = next.get(endId(cur));
        if (!on) return which || line.carried ? sample(0) : 2 * sample(0) - sample(Math.min(-x, line.length));
        [cur, at, flip] = [on, -x, on.atStart ? -1 : 1];
      }
      for (let k = 0; at > net.lines[cur.line]!.length; k++) {
        const far = { line: cur.line, atStart: !cur.atStart };
        const on = k < 20 ? next.get(endId(far)) : undefined;
        const { length } = net.lines[cur.line]!;
        if (!on) {
          if (cur.line === i && !which && !line.carried) return 2 * sample(length) - sample(Math.max(0, 2 * length - x));
          at = length;
          break;
        }
        if (on.atStart === far.atStart) flip = -flip;
        at -= length;
        cur = on;
      }
      const v = ground(cur.line, cur.atStart ? at : net.lines[cur.line]!.length - at, w)[which];
      return which ? (Number.isFinite(v) ? v * flip : 0) : v;
    };
    let [sum, weights] = [0, 0];
    const n = Math.ceil((3 * sigma) / PROFILE_STEP);
    for (let k = -n; k <= n; k++) {
      const weight = Math.exp(-(((k * PROFILE_STEP) / sigma) ** 2) / 2);
      const v = sample(s + k * PROFILE_STEP);
      if (!Number.isFinite(v)) continue;
      sum += v * weight;
      weights += weight;
    }
    const mean = weights ? sum / weights : 0;
    return which ? Math.max(-MAX_BANK, Math.min(MAX_BANK, mean)) : mean;
  };
}

/** Peak curvature of `bend` per unit of grade change and length (1 + √2: the least any such blend can have). */
const BEND_PEAK = 1 + Math.SQRT2;
const BEND_KNEE = Math.SQRT1_2;
/**
 * Weight w(x), 1 at x = 0 and 0 from x = 1, such that x · w(x) has the least
 * possible curvature (± BEND_PEAK) with slope 1 at 0 and 0 at 1: a difference
 * in grade that starts at 0 is turned out over the unit length like a
 * vertical curve (two parabolas), with no kink at either end.
 */
function bend(x: number): number {
  if (x <= 0) return 1;
  if (x >= 1) return 0;
  const f = x <= BEND_KNEE ? x - (BEND_PEAK * x * x) / 2 : BEND_KNEE - (BEND_PEAK * BEND_KNEE * BEND_KNEE) / 2 + (1 - BEND_PEAK * BEND_KNEE) * (x - BEND_KNEE) + (BEND_PEAK * (x - BEND_KNEE) ** 2) / 2;
  return Math.max(0, f / x);
}

/**
 * Pins the profiles of the lines meeting at each node to one surface. At a
 * join or a bridge end: a common height and bank (none at a tunnel), as a
 * correction fading out along each line. At a junction: one plane through the node, which every arm
 * follows exactly up to where the junction patch trims it (so the patch is
 * that plane; with a measured width at most up to where the width of its class
 * would be trimmed, `holds`) and bends back from to its own profile, with its grade and bank
 * continuous, over a length that keeps the bend's radius at least
 * TRANSITION_RADIUS. The plane continues the through road (its grade along
 * it, its bank across; at a crossing of equal roads both grades), else it is
 * fitted to the main roads.
 */
function pinProfiles(net: RoadNetwork, dense: Dense[], through: Map<NetNode, [LineEnd, LineEnd][]>, holds: ReadonlyMap<string, number>): void {
  const endValue = (d: Dense, atStart: boolean, arr: 'h' | 'b'): number => (atStart ? d[arr][0]! : d[arr][d[arr].length - 1]!);
  const sampleAt = (values: number[], step: number, s: number): number => {
    const x = Math.max(0, Math.min(values.length - 1, s / step));
    const k = Math.min(values.length - 2, Math.floor(x));
    return k < 0 ? values[0]! : values[k]! + (values[k + 1]! - values[k]!) * (x - k);
  };
  /** Per line end: a plane to follow up to `hold` m from the node (junctions), else a shift at the node that fades out. */
  interface Pin {
    plane: boolean;
    hold: number;
    h: (s: number) => number;
    b: (s: number) => number;
  }
  const pins = new Map<string, Pin>();
  for (const node of net.nodes) {
    if (node.ends.length < 2) continue;
    // a bridge or a tunnel holds the height at its end; at a junction there all lines with own heights count, as they follow them
    // there (road-heights.ts). Wide and long roads weigh more than tracks and stubs
    const own = node.ends.filter((e) => ownHeights(net.lines[e.line]!));
    const structure = own.length > 0;
    const votes = !structure ? node.ends : node.kind === 'junction' ? node.ends.filter((e) => net.lines[e.line]!.zs.every(Number.isFinite)) : own;
    let sum = 0;
    let weights = 0;
    for (const e of votes) {
      const line = net.lines[e.line]!;
      const wgt = classWidthOf(line) ** 2 * Math.min(1, line.length / (2 * smoothingSigma(line)));
      sum += wgt * endValue(dense[e.line]!, e.atStart, 'h');
      weights += wgt;
    }
    let h0 = sum / weights;
    if (node.kind === 'junction') {
      const pairs = structure ? [] : (through.get(node) ?? []);
      let g: P2;
      if (pairs.length) ({ h0, g } = throughPlane(net, dense, node, pairs));
      else g = junctionGrade(net, dense, node);
      for (const e of node.ends) {
        const line = net.lines[e.line]!;
        pins.set(endId(e), {
          plane: true,
          hold: holds.get(endId(e))!,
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
      // the floor of a tunnel is level across (a tube has no cross-fall): the road comes to that before the mouth
      const avg = net.lines[e1.line]!.tunnel || net.lines[e2.line]!.tunnel ? 0 : (b1 + b2) / 2;
      bank = (e) => (e === e1 ? (e1.atStart ? -avg : avg) : e2.atStart ? avg : -avg);
    }
    for (const e of node.ends) {
      const b = bank(e);
      pins.set(endId(e), { plane: false, hold: 0, h: () => h0, b: () => b });
    }
  }
  net.lines.forEach((line, i) => {
    const d = dense[i]!;
    const n = d.h.length - 1;
    const ends = [true, false].map((atStart) => ({ atStart, pin: pins.get(endId({ line: i, atStart })) }));
    // a bend may use the line between the two held stretches
    const room = Math.max(1e-6, line.length - ends.reduce((r, e) => r + (e.pin?.hold ?? 0), 0));
    const base = Math.max(15, 3 * smoothingSigma(line));
    /** Per end, the length of the bend back to the line's own profile (from the heights, used for the bank too). */
    const bends = new Map<boolean, number>();
    for (const arr of ['h', 'b'] as const) {
      const orig = d[arr].slice();
      for (const { atStart, pin } of ends) {
        if (!pin) continue;
        const target = arr === 'h' ? pin.h : pin.b;
        const sHold = atStart ? pin.hold : line.length - pin.hold;
        const c = target(sHold) - sampleAt(orig, d.step, sHold);
        if (!pin.plane) {
          // the shift fades out, leaving the line's own grade at the node
          const ramp = Math.max(1e-6, Math.min(base, line.length - pin.hold));
          for (let k = 0; k <= n; k++) d[arr][k] = d[arr][k]! + c * fade((atStart ? k * d.step : line.length - k * d.step) / ramp);
          continue;
        }
        // beyond the held stretch the target goes on straight (heights at the plane's grade where the arm leaves it, the bank held),
        // so a bend in the line past the trim does not kink it; the grade change there sets the length of the bend back
        const sOf = (dist: number) => (atStart ? dist : line.length - dist);
        const along = (f: (s: number) => number, dist: number) => f(sOf(Math.max(0, Math.min(line.length, dist))));
        const ds = Math.min(d.step, 1);
        const back = pin.hold > 0.01 ? Math.min(ds, pin.hold) : -ds;
        const t0 = along(target, pin.hold);
        const tSlope = arr === 'h' ? (t0 - along(target, pin.hold - back)) / back : 0;
        if (arr === 'h') {
          const oSlope = (along((s) => sampleAt(orig, d.step, s), pin.hold + ds) - along((s) => sampleAt(orig, d.step, s), pin.hold - ds)) / (2 * ds);
          // the bend's curvature (BEND_PEAK · grade change / L) and the fading offset's (at most 6 · offset / L²) stay within 1 / TRANSITION_RADIUS
          const k = BEND_PEAK * Math.abs(tSlope - oSlope) * TRANSITION_RADIUS;
          bends.set(atStart, Math.min(room, Math.max(base, (k + Math.sqrt(k * k + 24 * Math.abs(c) * TRANSITION_RADIUS)) / 2)));
        }
        const L = arr === 'h' ? bends.get(atStart)! : Math.min(room, Math.max(bends.get(atStart) ?? base, (1.5 * Math.abs(c)) / TRANSITION_BANK_RATE));
        for (let k = 0; k <= n; k++) {
          const s = k * d.step;
          const dist = atStart ? s : line.length - s;
          if (dist <= pin.hold) {
            d[arr][k] = d[arr][k]! + target(s) - orig[k]!;
            continue;
          }
          const x = (dist - pin.hold) / L;
          if (x >= 1) continue;
          const diff = t0 + tSlope * (dist - pin.hold) - orig[k]!;
          // heights: the offset fades out and the grade difference bends out like a vertical curve; bank: one smooth fade
          d[arr][k] = d[arr][k]! + (arr === 'h' ? c * fade(x) + (diff - c) * bend(x) : diff * fade(x));
        }
      }
    }
  });
}

/** Motorways, expressways and their ramps, also those of an import; access roads are in it by `RoadLine.motorway`. */
const MOTORWAY_KINDS = new Set(['Autobahn', 'Autostrasse', 'Einfahrt', 'Ausfahrt', 'Raststaette']);

/** A ramp goes from the height of its taper to its own at no more than about this grade on top of its own, where it is long enough. */
const RAMP_GRADE = 0.05;
/** It does so within this distance, m: with the taper before it, that lies in the network of every block the ramp reaches (jobs.ts). */
const RAMP_REACH = 60;

/** Compares two lists of numbers, the first difference decides. */
const byNumbers = (a: readonly number[], b: readonly number[]): number => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i < 0 ? 0 : a[i]! - b[i]!;
};
/** Where the road of a taper is, whichever way it is stored: its ends, and that of the taper. */
const tailPlace = ({ tail: { points: p }, tailAtStart }: Taper<RoadLine>): number[] => {
  const ends = [[p[0]!, p[1]!], [p[p.length - 3]!, p[p.length - 2]!]] as const;
  return [...[...ends].sort(byNumbers).flat(), ...ends[tailAtStart ? 0 : 1]];
};

/**
 * Lays the tapers on the surface of the road they share (its cross-fall
 * carried on beyond its edge), so both are one surface where they overlap,
 * and brings the ramp that goes on from each to the taper's height and bank,
 * fading out along it; one on a bridge too, as the taper must not leave the
 * road's surface while the two still overlap.
 */
function layTapers(net: RoadNetwork, dense: Dense[], base: Heights, unsorted: readonly Taper<RoadLine>[], madeFrom: ReadonlyMap<RoadLine, number[]>, through: ReadonlyMap<NetNode, [LineEnd, LineEnd][]>, next: ReadonlyMap<string, LineEnd>): void {
  // by place: where roads lie on each other in a ring, the first one counts, and that must not be the first one of the file
  const tapers = unsorted.map((t) => ({ t, place: tailPlace(t) })).sort((a, b) => byNumbers(a.place, b.place)).map(({ t }) => t);
  const ofMotorway = new Set([...madeFrom].flatMap(([src, made]) => (src.motorway || MOTORWAY_KINDS.has(src.kind) ? made : [])));
  const laid = new Set(tapers.flatMap((t) => t.pieces.flatMap((p) => madeFrom.get(p) ?? [])));
  /** The lines that no way back goes on into: the tapers, and the carriageways. */
  const fixed = new Set([...laid, ...net.lines.flatMap((l, i) => (CARRIAGEWAYS.has(l.kind) ? [i] : []))]);
  /** `hosts` and the lines that they go on as. */
  const goingOn = (hosts: readonly number[]): number[] => [
    ...new Set(hosts.flatMap((line) => [true, false].flatMap((atStart) => chainFrom(net, { line, atStart }, FOLLOW_MAX + net.lines[line]!.length, new Set(), (e) => next.get(endId(e))).map((c) => c.line)))),
  ];
  /** Whether the road at `end` follows the surface of `hosts` where it lies beside them. */
  const follows = (end: LineEnd, hosts: readonly number[]): boolean => !CARRIAGEWAYS.has(net.lines[end.line]!.kind) && (ofMotorway.has(end.line) || hosts.some((h) => ofMotorway.has(h)));
  /** Keeps a road on the surface of `hosts`, and of what they go on as, where it starts on it (road-overlaps.ts). */
  const follow = (end: LineEnd, hosts: readonly number[], from = 0, on = true, others?: (chain: readonly number[]) => Others): boolean =>
    follows(end, hosts) && followOverlap(net, dense, base, { end, hosts: goingOn(hosts).filter((h) => h !== end.line), from, on, others }, fixed);
  const lay = (t: Taper<RoadLine>): void => {
    const hosts = t.hosts.flatMap((h) => madeFrom.get(h) ?? []);
    const pieces = t.pieces.flatMap((p) => madeFrom.get(p) ?? []);
    if (!hosts.length) return;
    for (const i of pieces) {
      const line = net.lines[i]!;
      const d = dense[i]!;
      for (let k = 0; k < d.h.length; k++) {
        const s = Math.min(line.length, k * d.step);
        const p = pointAt(line, s);
        const on = surfaceOf(net, heightsOf(dense), hosts, p, directionAt(line, s));
        d.h[k] = on.h;
        d.b[k] = on.b;
      }
    }
  };
  /** Where a taper meets its ramp: the ramp's end, and the taper's height, grade (over its last metres, away from the ramp's end) and bank there. */
  const meeting = (t: Taper<RoadLine>): RampEnd | undefined => {
    const tailPoint = t.tailAtStart ? 0 : t.tail.points.length - 3;
    const meet = keyOf([t.tail.points[tailPoint]!, t.tail.points[tailPoint + 1]!]);
    const endAt = (ids: readonly number[]): LineEnd | undefined => {
      for (const line of ids) for (const atStart of [true, false]) if (keyOf(net.lines[line]!.pts[atStart ? 0 : net.lines[line]!.pts.length - 1]!) === meet) return { line, atStart };
      return undefined;
    };
    const a = endAt(t.pieces.flatMap((p) => madeFrom.get(p) ?? []));
    const b = endAt(madeFrom.get(t.tail) ?? []);
    if (!a || !b) return undefined;
    const { h, b: bank, step } = dense[a.line]!;
    const last = (v: readonly number[], back = 0): number => (a.atStart ? v[Math.min(v.length - 1, back)]! : v[Math.max(0, v.length - 1 - back)]!);
    const back = Math.min(h.length - 1, Math.ceil(4 / step));
    // the two run on in one direction when one starts where the other ends
    return { ...b, h: last(h), grade: (last(h) - last(h, back)) / (back * step), bank: last(bank) * (a.atStart === b.atStart ? -1 : 1) };
  };
  const starts = tapers.flatMap((t) => (meeting(t) ? [{ t, end: meeting(t)! as LineEnd }] : []));
  const byHost = new Map<RoadLine, typeof starts>();
  for (const x of starts) for (const h of x.t.hosts) byHost.set(h, [...(byHost.get(h) ?? []), x]);
  /** The ramps that leave the same road as this one and keep their surface where they lie beside it, the one that all others follow first. */
  const larger = (t: Taper<RoadLine>, end: LineEnd): typeof starts =>
    [...new Set(t.hosts.flatMap((h) => byHost.get(h) ?? []))].filter((o) => o.t.tail !== t.tail && armOrder(net, end, o.end, () => 0) < 0).sort((x, y) => armOrder(net, y.end, x.end, () => 0));
  /** Lays the tapers of a road and brings the road to them. */
  const settle = (tail: RoadLine): void => {
    const own = byTail.get(tail) ?? [];
    own.forEach(lay);
    const ends = own.map(meeting).filter((e) => e !== undefined);
    for (const pieces of deckRuns(net, madeFrom.get(tail) ?? [])) {
      const met = ends.filter((e) => pieces.includes(e.line));
      const run: Chain = pieces.map((line) => ({ line, forward: true }));
      // a motorway's piece too short to come back on goes on into the next ones
      const isRamp = ofMotorway.has(pieces[0]!) && !CARRIAGEWAYS.has(net.lines[pieces[0]!]!.kind);
      const most = met.length === 1 && isRamp ? lengthen(run, met[0]!) : RETURN_MAX;
      const soft = isRamp ? met.map((e) => clearOf(net, base, e.atStart ? run : run.map(({ line, forward }) => ({ line, forward: !forward })).reverse(), level(own, run.map((c) => c.line)), 0, most)) : undefined;
      if (met.length) bringRun(run.map((c) => ({ ...c, road: net.lines[c.line]!, dense: dense[c.line]! })), met, soft);
    }
    // where the ramp and its road still overlap past the taper, they stay one surface
    for (const t of own) {
      const end = meeting(t);
      if (!end) continue;
      follow(end, t.hosts.flatMap((h) => madeFrom.get(h) ?? []), 0, true, (chain) => level(own, chain));
      for (const o of larger(t, end)) follow(end, [...o.t.pieces.flatMap((p) => madeFrom.get(p) ?? []), o.end.line], 0, true, (chain) => level(own, chain));
    }
  };
  const near = neighbours(net);
  /** The other roads that a run may lie level with: not those it leaves, nor what it goes on as. The ramps that leave them too count once they have parted (`follow` takes care of them before). */
  const level = (own: readonly Taper<RoadLine>[], run: readonly number[]): Others => {
    const hosts = own.flatMap((t) => t.hosts);
    const not = new Set([...run, ...laid]);
    for (const h of hosts.flatMap((h) => madeFrom.get(h) ?? [])) for (const atStart of [true, false]) for (const c of chainFrom(net, { line: h, atStart }, RETURN_MAX + net.lines[h]!.length, new Set(), (e) => next.get(endId(e)))) not.add(c.line);
    const beside = new Set(hosts.flatMap((h) => byHost.get(h) ?? []).flatMap((o) => madeFrom.get(o.t.tail) ?? []));
    for (const i of run) for (const n of net.lines[i]!.nodes) if (net.nodes[n]?.kind === 'join') for (const e of net.nodes[n]!.ends) not.add(e.line);
    return new Map(run.flatMap(near).filter((i) => !not.has(i) && net.lines[i]!.surface === 'paved' && !net.lines[i]!.tunnel).map((i) => [i, beside.has(i)]));
  };
  /**
   * Adds to a run the lines that go on from its end away from `met` until it
   * is RETURN_MAX long. Where the road comes to another taper, the stretch
   * that the way back from there can use stays free. Returns how far the way
   * back of this one may reach.
   */
  const lengthen = (run: Chain, met: LineEnd): number => {
    const far = (met.atStart ? run[run.length - 1]! : run[0]!).line;
    const lengthOf = (chain: Chain): number => chain.reduce((sum, c) => sum + net.lines[c.line]!.length, 0);
    const own = lengthOf(run);
    if (net.lines[far]!.trim[met.atStart ? 1 : 0] > 0 || own >= RETURN_MAX) return RETURN_MAX;
    const on = chainFrom(net, { line: far, atStart: met.atStart }, 2 * RETURN_MAX, fixed);
    const last = on[on.length - 1];
    const node = last && net.nodes[net.lines[last.line]!.nodes[last.forward ? 1 : 0]];
    const taper = node?.kind === 'join' && node.ends.some((e) => e.line !== last!.line && laid.has(e.line));
    const room = taper ? own + lengthOf(on.slice(1)) - RETURN_MAX : RETURN_MAX;
    if (room < Math.max(own, RAMP_REACH)) return RETURN_MAX;
    for (const c of chainFrom(net, { line: far, atStart: met.atStart }, RETURN_MAX, fixed).slice(1)) {
      if (run.some((r) => r.line === c.line) || net.lines[c.line]!.surface !== 'paved') break;
      if (met.atStart) run.push(c);
      else run.unshift({ line: c.line, forward: !c.forward });
    }
    return Math.min(RETURN_MAX, room);
  };
  const byTail = new Map<RoadLine, Taper<RoadLine>[]>();
  for (const t of tapers) byTail.set(t.tail, [...(byTail.get(t.tail) ?? []), t]);
  // the arms of a junction that leave it side by side
  const outer = (e: LineEnd): boolean => net.lines[e.line]!.surface === 'paved' && !net.lines[e.line]!.tunnel;
  const looked = (n: number): boolean => net.nodes[n]!.kind === 'junction' && net.nodes[n]!.ends.some((e) => ofMotorway.has(e.line));
  const rank = (e: LineEnd): number => {
    // (the two ends of one through road are equal: which one comes first in its pair depends on the order of the data)
    const pairs = through.get(net.nodes[net.lines[e.line]!.nodes[e.atStart ? 0 : 1]]!) ?? [];
    return pairs.findIndex((pair) => pair.some((x) => endId(x) === endId(e))) + 1 || pairs.length + 1;
  };
  /** The arms of junctions that follow others, each with those. */
  const arms = new Map<string, { end: LineEnd; hosts: LineEnd[] }>();
  net.nodes.forEach((_, n) => {
    if (!looked(n)) return;
    for (const [a, b] of armPairs(net, n, looked)) {
      if (!outer(a) || !outer(b) || dot(outward(net, a), outward(net, b)) <= 0) continue;
      const [small, large] = armOrder(net, a, b, rank) < 0 ? [a, b] : [b, a];
      if (!follows(small, [large.line])) continue;
      const arm = arms.get(endId(small)) ?? { end: small, hosts: [] };
      arm.hosts.push(large);
      arms.set(endId(small), arm);
    }
  });

  /** One road laid on others: the lines it may move, and those it lies on, which are finished before it. */
  interface Step {
    moves: readonly number[];
    needs: readonly number[];
    taper: boolean;
    run: () => void;
  }
  const linesOf = (roads: readonly RoadLine[]): number[] => roads.flatMap((l) => madeFrom.get(l) ?? []);
  const reachOf = (end: LineEnd): number[] => chainFrom(net, end, OVERLAP_REACH, fixed).map((c) => c.line);
  const steps: Step[] = [...byTail].map(([tail, own]) => {
    const ends = starts.filter((x) => x.t.tail === tail);
    const motorway = ends.filter((x) => follows(x.end, linesOf(x.t.hosts)));
    return {
      taper: true,
      moves: [...linesOf([...own.flatMap((t) => t.pieces), tail]), ...motorway.flatMap((x) => reachOf(x.end))],
      needs: [...linesOf(own.flatMap((t) => t.hosts)), ...motorway.flatMap((x) => goingOn(linesOf(x.t.hosts))), ...ends.flatMap((x) => larger(x.t, x.end).flatMap((o) => linesOf([...o.t.pieces, o.t.tail])))],
      run: () => settle(tail),
    };
  });
  // an arm that is a ramp from somewhere else comes from there first: its last metres before the junction are the ones that it shares here
  const armPlace = (e: LineEnd): number[] => [...net.nodes[net.lines[e.line]!.nodes[e.atStart ? 0 : 1]]!.p, ...outward(net, e)];
  for (const { end, hosts } of [...arms.values()].map((arm) => ({ ...arm, place: armPlace(arm.end) })).sort((a, b) => byNumbers(a.place, b.place))) {
    const from = net.lines[end.line]!.trim[end.atStart ? 0 : 1];
    const inOrder = hosts.sort((x, y) => armOrder(net, y, x, rank)).map((h) => h.line);
    steps.push({
      taper: false,
      moves: reachOf(end),
      needs: goingOn(inOrder),
      // on all of them at once, the nearest one at each place; else on the first one that it can follow
      run: () => void (follow(end, inOrder, from, false) || (inOrder.length > 1 && inOrder.some((h) => follow(end, [h], from, false)))),
    });
  }
  const movers = new Map<number, Step[]>();
  for (const x of steps) for (const line of new Set(x.moves)) movers.set(line, [...(movers.get(line) ?? []), x]);
  const started = new Set<Step>();
  /** Finishes the lines that a road lies on, then lays it. Roads that lie on each other in a ring start with the one that is asked for first. */
  const perform = (x: Step): void => {
    if (started.has(x)) return;
    started.add(x);
    if (!x.taper) for (const line of x.moves) for (const m of movers.get(line)!) if (m.taper) perform(m);
    for (const line of x.needs) for (const m of movers.get(line) ?? []) perform(m);
    x.run();
  };
  steps.forEach(perform);
}

/** The pieces of one source line (in its order) in runs that only the ends of decks part (road-decks.ts): one road all the same. */
function deckRuns(net: RoadNetwork, pieces: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const i of pieces) {
    const run = runs[runs.length - 1];
    const before = run && net.lines[run[run.length - 1]!]!;
    const line = net.lines[i]!;
    const node = before && before.nodes[1] >= 0 && before.nodes[1] === line.nodes[0] ? net.nodes[line.nodes[0]] : undefined;
    if (run && node?.kind === 'join' && node.ends.length === 2 && before!.carried !== line.carried) run.push(i);
    else runs.push([i]);
  }
  return runs;
}

/** Brings a run of pieces to the tapers at its ends as one ramp (`bringRamp`), decks included. The pieces that a taper meets lie in the run's direction (`forward`). */
function bringRun(run: readonly { road: NetLine; dense: Dense; forward: boolean }[], ends: readonly RampEnd[], soft?: readonly number[]): void {
  if (run.length === 1) return bringRamp(run[0]!.road, run[0]!.dense, ends, soft);
  const [first, last] = [run[0]!, run[run.length - 1]!];
  const from = run.map((_, i) => run.slice(0, i).reduce((s, c) => s + c.road.length, 0));
  const length = from[from.length - 1]! + last.road.length;
  /** Where `s` along the run lies on its piece i, and the other way round. */
  const along = (i: number, s: number): number => (run[i]!.forward ? s : run[i]!.road.length - s);
  const sense = (i: number, arr: 'h' | 'b'): number => (arr === 'b' && !run[i]!.forward ? -1 : 1);
  const pieceAt = (s: number): number => Math.max(0, from.findLastIndex((f) => f <= s));
  const n = Math.max(1, Math.ceil(length / PROFILE_STEP));
  const step = length / n;
  const sampled = (arr: 'h' | 'b'): number[] => Array.from({ length: n + 1 }, (_, k) => {
    const i = pieceAt(k * step);
    return denseAt(run[i]!.dense, arr, along(i, k * step - from[i]!)) * sense(i, arr);
  });
  const whole: Dense = { step, h: sampled('h'), b: sampled('b') };
  const before: Dense = { step, h: [...whole.h], b: [...whole.b] };
  bringRamp({ ...first.road, carried: false, length, trim: [first.road.trim[first.forward ? 0 : 1], last.road.trim[last.forward ? 1 : 0]] }, whole, ends, soft);
  // each piece moves by what the ramp moved, so what the curve does not reach stays exactly as it was
  run.forEach(({ dense: d }, i) => {
    for (const arr of ['h', 'b'] as const)
      d[arr] = d[arr].map((v, k) => {
        const s = from[i]! + along(i, k * d.step);
        return v + (denseAt(whole, arr, s) - denseAt(before, arr, s)) * sense(i, arr);
      });
  });
}

/** An end of a ramp at its taper, and the taper's height, grade (leading into the ramp) and bank there (in the ramp's own left sense). */
interface RampEnd extends LineEnd {
  h: number;
  grade: number;
  bank: number;
}

/**
 * Brings a ramp to the tapers at its ends. Its first metres are one curve
 * from the taper's height and grade to the ramp's own, whatever dip the
 * ground has in between; where the ramp really lies at another height that
 * takes longer. A ramp too short for the curves of both its ends is one curve
 * from taper to taper. On a motorway the curves are
 * longer (`softReach`), up to `soft` m from each end.
 */
function bringRamp(ramp: NetLine, d: Dense, ends: readonly RampEnd[], soft?: readonly number[]): void {
  const own = { ...d, h: [...d.h], b: [...d.b] };
  const at = (e: RampEnd, s: number): number => denseAt(own, 'h', e.atStart ? s : ramp.length - s);
  const ownGrade = (e: RampEnd, s: number): number => {
    const [s0, s1] = [Math.max(0, s - 2), Math.min(ramp.length, s + 2)];
    return (at(e, s1) - at(e, s0)) / (s1 - s0);
  };
  const reaches = ends.map((e) => {
    const most = Math.max(1e-6, Math.min(RAMP_REACH, ramp.length - ramp.trim[e.atStart ? 1 : 0]));
    let reach = Math.min(most, Math.max(15, 3 * smoothingSigma(ramp)));
    while (reach < most && Math.abs(at(e, reach) - e.h - ownGrade(e, reach) * reach) > RAMP_GRADE * reach) reach = Math.min(most, reach + 2);
    return reach;
  });
  if (soft) {
    // for higher speeds a longer and softer curve, as far as both ends leave room for it
    const longer = ends.map((e, i) => {
      const most = Math.max(reaches[i]!, Math.min(soft[i]!, ramp.length - ramp.trim[e.atStart ? 1 : 0]));
      return softReach(reaches[i]!, most, e.h, e.grade, e.bank - denseAt(own, 'b', e.atStart ? 0 : ramp.length), (s) => at(e, s), (s) => ownGrade(e, s));
    });
    const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
    const [short, long] = [sum(reaches), sum(longer)];
    const share = long <= ramp.length ? 1 : Math.max(0, (ramp.length - short) / (long - short));
    longer.forEach((x, i) => (reaches[i] = reaches[i]! + (x - reaches[i]!) * share));
  }
  const start = ends.find((e) => e.atStart);
  const end = ends.find((e) => !e.atStart);
  if (start && end && reaches.reduce((a, b) => a + b, 0) > ramp.length + 1e-6) {
    for (let k = 0; k < d.h.length; k++) {
      const x = Math.min(1, (k * d.step) / ramp.length);
      d.h[k] = curveAt(x, ramp.length, start.h, start.grade, end.h, -end.grade);
      d.b[k] = start.bank * fade(x) + end.bank * (1 - fade(x));
    }
    return;
  }
  ends.forEach((e, i) => {
    const reach = reaches[i]!;
    const [h1, g1] = [at(e, reach), ownGrade(e, reach)];
    for (let k = 0; k < d.h.length; k++) {
      const x = Math.max(0, (e.atStart ? k * d.step : ramp.length - k * d.step) / reach);
      if (x >= 1) continue;
      d.h[k] = curveAt(x, reach, e.h, e.grade, h1, g1);
      d.b[k] = own.b[k]! + (e.bank - own.b[k]!) * fade(x);
    }
  });
}

/** A dense profile's height or bank at arc length s. */
export function denseAt(d: Dense, arr: 'h' | 'b', s: number): number {
  const v = d[arr];
  const x = Math.max(0, Math.min(v.length - 1, s / d.step));
  const k = Math.min(v.length - 2, Math.floor(x));
  return v[k]! + (v[k + 1]! - v[k]!) * (x - k);
}

/**
 * The plane of a junction with through roads: through the node at their mean
 * height, with each through road's grade along it (least squares over both
 * its arms near the node, which were smoothed as one road) and the main one's
 * bank across it. A second through road counts where it is the main one's
 * near equal (EQUAL_WIDTH), so a crossing of such roads keeps both grades.
 * At most 30 %.
 */
function throughPlane(net: RoadNetwork, dense: Dense[], node: NetNode, pairs: [LineEnd, LineEnd][]): { h0: number; g: P2 } {
  const main = pairs[0]!;
  const lineOf = (e: LineEnd) => net.lines[e.line]!;
  const surface = (e: LineEnd) => lineOf(e).surface === 'paved';
  const width = Math.min(...main.map((e) => classWidthOf(lineOf(e))));
  const equal = (e: LineEnd) => surface(e) === surface(main[0]!) && classWidthOf(lineOf(e)) >= Math.max(EQUAL_WIDTH * width, width - 2);
  const used = pairs.filter((p, i) => i === 0 || p.every(equal));
  let a11 = 0;
  let a12 = 0;
  let a22 = 0;
  let r1 = 0;
  let r2 = 0;
  let hs = 0;
  let count = 0;
  const route = ([a, b]: [LineEnd, LineEnd]): P2 => unit(sub(outward(net, b), outward(net, a)));
  for (const pair of used) {
    const dir = route(pair);
    const fit = { sx: 0, sy: 0, sxx: 0, sxy: 0, m: 0 };
    for (const e of pair) {
      const line = lineOf(e);
      const d = dense[e.line]!;
      const n = d.h.length - 1;
      const reach = Math.min(0.9 * line.length, Math.max(6, 2 * line.trim[e.atStart ? 0 : 1]));
      for (let k = 0; k * d.step <= reach; k++) {
        const x = dot(dir, sub(pointAt(line, e.atStart ? k * d.step : line.length - k * d.step), node.p));
        const y = d.h[e.atStart ? k : n - k]!;
        fit.sx += x;
        fit.sy += y;
        fit.sxx += x * x;
        fit.sxy += x * y;
        fit.m++;
      }
      hs += e.atStart ? d.h[0]! : d.h[n]!;
      count++;
    }
    const den = fit.m * fit.sxx - fit.sx * fit.sx;
    const grade = den > 1e-9 ? (fit.m * fit.sxy - fit.sx * fit.sy) / den : 0;
    a11 += dir[0] * dir[0];
    a12 += dir[0] * dir[1];
    a22 += dir[1] * dir[1];
    r1 += grade * dir[0];
    r2 += grade * dir[1];
  }
  // across the main road: its own bank, in the frame of travel from its first arm into its second
  const [a, b] = main;
  const nrm = leftOf(route(main));
  const bankOf = (e: LineEnd, outgoing: boolean): number => endBank(dense[e.line]!, e.atStart) * (e.atStart === outgoing ? 1 : -1);
  const bank = (bankOf(a, false) + bankOf(b, true)) / 2;
  const eps = 0.01;
  a11 += eps * nrm[0] * nrm[0];
  a12 += eps * nrm[0] * nrm[1];
  a22 += eps * nrm[1] * nrm[1];
  r1 += eps * bank * nrm[0];
  r2 += eps * bank * nrm[1];
  const det = a11 * a22 - a12 * a12;
  let g: P2 = [(a22 * r1 - a12 * r2) / det, (a11 * r2 - a12 * r1) / det];
  const l = len(g);
  if (l > 0.3) g = mul(g, 0.3 / l);
  return { h0: hs / count, g };
}

/** The bank of a dense profile at its start or end. */
const endBank = (d: Dense, atStart: boolean): number => (atStart ? d.b[0]! : d.b[d.b.length - 1]!);

/**
 * Slope vector (dh/dE, dh/dN) of the plane of a junction without through
 * roads, or where a bridge or a tunnel ends: fitted to the main roads'
 * profiles over the first metres from the node (next to a structure they are
 * the lines' own heights, so all arms agree), with a little ridge so a direction no
 * main road runs in stays level; at most 30 %.
 */
function junctionGrade(net: RoadNetwork, dense: Dense[], node: NetNode): P2 {
  const top = Math.max(...node.ends.map((e) => roadRank(net.lines[e.line]!)));
  let sxx = 1;
  let sxy = 0;
  let syy = 1;
  let sxh = 0;
  let syh = 0;
  for (const e of node.ends) {
    const line = net.lines[e.line]!;
    if (roadRank(line) < top) continue;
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

/** The plan view of junction `node`, with its lines `half(line)` wide to each side. */
function junctionGeometry(net: RoadNetwork, node: NetNode, half: (line: NetLine) => number): JunctionGeometry {
  const arms = node.ends.map((e) => {
    const line = net.lines[e.line]!;
    const d = outward(net, e);
    return { e, line, d, n: leftOf(d), h: half(line), angle: Math.atan2(d[1], d[0]), trim: 0 };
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

/** Grade of the profile at a line end going out past it (over its first or last 2 m): positive where the road rises towards the end. */
function outwardGrade(line: NetLine, atStart: boolean): number {
  const d = Math.min(2, line.length);
  if (d <= 0) return 0;
  const p = line.profile;
  return atStart ? (profileAt(p, 0).h - profileAt(p, d).h) / d : (profileAt(p, line.length).h - profileAt(p, line.length - d).h) / d;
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
 * plus half a post spacing of a ground road are set just below
 * its surface (lowered or raised), posts up to one and a half spacings
 * further out are only lowered (to the road's plane, its cross-fall carried
 * on), so no terrain triangle under the drawn road rises above it, and
 * past that higher ground comes down to the road at CUT_SLOPE (a cutting,
 * not a wall stepped along the post grid), except under another road. Under a
 * bridge deck (to the same reach, not past its ends) the posts are only
 * lowered, to BRIDGE_DECK under the deck, so a hillside never covers it (a
 * bridge out of a tunnel mouth) and a valley below stays as it is. Where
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
  const lower = new Float64Array(count).fill(Infinity);
  const cut = new Float64Array(count).fill(Infinity);
  for (const line of net.lines) {
    if (line.tunnel) continue;
    const band = line.ext + mostFlare(line) + 1.5 * spacing;
    const reach = band + (line.carried ? 0 : CUT_REACH);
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
          const along = dot(ap, ab) / l;
          const beyond = i === 0 && along < 0 ? -along : i === line.pts.length - 2 && along > l ? along - l : 0;
          const end = i === 0 && along < 0 ? 0 : 1;
          if (beyond > 0 && !fitsPast[end]) continue;
          const idx = j * (posts.nx + 1) + k;
          if (line.carried) {
            // under a bridge the terrain is only lowered, to below the deck: a hillside (a tunnel mouth, an abutment's slope) must not cover it
            if (beyond === 0) lower[idx] = Math.min(lower[idx]!, k0.h - Math.abs(k0.b) * line.ext - BRIDGE_DECK - sink);
            continue;
          }
          // past a dead end the posts go down with the end's grade; past a node with other roads (a junction's plane) the grade carries on
          const past = beyond > 0 ? beyond * (dropsPast[end] ? -Math.abs(outwardGrade(line, end === 0)) : outwardGrade(line, end === 0)) : 0;
          const target = k0.h + k0.b * (cross(ab, ap) / l) - sink + past;
          if (d <= line.ext + flareAt(line, line.cum[i]! + t * l) + insideReach) inside[idx] = Math.min(inside[idx]!, target);
          else if (d <= band) lower[idx] = Math.min(lower[idx]!, target);
          // beyond the band a cutting: the ground higher than the road comes down to it at CUT_SLOPE, not in one step
          else cut[idx] = Math.min(cut[idx]!, target + CUT_SLOPE * (d - band));
        }
    }
  }
  let changed = 0;
  const hs = posts.heights;
  for (let i = 0; i < count; i++) {
    let h = hs[i]!;
    if (inside[i]! < Infinity) h = inside[i]!;
    // no cutting under another road: a road on an embankment, up to its deck over the lower one, keeps its ground
    else if (cut[i]! < h) h = cut[i]!;
    if (lower[i]! < h) h = lower[i]!;
    if (h !== hs[i]) {
      hs[i] = h;
      changed++;
    }
  }
  return changed;
}

/** What the tunnel tube takes beyond its inside: the lining over the crown, and the skirt beside the walls (viewer/src/tunnel-mesh.ts), m. */
const TUBE_LINING = 0.5;
const TUBE_OUTSIDE = 2;

/**
 * How deep a terrain tile's skirt may hang under each of its border posts
 * (`border`, as terrain-format's skirtBorder lists them) without showing
 * inside a road tunnel: the skirt hides the cracks between tiles of
 * different detail, but where a tile edge crosses a tunnel near a portal it
 * would hang through the tube as a curtain of grass. Over a tunnel (within
 * the tube's width and one post spacing, as the skirt runs straight from
 * post to post) it ends above the tube's crown, or at the post where the
 * ground is lower than that (the portal's mouth); elsewhere it is `skirt`.
 */
export function skirtDepths(posts: TerrainPosts, nets: RoadNetwork[], skirt: number, border: [number, number][]): Float64Array {
  const spacing = Math.max((posts.rect.maxE - posts.rect.minE) / posts.nx, (posts.rect.maxN - posts.rect.minN) / posts.ny);
  const out = new Float64Array(border.length).fill(skirt);
  for (const net of nets)
    for (const line of net.lines) {
      if (!line.tunnel) continue;
      const sec = tubeOf(line);
      const reach = sec.halfWidth + TUBE_OUTSIDE + spacing;
      border.forEach(([i, j], k) => {
        const p = posts.post(i, j);
        for (let s = 0; s + 1 < line.pts.length; s++) {
          const a = line.pts[s]!;
          const ab = sub(line.pts[s + 1]!, a);
          const l = len(ab);
          if (l === 0) continue;
          const ap = sub(p, a);
          const t = Math.max(0, Math.min(1, dot(ap, ab) / (l * l)));
          if (len(sub(ap, mul(ab, t))) > reach) continue;
          const crown = profileAt(line.profile, line.cum[s]! + t * l).h + sec.height + TUBE_LINING;
          out[k] = Math.min(out[k]!, Math.max(0, posts.height(i, j) - crown));
        }
      });
    }
  return out;
}
