/**
 * The slip lanes of motorway exits and entries, planned on the lines before
 * they are moved to their carriageway (road-shift.ts).
 *
 * swissTLM3D begins a ramp where its road is a road of its own: at the nose of
 * the gore, 40 to 200 m past the place where the lanes part. So the plan is,
 * for an exit (an entry is the same the other way round):
 *
 *     A ──── slip lane ──── B ──── gore ──── T
 *
 * - **T** is where the ramp of swissTLM3D begins.
 * - **B**, the tip of the gore, lies before it by GORE_RATE metres for each
 *   metre that the ramp moves away from the slip lane, less where it leaves
 *   at an angle. There the ramp begins, right on the slip lane (`gore`,
 *   road-connectors.ts).
 * - **A** is where OpenStreetMap has the first metre of the lane that ends
 *   there, else STANDARD metres before B.
 *
 * From A to B the carriageway has one lane more, from B on those that go
 * through. The lines are cut at both places; the width opens and closes over
 * SLIP_CHANGE metres past them (before them at an entry), so a driver has the
 * whole lane up to B and the inner edge runs straight on.
 */
import type { Polyline3 } from './geopackage.ts';
import { shouldersOf } from './hard-shoulders.ts';
import { classWidthOf, type RoadLine } from './roads.ts';

type P2 = [number, number];

/** The width of a carriageway with a slip lane opens and closes over this length, m. */
export const SLIP_CHANGE = 60;
/** How a motorway is painted (vtPaint, viewer/src/road-material.ts), m: from its left edge to the middle of the edge line, and the lanes. */
export const MOTORWAY_PAINT = { edge: 0.6, lane: 3.75 } as const;
/** What is left of the road beside the edge line of a slip lane, m, as on a ramp: the lane takes the place of the hard shoulder. */
const BESIDE_SLIP = 0.25;
/** The line of a carriageway lies this far inside its left edge, m (roads.ts, `axisOffset`). */
const LINE_INSIDE = 0.5;
/** Width of a lane more or less, m (road-lanes.ts). */
const LANE = 3.5;
/** Length of a gore for each metre that the ramp moves sideways (measured on aerial images: 15 to 20); a rest area has a short one. */
const GORE_RATE = { ramp: 20, rest: 8 } as const;
const GORE = { least: 20, most: 220 } as const;
/** Length of a slip lane where OpenStreetMap has none, and the least that one has, m. */
const STANDARD = 150;
const LEAST = 120;
/** With less room before a tunnel there is none: it would not reach its width. */
const NO_ROOM = SLIP_CHANGE;
/** A ramp that leaves at such an angle that its gore would be shorter has none, m. */
export const NO_GORE = 8;
/** The lane of OpenStreetMap begins or ends at most so far beyond the gore, m: it often parts the ways where the line between them ends. */
const LOOK = 200;
/** A longer lane is a lane of the motorway that ends at the exit, m; only its last metres are marked as a slip lane. */
const LONG = 450;
const MARKED = 250;
/** Beside the lanes that go through there is a slip lane where the survey has so much paved ground, m: more than any hard shoulder. */
const SLIP_PAVED = 3.25;
/** A ramp takes over at most so many lanes. */
const MOST_SLIPS = 2;
/** A slip lane depends on the lines up to this far from it, m: from its far end to the ramp, and what the lane is looked for beyond. */
export const SLIP_REACH = GORE.most + LONG + LOOK;
/** Two places nearer than this are one, m. */
const SNAP = 10;
/** The kinds of ramps. */
const RAMPS: ReadonlySet<string> = new Set(['Ausfahrt', 'Einfahrt', 'Raststaette', 'Zufahrt']);
/** A connector and the next one, up to this length together, tie a ramp to its carriageway, m. */
const CONNECTOR = 50;
/** Roads whose heights differ by more than the first are not one surface, by more than the second pass over each other, m. */
const LEVELS = [0.3, 3.5] as const;
const STEP = 5;
/** A road is beside the carriageway where it is in the way at so many places, STEP apart. */
const BESIDE = 3;
/** One that crosses it does so up to this far beyond the stretch, m. */
const CROSSING = 50;
/** Between two places across the road, m: no road is narrower. */
const ACROSS = 2;
const NODE_GRID = 0.02;

