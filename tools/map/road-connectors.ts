/**
 * swissTLM3D connectors (`RoadLine.connector`): short sideways lines that only
 * tie the end of one road to the line of another (a ramp to the motorway's
 * line, a side road to the middle of a wide one). They are no roads. This
 * merges each into the lines it joins:
 *
 * - **Taper:** the road that ends (the tail) runs alongside the other (the
 *   host): a ramp, a merge, the two halves of a road that splits. The tail
 *   goes on beside the host as a taper that starts inside the host, on its
 *   edge at the tail's side, and moves out to the tail's own end.
 *   A ramp of a motorway with a slip lane begins on that lane instead, 20 to
 *   220 m before its end (`gore`, slip-lanes.ts).
 * - **Straight:** the tail meets the host at an angle (a T-junction), is a
 *   path, or lies in a tunnel: its last metres are straightened to the node.
 *   Where a road splits it stays where it is, and its two halves come to it.
 * - **Link:** other roads go on at both ends, only one side is in a tunnel,
 *   or the tail would have to turn back: the connector becomes a short piece
 *   of the smaller road.
 *
 * A connector with no road at one end is left out.
 */
import type { Polyline3 } from './geopackage.ts';
import { smoothstep } from './road-shift.ts';
import { NO_GORE, type Gore } from './slip-lanes.ts';
import type { RoadSurface } from './types.ts';

type P2 = [number, number];
type P3 = [number, number, number];

/** What the merge needs of a line. */
export interface MergeLine {
  points: Polyline3;
  width: number;
  /** With lanes from OpenStreetMap: which of two roads is the larger one is still said by the class. */
  classWidth?: number;
  lanes?: readonly [number, number];
  markings?: string;
  slip?: unknown;
  surface: RoadSurface;
  carried: boolean;
  tunnel?: boolean;
  connector?: boolean;
  gore?: readonly [Gore | undefined, Gore | undefined];
}

/** The area between a ramp and its carriageway, from its tip on. */
export interface GoreShape {
  /** At each place of the taper: the middle of the ramp, the direction to the ramp's side there, how far from the middle the edge line of the carriageway is, and whether the carriageway is on a bridge. */
  stations: { middle: P2; out: P2; edge: number; carried: boolean }[];
  /** The width of the ramp, by its share of the way from the tip on, m. */
  widthAt: (share: number) => number;
  /** The edge line of the ramp that borders the gore, from the edge of the ramp on, m. */
  inset: number;
  /** The side of the ramp that the gore is on, in the direction of travel. */
  side: GoreSide;
}
/** 1: on the left of a ramp, which leaves its carriageway on the right; −1: on the right. */
export type GoreSide = 1 | -1;

export interface Taper<T> {
  /** Its pieces, one per stretch of host on the ground or on a bridge. */
  pieces: T[];
  /** The host's lines beside it: its heights are theirs. */
  hosts: T[];
  tail: T;
  /** Whether the taper meets the start of the tail. */
  tailAtStart: boolean;
  /** Beside a slip lane. */
  gore?: GoreShape;
}

/** A narrower gore is only its lines, m. */
const GORE_LEAST = 0.3;
/** Length of a piece of a gore, in stations of the taper. */
const GORE_PIECE = 2;

/**
 * The pieces of a gore, each with four corners: from the edge line of the
 * carriageway to that of the ramp. `u` is the way from its middle, `v` the way
 * along it, in the direction of travel, m.
 */
