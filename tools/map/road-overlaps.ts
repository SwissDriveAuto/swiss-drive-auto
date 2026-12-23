/**
 * Where a road lies inside another one that it joins. A ramp runs beside its
 * carriageway for a while before the two part, and so do two ramps that leave
 * one junction: their ribbons cover the same ground, so they are one surface.
 * The smaller road takes the other's, height and cross-fall, from where they
 * meet up to where their edges part, and then bends back to its own profile.
 *
 * Only roads that meet are followed, from that place on and as long as they
 * touch. Roads that cross or run beside each other on two levels never meet
 * there, and a pair that comes to lie on two levels while it still overlaps
 * is left alone.
 */
import { fade } from './road-heights.ts';
import { denseAt, directionAt, leftOf, pointAt, projectOnLine, smoothingSigma, type Dense, type LineEnd, type NetLine, type NetNode, type P2, type RoadNetwork } from './road-network.ts';
import { classWidthOf } from './roads.ts';

/** A road is followed at most this far, m. */
export const FOLLOW_MAX = 530;
/** The way back to the road's own profile takes up to this, m, if it needs it, */
const RETURN_NEED = 100;
/** and up to this where there is room and no other road lies level with it, for a softer curve. */
export const RETURN_MAX = 150;
/** How far from where two roads meet the one can change, m: a network must reach this far beyond where its heights are used. */
export const OVERLAP_REACH = FOLLOW_MAX + RETURN_MAX;
/** Shortest one, m. */
const RETURN_MIN = 15;
/** Most mean grade it adds to the road's own, */
const RETURN_GRADE = 0.04;
/** and the tightest vertical curve it needs to keep to, m (about 2.2 m/s² at 120 km/h). */
const RETURN_RADIUS = 500;
/** The softer curve bends the road over no tighter radius than this, m. */
const SOFT_RADIUS = 1000;
/** and does not take it further than this off its own profile, m, unless the shorter one does. */
const SOFT_OFF = 0.5;
/** Steepest change of the cross-fall on it, per metre. */
const RETURN_BANK_RATE = 0.005;
/** Two roads further apart in height than this, m, are on two levels. */
export const TWO_LEVELS = 2.5;
/** A smaller step than this, m, does not show and stays. */
const SEEN = 0.05;
/** Two roads that meet at a junction are at most this far apart in height where they leave it, m. */
const LEVEL = 0.5;
/** Roads that run at more than this to each other only cross. */
const ALONGSIDE = Math.cos(Math.PI / 4);
const STEP = 2;
/** Where the other road's surface changes its grade by more than this over 4 m, and the ramp's own does not (the end of a deck beside it), the ramp leaves it. */
const BEND = 0.03;
/** The way back starts this far before the edges part, m: it leaves the surface so slowly that no step shows by then. */
const EARLY = 6;
/** The surface it takes is the mean over this far to either side, m: the nearest place on a road jumps where that road bends, which would be a ripple. */
const MEAN = 6;
/** From a junction the road comes to the other's surface over at least this far, m. */
const EASE = 10;

const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];

/** Heights ('h') and cross-falls ('b') of the lines at arc lengths. */
export type Heights = (line: number, arr: 'h' | 'b', s: number) => number;
export const heightsOf = (dense: readonly Dense[]): Heights => (line, arr, s) => denseAt(dense[line]!, arr, s);

/** The surface of a road at a place: height, cross-fall (towards the left of `dir`), how far the place is from its centreline, its half width and direction. */
export interface Surface {
  h: number;
  b: number;
  d: number;
  hw: number;
  dir: P2;
  /** Where its centreline is from the place, towards the left of the direction asked for, m. */
  across: number;
  /** Whether the road goes on beside the place, not only its surface. */
  beside: boolean;
}