/** What a slip lane leads to, or comes from. */
export type SlipAt = 'exit' | 'entry';
/** The slip lanes of a carriageway: its last ones on the right. */
export interface Slip {
  at: SlipAt;
  lanes: number;
}

/** The gore between a ramp and its carriageway: the ramp begins `length` m before its line, there its middle lies `across` m to the right of the line of the carriageway, and it takes over so many slip lanes. */
export interface Gore {
  length: number;
  across: number;
  lanes: number;
}
/** How wide a ramp begins with so many lanes, m: its edge lines are those of the slip lane. */
export const goreWidth = (lanes: number): number => MOTORWAY_PAINT.lane * lanes + 2 * BESIDE_SLIP;

const keyAt = (p: Polyline3, end: 0 | 1): string => {
  const i = end ? p.length - 3 : 0;
  return `${Math.round(p[i]! / NODE_GRID)},${Math.round(p[i + 1]! / NODE_GRID)}`;
};
const lengthOf = (p: Polyline3): number => {
  let l = 0;
  for (let i = 3; i < p.length; i += 3) l += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
  return l;
};

/** The place `s` m along a line (held at its ends), and its direction there. */
function placeAt(p: Polyline3, s: number): { at: [number, number, number]; dir: P2 } {
  let from = 0;
  for (let i = 3; ; i += 3) {
    const [x, y] = [p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!];
    const l = Math.hypot(x, y);
    if ((l > 0 && from + l >= s) || i + 3 >= p.length) {
      const t = l > 0 ? Math.max(0, Math.min(1, (s - from) / l)) : 0;
      return { at: [p[i - 3]! + x * t, p[i - 2]! + y * t, p[i - 1]! + (p[i + 2]! - p[i - 1]!) * t], dir: [x / (l || 1), y / (l || 1)] };
    }
    from += l;
  }
}

/** The nearest place of a line: how far along it, how far to its right, its height, and whether the place lies beside it. */
function footOn(p: Polyline3, [e, n]: readonly number[]): { s: number; right: number; d: number; z: number; beside: boolean } {
  let best = { s: 0, right: 0, d: Infinity, z: 0, beside: false };
  let from = 0;
  for (let i = 3; i < p.length; i += 3) {
    const [x, y] = [p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!];
    const l = Math.hypot(x, y);
    if (!l) continue;
    const [a, b] = [e! - p[i - 3]!, n! - p[i - 2]!];
    const along = (a * x + b * y) / l;
    const t = Math.max(0, Math.min(l, along));
    const d = Math.hypot(a - (x * t) / l, b - (y * t) / l);
    if (d < best.d) best = { s: from + t, right: (a * y - b * x) / l, d, z: p[i - 1]! + ((p[i + 2]! - p[i - 1]!) * t) / l, beside: along === t || (i > 3 && along < 0) || (i + 3 < p.length && along > l) };
    from += l;
  }
  return best;
}

/** The part of a line from `a` to `b` m along it. */
function partOf(p: Polyline3, a: number, b: number): Polyline3 {
  const out: Polyline3 = [...placeAt(p, a).at];
  let s = 0;
  for (let i = 3; i < p.length; i += 3) {
    s += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!);
    if (s > a + 1e-3 && s < b - 1e-3) out.push(p[i]!, p[i + 1]!, p[i + 2]!);
  }
  return [...out, ...placeAt(p, b).at];
}

/** A carriageway over its lines, in the direction of travel. */
interface Carriageway {
  lines: { line: number; from: number; length: number }[];
  length: number;
  points: Polyline3;
}