export function goreAreas(taper: Pick<Taper<unknown>, 'gore' | 'tailAtStart'>): { carried: boolean; corners: { p: P2; u: number; v: number; ramp: boolean }[] }[] {
  if (!taper.gore) return [];
  const { stations, widthAt, inset } = taper.gore;
  const n = stations.length - 1;
  let from = 0;
  const across = stations.map(({ middle, out, edge }, k) => {
    if (k) from += Math.hypot(middle[0] - stations[k - 1]!.middle[0], middle[1] - stations[k - 1]!.middle[1]);
    const near = widthAt(k / n) / 2 - inset;
    const width = edge - near;
    const at = (d: number): P2 => [middle[0] - out[0] * d, middle[1] - out[1] * d];
    return { width, road: at(edge), ramp: at(near), v: taper.tailAtStart ? from : -from };
  });
  const out: ReturnType<typeof goreAreas> = [];
  const first = across.findIndex((x) => x.width >= GORE_LEAST);
  if (first < 0) return out;
  for (let a = first; a < n; ) {
    // (whole pieces: a rest goes to the last one)
    const b = a + 2 * GORE_PIECE > n ? n : a + GORE_PIECE;
    const [p, q] = [across[a]!, across[b]!];
    if (Math.min(p.width, q.width) > 0) {
      out.push({
        carried: stations[a]!.carried,
        corners: [
          { p: p.road, u: -p.width / 2, v: p.v, ramp: false },
          { p: p.ramp, u: p.width / 2, v: p.v, ramp: true },
          { p: q.ramp, u: q.width / 2, v: q.v, ramp: true },
          { p: q.road, u: -q.width / 2, v: q.v, ramp: false },
        ],
      });
    }
    a = b;
  }
  return out;
}

export interface MergedLines<T> {
  /** All lines to draw, the tapers' pieces included, the connectors not. */
  lines: T[];
  tapers: Taper<T>[];
  /** Line ends (E, N) that lie against another road: they end square, not round. */
  square: P2[];
}

/** Longest taper, m. */
export const TAPER_MAX = 50;
/** A merged line reaches at most this far from its connector, m: what must be read around an area so its roads do not depend on where it ends. */
export const CONNECTOR_REACH = 120;
/** Shortest taper, m; where less fits, the tail goes straight to the node. */
const TAPER_MIN = 10;
/** Length of a taper per metre it moves sideways. */
const TAPER_RATE = 8;
/** A tail within this angle of the host's direction runs alongside it. */
const TAPER_ANGLE = Math.PI / 4;
/** Most a tail may be wider than the host on each side to start inside it, m. */
const TAPER_OVERHANG = 1;
/** The host goes on past a node of two line ends that turn less than this. */
const HOST_TURN = Math.PI / 9;
const TAPER_STEP = 4;
/** The host's direction beside a taper is taken over this far to each side, m: the taper swings round a bend of the host instead of jumping. */
const HOST_CHORD = 8;
/** A tail that meets the connector at less than this turn keeps its end and goes on to the node from there. */
const STRAIGHT_TURN = Math.PI / 12;
/** A straightened tail that would turn more than this keeps its end; the connector is a link. */
const LINK_TURN = Math.PI / 3;
/** Most of a tail's end that is straightened, m. */
const STRAIGHT_MAX = 25;

const NODE_GRID = 0.02;
const keyOf = (p: readonly number[]): string => `${Math.round(p[0]! / NODE_GRID)},${Math.round(p[1]! / NODE_GRID)}`;
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const unit = (a: P2): P2 => {
  const l = Math.hypot(...a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
const angle = (a: P2, b: P2): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

/** The paths of the connectors; two that meet where no road ends are one. */
function connectorPaths(lines: readonly MergeLine[], isRoadEnd: (key: string) => boolean): P3[][] {
  const paths = new Set(lines.filter((l) => l.connector && l.points.length >= 6).map((l) => pointsFrom(l.points, true)));
  const at = new Map<string, P3[][]>();
  const ends = (p: P3[]): string[] => [keyOf(p[0]!), keyOf(p[p.length - 1]!)];
  for (const p of paths) for (const k of ends(p)) at.set(k, [...(at.get(k) ?? []), p]);
  for (const [k, met] of at) {
    if (isRoadEnd(k) || met.length !== 2 || met[0] === met[1]) continue;
    const [a, b] = met as [P3[], P3[]];
    const joined = [...(ends(a)[1] === k ? a : [...a].reverse()), ...(ends(b)[0] === k ? b : [...b].reverse()).slice(1)];
    paths.delete(a);
    paths.delete(b);
    paths.add(joined);
    for (const list of at.values()) list.forEach((p, i) => { if (p === a || p === b) list[i] = joined; });
  }
  return [...paths];
}

interface End {
  line: number;
  atStart: boolean;
}

/** The points of a line from the given end inwards. */
function pointsFrom(points: Polyline3, atStart: boolean): P3[] {
  const out: P3[] = [];
  for (let i = 0; i < points.length; i += 3) out.push([points[i]!, points[i + 1]!, points[i + 2]!]);
  return atStart ? out : out.reverse();
}

/** The point s m along a polyline (held at its end) with the direction there. */
function along(pts: readonly P3[], s: number): { p: P3; d: P2 } {
  let at = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > 0 && (at + l >= s || i === pts.length - 1)) {
      const t = Math.min(1, (s - at) / l);
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
    }
    at += l;
  }
  return { p: pts[pts.length - 1]!, d: [0, 0] };
}

