/**
 * The way of a train: from a place on a track to both sides as far as the rails go. Where its track ends at a switch it
 * goes on along the track it runs into, and at the border of a block along the same track of the next one. And where on
 * it a train of a given length can stand at a station. Pure.
 */
import { lineOf, placeOn, spanAt, type Line, type Place, type RailNet, type Track } from './rail-paths.ts';

/** A stop of the way. */
export interface RouteStop {
  name: string;
  /** Where the station is on the way, and the part beside a platform. */
  at: number;
  platform?: [from: number, to: number];
}

export interface Route extends Line, Pick<Track, 'spans' | 'switches'> {
  /** The place it was made from. */
  start: number;
  /** In the order of the way. */
  stops: RouteStop[];
  /** The tracks it runs on: `from` greater than `to` where it runs against their direction. `s`: where the part begins on the way. */
  parts: { track: number; from: number; to: number; s: number }[];
}

/** Ends that lie this near each other are one, m. */
const TOUCH = 0.3;
/** A train does not turn more than this from one track into the next, radians. */
const MAX_TURN = 0.35;
/** The way goes on this far to each side at most, m. */
const REACH = 100_000;
/** What a train keeps from a switch, m: nearer, another one on the next track would touch it. */
const CLEAR = 40;

interface Joint {
  track: number;
  s: number;
}

const cell = (v: number): number => Math.round(v);
const joints = new WeakMap<RailNet, { by: Map<string, Joint[]>; tracks: number }>();

/** The ends and the switches of all tracks by their place (each track once: the net grows). */
function jointsOf(net: RailNet): Map<string, Joint[]> {
  const known = joints.get(net) ?? { by: new Map<string, Joint[]>(), tracks: 0 };
  joints.set(net, known);
  const { by } = known;
  for (; known.tracks < net.tracks.length; known.tracks++) {
    const [track, t] = [known.tracks, net.tracks[known.tracks]!];
    for (const s of new Set([0, ...t.switches, t.length])) {
      const p = placeOn(t, s);
      const key = `${cell(p.x)},${cell(p.z)}`;
      const list = by.get(key);
      if (list) list.push({ track, s });
      else by.set(key, [{ track, s }]);
    }
  }
  return by;
}

/** The track a train goes on with beyond the end of `track` in the direction `dir`. */
function beyond(net: RailNet, track: number, dir: 1 | -1): { track: number; s: number; dir: 1 | -1 } | undefined {
  const from = net.tracks[track]!;
  const end = dir > 0 ? from.length : 0;
  const p = placeOn(from, end);
  let best: { track: number; s: number; dir: 1 | -1; cost: number } | undefined;
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (const c of jointsOf(net).get(`${cell(p.x) + i},${cell(p.z) + j}`) ?? []) {
        const t = net.tracks[c.track]!;
        if (c.track === track || !t.narrow !== !from.narrow) continue;
        const q = placeOn(t, c.s);
        if (Math.hypot(q.x - p.x, q.z - p.z) > TOUCH || Math.abs(q.y - p.y) > 1.5) continue;
        for (const d of [1, -1] as const) {
          // nothing is left of the track that way
          if (d > 0 ? t.length - c.s < 0.02 : c.s < 0.02) continue;
          const turn = Math.acos(Math.max(-1, Math.min(1, dir * d * (p.dx * q.dx + p.dz * q.dz))));
          const cost = turn + (t.kind === 'siding' ? 1 : 0);
          if (turn < MAX_TURN && (!best || cost < best.cost)) best = { ...c, dir: d, cost };
        }
      }
  return best;
}