/** The lanes from one place of a carriageway to another; of a slip lane also how it is marked, and on which side of its ends the width changes. */
interface Stretch {
  from: number;
  to: number;
  lanes: number;
  slip?: SlipAt;
  /** How many of the lanes are slip lanes. */
  of?: number;
  change?: 1 | -1;
  /** The width of the hard shoulder, where it is not the one of the class, m. */
  shoulder?: number;
}

/** The class of a carriageway is made for so many lanes: its width always has room. */
const CLASS_LANES = 2;
const lanesOf = (l: RoadLine): number => (l.lanes ? l.lanes[0] + l.lanes[1] : Math.max(1, Math.floor((classWidthOf(l) - MOTORWAY_PAINT.edge) / MOTORWAY_PAINT.lane)));

/** How far to the right of the line of a carriageway the place lies that is so many lanes from its left edge line, m. */
export const laneRight = (lanes: number): number => MOTORWAY_PAINT.edge - LINE_INSIDE + MOTORWAY_PAINT.lane * lanes;

function carriagewaysOf(lines: readonly RoadLine[]): Carriageway[] {
  const own = lines.flatMap((l, i) => (l.axisOffset !== 0 && l.markings === 'motorway' && !l.connector && l.points.length >= 6 ? [i] : []));
  const starts = new Map<string, number[]>();
  const ends = new Map<string, number[]>();
  for (const i of own) {
    const [a, b] = [keyAt(lines[i]!.points, 0), keyAt(lines[i]!.points, 1)];
    starts.set(a, [...(starts.get(a) ?? []), i]);
    ends.set(b, [...(ends.get(b) ?? []), i]);
  }
  /** The only line that goes on at a node where the lanes neither part nor join. */
  const next = (i: number): number | undefined => {
    const k = keyAt(lines[i]!.points, 1);
    return ends.get(k)!.length === 1 && starts.get(k)?.length === 1 ? starts.get(k)![0] : undefined;
  };
  const followed = new Set(own.flatMap((i) => next(i) ?? []));
  const seen = new Set<number>();
  // (the ring that is left has no beginning)
  return [...own.filter((i) => !followed.has(i)), ...own].flatMap((first) => {
    if (seen.has(first)) return [];
    const out: Carriageway = { lines: [], length: 0, points: [] };
    for (let i: number | undefined = first; i !== undefined && !seen.has(i); i = next(i)) {
      seen.add(i);
      const p = lines[i]!.points;
      const length = lengthOf(p);
      out.lines.push({ line: i, from: out.length, length });
      out.length += length;
      out.points.push(...(out.points.length ? p.slice(3) : p));
    }
    return [out];
  });
}

/** A ramp that connectors tie to a carriageway. */
interface Ramp {
  line: number;
  slip: SlipAt;
  /** Its end on the carriageway: how far along, and how far to the right of the line. */
  at: number;
  right: number;
  /** How many metres it moves away from the carriageway per metre, at that end. */
  slope: number;
}

