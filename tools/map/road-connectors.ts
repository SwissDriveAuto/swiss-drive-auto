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
 * - **Straight:** the tail meets the host at an angle (a T-junction), is a
 *   path, or lies in a tunnel: its last metres are straightened to the node.
 * - **Link:** other roads go on at both ends, or only one side is in a
 *   tunnel: the connector becomes a short piece of the smaller road.
 *
 * A connector with no road at one end is left out.
 */
import type { Polyline3 } from './geopackage.ts';
import type { RoadSurface } from './types.ts';

type P2 = [number, number];
type P3 = [number, number, number];

/** What the merge needs of a line. */
export interface MergeLine {
  points: Polyline3;
  width: number;
  surface: RoadSurface;
  carried: boolean;
  tunnel?: boolean;
  connector?: boolean;
}

export interface Taper<T> {
  /** Its pieces, one per stretch of host on the ground or on a bridge. */
  pieces: T[];
  /** The host's lines beside it: its heights are theirs. */
  hosts: T[];
  tail: T;
  /** Whether the taper meets the start of the tail. */
  tailAtStart: boolean;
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
/** A tail that meets the connector at less than this turn is lengthened as it is. */
const STRAIGHT_TURN = Math.PI / 12;
/** Most of a tail's end that is straightened, m. */
const STRAIGHT_MAX = 40;

const NODE_GRID = 0.02;
const keyOf = (p: readonly number[]): string => `${Math.round(p[0]! / NODE_GRID)},${Math.round(p[1]! / NODE_GRID)}`;
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const unit = (a: P2): P2 => {
  const l = Math.hypot(...a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
const angle = (a: P2, b: P2): number => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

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
  const widest = (list: readonly End[]): End => list.reduce((a, b) => (out[b.line]!.width > out[a.line]!.width ? b : a));

  const extra: T[] = [];
  const tapers: Taper<T>[] = [];
  const square: P2[] = [];
  /** Tail ends already moved to a node or tapered: a second connector there is a link. */
  const used = new Set<string>();
  const endId = (e: End): string => `${e.line}:${e.atStart}`;

  /** The host's line from node `h` back along its arm that leaves against direction d, up to `reach` m, not into a tunnel or past a junction. */
  const hostArm = (h: readonly End[], d: P2, reach: number): { pts: P3[]; stops: { to: number; line: number }[] } | undefined => {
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
      const next: End[] = ends.get(keyOf([p[i]!, p[i + 1]!]))!.filter((x) => x.line !== e!.line);
      const last = leaving([...own].reverse());
      const cont: End | undefined = next.length === 1 ? next[0] : undefined;
      // the next line must go on where this one was drawn to
      const start = cont && from(cont)[0]!;
      const end = own[own.length - 1]!;
      e = cont && start && !out[cont.line]!.tunnel && Math.hypot(start[0] - end[0], start[1] - end[1]) < NODE_GRID && angle([-last[0], -last[1]], leaving(from(cont))) < HOST_TURN ? cont : undefined;
    }
    return { pts, stops };
  };

  const taper = (tail: End, host: readonly End[]): boolean => {
    const t = out[tail.line]!;
    if (t.surface !== 'paved' || t.width < 3 || t.tunnel) return false;
    const own = from(tail);
    const end = own[0]!;
    const d = leaving(own);
    const arm = hostArm(host, d, TAPER_MAX + CONNECTOR_REACH / 4);
    if (!arm) return false;
    const h = arm.pts[0]!;
    const o = leaving(arm.pts);
    const w: P2 = [-o[0], -o[1]];
    const toEnd: P2 = [end[0] - h[0], end[1] - h[1]];
    // the taper runs along the host from L m before the tail's end; u is its distance to the side of the tail
    const lon = dot(w, toEnd);
    const side = Math.sign(cross(w, toEnd)) || 1;
    const hostWidth = out[arm.stops[0]!.line]!.width;
    if (t.width / 2 - hostWidth / 2 > TAPER_OVERHANG) return false;
    const uEnd = Math.abs(cross(w, toEnd));
    const u0 = edge ? Math.min(uEnd, Math.max(0, (hostWidth - t.width) / 2)) : 0;
    const rise = uEnd - u0;
    const slope = Math.max(0, (cross(w, d) * side) / Math.max(1e-6, dot(w, d)));
    // the cubic from (u0, level) to (uEnd, slope) stays on its way out while slope · L ≤ 3 · rise
    let L = Math.min(TAPER_MAX, Math.max(2 * TAPER_MIN, TAPER_RATE * rise));
    if (slope > 0.05) L = Math.min(L, (3 * rise) / slope);
    L = Math.min(L, arm.stops[arm.stops.length - 1]!.to + lon);
    if (L < TAPER_MIN) return false;
    const n = Math.ceil(L / TAPER_STEP);
    const hAtEnd = along(arm.pts, Math.max(0, -lon)).p[2];
    const at = (x: number): { p: P3; s: number } => {
      // s along the arm, away from the node; negative past it
      const s = L * (1 - x) - lon;
      const { p, d: back } = along(arm.pts, Math.max(0, s));
      const f: P2 = s < 0 ? w : [-back[0], -back[1]];
      const past = Math.max(0, -s);
      const ease = x * x * (3 - 2 * x);
      const u = side * (u0 + rise * ease + Math.min(slope * L, 3 * rise) * x * x * (x - 1));
      return { p: [p[0] + f[0] * past - f[1] * u, p[1] + f[1] * past + f[0] * u, p[2] + (end[2] - hAtEnd) * ease], s };
    };
    // pieces: a new one where the host changes between the ground and a bridge
    const hostAt = (s: number): number => arm.stops.find((x) => s <= x.to + 1e-9)?.line ?? arm.stops[arm.stops.length - 1]!.line;
    const carriedAt = (s: number): boolean => out[hostAt(s)]!.carried;
    const xs = Array.from({ length: n + 1 }, (_, k) => k / n);
    for (const stop of arm.stops) {
      const x = 1 - (stop.to + lon) / L;
      if (x > 0 && x < 1 && carriedAt(stop.to) !== carriedAt(stop.to + 1e-6)) xs.push(x);
    }
    xs.sort((a, b) => a - b);
    const pieces: T[] = [];
    let run: P3[] = [at(0).p];
    for (let i = 1; i < xs.length; i++) {
      const carried = carriedAt(at((xs[i - 1]! + xs[i]!) / 2).s);
      const p = i === xs.length - 1 ? end : at(xs[i]!).p;
      if (Math.hypot(p[0] - run[run.length - 1]![0], p[1] - run[run.length - 1]![1]) > 0.1 || i === xs.length - 1) run.push(p);
      const next = i + 1 < xs.length ? carriedAt(at((xs[i]! + xs[i + 1]!) / 2).s) : undefined;
      if (next === carried) continue;
      // in the direction of the tail
      const pts = tail.atStart ? run : [...run].reverse();
      pieces.push({ ...t, carried, points: pts.flat() });
      run = [p];
    }
    const first = at(0).p;
    square.push([first[0], first[1]]);
    if (host.length === 1) square.push([h[0], h[1]]);
    extra.push(...pieces);
    tapers.push({ pieces, hosts: arm.stops.map((s) => out[s.line]!), tail: t, tailAtStart: tail.atStart });
    return true;
  };

  /** Straightens the tail's last metres to the point `h`. */
  const straight = (tail: End, h: P3): void => {
    const pts = from(tail);
    const e = pts[0]!;
    const d = leaving(pts);
    const link: P2 = [h[0] - e[0], h[1] - e[1]];
    const gap = Math.hypot(...link);
    const turn = angle([-d[0], -d[1]], unit(link));
    let kept = pts.slice(1);
    if (turn > STRAIGHT_TURN) {
      // the further back, the smaller the bend
      const cut = Math.min(STRAIGHT_MAX, 0.45 * lengthOf(pts), (gap * turn) / (Math.PI / 6));
      const q = along(pts, cut).p;
      let s = 0;
      let k = 1;
      for (; k < pts.length; k++) if ((s += Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1])) > cut + 0.1) break;
      kept = [q, ...pts.slice(k)];
    }
    const next = [h, ...kept];
    out[tail.line] = { ...out[tail.line]!, points: (tail.atStart ? next : next.reverse()).flat() };
  };

  const plans: { tail: End; host: End[]; path: P3[] }[] = [];
  const links: { a: End[]; b: End[]; path: P3[] }[] = [];
  for (const c of lines) {
    if (!c.connector || c.points.length < 6) continue;
    const path = pointsFrom(c.points, true);
    const a = ends.get(keyOf(path[0]!));
    const b = ends.get(keyOf(path[path.length - 1]!));
    if (!a || !b) continue;
    // the tail: the side where one road ends; of two such, the narrower
    const aTail = a.length === 1 && (b.length > 1 || out[a[0]!.line]!.width <= out[b[0]!.line]!.width);
    const [tail, host] = aTail ? [a, b] : [b, a];
    const [t, h] = [out[tail[0]!.line]!, out[widest(host).line]!];
    if (tail.length > 1 || used.has(endId(tail[0]!)) || tail[0]!.line === host[0]!.line || !!t.tunnel !== !!h.tunnel) links.push({ a, b, path });
    else {
      used.add(endId(tail[0]!));
      plans.push({ tail: tail[0]!, host, path });
    }
  }
  const tapered = plans.map((p) => taper(p.tail, p.host));
  plans.forEach((p, i) => {
    if (!tapered[i]) straight(p.tail, from(widest(p.host))[0]!);
  });
  // a straightened line is a new object: the tapers name the ones that are drawn
  const now = new Map(drawn.map((l, i) => [l, out[i]!]));
  for (const t of tapers) {
    t.hosts = t.hosts.map((l) => now.get(l)!);
    t.tail = now.get(t.tail)!;
  }
  for (const { a, b, path } of links) {
    const small = [widest(a), widest(b)].map((e) => out[e.line]!).sort((x, y) => Number(!!x.tunnel) - Number(!!y.tunnel) || x.width - y.width)[0]!;
    const pts = [from(widest(a))[0]!, ...path.slice(1, -1), from(widest(b))[0]!];
    extra.push({ ...small, carried: false, points: pts.flat() });
  }
  return { lines: [...out.filter((l) => !l.connector), ...extra], tapers, square };
}