/** The way through the place `at` of a track, in the direction of the track; `reach`: no further track is added beyond this, m. */
export function routeThrough(net: RailNet, track: number, at: number, reach = REACH): Route {
  type Part = { track: number; from: number; to: number };
  const half = (dir: 1 | -1): Part[] => {
    const out: Part[] = [];
    const seen = new Set<string>();
    let cur: { track: number; s: number; dir: 1 | -1 } | undefined = { track, s: at, dir };
    let length = 0;
    // (a ring is gone round once)
    while (cur && length < reach && !seen.has(`${cur.track}:${cur.dir}`)) {
      seen.add(`${cur.track}:${cur.dir}`);
      const to: number = cur.dir > 0 ? net.tracks[cur.track]!.length : 0;
      out.push({ track: cur.track, from: cur.s, to });
      length += Math.abs(to - cur.s);
      cur = beyond(net, cur.track, cur.dir);
    }
    return out;
  };
  const [back, forth] = [half(-1), half(1)];
  const middle = { track, from: back[0]!.to, to: forth[0]!.to };
  const parts = [...back.slice(1).reverse().map((p) => ({ track: p.track, from: p.to, to: p.from })), middle, ...forth.slice(1)];
  const points: number[] = [];
  const p: Place = { x: 0, y: 0, z: 0, dx: 0, dz: 0, slope: 0 };
  const add = (x: number, y: number, z: number): void => {
    const n = points.length;
    if (!n || Math.hypot(points[n - 3]! - x, points[n - 1]! - z) > 0.05) points.push(x, y, z);
  };
  /** The number of points before each part: its first point is the last one of the part before. */
  const first: number[] = [];
  for (const { track: k, from, to } of parts) {
    const t = net.tracks[k]!;
    first.push(Math.max(0, points.length / 3 - 1));
    placeOn(t, from, p);
    add(p.x, p.y, p.z);
    const [lo, hi] = [Math.min(from, to), Math.max(from, to)];
    const inner = [...t.s.keys()].filter((i) => t.s[i]! > lo && t.s[i]! < hi);
    if (to < from) inner.reverse();
    for (const i of inner) add(t.x[i]!, t.y[i]!, t.z[i]!);
    placeOn(t, to, p);
    add(p.x, p.y, p.z);
  }
  const line = lineOf(points);
  const route: Route = { ...line, start: 0, spans: [], switches: [], stops: [], parts: parts.map((q, i) => ({ ...q, s: line.s[first[i]!]! })) };
  for (const q of route.parts) {
    const t = net.tracks[q.track]!;
    const dir = q.to >= q.from ? 1 : -1;
    const [lo, hi] = [Math.min(q.from, q.to), Math.max(q.from, q.to)];
    const on = (s: number): number => q.s + (Math.min(hi, Math.max(lo, s)) - q.from) * dir;
    const sorted = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);
    if (q.track === track) route.start = on(at);
    for (const [a, b, kind] of t.spans) if (b > lo && a < hi) route.spans.push([...sorted(on(a), on(b)), kind]);
    for (const s of t.switches) if (s >= lo && s <= hi) route.switches.push(on(s));
    for (const st of net.stations)
      for (const stop of st.stops) {
        if (stop.track !== q.track || stop.at < lo || stop.at > hi) continue;
        route.stops.push({ name: st.name, at: on(stop.at), ...(stop.platform ? { platform: sorted(on(stop.platform[0]), on(stop.platform[1])) } : {}) });
      }
  }
  route.spans.sort((a, b) => a[0] - b[0]);
  route.switches.sort((a, b) => a - b);
  route.stops.sort((a, b) => a.at - b.at);
  // a station on the border of two blocks has a stop on the part of the track in each
  for (let i = route.stops.length - 1; i > 0; i--) {
    const [p, q] = [route.stops[i - 1]!, route.stops[i]!];
    if (p.name !== q.name || q.at - p.at > 500) continue;
    const parts = [p, q].flatMap((s) => (s.platform ? [s.platform] : []));
    if (parts.length) p.platform = [Math.min(...parts.map((s) => s[0])), Math.max(...parts.map((s) => s[1]))];
    route.stops.splice(i, 1);
  }
  return route;
}

/**
 * Where the middle of a train of `length` m stands at a stop: at the middle of the platform, or beside it as far as a
 * switch or the end of the rails asks. Undefined where it has no room, or no part of it would be at the stop.
 */
export function standAt(route: Pick<Route, 'length' | 'switches'>, stop: RouteStop, length: number): number | undefined {
  const middle = stop.platform ? (stop.platform[0] + stop.platform[1]) / 2 : stop.at;
  let lo = 5;
  let hi = route.length - 5;
  for (const s of route.switches) {
    if (s <= middle) lo = Math.max(lo, s + CLEAR);
    else hi = Math.min(hi, s - CLEAR);
  }
  if (hi - lo < length) return undefined;
  const at = Math.min(hi - length / 2, Math.max(lo + length / 2, middle));
  return Math.abs(at - middle) <= length / 2 ? at : undefined;
}

/**
 * The fastest a train goes between two stops, m/s: by the tightest curve on the way, up to `top`. The curves near a stop,
 * as over the switches of a station, do not count where the train is as slow there anyway.
 */
export function speedLimit(route: Line, from: number, to: number, top: number): number {
  const [a, b] = [Math.min(from, to), Math.max(from, to)];
  const span = 80;
  let limit = top;
  for (let s = a; s + span <= b; s += 40) {
    const [p, q] = [placeOn(route, s), placeOn(route, s + span)];
    const turn = Math.abs(Math.atan2(p.dx * q.dz - p.dz * q.dx, p.dx * q.dx + p.dz * q.dz));
    // the track leans in: 1.6 m/s² to the side
    const v = turn > 1e-3 ? Math.sqrt((1.6 * span) / turn) : top;
    const stop = Math.min(s - a, b - s - span);
    if (v < limit && v * v < 2 * 0.65 * stop) limit = v;
  }
  return Math.max(8, limit);
}

/** Whether the way is in a tunnel at `s`. */
export const inTunnel = (route: Pick<Route, 'spans'>, s: number): boolean => spanAt(route.spans, s) === 'tunnel';