/** The ramps of the carriageways that lie on their right, by carriageway. */
function rampsOf(lines: readonly RoadLine[], roads: readonly Carriageway[]): Ramp[][] {
  const ends = new Map<string, { line: number; end: 0 | 1 }[]>();
  const ties = new Map<string, { to: string; length: number }[]>();
  lines.forEach((l, line) => {
    if (l.points.length < 6) return;
    const [a, b] = [keyAt(l.points, 0), keyAt(l.points, 1)];
    if (l.connector) {
      const length = lengthOf(l.points);
      for (const [k, to] of [[a, b], [b, a]] as const) ties.set(k, [...(ties.get(k) ?? []), { to, length }]);
    } else for (const [k, end] of [[a, 0], [b, 1]] as const) ends.set(k, [...(ends.get(k) ?? []), { line, end }]);
  });
  const roadOf = new Map(roads.flatMap((r, i) => r.lines.map(({ line }) => [line, i] as const)));
  /** The carriageway at the other end of the connectors. */
  const tiedTo = (from: string): number | undefined => {
    const reached = new Map([[from, 0]]);
    for (const [k, far] of reached) {
      const met = k === from ? [] : (ends.get(k) ?? []);
      const road = met.map((e) => roadOf.get(e.line)).find((r) => r !== undefined);
      if (road !== undefined) return road;
      if (!met.length) for (const t of ties.get(k) ?? []) if (!reached.has(t.to) && far + t.length <= CONNECTOR) reached.set(t.to, far + t.length);
    }
    return undefined;
  };
  const out: Ramp[][] = roads.map(() => []);
  lines.forEach((l, line) => {
    if (l.connector || !RAMPS.has(l.kind) || l.surface !== 'paved' || l.tunnel || l.points.length < 6 || l.ring) return;
    for (const end of [0, 1] as const) {
      const k = keyAt(l.points, end);
      if (!ties.has(k) || ends.get(k)!.length !== 1) continue;
      const road = tiedTo(k);
      if (road === undefined) continue;
      const foot = footOn(roads[road]!.points, l.points.slice(end ? -3 : 0, end ? undefined : 3));
      const length = lengthOf(l.points);
      const { dir } = placeAt(roads[road]!.points, foot.s);
      const [p, q] = [placeAt(l.points, end ? length : 0).at, placeAt(l.points, end ? Math.max(0, length - 3) : Math.min(3, length)).at];
      const [x, y] = end ? [p[0] - q[0], p[1] - q[1]] : [q[0] - p[0], q[1] - p[1]];
      const along = x * dir[0] + y * dir[1];
      // how fast it moves away from the carriageway, seen from the gore
      const slope = ((x * dir[1] - y * dir[0]) / Math.max(1e-6, along)) * (end ? -1 : 1);
      if (along < Math.hypot(x, y) * Math.SQRT1_2) continue;
      // (a ramp on its inner edge is moved to its middle, street-shift.ts)
      out[road]!.push({ line, slip: end ? 'entry' : 'exit', at: foot.s, right: foot.right + (l.leftEdge ? l.width / 2 : 0), slope });
    }
  });
  return out;
}

/** The width of a carriageway with so many lanes, and with the hard shoulder of its class. */
const usualWidth = (l: RoadLine, lanes: number): number => l.width + (lanes - lanesOf(l)) * LANE;

/** The lanes along a carriageway as OpenStreetMap counts them. Where there is no room for them beside a road at another height, the hard shoulder goes first, then a lane. */
function lanesAlong(lines: readonly RoadLine[], road: Carriageway, ramps: ReadonlySet<number>): Stretch[] {
  const out: Stretch[] = [];
  for (const { line, from, length } of road.lines) {
    const l = lines[line]!;
    const runs = l.tunnel || !l.laneRuns ? [[0, lanesOf(l)] as const] : l.laneRuns;
    runs.forEach(([at, mapped], i) => {
      const to = from + Math.min(length, runs[i + 1]?.[0] ?? length);
      // (also under what it has more than the class, not only at its edge: a narrow road can lie between)
      const least = classWidthOf(l) - LINE_INSIDE;
      const fits = (edge: number): boolean => {
        for (let right = edge; right > least || right === edge; right -= ACROSS) if (isBlocked(lines, road, ramps, from + at, to, right)) return false;
        return true;
      };
      let lanes = mapped;
      let shoulder: number | undefined;
      if (!l.tunnel && lanes > CLASS_LANES && !fits(usualWidth(l, lanes) - LINE_INSIDE)) {
        shoulder = BESIDE_SLIP;
        while (lanes > CLASS_LANES && !fits(laneRight(lanes) + BESIDE_SLIP)) lanes--;
        if (lanes === CLASS_LANES) shoulder = undefined;
      }
      const last = out[out.length - 1];
      if (last?.lanes === lanes && last.shoulder === shoulder) last.to = to;
      else if (to > from + at) out.push({ from: from + at, to, lanes, ...(shoulder === undefined ? {} : { shoulder }) });
    });
  }
  return out;
}