/** The surface at `p` of the nearest of the lines `hosts`, carried on beyond its edge and its ends, for a road that runs in direction `dir`. */
export function surfaceOf(net: RoadNetwork, heights: Heights, hosts: readonly number[], p: P2, dir: P2): Surface {
  let host = hosts[0]!;
  let at = projectOnLine(net.lines[host]!, p);
  for (const o of hosts.slice(1)) {
    const pr = projectOnLine(net.lines[o]!, p);
    if (pr.d < at.d) [host, at] = [o, pr];
  }
  const road = net.lines[host]!;
  const bank = heights(host, 'b', at.s);
  const [s0, s1] = [Math.max(0, at.s - 2), Math.min(road.length, at.s + 2)];
  const grade = s1 > s0 ? (heights(host, 'h', s1) - heights(host, 'h', s0)) / (s1 - s0) : 0;
  const along = directionAt(road, at.s);
  const off: P2 = [p[0] - pointAt(road, at.s)[0], p[1] - pointAt(road, at.s)[1]];
  // past the road's end its surface goes on
  const past = at.s <= 0 || at.s >= road.length ? dot(along, off) : 0;
  const left = leftOf(dir);
  return {
    h: heights(host, 'h', at.s) + bank * at.u + grade * past,
    // the road's slope across the other, which runs at an angle to it
    b: grade * dot(left, along) + bank * dot(left, leftOf(along)),
    d: at.d,
    hw: road.hw,
    dir: along,
    across: -dot(left, off),
    beside: Math.abs(past) < STEP,
  };
}

/** Lines one after the other, each driven from its start (`forward`) or from its end. */
export type Chain = { line: number; forward: boolean }[];

/**
 * The road that starts at line end `e`: on over the nodes where only one
 * other line goes on, and where `through` says how it does (a host at a
 * junction), up to `length` m. Not into a tunnel or onto one of `stop`.
 */
export function chainFrom(net: RoadNetwork, e: LineEnd, length: number, stop: ReadonlySet<number>, through?: (e: LineEnd) => LineEnd | undefined): Chain {
  const out: Chain = [];
  const seen = new Set<number>();
  let total = 0;
  for (let cur: LineEnd | undefined = e; cur && !seen.has(cur.line) && !net.lines[cur.line]!.tunnel && !(out.length && stop.has(cur.line)); ) {
    seen.add(cur.line);
    out.push({ line: cur.line, forward: cur.atStart });
    total += net.lines[cur.line]!.length;
    if (total >= length) break;
    const far: LineEnd = { line: cur.line, atStart: !cur.atStart };
    const node: NetNode | undefined = net.nodes[net.lines[cur.line]!.nodes[far.atStart ? 0 : 1]];
    cur = !node ? undefined : node.kind === 'join' ? node.ends.find((x) => x.line !== far.line) : through?.(far);
  }
  return out;
}

/** The height at `x` (0..1) of a curve `reach` m long from height `h0` and grade `g0` to `h1` and `g1`. */
export function curveAt(x: number, reach: number, h0: number, g0: number, h1: number, g1: number): number {
  return h0 * fade(x) + h1 * (1 - fade(x)) + reach * (g0 * x * (1 - x) * (1 - x) - g1 * x * x * (1 - x));
}

/** How much that curve bends at most, 1/m: a cubic does so at one of its ends. */
const curvatureOf = (reach: number, h0: number, g0: number, h1: number, g1: number): number => {
  const mean = (6 * (h1 - h0)) / reach;
  return Math.max(Math.abs(mean - 4 * g0 - 2 * g1), Math.abs(mean - 2 * g0 - 4 * g1)) / reach;
};

/**
 * How long a way back of `reach` m, from height `h0` and grade `g0` to a road's
 * own profile (`own` and `ownGrade` at a distance from its start), becomes for
 * a soft ride on a motorway: up to `room` m, until it bends the road over no
 * tighter radius than `radius` and turns its cross-fall by `turn` gently.
 */
