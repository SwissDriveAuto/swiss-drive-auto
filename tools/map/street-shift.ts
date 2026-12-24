/**
 * Moves the lines of divided streets and of ramps to the middle of their carriageway.
 *
 * swissTLM3D draws one line per carriageway of a road with separated
 * directions, on its inner (left) edge. Motorways and expressways have their
 * own rule (road-shift.ts); this is the one for streets, which have side
 * streets and crossings, and for exits, entries, access roads and service areas. A road drawn around its line instead would cover the
 * strip between the carriageways, and the other one: where the two lie at
 * different heights, a car in its lane drives into a step.
 *
 * - **Its middle** is half its width to the right of the line.
 * - **It comes back to its line** where it goes on in a road that is not moved
 *   (a street without separated directions, also over connectors of a metre or
 *   two, a motorway) and at a roundabout, in a smooth curve. Not for a newer
 *   road of OpenStreetMap that begins there: its line is the middle, so the
 *   two meet in the middle. A street that the survey measured lies in the
 *   middle of its real road, so where it is short it comes back over a
 *   shorter way: else the two carriageways beside a traffic island of 50 m
 *   would lie on each other.
 * - **Roads that meet it** come along: the node moves to where the moved
 *   carriageway crosses the other road, so a side street gets longer or
 *   shorter and keeps its direction.
 */
import type { Polyline3 } from './geopackage.ts';
import { smoothstep, splitFinder, type ShiftLine } from './road-shift.ts';
import { isSurveyed, type RoadLine } from './roads.ts';

type P2 = [number, number];

/** What the shift needs of a line. */
export interface StreetLine extends ShiftLine {
  /** One carriageway of a divided street, its line on the left edge. */
  leftEdge?: boolean;
  /** A piece of a roundabout: it stays. */
  ring?: boolean;
  /** A road of an OpenStreetMap import, whose lines are in the middle: it stays. */
  open?: boolean;
  /** A road of OpenStreetMap, also a newer one than that of swissTLM3D: it has its line in the middle, and is not moved by itself. */
  osm?: boolean;
  width: number;
  /** How the width was found (roads.ts). */
  widthSource?: RoadLine['widthSource'];
}

/** The speed the curve of a street that moves sideways is made for, km/h. */
const DESIGN_SPEED = 60;
/** And that of a short street that the survey measured: it comes back over a quarter of its length at each end, but no faster than for this speed. */
const SHORT_SPEED = 30;
const SHORT_SHARE = 1 / 4;
/** Length of such a curve, m: V · √(way / 3), the rule of road-shift.ts. */
export const curveFor = (way: number, speed = DESIGN_SPEED): number => speed * Math.sqrt(way / 3);
/** A road that meets a moved one changes over at least so many metres per metre that its end moves along it. */
const ALONG_RATE = 3;
/** Two roads go on in each other when they turn less than this at their node. */
const GOES_ON = Math.cos(Math.PI / 3);
/** Two roads cross at a node, so that it can move to where they do, from this sine of their angle on. */
const CROSSES = 0.5;
/** Their directions are taken over this far from the node, m. */
const HEADING_REACH = 15;
/** Roads whose heights differ more than this at a point do not meet there, m. */
const LEVELS = 1.5;
/** Spacing of the points while a road moves sideways, m. */
const STEP = 5;
/** A moved line turns back where it turns by more than this, and by so much more than before, radians. */
const HOOK = 1.75;
const HOOK_MORE = 0.5;
const NODE_GRID = 0.02;
const SAME = 1e-3;