/**
 * Whether a road that reaches `edge` m to the right of the line would lie on
 * or over a road at another height that runs beside it. One that
 * crosses the whole road is under or over it however wide that is, and the
 * end of one that only comes up to it is no reason to take a lane away. Nor
 * is a path, but with `paths`, for a lane that OpenStreetMap does not count.
 */
function isBlocked(lines: readonly RoadLine[], road: Carriageway, ramps: ReadonlySet<number>, from: number, to: number, edge: number, paths = false): boolean {
  const own = new Set(road.lines.map((x) => x.line));
  const placesAt = (right: number, a: number, b: number): number[][] => {
    const out: number[][] = [];
    for (let s = a; s <= b; s += STEP) {
      const { at, dir } = placeAt(road.points, s);
      out.push([at[0] + dir[1] * right, at[1] - dir[0] * right, at[2]]);
    }
    return out;
  };
  const places = placesAt(edge, from, to);
  let inner: number[][] | undefined;
  const [es, ns] = [places.map((p) => p[0]!), places.map((p) => p[1]!)];
  const box = [Math.min(...es) - 20, Math.max(...es) + 20, Math.min(...ns) - 20, Math.max(...ns) + 20] as const;
  return lines.some((l, i) => {
    if (own.has(i) || ramps.has(i) || l.connector || l.tunnel || (!paths && l.kind.endsWith('Weg'))) return false;
    let [w, e, s, n] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < l.points.length; k += 3) [w, e, s, n] = [Math.min(w, l.points[k]!), Math.max(e, l.points[k]!), Math.min(s, l.points[k + 1]!), Math.max(n, l.points[k + 1]!)];
    if (w > box[1] || e < box[0] || s > box[3] || n < box[2]) return false;
    const hits = (at: readonly number[][]): number => at.filter((p) => {
      const f = footOn(l.points, p);
      const above = Math.abs(f.z - p[2]!);
      return f.beside && Math.abs(f.right - l.axisOffset) < l.width / 2 && above > LEVELS[0] && above < LEVELS[1];
    }).length;
    if (hits(places) < BESIDE) return false;
    inner ??= placesAt(0, Math.max(0, from - CROSSING), Math.min(road.length, to + CROSSING));
    return !hits(inner);
  });
}