export function softReach(reach: number, room: number, h0: number, g0: number, turn: number, own: (s: number) => number, ownGrade: (s: number) => number, radius = SOFT_RADIUS): number {
  const isSoft = (r: number): boolean => curvatureOf(r, h0, g0, own(r), ownGrade(r)) <= 1 / radius && 1.5 * Math.abs(turn) <= RETURN_BANK_RATE * r;
  const off = (r: number): number => {
    let most = 0;
    for (let s = 0; s < r; s += STEP) most = Math.max(most, Math.abs(curveAt(s / r, r, h0, g0, own(r), ownGrade(r)) - own(s)));
    return most;
  };
  const limit = Math.max(SOFT_OFF, off(reach));
  while (reach < room && !isSoft(reach)) {
    const longer = Math.min(room, reach + STEP);
    if (off(longer) > limit) break;
    reach = longer;
  }
  return reach;
}

/** The lines that come near each line (their ribbons may overlap). */
export function neighbours(net: RoadNetwork): (line: number) => number[] {
  // flat arrays, as the national network looks 75 000 lines through some thousand times
  const [minE, minN, maxE, maxN] = [Infinity, Infinity, -Infinity, -Infinity].map((v) => new Float64Array(net.lines.length).fill(v)) as [Float64Array, Float64Array, Float64Array, Float64Array];
  net.lines.forEach((l, i) => {
    for (const [e, n] of l.pts) {
      minE[i] = Math.min(minE[i]!, e - l.hw);
      minN[i] = Math.min(minN[i]!, n - l.hw);
      maxE[i] = Math.max(maxE[i]!, e + l.hw);
      maxN[i] = Math.max(maxN[i]!, n + l.hw);
    }
  });
  return (line) => {
    const [w, s, e, n] = [minE[line]!, minN[line]!, maxE[line]!, maxN[line]!];
    const out: number[] = [];
    for (let i = 0; i < minE.length; i++) if (minE[i]! <= e && maxE[i]! >= w && minN[i]! <= n && maxN[i]! >= s && i !== line) out.push(i);
    return out;
  };
}

/** Lines that may lie level with a road, and whether they leave the same road as it: then they count once the two have parted. */
export type Others = ReadonlyMap<number, boolean>;

/** How far along a chain no line of `others` lies on it level with it, looked at from `first` to `most` m. */
export function clearOf(net: RoadNetwork, heights: Heights, chain: Chain, others: Others, first: number, most: number): number {
  let from = 0;
  const together = new Set([...others].filter(([, leaves]) => leaves).map(([o]) => o));
  for (const { line, forward } of chain) {
    const l = net.lines[line]!;
    for (let s = Math.max(0, first - from); s <= l.length && from + s < most; s += STEP) {
      const at = forward ? s : l.length - s;
      const p = pointAt(l, at);
      const h = heights(line, 'h', at);
      for (const o of others.keys()) {
        const near = projectOnLine(net.lines[o]!, p);
        if (near.d >= l.hw + net.lines[o]!.hw) together.delete(o);
        else if (!together.has(o) && Math.abs(heights(o, 'h', near.s) + heights(o, 'b', near.s) * near.u - h) < LEVEL) return from + s;
      }
    }
    from += l.length;
  }
  return most;
}

/** Where a road starts on the surface of others. */
export interface Start {
  /** The end it is followed from. */
  end: LineEnd;
  /** The lines whose surface it takes. */
  hosts: number[];
  /** How far from the end it is drawn from, m (a junction's trim). */
  from: number;
  /** Whether it already lies on that surface there (a taper); else it comes to it over EASE. */
  on: boolean;
  /** Other roads that may lie level with a line: the way back is not made longer onto them. */
  others?: (chain: readonly number[]) => Others;
}

/**
 * Lays the road that starts at `start` on its hosts' surface as far as they
 * overlap and brings it back to its own profile. Lines in `fixed` (the tapers,
 * which lie on other roads) stay. `base`: the roads' heights before any of
 * this, the same in every block. Returns whether it did.
 */