const lengthOf = (pts: readonly P3[]): number => pts.reduce((l, p, i) => (i ? l + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0), 0);

/** Direction leaving a line's end (towards a point up to 3 m along it). */
function leaving(pts: readonly P3[]): P2 {
  const q = along(pts, Math.min(3, lengthOf(pts) / 2)).p;
  return unit([q[0] - pts[0]![0], q[1] - pts[0]![1]]);
}

/**
 * Merges the connectors into the lines they join. `drawn` are the same lines
 * where they are drawn, when that is not where they meet (motorway lines moved
 * to their carriageway): which lines meet is read from `lines`, the geometry
 * from `drawn`. With `edge` a taper starts with its outer edge on the host's
 * edge, else (the map) on the host's line. Lines without a connector are
 * returned as they are.
 */
export function mergeConnectors<T extends MergeLine>(lines: readonly T[], drawn: readonly T[] = lines, edge = true): MergedLines<T> {
  if (!lines.some((l) => l.connector)) return { lines: [...drawn], tapers: [], square: [] };
  const out = drawn.map((l) => l);
  const ends = new Map<string, End[]>();
  lines.forEach((l, line) => {
    if (l.connector || l.points.length < 6) return;
    for (const [atStart, i] of [
      [true, 0],
      [false, l.points.length - 3],
    ] as const) {
      const k = keyOf([l.points[i]!, l.points[i + 1]!]);
      const list = ends.get(k);
      if (list) list.push({ line, atStart });
      else ends.set(k, [{ line, atStart }]);
    }
  });
  const from = (e: End): P3[] => pointsFrom(out[e.line]!.points, e.atStart);
  const rank = ({ line }: End): number => (out[line]!.lanes ? out[line]!.classWidth : undefined) ?? out[line]!.width;
  const widest = (list: readonly End[]): End => list.reduce((a, b) => (rank(b) > rank(a) ? b : a));

  const extra: T[] = [];
  const tapers: (Omit<Taper<T>, 'hosts' | 'tail'> & { hosts: number[]; tail: number })[] = [];
  const square: P2[] = [];
  /** Tail ends already moved to a node or tapered: a second connector there is a link. */
  const used = new Set<string>();
  const endId = (e: End): string => `${e.line}:${e.atStart}`;

  /** The host's line from node `h` back along its arm that leaves against direction d, up to `reach` m, not into a tunnel or past a junction. */
  const hostArm = (h: readonly End[], d: P2, reach: number, from: (e: End) => P3[], gore: boolean): { pts: P3[]; stops: { to: number; line: number }[] } | undefined => {
    let arm: End | undefined;
    let best = TAPER_ANGLE;
    for (const e of h) {
      const o = leaving(from(e));
      const a = angle([-o[0], -o[1]], d);
      if (a <= best && !out[e.line]!.tunnel && out[e.line]!.surface === 'paved') [arm, best] = [e, a];
    }
    if (!arm) return undefined;
    const pts: P3[] = [];
    const stops: { to: number; line: number }[] = [];
    const seen = new Set<number>();
    for (let e: End | undefined = arm; e && !seen.has(e.line); ) {
      seen.add(e.line);
      const own = from(e);
      pts.push(...(pts.length ? own.slice(1) : own));
      stops.push({ to: lengthOf(pts), line: e.line });
      if (stops[stops.length - 1]!.to >= reach) break;
      const p = lines[e.line]!.points;
      const i = e.atStart ? p.length - 3 : 0;
      // (past a small road that meets a motorway, which runs straight on there: its gore needs the way)
      const next: End[] = ends.get(keyOf([p[i]!, p[i + 1]!]))!.filter((x) => x.line !== e!.line && (!gore || out[x.line]!.markings === 'motorway'));
      const last = leaving([...own].reverse());
      const cont: End | undefined = next.length === 1 ? next[0] : undefined;
      // the next line must go on where this one was drawn to
      const start = cont && from(cont)[0]!;
      const end = own[own.length - 1]!;
      e = cont && start && !out[cont.line]!.tunnel && Math.hypot(start[0] - end[0], start[1] - end[1]) < NODE_GRID && angle([-last[0], -last[1]], leaving(from(cont))) < HOST_TURN ? cont : undefined;
    }
    return { pts, stops };
  };

  /** The host's line on past node `h`, in direction d. */
  const onward = (h: readonly End[], d: P2, from: (e: End) => P3[]): End | undefined => {
    let best: End | undefined;
    let turn = TAPER_ANGLE;
    for (const e of h) {
      const a = angle(leaving(from(e)), d);
      if (a <= turn && !out[e.line]!.tunnel && out[e.line]!.surface === 'paved') [best, turn] = [e, a];
    }
    return best;
  };

  /** Lays the taper of a tail; one with a gore along the line of the carriageway, not along its middle, which moves where it gets wider for the slip lane. */
  const taper = (tail: End, host: readonly End[], gore: Gore | null | undefined = edge ? out[tail.line]!.gore?.[tail.atStart ? 0 : 1] : undefined): boolean => {
    const t = out[tail.line]!;
    const own = from(tail);
    const hostFrom = gore ? (e: End): P3[] => pointsFrom(lines[e.line]!.points, e.atStart) : from;
    if (t.surface !== 'paved' || t.width < 3 || t.tunnel) return false;
    const end = own[0]!;
    const d = leaving(own);
    const arm = hostArm(host, d, (gore?.length ?? TAPER_MAX) + CONNECTOR_REACH / 4, hostFrom, !!gore);
    if (!arm) return false;
    const h = arm.pts[0]!;
    const o = leaving(arm.pts);
    const w: P2 = [-o[0], -o[1]];
    const toEnd: P2 = [end[0] - h[0], end[1] - h[1]];
    // the taper runs along the host from L m before the tail's end; u is its distance to the side of the tail
    const lon = dot(w, toEnd);
    const side = Math.sign(cross(w, toEnd)) || 1;
    const hostWidth = out[arm.stops[0]!.line]!.width;
    if (!gore && t.width / 2 - hostWidth / 2 > TAPER_OVERHANG) return false;
    const uEnd = Math.abs(cross(w, toEnd));
    const u0 = gore ? gore.across : edge ? Math.min(uEnd, Math.max(0, (hostWidth - t.width) / 2)) : 0;
    const rise = uEnd - u0;
    const slope = Math.max(0, (cross(w, d) * side) / Math.max(1e-6, dot(w, d)));
    // the cubic from (u0, level) to (uEnd, slope) stays on its way out while slope · L ≤ 3 · rise
    let L = gore?.length ?? Math.min(TAPER_MAX, Math.max(2 * TAPER_MIN, TAPER_RATE * rise));
    if (slope > 0.05) L = Math.min(L, (3 * rise) / slope);
    L = Math.min(L, arm.stops[arm.stops.length - 1]!.to + lon);
    // (without room for its gore it is a short one)
    if (L < (gore ? NO_GORE : TAPER_MIN)) return gore ? taper(tail, host, null) : false;
    const n = Math.ceil(L / TAPER_STEP);
    // the host past the node, where the tail starts further on, then back along its arm: s runs from the node, negative past it
    const next = lon > 0 ? onward(host, w, hostFrom) : undefined;
    const past = next ? hostFrom(next) : [];
    const ahead = lengthOf(past);
    const road = [...past.slice(1).reverse(), ...arm.pts];
    const roadLength = lengthOf(road);
    const hostPoint = (s: number): { p: P3; f: P2 } => {
      const p = along(road, Math.max(0, s + ahead)).p;
      const [a, b] = [along(road, Math.max(0, s + ahead - HOST_CHORD)).p, along(road, Math.min(roadLength, Math.max(0, s + ahead) + HOST_CHORD)).p];
      const f = unit([a[0] - b[0], a[1] - b[1]]);
      const beyond = Math.max(0, -(s + ahead));
      return { p: [p[0] + f[0] * beyond, p[1] + f[1] * beyond, p[2]], f };
    };
    const hAtEnd = hostPoint(-lon).p[2];
    const at = (x: number): { p: P3; s: number } => {
      // s along the arm, away from the node; negative past it
      const s = L * (1 - x) - lon;
      const { p, f } = hostPoint(s);
      const ease = x * x * (3 - 2 * x);
      const u = side * (u0 + rise * ease + Math.min(slope * L, 3 * rise) * x * x * (x - 1));
      return { p: [p[0] - f[1] * u, p[1] + f[0] * u, p[2] + (end[2] - hAtEnd) * ease], s };
    };
    // a host that bends too sharply for the taper would fold it
    for (let k = 1; k <= n; k++) {
      const [a, b] = [at((k - 1) / n), at(k / n)];
      const { f } = hostPoint((a.s + b.s) / 2);
      if (dot([b.p[0] - a.p[0], b.p[1] - a.p[1]], f) < (0.5 * L) / n) return gore ? taper(tail, host, null) : false;
    }
    // pieces: a new one where the host changes between the ground and a bridge
    const hostAt = (s: number): number => (s < 0 && next ? next.line : undefined) ?? arm.stops.find((x) => s <= x.to + 1e-9)?.line ?? arm.stops[arm.stops.length - 1]!.line;
    const carriedAt = (s: number): boolean => out[hostAt(s)]!.carried;
    const changes = arm.stops.filter((stop) => carriedAt(stop.to) !== carriedAt(stop.to + 1e-6)).map((stop) => 1 - (stop.to + lon) / L);
    if (next && carriedAt(-1e-6) !== carriedAt(0)) changes.push(1 - lon / L);
    // both pieces have the point where the host changes, so the regular points next to it go
    const apart = (a: number, b: number): boolean => Math.abs(a - b) * L > 0.1;
    const inside = changes.filter((x) => x > 0 && x < 1 && apart(x, 0) && apart(x, 1));
    const xs = [...Array.from({ length: n + 1 }, (_, k) => k / n).filter((x) => inside.every((c) => apart(x, c))), ...inside].sort((a, b) => a - b);
    const pieces: T[] = [];
    let run: P3[] = [at(0).p];
    for (let i = 1; i < xs.length; i++) {
      const carried = carriedAt(at((xs[i - 1]! + xs[i]!) / 2).s);
      const p = i === xs.length - 1 ? end : at(xs[i]!).p;
      run.push(p);
      const next = i + 1 < xs.length ? carriedAt(at((xs[i]! + xs[i + 1]!) / 2).s) : undefined;
      if (next === carried) continue;
      // in the direction of the tail
      const pts = tail.atStart ? run : [...run].reverse();
      // (a carriageway has the lanes that it takes over up to its own start)
      pieces.push({ ...t, carried, ...(gore && t.markings === 'motorway' ? { lanes: [gore.lanes, 0] as const, slip: undefined } : {}), points: pts.flat() });
      run = [p];
    }
    const first = at(0).p;
    square.push([first[0], first[1]]);
    if (host.length === 1) square.push([h[0], h[1]]);
    extra.push(...pieces);
    const shape: GoreShape | undefined = gore ? {
      stations: Array.from({ length: n + 1 }, (_, k) => {
        const { p, s } = k === n ? { p: end, s: -lon } : at(k / n);
        const { p: on, f } = hostPoint(s);
        const out: P2 = [-f[1] * side, f[0] * side];
        return { middle: [p[0], p[1]], out, edge: dot([p[0] - on[0], p[1] - on[1]], out) - gore.edge, carried: carriedAt(s) };
      }),
      widthAt: (share) => gore.width + (t.width - gore.width) * smoothstep(share),
      inset: gore.inset,
      side: (tail.atStart ? -side : side) as GoreSide,
    } : undefined;
    tapers.push({ ...(shape ? { gore: shape } : {}), pieces, hosts: [...(next ? [next.line] : []), ...arm.stops.map((s) => s.line)], tail: tail.line, tailAtStart: tail.atStart });
    return true;
  };

  /** Straightens the tail's last metres to the point `h`; false where it would turn back there. */
  const straight = (tail: End, h: P3): boolean => {
    const pts = from(tail);
    const e = pts[0]!;
    const d = leaving(pts);
    const link: P2 = [h[0] - e[0], h[1] - e[1]];
    const gap = Math.hypot(...link);
    const turn = angle([-d[0], -d[1]], unit(link));
    let kept = pts;
    if (turn > STRAIGHT_TURN) {
      // the further back, the smaller the bend (in a tunnel nothing shows where the road really is, so as far as it may)
      const cut = Math.min(STRAIGHT_MAX, 0.45 * lengthOf(pts), out[tail.line]!.tunnel ? Infinity : (gap * turn) / (Math.PI / 6));
      const q = along(pts, cut).p;
      let s = 0;
      let k = 1;
      for (; k < pts.length; k++) if ((s += Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1])) > cut + 0.1) break;
      kept = [q, ...pts.slice(k)];
      if (angle(unit([q[0] - h[0], q[1] - h[1]]), along(kept, 1).d) > LINK_TURN) return false;
    }
    const next = [h, ...kept];
    out[tail.line] = { ...out[tail.line]!, points: (tail.atStart ? next : next.reverse()).flat() };
    return true;
  };

  interface Plan {
    tail: End;
    host: End[];
    a: End[];
    b: End[];
    path: P3[];
  }
  const plans: Plan[] = [];
  const links: { a: End[]; b: End[]; path: P3[] }[] = [];
  const paths = connectorPaths(lines, (k) => ends.has(k));
  /** The connectors at each point: a road that splits has one to each of its halves. */
  const at = new Map<string, number>();
  for (const path of paths) for (const k of new Set([keyOf(path[0]!), keyOf(path[path.length - 1]!)])) at.set(k, (at.get(k) ?? 0) + 1);
  for (const path of paths) {
    const [ka, kb] = [keyOf(path[0]!), keyOf(path[path.length - 1]!)];
    const a = ends.get(ka);
    const b = ends.get(kb);
    if (!a || !b) continue;
    // the tail: the side where one road ends; of two such, a half of a road that splits, or the narrower
    const split = at.get(kb)! - at.get(ka)!;
    const aTail = a.length === 1 && (b.length > 1 || (split ? split > 0 : rank(a[0]!) <= rank(b[0]!)));
    const [tail, host] = aTail ? [a, b] : [b, a];
    const [t, h] = [out[tail[0]!.line]!, out[widest(host).line]!];
    if (tail.length > 1 || used.has(endId(tail[0]!)) || tail[0]!.line === host[0]!.line || !!t.tunnel !== !!h.tunnel) links.push({ a, b, path });
    else {
      used.add(endId(tail[0]!));
      plans.push({ tail: tail[0]!, host, a, b, path });
    }
  }
  // a road that is itself merged comes before those merged into it, so they go to where it ends up
  const plansOf = new Map<number, Plan[]>();
  for (const p of plans) plansOf.set(p.tail.line, [...(plansOf.get(p.tail.line) ?? []), p]);
  const done = new Set<Plan>();
  const merge = (p: Plan): void => {
    if (done.has(p)) return;
    done.add(p);
    for (const h of p.host) for (const o of plansOf.get(h.line) ?? []) merge(o);
    if (!taper(p.tail, p.host) && !straight(p.tail, from(widest(p.host))[0]!)) links.push(p);
  };
  plans.forEach(merge);
  for (const { a, b, path } of links) {
    const small = [widest(a), widest(b)].map((e) => out[e.line]!).sort((x, y) => Number(!!x.tunnel) - Number(!!y.tunnel) || x.width - y.width)[0]!;
    const pts = [from(widest(a))[0]!, ...path.slice(1, -1), from(widest(b))[0]!];
    // between two decks it is one too
    extra.push({ ...small, carried: [a, b].every((x) => out[widest(x).line]!.carried), points: pts.flat() });
  }
  return { lines: [...out.filter((l) => !l.connector), ...extra], tapers: tapers.map((t) => ({ ...t, hosts: t.hosts.map((i) => out[i]!), tail: out[t.tail]! })), square };
}