/** The stretches of a carriageway with a slip lane, those behind a gore that have none, and the gores of the ramps. */
function plan(lines: readonly RoadLine[], road: Carriageway, ramps: readonly Ramp[], base: readonly Stretch[]): { slips: Stretch[]; through: Stretch[]; gores: { ramp: Ramp; gore: Gore }[]; none: number } {
  const out: ReturnType<typeof plan> = { slips: [], through: [], gores: [], none: 0 };
  const own = new Set(ramps.map((r) => r.line));
  const lanesAt = (s: number): number => (base.find((x) => s < x.to) ?? base[base.length - 1]!).lanes;
  /** How far the survey has paved ground to the right of the line, m. */
  const pavedAt = (s: number): number | undefined => {
    const own = road.lines.find((x) => s >= x.from && s < x.from + x.length);
    const reach = own && lines[own.line]!.paved;
    return reach?.[Math.min(reach.length - 1, Math.floor(((s - own!.from) / own!.length) * reach.length))] ?? undefined;
  };
  const tunnels = road.lines.filter(({ line }) => lines[line]!.tunnel).map(({ from, length }) => [from, from + length] as const);
  for (const ramp of ramps) {
    /** Along the carriageway from the ramp towards the slip lane. */
    const way = ramp.slip === 'exit' ? -1 : 1;
    const inside = (s: number): boolean => s >= 0 && s <= road.length;
    // the lanes that go through: those past the ramp, where the lane has ended, and no more than there are before it
    const past = ramp.at - way * 30;
    const after = lanesAt(inside(past) ? past : ramp.at);
    let edge: number | undefined;
    for (let s = ramp.at; inside(s) && Math.abs(s - ramp.at) <= GORE.most + LOOK; s += way * STEP) if (lanesAt(s) > after) { edge = s; break; }
    let of = 1;
    const goreFor = (n: number): number => {
      const rise = ramp.right - laneRight(n + of / 2);
      const long = Math.max(GORE.least, Math.min(GORE.most, rise * GORE_RATE[lines[ramp.line]!.kind === 'Raststaette' ? 'rest' : 'ramp']));
      // (the curve of road-connectors.ts: steeper it would first come back)
      return ramp.slope > 0.05 ? Math.min(long, (3 * rise) / ramp.slope) : long;
    };
    let through = after;
    if (edge === undefined || Math.abs(edge - ramp.at) > goreFor(after) + LOOK) {
      edge = undefined;
      through = Math.min(after, lanesAt(Math.max(0, Math.min(road.length, ramp.at + way * goreFor(after)))));
    }
    if (edge !== undefined) {
      // (as many as the road has more beside the gore: a ramp that is one lane in the data often has two at its end)
      const mapped = lanesAt(Math.max(0, Math.min(road.length, edge + way * SLIP_CHANGE))) - through;
      of = Math.max(1, Math.min(mapped, MOST_SLIPS));
    }
    const length = goreFor(through);
    const tip = ramp.at + way * length;
    let far = tip + way * STANDARD;
    if (edge !== undefined) {
      // to the other end of the lane
      far = edge;
      while (inside(far) && lanesAt(far) >= through + of && (far - tip) * way <= LONG + STEP) far += way * STEP;
      if ((far - tip) * way < LEAST) far = tip + way * LEAST;
    } else {
      // where the survey has no paved ground for one more lane, it is over (its last metres are narrower: there it opens)
      const lane = laneRight(through) + SLIP_PAVED;
      for (let s = tip; inside(s) && (s - tip) * way < STANDARD; s += way * STEP) {
        const wide = pavedAt(s);
        if (wide === undefined || wide >= lane) continue;
        far = tip + way * Math.min(STANDARD, Math.max(LEAST, (s - tip) * way + SLIP_CHANGE / 2));
        break;
      }
    }
    far = Math.max(0, Math.min(road.length, far));
    for (const [a, b] of tunnels) {
      const near = way < 0 ? b : a;
      if ((near - ramp.at) * way > 0 && (far - near) * way > 0) far = near;
    }
    const span = (a: number, b: number): { from: number; to: number } => ({ from: Math.min(a, b), to: Math.max(a, b) });
    const blocked = (): boolean => isBlocked(lines, road, own, span(tip, far).from, span(tip, far).to, laneRight(through + of) + BESIDE_SLIP, edge === undefined);
    // (a short one where the usual one would lie on another road)
    if (edge === undefined) while ((far - tip) * way - 2 * STEP >= NO_ROOM && blocked()) far -= way * 2 * STEP;
    const room = (far - tip) * way;
    const isLong = room > LONG;
    if (length < NO_GORE || room < NO_ROOM || blocked()) {
      out.none++;
      continue;
    }
    const change = ramp.slip === 'exit' ? 1 : -1;
    // (a longer one stays a lane of the motorway up to its last metres, as it is mapped)
    out.slips.push({ ...span(tip, isLong ? tip + way * MARKED : far), lanes: through + of, slip: ramp.slip, of, change });
    out.through.push({ ...span(tip, ramp.at), lanes: through });
    out.gores.push({ ramp, gore: { length, across: laneRight(through + of / 2), lanes: of } });
  }
  return out;
}

