/**
 * Moves the lines of separated carriageways to the middle of their carriageway.
 *
 * swissTLM3D draws a motorway's or an expressway's line on the inner edge of
 * its carriageway (`RoadLine.axisOffset`). Where the road class changes, the
 * line that goes on may have another offset or none (a ramp, a two-way road):
 *
 * - **Another offset** (motorway to expressway): the offset changes evenly to
 *   both sides of the node, so both lines have the same one there.
 * - **None:** the carriageway comes back to its line before the node, where
 *   the other road is.
 *
 * The change is a smoothstep over SHIFT_LENGTH, along the carriageway and
 * across its nodes, so it does not matter how the data cuts the lines. A
 * carriageway between two such ends that is too short for both keeps to its
 * line.
 *
 * Where a carriageway forks, the one that goes on most straightly leads, and
 * the others start or end where it is.
 *
 * Where a two-way road splits, swissTLM3D ties the carriageways to it with
 * connectors of a metre or two: such an end meets the two-way road as well. An
 * end that meets only a longer connector (it merges into a carriageway beside
 * it), or nothing, keeps its offset; road-connectors.ts ties the connector to
 * the moved line.
 */
import type { Polyline3 } from './geopackage.ts';
import { SLIP_CHANGE } from './slip-lanes.ts';

type P2 = [number, number];

/** What the shift needs of a line. */
export interface ShiftLine {
  points: Polyline3;
  axisOffset: number;
  connector?: boolean;
  /** For a slip lane: the offset changes over SLIP_CHANGE past the start of the line (1) or before it (−1), not over SHIFT_LENGTH around it. */
  change?: 1 | -1;
}

/** The speed the change of an offset is made for, km/h. */
const DESIGN_SPEED = 120;
/** The largest offset, a motorway's, m. */
const LARGEST_OFFSET = 5;
/**
 * Length of a change, m: V · √(offset / 3), the usual rule for a carriageway
 * that moves sideways. The curve is never tighter than 800 m at a motorway's
 * end (6 · offset / length²): 1.4 m/s² at the design speed. Where the class
 * changes just before such an end, both changes add up, to 700 m at worst.
 */
export const SHIFT_LENGTH = DESIGN_SPEED * Math.sqrt(LARGEST_OFFSET / 3);
/** A carriageway's end meets the road at the other end of connectors up to this long, m: no longer than the offset, which would else carry it past that road. */
export const SPLIT_REACH = LARGEST_OFFSET;
/** A place's offset depends on the lines up to this far from it, m: what must be read around an area. */
export const SHIFT_REACH = SHIFT_LENGTH + SPLIT_REACH;
/** Spacing of the points while the offset changes, m. */
const SHIFT_STEP = 5;
/** Two carriageways go on in each other when they turn less than this at their node. */
const GOES_ON = Math.PI / 3;
/** Their directions are taken over this far from the node, m: a short last segment turns when it is moved, and the import and the build must agree. */
const HEADING_REACH = 15;
/** A moved line is longer than this, m. */
const MIN_LENGTH = 0.1;
const NODE_GRID = 0.02;

/** Where a carriageway is drawn beside its line. */
export interface CarriagewayShift {
  /** The offset to the right at arc length s of the line, m. */
  at: (s: number) => number;
  /** Whether it is not the same all along the line. */
  varies: boolean;
  /** The left normals at the line's ends where it goes on, so the moved lines stay joined. */
  normals: [P2 | undefined, P2 | undefined];
}