export function followOverlap(net: RoadNetwork, dense: readonly Dense[], base: Heights, start: Start, fixed: ReadonlySet<number>): boolean {
  const chain = chainFrom(net, start.end, FOLLOW_MAX + RETURN_MAX, fixed);
  if (!chain.length || !start.hosts.length) return false;
  const lines = chain.map((c) => net.lines[c.line]!);
  const from = lines.map((_, i) => lines.slice(0, i).reduce((s, l) => s + l.length, 0));
  const length = from[from.length - 1]! + lines[lines.length - 1]!.length;
  /** The line at `s` along the chain and the arc length on it. */
  const placeAt = (s: number): { i: number; at: number } => {
    const i = Math.max(0, from.findLastIndex((f) => f <= s));
    const x = Math.min(lines[i]!.length, s - from[i]!);
    return { i, at: chain[i]!.forward ? x : lines[i]!.length - x };
  };
  const now = heightsOf(dense);
  const own = (arr: 'h' | 'b', s: number, heights = now): number => {
    const { i, at } = placeAt(s);
    return heights(chain[i]!.line, arr, at) * (arr === 'b' && !chain[i]!.forward ? -1 : 1);
  };
  let first = start.from;
  const hostAt = (s: number, heights = now): Surface & { over: number } => {
    const { i, at } = placeAt(s);
    const d = directionAt(lines[i]!, at);
    const dir: P2 = chain[i]!.forward ? d : [-d[0], -d[1]];
    const on = surfaceOf(net, heights, start.hosts, pointAt(lines[i]!, at), dir);
    // out of a junction the two may first fan out
    const alongside = (!start.on && s < first + EASE) || Math.abs(dot(on.dir, dir)) > ALONGSIDE;
    return { ...on, over: on.beside && alongside ? on.hw + lines[i]!.hw - on.d : -Infinity };
  };
  /** The largest step between the two over the width that they share at `s`. */
  const stepAt = (s: number, on: Surface): number => {
    const { hw } = lines[placeAt(s).i]!;
    const [dh, db] = [on.h - own('h', s), on.b - own('b', s)];
    return Math.max(...[Math.max(-hw, on.across - on.hw), Math.min(hw, on.across + on.hw)].map((u) => Math.abs(dh + db * u)));
  };

  // roads that leave a junction a little apart come together first
  if (!start.on) while (first < Math.min(start.from + NEAR, length) && hostAt(first).over <= 0) first += STEP;
  /** Whether the other road bends at `s`, and the ramp does not bend with it. */
  const bendsAt = (s: number): boolean => {
    const bendOf = (f: (s: number) => number): number => Math.abs(f(s + 4) - 2 * f(s) + f(s - 4)) / 4;
    return s >= first + 4 && s + 4 <= length && bendOf((x) => hostAt(x).h) > BEND && bendOf((x) => hostAt(x).h - own('h', x)) > BEND;
  };
  // as far as the two overlap, on one level all the way
  let hold = first;
  let bend = Infinity;
  let step = 0;
  let rise = 0;
  for (; hold < Math.min(length, FOLLOW_MAX); hold += STEP) {
    const on = hostAt(hold);
    if (on.over <= 0) break;
    if (Math.abs(hostAt(hold, base).h - own('h', hold, base)) > TWO_LEVELS) return false;
    if (bend < hold) continue;
    if (bendsAt(hold)) bend = hold;
    else [step, rise] = [Math.max(step, stepAt(hold, on)), Math.max(rise, Math.abs(on.h - own('h', hold)))];
  }
  const shared = hold;
  /** The largest step over all of the width and length that the two share. */
  const largestStep = (): number => {
    let most = 0;
    for (let s = first; s < shared; s += STEP) most = Math.max(most, stepAt(s, hostAt(s)));
    return most;
  };
  hold = Math.min(hold, bend);
  if (step < SEEN) return false;
  // where only the cross-fall differs the road keeps its heights: others may lie on them already
  const tilts = rise < SEEN;
  const at = hostAt(first);
  const apart = Math.abs(at.h - own('h', first));
  // smoothstep's tightest curve has a radius of length² / (6 × rise); it turns the cross-fall by 1.5 × change / length
  const easeFor = (s: number): number => Math.max(EASE, Math.sqrt(6 * RETURN_RADIUS * Math.abs(hostAt(s).h - own('h', s))), (1.5 * Math.abs(hostAt(s).b - own('b', s))) / RETURN_BANK_RATE);
  const easeTo = (hold: number): number => {
    let ease = easeFor(first);
    // the two may part further along it
    if (!start.on) for (let s = first; s < Math.min(first + ease, hold); s += STEP) ease = Math.max(ease, Math.min(easeFor(s), (hold - first) / 2));
    return ease;
  };
  let ease = easeTo(hold);
  // it is not on that surface after all: two ramps that leave one road at places too far apart
  if (start.on && apart > 2 * SEEN) return false;
  if (!start.on && (hold <= first + ease || apart > LEVEL)) return false;
  // the far end stays: a junction's plane, a taper on another road, or what lies past the network
  const last = chain[chain.length - 1]!;
  const end = length - net.lines[last.line]!.trim[last.forward ? 1 : 0];
  hold = Math.min(Math.max(first + STEP, hold - EARLY), end - RETURN_MIN);
  if (hold <= first) return false;

  const ownGrade = (s: number): number => {
    const [s0, s1] = [Math.max(0, s - 2), Math.min(length, s + 2)];
    return (own('h', s1) - own('h', s0)) / (s1 - s0);
  };
  /** Whether the way back from `s` is long enough with `r` metres, for its grade and the turn of the cross-fall. */
  const enough = (s: number, r: number): boolean => {
    const on = hostAt(s);
    return (tilts || Math.abs(own('h', s + r) - on.h - ownGrade(s + r) * r) <= Math.min(RETURN_GRADE * r, r ** 2 / (6 * RETURN_RADIUS))) && 1.5 * Math.abs(on.b - own('b', s)) <= RETURN_BANK_RATE * r;
  };
  // a road that ends before the way back is over starts it earlier; not for the grade it starts with, as that would open a step beside the other road
  while (hold > first && end - hold < RETURN_NEED && !enough(hold, end - hold)) hold -= STEP;
  if (hold <= first) return false;
  // the way back starts on the other's surface: the road must have come to it by then
  if (!start.on && hold < first + ease) {
    ease = easeTo(hold);
    if (hold < first + ease) return false;
  }
  const back = hostAt(hold);
  const grade = back.h - hostAt(hold - 1).h;
  const most = Math.min(RETURN_NEED, end - hold);
  let reach = Math.min(most, Math.max(RETURN_MIN, 3 * smoothingSigma(lines[0]!)));
  while (reach < most && !enough(hold, reach)) reach = Math.min(most, reach + STEP);
  // softer where there is room for it; at least for the grade it starts with
  if (!tilts) {
    const room = start.others ? clearOf(net, base, chain, start.others(chain.map((c) => c.line)), hold, Math.min(end, hold + RETURN_MAX)) - hold : most;
    reach = softReach(reach, room, back.h, grade, back.b - own('b', hold), (s) => own('h', hold + s), (s) => ownGrade(hold + s), start.others ? SOFT_RADIUS : RETURN_RADIUS);
  }
  const [h1, g1] = [own('h', hold + reach), ownGrade(hold + reach)];
  /** The surface it takes, every metre from `first` to `hold`. */
  const taken = Array.from({ length: Math.ceil(hold - first) + 1 }, (_, k) => hostAt(Math.min(hold, first + k)));
  const onHost = (s: number): { h: number; b: number } => {
    const mean = (arr: 'h' | 'b'): number => {
      const x = Math.min(taken.length - 1, s - first);
      const at = (v: number): number => {
        const k = Math.max(0, Math.min(taken.length - 2, Math.floor(v)));
        return taken[k]![arr] + (taken[k + 1]![arr] - taken[k]![arr]) * (Math.min(taken.length - 1, v) - k);
      };
      const w = Math.min(MEAN, x, taken.length - 1 - x);
      let sum = 0;
      for (let k = -MEAN; k <= MEAN; k++) sum += at(x + (w * k) / MEAN);
      return sum / (2 * MEAN + 1);
    };
    return { h: mean('h'), b: mean('b') };
  };
  /** What to add to the road's own height and cross-fall at s. */
  const change = (s: number): [number, number] => {
    if (s >= hold + reach || s < first) return [0, 0];
    if (s <= hold) {
      const on = onHost(s);
      const w = start.on ? 1 : 1 - fade((s - first) / ease);
      return [tilts ? 0 : (on.h - own('h', s)) * w, (on.b - own('b', s)) * w];
    }
    const x = (s - hold) / reach;
    return [tilts ? 0 : curveAt(x, reach, back.h, grade, h1, g1) - own('h', s), (back.b - own('b', s)) * fade(x)];
  };
  const changes = chain.map(({ line, forward }, i) => {
    const d = dense[line]!;
    return d.h.map((_, k) => {
      const at = Math.min(lines[i]!.length, k * d.step);
      return change(from[i]! + (forward ? at : lines[i]!.length - at));
    });
  });
  const was = largestStep();
  const kept = chain.map(({ line }) => ({ h: [...dense[line]!.h], b: [...dense[line]!.b] }));
  chain.forEach(({ line, forward }, i) => {
    const d = dense[line]!;
    changes[i]!.forEach(([h, b], k) => {
      d.h[k] = d.h[k]! + h;
      d.b[k] = d.b[k]! + (forward ? b : -b);
    });
  });
  if (largestStep() <= was + SEEN) return true;
  // too short to stay and to come back: worse than before
  chain.forEach(({ line }, i) => Object.assign(dense[line]!, kept[i]));
  return false;
}