/** The width of a line of a carriageway when it has so many lanes. */
function widthWith(l: RoadLine, { lanes, slip, of = 1, shoulder }: Stretch): number {
  const painted = MOTORWAY_PAINT.edge + MOTORWAY_PAINT.lane * lanes;
  const width = slip ? Math.max(usualWidth(l, lanes - of), painted + BESIDE_SLIP) : shoulder === undefined ? usualWidth(l, lanes) : painted + shoulder;
  return Math.round(width * 100) / 100;
}

/**
 * The stretches of a carriageway with the hard shoulders that the survey has
 * beside the lanes. Not where the road is `taken`, by a slip lane or beside a
 * gore, nor where there is no room for one; and never wider than that of the
 * class, from which the viewer lets a slip lane open. Each line of the
 * carriageway for itself, so that two blocks which share it agree; one that the
 * survey does not know (a bridge) is like the road around it.
 */
function withShoulders(lines: readonly RoadLine[], road: Carriageway, base: readonly Stretch[], taken: readonly Stretch[]): Stretch[] {
  const reach = road.lines.flatMap(({ line, from, length }) => {
    const l = lines[line]!;
    return l.tunnel ? [] : (l.paved ?? []).map((r, i, all) => [from + ((i + 0.5) * length) / all.length, r] as const);
  });
  if (!reach.length) return [...base];
  return base.flatMap((x) => {
    if (x.shoulder !== undefined) return [x];
    // the parts of it that are free
    let free = [x];
    for (const t of taken) free = free.flatMap((f) => (t.to <= f.from || t.from >= f.to ? [f] : [...(t.from > f.from ? [{ ...f, to: t.from }] : []), ...(t.to < f.to ? [{ ...f, from: t.to }] : [])]));
    const line = lines[(road.lines.find((o) => x.from < o.from + o.length) ?? road.lines[0]!).line]!;
    const painted = MOTORWAY_PAINT.edge + MOTORWAY_PAINT.lane * x.lanes;
    const places = reach.map(([s, r]) => [s, r === null ? null : r + LINE_INSIDE - painted] as const);
    const most = Math.max(BESIDE_SLIP, usualWidth(line, x.lanes) - painted);
    const pieces = road.lines.filter(({ line: i }) => !lines[i]!.tunnel).flatMap((o) => free.map((f) => [Math.max(f.from, o.from), Math.min(f.to, o.from + o.length)] as const)).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    const own = pieces.flatMap(([a, b]) => (shouldersOf(a, b, places, BESIDE_SLIP, most) ?? []).map((s): Stretch => ({ from: s.from, to: s.to, lanes: x.lanes, shoulder: s.width })));
    // (what is between them keeps the shoulder of the class)
    const out: Stretch[] = [];
    let at = x.from;
    for (const s of own) {
      if (s.from > at) out.push({ ...x, from: at, to: s.from });
      out.push(s);
      at = s.to;
    }
    return at < x.to ? [...out, { ...x, from: at }] : out;
  });
}