const keyAt = (p: Polyline3, i: number): string => `${Math.round(p[i]! / NODE_GRID)},${Math.round(p[i + 1]! / NODE_GRID)}`;
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const unit = (a: P2): P2 => {
  const l = Math.hypot(...a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
export const smoothstep = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** The mitred mean of two normals, by the second: moved lines on both sides meet in it. */
const mitre = (a: P2, b: P2): P2 => {
  const m = unit([a[0] + b[0], a[1] + b[1]]);
  const k = 1 / Math.max(dot(m, b), 0.5);
  return [m[0] * k, m[1] * k];
};
/** Left normal of the segment from point i to point j. */
const normalOf = (p: Polyline3, i: number, j: number): P2 => unit([p[i * 3 + 1]! - p[j * 3 + 1]!, p[j * 3]! - p[i * 3]!]);

/** Left normal of the way of travel near an end of a line, over HEADING_REACH. */
function headingNormal(p: Polyline3, end: 0 | 1): P2 {
  const last = p.length / 3 - 1;
  const [from, step] = end ? [last, -1] : [0, 1];
  let i = from + step;
  while (i > 0 && i < last && Math.hypot(p[i * 3]! - p[from * 3]!, p[i * 3 + 1]! - p[from * 3 + 1]!) < HEADING_REACH) i += step;
  return end ? normalOf(p, i, from) : normalOf(p, from, i);
}

const lengthOf = (p: Polyline3): number => {
  let l = 0;
  for (let i = 3; i < p.length; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return l;
};

/** One carriageway over its lines, and where each starts along it. */
interface Chain {
  lines: { line: number; from: number; offset: number; change: 1 | -1 | undefined }[];
  length: number;
}

/** Whether a carriageway goes on past its end, over short connectors, in a road without an offset and in no other carriageway. `heading`: the left normal of the way out of its end. */
export function splitFinder(lines: readonly ShiftLine[]): (from: string, heading: P2) => boolean {
  const connectors = new Map<string, { to: string; length: number }[]>();
  const add = (from: string, to: string, length: number) => void (connectors.get(from) ?? connectors.set(from, []).get(from)!).push({ to, length });
  for (const { connector, points } of lines) {
    if (!connector || points.length < 6) continue;
    const length = lengthOf(points);
    if (length > SPLIT_REACH) continue;
    const [a, b] = [keyAt(points, 0), keyAt(points, points.length - 3)];
    add(a, b, length);
    add(b, a, length);
  }
  // the roads that leave the connectors' ends, and which way
  const roads = new Map<string, { away: P2; shifted: boolean }[]>();
  for (const { connector, points, axisOffset } of lines) {
    if (connector || points.length < 6) continue;
    const n = points.length / 3;
    for (const [i, j] of [[0, 1], [n - 1, n - 2]] as const) {
      const k = keyAt(points, i * 3);
      if (connectors.has(k)) (roads.get(k) ?? roads.set(k, []).get(k)!).push({ away: normalOf(points, i, j), shifted: axisOffset !== 0 });
    }
  }
  return (from, heading) => {
    const reached = new Map([[from, 0]]);
    let found = false;
    for (const [k, far] of reached) {
      for (const road of k === from ? [] : (roads.get(k) ?? [])) {
        if (dot(road.away, heading) <= Math.cos(GOES_ON)) continue;
        if (road.shifted) return false;
        found = true;
      }
      for (const c of connectors.get(k) ?? []) if (!reached.has(c.to) && far + c.length <= SPLIT_REACH) reached.set(c.to, far + c.length);
    }
    return found;
  };
}

/**
 * The offset along a chain. `ends`: what it has to be at its start and end
 * (none where another road is, that of the others at a fork), undefined where
 * it is free.
 */
function offsetsAlong({ lines, length }: Chain, ends: readonly [number | undefined, number | undefined]): (s: number) => number {
  const own = [lines[0]!.offset, lines[lines.length - 1]!.offset] as const;
  // too short to reach the offset and come back: evenly from one end to the other
  const [a, b] = ends;
  if (a !== undefined && b !== undefined && length <= SHIFT_LENGTH) return (s) => a + (b - a) * smoothstep(s / (length || 1));
  // an end where the line has its own offset anyway asks for no change
  const [start, end] = [0, 1].map((e) => (ends[e] === own[e] ? undefined : ends[e]));
  // the change at an end lies inside the chain, one between two offsets around their node
  const from = start === undefined ? -Infinity : SHIFT_LENGTH / 2;
  const to = end === undefined ? Infinity : length - SHIFT_LENGTH / 2;
  const steps: { at: number; by: number; over: number }[] = [];
  let now = start ?? own[0];
  const change = (at: number, offset: number, slip?: 1 | -1): void => {
    if (offset !== now) steps.push({ at: at + ((slip ?? 0) * SLIP_CHANGE) / 2, by: offset - now, over: slip ? SLIP_CHANGE : SHIFT_LENGTH });
    now = offset;
  };
  if (start !== undefined) change(from, (lines.findLast((l) => l.from <= from) ?? lines[0]!).offset);
  for (const l of lines) if (l.from > from && l.from < to) change(l.from, l.offset, l.change);
  if (end !== undefined) change(to, end);
  const first = start ?? own[0];
  return (s) => steps.reduce((d, step) => d + step.by * smoothstep((s - step.at) / step.over + 0.5), first);
}

/** An end of a line: 0 its start, 1 its end. */
interface LineEnd {
  line: number;
  end: 0 | 1;
}

/** Where the lines with an offset are drawn beside themselves, undefined for the others. `lines` must hold the roads they meet too. */
export function carriagewayShifts(lines: readonly ShiftLine[]): (CarriagewayShift | undefined)[] {
  const out: (CarriagewayShift | undefined)[] = lines.map(() => undefined);
  const shifted = lines.flatMap((l, i) => (l.axisOffset !== 0 && l.points.length >= 6 ? [i] : []));
  if (!shifted.length) return out;
  const placeOf = ({ line, end }: LineEnd): string => keyAt(lines[line]!.points, end ? lines[line]!.points.length - 3 : 0);
  /** The left normal of the way of travel at an end. */
  const normalAt = ({ line, end }: LineEnd): P2 => {
    const p = lines[line]!.points;
    return end ? normalOf(p, p.length / 3 - 2, p.length / 3 - 1) : normalOf(p, 0, 1);
  };
  const nodes = new Map<string, LineEnd[]>();
  for (const line of shifted)
    for (const end of [0, 1] as const) {
      const k = placeOf({ line, end });
      (nodes.get(k) ?? nodes.set(k, []).get(k)!).push({ line, end });
    }
  /** The places of these ends where a road without an offset is. */
  const met = new Set<string>();
  for (const l of lines) {
    if (l.axisOffset !== 0 || l.connector) continue;
    for (let i = 0; i < l.points.length; i += 3) if (nodes.has(keyAt(l.points, i))) met.add(keyAt(l.points, i));
  }

  // The carriageways of one way of travel at a node move together: the two that go on in each other
  // most straightly are one, the others (the arms of a fork) start or end where these are.
  const next = new Map<number, number>();
  const previous = new Map<number, number>();
  const normals = new Map<number, [P2 | undefined, P2 | undefined]>(shifted.map((i) => [i, [undefined, undefined]]));
  /** The end an arm of a fork follows. */
  const leads = new Map<number, [LineEnd | undefined, LineEnd | undefined]>(shifted.map((i) => [i, [undefined, undefined]]));
  for (const ends of nodes.values()) {
    if (ends.length < 2) continue;
    const alike = (a: P2, b: P2): boolean => dot(a, b) > Math.cos(GOES_ON);
    const arms = ends.map((at) => ({ at, normal: normalAt(at), way: headingNormal(lines[at.line]!.points, at.end) }));
    // by the roads themselves, not by their order in the data, which is not the same in each build: the largest offset first, then from the left
    const rank = new Map(arms.map((x) => [x, [-lines[x.at.line]!.axisOffset, arms.filter((o) => alike(o.way, x.way) && cross(x.way, o.way) > 1e-9).length, x.at.end, ...x.way, lengthOf(lines[x.at.line]!.points)]]));
    let left = arms.sort((x, y) => {
      const [a, b] = [rank.get(x)!, rank.get(y)!];
      const k = a.findIndex((v, i) => v !== b[i]);
      return k < 0 ? 0 : a[k]! - b[k]!;
    });
    const pairs = left
      .filter((a) => a.at.end === 1)
      .flatMap((a) => left.filter((b) => b.at.end === 0 && b.at.line !== a.at.line && alike(a.way, b.way)).map((b) => ({ a, b, turn: dot(a.way, b.way) })))
      .sort((x, y) => y.turn - x.turn);
    const follow = (lead: LineEnd, way: P2, normal: P2): void => {
      for (const { at, way: own } of left) {
        if (!alike(own, way)) continue;
        normals.get(at.line)![at.end] = normal;
        leads.get(at.line)![at.end] = lead;
      }
      left = left.filter((x) => !alike(x.way, way));
    };
    for (const { a, b } of pairs) {
      if (!left.includes(a) || !left.includes(b)) continue;
      next.set(a.at.line, b.at.line);
      previous.set(b.at.line, a.at.line);
      const normal = mitre(a.normal, b.normal);
      normals.get(a.at.line)![1] = normal;
      normals.get(b.at.line)![0] = normal;
      left = left.filter((x) => x !== a && x !== b);
      follow(a.at, unit([a.way[0] + b.way[0], a.way[1] + b.way[1]]), normal);
    }
    // a fork without a carriageway that goes on through it
    while (left.length > 1) {
      const lead = left.shift()!;
      const others = left.filter((x) => alike(x.way, lead.way));
      if (!others.length) continue;
      const normal = mitre(lead.normal, others.reduce((a, b) => (dot(a.way, lead.way) < dot(b.way, lead.way) ? a : b)).normal);
      normals.get(lead.at.line)![lead.at.end] = normal;
      follow(lead.at, lead.way, normal);
    }
  }

  const splits = splitFinder(lines);
  const chains = new Map<number, { chain: Chain; offset?: (s: number) => number }>();
  const walk = (first: number): void => {
    const chain: Chain = { lines: [], length: 0 };
    for (let i: number | undefined = first; i !== undefined && !chains.has(i); i = next.get(i)) {
      chains.set(i, { chain });
      chain.lines.push({ line: i, from: chain.length, offset: lines[i]!.axisOffset, change: lines[i]!.change });
      chain.length += lengthOf(lines[i]!.points);
    }
    const own = { chain };
    for (const { line } of chain.lines) chains.set(line, own);
  };
  for (const i of shifted) if (!previous.has(i)) walk(i);
  // a closed ring of carriageways
  for (const i of shifted) if (!chains.has(i)) walk(i);

  const open = new Set<Chain>();
  /** The offset along the chain of a line; the chains its ends follow come first. */
  const offsetOf = (line: number): ((s: number) => number) => {
    const c = chains.get(line)!;
    if (c.offset) return c.offset;
    open.add(c.chain);
    const endOf = (at: LineEnd): number | undefined => {
      if ((at.end ? next : previous).has(at.line)) return undefined;
      const lead = leads.get(at.line)![at.end];
      if (lead) {
        const other = chains.get(lead.line)!.chain;
        // (two forks that wait for each other: each arm keeps its own offset)
        if (open.has(other)) return undefined;
        const { from } = other.lines.find((l) => l.line === lead.line)!;
        return offsetOf(lead.line)(from + (lead.end ? lengthOf(lines[lead.line]!.points) : 0));
      }
      const n = normalAt(at);
      return met.has(placeOf(at)) || splits(placeOf(at), at.end ? n : [-n[0], -n[1]]) ? 0 : undefined;
    };
    const all = c.chain.lines;
    c.offset = offsetsAlong(c.chain, [endOf({ line: all[0]!.line, end: 0 }), endOf({ line: all[all.length - 1]!.line, end: 1 })]);
    open.delete(c.chain);
    return c.offset;
  };
  for (const line of shifted) {
    const offset = offsetOf(line);
    const { chain } = chains.get(line)!;
    const { from } = chain.lines.find((l) => l.line === line)!;
    const length = lengthOf(lines[line]!.points);
    // the offset may rise and fall again within the line
    const n = Math.max(1, Math.ceil(length / SHIFT_STEP));
    const varies = Array.from({ length: n }, (_, j) => offset(from + (length * (j + 1)) / n)).some((v) => Math.abs(v - offset(from)) > 1e-6);
    out[line] = { at: (s) => offset(from + s), varies, normals: normals.get(line)! };
  }
  return out;
}

/**
 * The points of a line moved to its right by its shift (`side` −1: to its
 * left, to come back to the line), with mitred vertices; heights are kept. A
 * line that is too short for its bend would shrink to a point or run
 * backwards: it is moved less, but for the ends it shares.
 */
export function shiftPoints(points: Polyline3, shift: CarriagewayShift, side: 1 | -1 = 1): Polyline3 {
  const chord = (p: Polyline3): P2 => [p[p.length - 3]! - p[0]!, p[p.length - 2]! - p[1]!];
  const way = chord(points);
  let out: Polyline3 = [];
  for (const share of [1, 0.75, 0.5, 0.25, 0]) {
    out = movedBy(points, shift, side, share);
    // (a line that ends where it starts has no direction)
    if (lengthOf(out) > MIN_LENGTH && (Math.hypot(...way) < MIN_LENGTH || dot(chord(out), way) > 0)) break;
  }
  return out;
}

/** `shiftPoints` with `share` of the offset where the line shares no end. */
function movedBy(points: Polyline3, shift: CarriagewayShift, side: 1 | -1, share: number): Polyline3 {
  const n = points.length / 3;
  const out: Polyline3 = [];
  /** How many of the last points in `out` a later one may take away. */
  let loose = 0;
  const normalTo = (k: number): P2 => {
    const before = k > 0 ? normalOf(points, k - 1, k) : undefined;
    const after = k < n - 1 ? normalOf(points, k, k + 1) : undefined;
    return (k === 0 ? shift.normals[0] : k === n - 1 ? shift.normals[1] : undefined) ?? (before && after ? mitre(before, after) : (before ?? after)!);
  };
  let s = 0;
  for (let k = 0; k < n; k++) {
    const put = (at: number, t: number, [ne, nn]: P2): [number, number, number] => {
      const shared = t === 0 && ((k === 0 && shift.normals[0]) || (k === n - 1 && shift.normals[1]));
      const d = side * shift.at(at) * (shared ? 1 : share);
      const v = (c: number): number => (t === 0 ? points[k * 3 + c]! : points[k * 3 + c]! + (points[k * 3 + 3 + c]! - points[k * 3 + c]!) * t);
      return [v(0) - ne * d, v(1) - nn * d, v(2)];
    };
    const vertex = put(s, 0, normalTo(k));
    if (k > 0) {
      // on the inside of a bend the vertex lies further back than what is put beside the line before it: these points would make the line run back
      const [ln, le] = normalOf(points, k - 1, k);
      const ahead = (i: number): boolean => (vertex[0] - out[i]!) * le - (vertex[1] - out[i + 1]!) * ln <= 1e-6;
      while (loose > 0 && ahead(out.length - 3)) {
        out.length -= 3;
        loose--;
      }
    }
    out.push(...vertex);
    loose = k > 0 ? loose + 1 : 0;
    if (k === n - 1) break;
    const after = normalOf(points, k, k + 1);
    const l = Math.hypot(points[k * 3 + 3]! - points[k * 3]!, points[k * 3 + 4]! - points[k * 3 + 1]!);
    if (shift.varies) {
      const m = Math.ceil(l / SHIFT_STEP);
      for (let j = 1; j < m; j++) {
        // only where the offset changes
        const [a, b, c] = [j - 1, j, j + 1].map((x) => shift.at(s + (l * x) / m)) as [number, number, number];
        if (Math.abs(a - b) <= 1e-6 && Math.abs(c - b) <= 1e-6) continue;
        const p = put(s + (l * j) / m, j / m, after);
        const i = out.length - 3;
        if ((p[0] - out[i]!) * after[1] - (p[1] - out[i + 1]!) * after[0] <= 1e-6) continue;
        out.push(...p);
        loose++;
      }
    }
    s += l;
  }
  return out;
}

/** The lines as they are drawn: those with an offset moved to the middle of their carriageway, the others as they are. */
export function shiftCarriageways<T extends ShiftLine>(lines: readonly T[]): T[] {
  const shifts = carriagewayShifts(lines);
  return lines.map((l, i) => (shifts[i] ? { ...l, points: shiftPoints(l.points, shifts[i]) } : l));
}