const keyAt = (p: Polyline3, i: number): string => `${Math.round(p[i * 3]! / NODE_GRID)},${Math.round(p[i * 3 + 1]! / NODE_GRID)}`;
const dot = (a: P2, b: P2): number => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2): number => a[0] * b[1] - a[1] * b[0];
const unit = (a: P2): P2 => {
  const l = Math.hypot(...a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
const rightOf = (d: P2): P2 => [d[1], -d[0]];
const far = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The direction of a line over HEADING_REACH behind (−1) or ahead (1) of vertex i, in its own direction; undefined past its end. */
function heading(p: Polyline3, i: number, side: 1 | -1): P2 | undefined {
  const last = p.length / 3 - 1;
  let j = i + side;
  if (j < 0 || j > last) return undefined;
  const at = (k: number): P2 => [p[k * 3]!, p[k * 3 + 1]!];
  while (j > 0 && j < last && far(at(j), at(i)) < HEADING_REACH) j += side;
  const [a, b] = side > 0 ? [at(i), at(j)] : [at(j), at(i)];
  return unit([b[0] - a[0], b[1] - a[1]]);
}

/** A vertex of a line at a node. */
interface Place {
  line: number;
  i: number;
}

/** Lines that are driven as one, and where each starts along it. A road that is not moved by itself is a chain of its own. */
interface Chain {
  lines: { line: number; from: number }[];
  length: number;
  /** How far its middle lies to the right of the line, at arc length s. */
  offset: (s: number) => number;
}

/** What a chain adds to its own offset at a place, so that it meets the others there. */
interface Pull {
  s: number;
  by: P2;
  /** The direction of the road there. */
  way: P2;
}

/** The lines with the divided streets in the middle of their carriageways, and the roads that meet them led there. The others are returned as they are. */
export function centreStreets<T extends StreetLine>(lines: readonly T[]): T[] {
  const moves = (l: StreetLine): boolean => !!l.leftEdge && !l.ring && !l.open && !l.osm && l.axisOffset === 0 && !l.connector && l.points.length >= 6;
  const streets = lines.flatMap((l, i) => (moves(l) ? [i] : []));
  if (!streets.length) return [...lines];

  // ---- the nodes of the streets, and all that has a vertex there
  const nodes = new Map<string, Place[]>();
  for (const line of streets) for (let i = 0; i < lines[line]!.points.length / 3; i++) nodes.set(keyAt(lines[line]!.points, i), []);
  const zAt = ({ line, i }: Place): number => lines[line]!.points[i * 3 + 2]!;
  lines.forEach((l, line) => {
    for (let i = 0; i < l.points.length / 3; i++) nodes.get(keyAt(l.points, i))?.push({ line, i });
  });
  const isEnd = ({ line, i }: Place): boolean => i === 0 || i === lines[line]!.points.length / 3 - 1;
  for (const [k, at] of nodes) {
    // a bridge over the street has a vertex there by chance
    const z = zAt(at.find((x) => moves(lines[x.line]!))!);
    const met = at.filter((x) => !(Math.abs(zAt(x) - z) > LEVELS));
    if (met.length < 2) nodes.delete(k);
    else nodes.set(k, met);
  }

  // ---- the streets that go on in each other
  const cum = new Map<number, number[]>();
  const cumOf = (line: number): number[] => {
    let c = cum.get(line);
    if (!c) {
      const p = lines[line]!.points;
      cum.set(line, (c = [0]));
      for (let i = 3; i < p.length; i += 3) c.push(c[c.length - 1]! + Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!));
    }
    return c;
  };
  const next = new Map<number, number>();
  const previous = new Map<number, number>();
  for (const at of nodes.values()) {
    const ends = at.filter((x) => moves(lines[x.line]!) && isEnd(x));
    const pairs = ends
      .filter((a) => a.i > 0)
      .flatMap((a) => ends.filter((b) => b.i === 0 && b.line !== a.line).map((b) => ({ a: a.line, b: b.line, turn: dot(heading(lines[a.line]!.points, a.i, -1)!, heading(lines[b.line]!.points, 0, 1)!) })))
      .filter((x) => x.turn > GOES_ON)
      // by the roads, not by their order in the data, which is not the same in each build
      .sort((x, y) => y.turn - x.turn || cumOf(y.a).at(-1)! + cumOf(y.b).at(-1)! - cumOf(x.a).at(-1)! - cumOf(x.b).at(-1)!);
    for (const { a, b } of pairs) {
      if (next.has(a) || previous.has(b)) continue;
      next.set(a, b);
      previous.set(b, a);
    }
  }
  const splits = splitFinder(lines.map((l) => (moves(l) ? { points: l.points, axisOffset: 1 } : { points: l.points, axisOffset: 0, connector: !!l.connector })));
  /** Whether a street comes back to its line at its end: it goes on in a road that is not moved. */
  const comesBack = (line: number, end: 0 | 1): boolean => {
    const p = lines[line]!.points;
    const i = end ? p.length / 3 - 1 : 0;
    const way = heading(p, i, end ? -1 : 1)!;
    const out: P2 = end ? way : [-way[0], -way[1]];
    const onward = (nodes.get(keyAt(p, i)) ?? []).some((x) => {
      const l = lines[x.line]!;
      if (x.line === line || l.connector || moves(l)) return false;
      const [back, on] = [heading(l.points, x.i, -1), heading(l.points, x.i, 1)];
      if (l.osm && !l.open && !l.ring && !(back && on)) return false;
      return (!!on && dot(on, out) > GOES_ON) || (!!back && -dot(back, out) > GOES_ON);
    });
    return onward || splits(keyAt(p, i), [-out[1], out[0]]);
  };

  const chainOf = new Map<number, Chain>();
  const chains: Chain[] = [];
  const walk = (first: number): void => {
    const chain: Chain = { lines: [], length: 0, offset: () => 0 };
    for (let i: number | undefined = first; i !== undefined && !chainOf.has(i); i = next.get(i)) {
      chainOf.set(i, chain);
      chain.lines.push({ line: i, from: chain.length });
      chain.length += cumOf(i).at(-1)!;
    }
    chain.offset = offsetAlong(chain, lines, comesBack(first, 0), comesBack(chain.lines.at(-1)!.line, 1));
    chains.push(chain);
  };
  for (const i of streets) if (!previous.has(i)) walk(i);
  // a closed ring of streets: from the same place whatever their order in the data
  const start = (i: number): Polyline3 => lines[i]!.points;
  for (const i of [...streets].sort((a, b) => start(a)[0]! - start(b)[0]! || start(a)[1]! - start(b)[1]!)) if (!chainOf.has(i)) walk(i);
  for (const at of nodes.values())
    for (const { line } of at) {
      if (chainOf.has(line)) continue;
      const chain: Chain = { lines: [{ line, from: 0 }], length: cumOf(line).at(-1)!, offset: () => 0 };
      chainOf.set(line, chain);
      chains.push(chain);
    }

  /** The way to the right at a vertex, mitred with the segment before and after it, also over the end of a line in a chain: the lines on both sides keep their distance. */
  const rightAt = (line: number, i: number): P2 => {
    const segment = (of: number | undefined, k: number): P2 | undefined => {
      if (of === undefined) return undefined;
      const p = lines[of]!.points;
      const j = (k < 0 ? p.length / 3 - 1 + k : k) * 3;
      return j < 0 || j + 3 >= p.length ? undefined : unit([p[j + 3]! - p[j]!, p[j + 4]! - p[j + 1]!]);
    };
    const before = i > 0 ? segment(line, i - 1) : segment(previous.get(line), -1);
    const after = segment(line, i) ?? segment(next.get(line), 0);
    const [a, b] = [before ?? after!, after ?? before!];
    const m = unit([a[0] + b[0], a[1] + b[1]]);
    const right = rightOf(Math.hypot(...m) > 0 ? m : b);
    const longer = 1 / Math.max(dot(right, rightOf(b)), 0.5);
    return [right[0] * longer, right[1] * longer];
  };

  // ---- where the nodes go, and what each chain needs more than its own offset to be there
  const placeOf = ({ line, i }: Place): { chain: Chain; s: number } => {
    const chain = chainOf.get(line)!;
    return { chain, s: chain.lines.find((l) => l.line === line)!.from + cumOf(line)[i]! };
  };
  const pulls = new Map<Chain, Pull[]>();
  for (const at of nodes.values()) {
    // each road once: as a street goes through, its end and the next one's start are one place
    const roads: { chain: Chain; s: number; way: P2; by: P2; o: number; through: boolean; moved: boolean; fixed: boolean }[] = [];
    for (const x of at) {
      const l = lines[x.line]!;
      const { chain, s } = placeOf(x);
      const known = roads.find((r) => r.chain === chain && Math.abs(r.s - s) < SAME);
      const [back, on] = [heading(l.points, x.i, -1), heading(l.points, x.i, 1)];
      if (known) {
        const other = back ?? on!;
        known.way = unit([known.way[0] + other[0], known.way[1] + other[1]]);
        known.through = true;
      } else roads.push({ chain, s, way: back && on ? unit([back[0] + on[0], back[1] + on[1]]) : (back ?? on)!, by: rightAt(x.line, x.i).map((v) => v * chain.offset(s)) as P2, o: chain.offset(s), through: !!back && !!on, moved: moves(l), fixed: !!l.ring || !!l.open || l.axisOffset !== 0 });
    }
    const to = nodeMove(roads);
    for (const r of roads) {
      const by: P2 = [to[0] - r.by[0], to[1] - r.by[1]];
      // (a place that stays holds the road there, against the pulls beside it)
      if (!r.fixed) (pulls.get(r.chain) ?? pulls.set(r.chain, []).get(r.chain)!).push({ s: r.s, by, way: r.way });
    }
  }

  // ---- the lines at their new places
  const out = [...lines];
  for (const chain of chains) {
    const pull = pullAlong(chain, pulls.get(chain) ?? []);
    for (const { line, from } of chain.lines) {
      const l = lines[line]!;
      const points = movePoints(l.points, cumOf(line), (i) => rightAt(line, i), (s, right) => {
        const o = chain.offset(from + s);
        const p = pull(from + s);
        return [right[0] * o + p[0], right[1] * o + p[1]];
      });
      if (points) out[line] = { ...l, points };
    }
  }
  return out;
}

/** The offset along a chain of streets: half the width of each line, changed evenly where that changes, and back to 0 at an end that asks for it. */
function offsetAlong({ lines: parts, length }: Chain, lines: readonly StreetLine[], startsAtLine: boolean, endsAtLine: boolean): (s: number) => number {
  const own = parts.map(({ line }) => lines[line]!.width / 2);
  const most = Math.max(...own);
  // as far as it gets within its length: the curve back is never tighter than for the design speed
  const speed = parts.some(({ line }) => isSurveyed(lines[line]!)) ? Math.max(SHORT_SPEED, Math.min(DESIGN_SPEED, (DESIGN_SPEED * length * SHORT_SHARE) / curveFor(most))) : DESIGN_SPEED;
  const room = 3 * (length / (startsAtLine && endsAtLine ? 2 : 1) / speed) ** 2;
  const steps = parts.slice(1).map(({ from }, k) => {
    const by = own[k + 1]! - own[k]!;
    // (no longer than the shorter line beside it)
    const reach = Math.min(curveFor(Math.abs(by)), 2 * (from - parts[k]!.from), 2 * ((parts[k + 2]?.from ?? length) - from));
    return { from, by, reach };
  });
  const curve = curveFor(Math.min(most, room), speed);
  return (s) => {
    let o = own[0]!;
    for (const { from, by, reach } of steps) o += by * (reach > 0 ? smoothstep((s - from) / reach + 0.5) : Number(s >= from));
    if (!startsAtLine && !endsAtLine) return o;
    const back = Math.min(startsAtLine ? smoothstep(s / curve) : 1, endsAtLine ? smoothstep((length - s) / curve) : 1);
    return Math.min(o, room) * back;
  };
}

/** Where a node goes: to where the moved street crosses the other road; nowhere, where a road that stays is there, or streets that pass on both sides of it. */
function nodeMove(roads: readonly { way: P2; by: P2; o: number; through: boolean; moved: boolean; fixed: boolean }[]): P2 {
  if (roads.some((r) => r.fixed)) return [0, 0];
  const streets = roads.filter((r) => r.moved).sort((a, b) => Number(b.through) - Number(a.through) || b.o - a.o || a.way[0] - b.way[0] || a.way[1] - b.way[1]);
  const lead = streets[0]!;
  if (lead.o < SAME) return [0, 0];
  const crosses = (r: (typeof roads)[number]): boolean => Math.abs(cross(lead.way, r.way)) > CROSSES;
  // the two directions on one line, or an end that came back to it
  if (streets.some((r) => !crosses(r) && (r.through || !lead.through) && (dot(r.way, lead.way) < 0 || r.o < SAME))) return [0, 0];
  const angle = (r: (typeof roads)[number]): number => Math.abs(cross(lead.way, r.way));
  const other = streets.find(crosses) ?? roads.filter((r) => !r.moved && crosses(r)).sort((a, b) => Number(b.through) - Number(a.through) || angle(b) - angle(a))[0];
  if (!other) return lead.by;
  // on both roads: `o` to the right of each
  const [a, b] = [rightOf(lead.way), rightOf(other.way)];
  const det = cross(a, b);
  return [(lead.o * b[1] - other.o * a[1]) / det, (a[0] * other.o - b[0] * lead.o) / det];
}

/** The pulls of a chain, faded out along it. */
function pullAlong({ length }: Chain, all: readonly Pull[]): (s: number) => P2 {
  if (!all.some((p) => Math.hypot(...p.by) > SAME)) return () => [0, 0];
  const at = [...all].sort((a, b) => a.s - b.s);
  // the ends stay where they are: other roads may meet there
  if (at[0]!.s > SAME) at.unshift({ s: 0, by: [0, 0], way: [1, 0] });
  if (at.at(-1)!.s < length - SAME) at.push({ s: length, by: [0, 0], way: [1, 0] });
  const reach = at.map(({ by, way }) => Math.max(1, curveFor(Math.abs(cross(way, by))), ALONG_RATE * Math.abs(dot(way, by))));
  return (s) => {
    let i = 1;
    while (i < at.length - 1 && at[i]!.s < s) i++;
    const [a, b] = [at[i - 1]!, at[i]!];
    const gap = b.s - a.s;
    // each fades out by itself where there is room, else the one goes over into the other
    const [ra, rb] = [Math.min(gap, reach[i - 1]!), Math.min(gap, reach[i]!)];
    const [wa, wb] = ra + rb <= gap ? [1 - smoothstep((s - a.s) / ra), 1 - smoothstep((b.s - s) / rb)] : [1 - smoothstep((s - a.s) / (gap || 1)), smoothstep((s - a.s) / (gap || 1))];
    return [a.by[0] * wa + b.by[0] * wb, a.by[1] * wa + b.by[1] * wb];
  };
}

/** A place of a line before and after its move. */
interface Moved {
  /** Where it was. */
  was: P2;
  /** Where it goes. */
  now: P2;
  h: number;
  /** An end of the line, or a vertex that does not move: it is never left out. */
  keep: boolean;
}

/** How sharply a road turns at the middle one of three places, radians. */
const turnAt = (a: P2, b: P2, c: P2): number => {
  const [u, v]: [P2, P2] = [[b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]];
  return Math.abs(Math.atan2(cross(u, v), dot(u, v)));
};

/** The points of a line moved by `move` (arc length and the way to the right there), with more of them where it bends the line; undefined when it does not move. `rightAt`: that way at a vertex. */
function movePoints(points: Polyline3, cum: readonly number[], rightAt: (i: number) => P2, move: (s: number, right: P2) => P2): Polyline3 | undefined {
  const n = points.length / 3;
  const out: Moved[] = [];
  let moved = false;
  const put = (k: number, t: number, right: P2): void => {
    const [i, j] = [k * 3, Math.min(n - 1, k + 1) * 3];
    const s = cum[k]! + t * (cum[Math.min(n - 1, k + 1)]! - cum[k]!);
    const by = move(s, right);
    const moves = Math.hypot(...by) > SAME;
    if (moves) moved = true;
    const [e, nn, h] = [0, 1, 2].map((c) => points[i + c]! + t * (points[j + c]! - points[i + c]!)) as [number, number, number];
    const p: Moved = { was: [e, nn], now: [e + by[0], nn + by[1]], h, keep: t === 0 && (k === 0 || k === n - 1 || !moves) };
    // on the inside of a bend the line gets shorter: no place lies behind the one before it, seen along the line as it was between the two
    const runsBack = (): boolean => {
      const last = out.at(-1);
      return !!last && dot([p.now[0] - last.now[0], p.now[1] - last.now[1]], unit([p.was[0] - last.was[0], p.was[1] - last.was[1]])) <= 0.01;
    };
    if (runsBack() && !p.keep) return;
    while (runsBack() && !out.at(-1)!.keep) out.pop();
    out.push(p);
  };
  for (let k = 0; k < n; k++) {
    put(k, 0, rightAt(k));
    if (k === n - 1) break;
    const l = cum[k + 1]! - cum[k]!;
    const m = Math.ceil(l / STEP);
    const right = rightOf(unit([points[k * 3 + 3]! - points[k * 3]!, points[k * 3 + 4]! - points[k * 3 + 1]!]));
    const at = (j: number): P2 => move(cum[k]! + (l * j) / m, right);
    for (let j = 1; j < m; j++) {
      // only where the way it moves changes
      const [a, b, c] = [at(j - 1), at(j), at(j + 1)];
      if (far(a, b) > SAME || far(b, c) > SAME) put(k, j / m, right);
    }
  }
  if (!moved) return undefined;
  // a short line whose ends come close together would turn back between them: without the place where it does
  for (let i = 1; i < out.length - 1; ) {
    const [a, b, c] = [out[i - 1]!, out[i]!, out[i + 1]!];
    const turn = turnAt(a.now, b.now, c.now);
    const hook = turn > HOOK && turn > turnAt(a.was, b.was, c.was) + HOOK_MORE;
    const leave = !hook ? undefined : !b.keep ? i : !c.keep ? i + 1 : !a.keep ? i - 1 : undefined;
    if (leave === undefined) i++;
    else {
      out.splice(leave, 1);
      i = Math.max(1, leave - 1);
    }
  }
  return out.flatMap(({ now, h }) => [...now, h]);
}