/** Ends of roads that leave one junction: at the node, or at others that short pieces of road tie to it, up to this far, m. */
const NEAR = 40;

/** The pairs of line ends that leave a junction together (`Start`): at one node, or two nodes less than NEAR apart along the roads, as where the two ramps of a junction end on a street. `looked`: whether a node is asked for its pairs. */
export function armPairs(net: RoadNetwork, node: number, looked: (node: number) => boolean): [LineEnd, LineEnd][] {
  const far = new Map([[node, 0]]);
  for (const [n, d] of far)
    for (const e of net.nodes[n]!.ends) {
      const l = net.lines[e.line]!;
      const to = l.nodes[e.atStart ? 1 : 0];
      if (to >= 0 && d + l.length <= NEAR && !(far.get(to)! <= d + l.length)) far.set(to, d + l.length);
    }
  // each pair once, from the node that comes first
  return net.nodes[node]!.ends.flatMap((a) =>
    [...far.keys()].flatMap((n) => (n < node && looked(n) ? [] : net.nodes[n]!.ends.filter((b) => b.line !== a.line && (n !== node || b.line > a.line)).map((b): [LineEnd, LineEnd] => [a, b]))),
  );
}

/** The carriageways of motorways and expressways: they keep their heights beside another road; where two of them join, the one comes to the other over its taper only. */
export const CARRIAGEWAYS: ReadonlySet<string> = new Set(['Autobahn', 'Autostrasse']);

/**
 * The order of roads that leave one road or junction, below 0 when `a` takes
 * the surface of `b`: a carriageway never does, else the one of the narrower
 * class, else the one that `rank` puts later, else by place (the same in
 * every block).
 */
export function armOrder(net: RoadNetwork, a: LineEnd, b: LineEnd, rank: (e: LineEnd) => number): number {
  const of = (e: LineEnd): NetLine => net.lines[e.line]!;
  const place = (e: LineEnd): P2 => pointAt(of(e), e.atStart ? Math.min(10, of(e).length) : Math.max(0, of(e).length - 10));
  const stays = (e: LineEnd): number => Number(CARRIAGEWAYS.has(of(e).kind));
  return stays(a) - stays(b) || classWidthOf(of(a)) - classWidthOf(of(b)) || rank(b) - rank(a) || place(a)[0] - place(b)[0] || place(a)[1] - place(b)[1];
}