/** The lines of a carriageway, cut where its lanes change. */
function cutLines(lines: readonly RoadLine[], road: Carriageway, base: readonly Stretch[], slips: readonly Stretch[], through: readonly Stretch[]): Map<number, RoadLine[]> {
  const nodes = [0, ...road.lines.map((x) => x.from + x.length)];
  const snap = (s: number): number => nodes.find((n) => Math.abs(n - s) < SNAP) ?? s;
  const places = [...new Set([...base, ...slips, ...through].flatMap((x) => [snap(x.from), snap(x.to)]))].sort((a, b) => a - b);
  const covers = (x: Stretch, s: number): boolean => snap(x.from) <= s && s < snap(x.to);
  const at = (s: number): Stretch => {
    const own = slips.filter((x) => covers(x, s));
    // two that overlap: a lane from an entry to the next exit
    if (own.length) return { ...(own.find((x) => x.slip === 'exit') ?? own[0]!), lanes: Math.max(...own.map((x) => x.lanes)) };
    const under = through.filter((x) => covers(x, s));
    const known = base.find((x) => covers(x, s)) ?? base[base.length - 1]!;
    return under.length ? { from: known.from, to: known.to, lanes: Math.min(...under.map((x) => x.lanes)) } : known;
  };
  /** On which side of a place the width changes: as the slip lane that begins or ends there has it, else where the road is the wider one. */
  const changeAt = (s: number, by = 0): 1 | -1 | undefined => slips.find((x) => snap(x.from) === s || snap(x.to) === s)?.change ?? (Math.abs(by) < 0.05 ? undefined : by > 0 ? 1 : -1);
  const out = new Map<number, RoadLine[]>();
  /** The width of the piece before; none behind a tunnel, whose own ends are not moved. */
  let before: number | undefined;
  for (const { line, from, length } of road.lines) {
    const l = lines[line]!;
    if (l.tunnel) {
      before = undefined;
      const change = changeAt(from);
      if (change) out.set(line, [{ ...l, change }]);
      continue;
    }
    const cuts = [from, ...places.filter((s) => s > from && s < from + length), from + length];
    const pieces: RoadLine[] = [];
    let start = from;
    for (let i = 1; i < cuts.length; i++) {
      const own = at(start);
      const next = i + 1 < cuts.length ? at(cuts[i]!) : undefined;
      if (next && next.lanes === own.lanes && next.slip === own.slip && next.of === own.of && next.shoulder === own.shoulder) continue;
      const width = widthWith(l, own);
      const change = changeAt(start, before === undefined ? 0 : width - before);
      before = width;
      const { laneRuns: _, paved: _paved, ...rest } = l;
      pieces.push({
        ...rest,
        ...(Math.abs(width - l.width) < 0.05 ? {} : { width, classWidth: classWidthOf(l), widthSource: 'lanes' as const, axisOffset: width / 2 - LINE_INSIDE }),
        ...(own.lanes === lanesOf(l) ? {} : { lanes: [own.lanes, 0] as const }),
        ...(own.slip ? { slip: { at: own.slip, lanes: own.of ?? 1 } } : {}),
        ...(change ? { change } : {}),
        points: start === from && i === cuts.length - 1 ? l.points : partOf(l.points, start - from, cuts[i]! - from),
      });
      start = cuts[i]!;
    }
    out.set(line, pieces);
  }
  return out;
}

/**
 * The lines with the slip lanes of the motorways: the carriageways cut where
 * their lanes change, and the ramps with their gores. Only where OpenStreetMap
 * counts lanes at all, so a build without it stays as it is. `none`: the
 * exits and entries that have no room for one.
 */
export function laySlipLanes(lines: readonly RoadLine[]): { lines: RoadLine[]; slips: number; none: number } {
  const out = { lines: [...lines], slips: 0, none: 0 };
  if (!lines.some((l) => l.lanes && l.markings === 'motorway')) return out;
  const roads = carriagewaysOf(lines);
  const ramps = rampsOf(lines, roads);
  const changed = new Map<number, RoadLine[]>();
  roads.forEach((road, i) => {
    const base = lanesAlong(lines, road, new Set(ramps[i]!.map((r) => r.line)));
    const { slips, through, gores, none } = plan(lines, road, ramps[i]!, base);
    out.none += none;
    out.slips += gores.length;
    for (const [line, pieces] of cutLines(lines, road, withShoulders(lines, road, base, [...slips, ...through]), slips, through)) changed.set(line, pieces);
    for (const { ramp, gore } of gores) {
      const own = changed.get(ramp.line)?.[0] ?? lines[ramp.line]!;
      changed.set(ramp.line, [{ ...own, gore: ramp.slip === 'exit' ? [gore, own.gore?.[1]] : [own.gore?.[0], gore] }]);
    }
  });
  out.lines = lines.flatMap((l, i) => changed.get(i) ?? [l]);
  return out;
}
