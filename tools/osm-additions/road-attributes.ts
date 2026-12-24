/**
 * What OpenStreetMap knows about the roads of swissTLM3D: lanes, width and
 * direction, one value per line (tools/osm-import/README.md, "Matching").
 *
 * Each station of a line looks for its road (`stationOf`), and the line takes
 * the value that most of them have, when enough of them found their road. A
 * wrong road is worse than none, so a station with two roads that could be
 * its own says nothing. Pieces of a road that found nothing, or a short piece
 * with another value, take that of the road on both sides of them.
 */
import { distance, placeOn, type P } from '../lib/polyline.ts';
import { carriagewayShifts } from '../map/road-shift.ts';
import type { Tags } from '../osm-import/pbf.ts';
import type { LaneRuns, RoadAttributes } from './format.ts';
import { drawnPoints, forCars, MATCH_REACH, osmRoads, RoadMatcher, SegmentIndex, STATION_STEP, tlmLines, type Group, type OsmRoad, type TlmLine } from './match.ts';
import type { LocalMap } from '../osm-import/features.ts';
import { fitRoom } from './road-room.ts';

/** Roads this near to a place are looked at when it is not clear which one it is, m. */
const LOOK_REACH = 12;
/** Two roads whose distances differ by less than this could both be the one, m. */
const CLEAR = 1.5;
/** A road belongs to another line that lies at least this much nearer to it, m. */
const NEARER = 1;
/** A line takes a value when this share of its stations found their road. */
const SHARE = 0.6;
/** The same for a carriageway of a motorway. */
const MOTORWAY_SHARE = 0.4;
/** A carriageway's lanes begin this far to the right of its line, and each is this wide, m (measured: the middle of the OpenStreetMap road lies 3.9 m beside the line with two lanes, 5.2 m with three, 7.1 m with four). */
const FIRST_LANE = 0.1;
const LANE = 3.75;
/** A piece without a value, up to this long, takes that of the road before and after it, m. */
const GAP = 500;
/** So does a piece with another value, up to this long: too short to change the width and back. */
const ODD = 100;
/** On a carriageway of a motorway only a shorter stretch with other lanes is left out, m: its road gets wider over 60 m. */
const SHORT_RUN = 40;
/** How far beyond the lines that are wanted the others are read, m. */
export const ATTRIBUTES_REACH = GAP + 100;
/** Lines that turn less than this at their node are one road (cosine of 30°). */
const STRAIGHT = 0.866;

const MOTORWAYS = new Set(['Autobahn', 'Autostrasse']);
const RAMPS: ReadonlySet<Group> = new Set(['ramp', 'link']);

/** Why a place has no attributes: no road there, two that could be it, or two directions that are one line in only one of the sources. */
export type Unclear = 'none' | 'unclear' | 'split';

/** A whole number of lanes, 1 to 8. */
export function laneCount(v: string | undefined): number | undefined {
  const n = v && /^\d$/.test(v.trim()) ? Number(v) : 0;
  return n >= 1 && n <= 8 ? n : undefined;
}

/** A width in metres, `7`, `6.5` or `6.5 m`. */
export function metres(v: string | undefined): number | undefined {
  const m = v && /^(\d{1,2}(?:[.,]\d+)?) ?m?$/.exec(v.trim());
  const w = m ? Number(m[1]!.replace(',', '.')) : 0;
  return w >= 1 && w <= 40 ? Math.round(w * 10) / 10 : undefined;
}

/** What a line takes from the tags of a road. */
export type RoadValues = Omit<RoadAttributes, 'uuid' | 'share' | 'way' | 'room' | 'runs'>;

/** The values of a road's tags as a line sees them that runs with it, or against it (`reversed`). */
export function valuesOf(t: Tags, oneWay: -1 | 0 | 1, reversed: boolean): RoadValues {
  const lanes = laneCount(t.lanes) ?? null;
  const way = (reversed ? -oneWay : oneWay) as -1 | 0 | 1;
  let [forward, backward] = [laneCount(t['lanes:forward']), laneCount(t['lanes:backward'])];
  if (lanes && !oneWay) {
    if (forward && !backward) backward = lanes - forward;
    if (backward && !forward) forward = lanes - backward;
    // only the two that add up say which side a third lane is on
    if (!forward || !backward || forward + backward !== lanes || forward < 1 || backward < 1) forward = backward = undefined;
  } else forward = backward = undefined;
  return {
    lanes,
    forward: (reversed ? backward : forward) ?? null,
    width: metres(t['width:carriageway']) ?? metres(t.width) ?? null,
    oneWay: way === 0 ? 0 : way,
    painted: t.lane_markings !== 'no',
  };
}

interface Candidate {
  road: OsmRoad;
  /** How far it lies from where this road would be drawn, m. */
  off: number;
  /** To the right of the line, m. */
  right: number;
  at: P;
  reversed: boolean;
}

/** What a place of a line has from OpenStreetMap. */
export interface Station {
  /** The road, or the two carriageways that are one line in swissTLM3D. */
  roads: readonly OsmRoad[];
  values: RoadValues;
  /** Whether no other road could be the one. */
  clear: boolean;
}

/** One line of swissTLM3D between two carriageways of OpenStreetMap: the lanes of both, where both are counted. */
function valuesOfPair(along: OsmRoad, against: OsmRoad): RoadValues | undefined {
  const [f, b] = [laneCount(along.tags.lanes), laneCount(against.tags.lanes)];
  return f && b ? { lanes: f + b, forward: f, width: null, oneWay: 0, painted: along.tags.lane_markings !== 'no' && against.tags.lane_markings !== 'no' } : undefined;
}

/** One carriageway of swissTLM3D where OpenStreetMap has one road for both: the lanes of its direction, where they are known. */
function valuesOfHalf(road: OsmRoad, reversed: boolean): RoadValues | undefined {
  const v = valuesOf(road.tags, 0, reversed);
  const lanes = v.forward ?? (v.lanes && v.lanes % 2 === 0 ? v.lanes / 2 : null);
  return lanes ? { ...v, lanes, forward: null, width: null, oneWay: 1 } : undefined;
}

/** The drawn roads of swissTLM3D for cars, by the ground they cover. */
export type LineIndex = SegmentIndex<{ line: TlmLine; pts: readonly P[] }>;
export const lineIndex = (lines: readonly TlmLine[]): LineIndex => new SegmentIndex(lines.filter((l) => !l.connector && !l.accepts.has('path')).map((line) => ({ line, pts: drawnPoints(line) })));

/** Whether a road of OpenStreetMap beside a line is that of another line, which runs along it and nearer. */
function isOfAnother(lines: LineIndex, line: TlmLine, c: Candidate, dir: P): boolean {
  for (const { item, i, d } of lines.near(c.at, Math.abs(c.right) - NEARER)) {
    if (item.line === line || item.line.uuid === line.uuid) continue;
    const [a, b] = [item.pts[i]!, item.pts[i + 1]!];
    if (d < Math.abs(c.right) - NEARER && Math.abs(dir[0] * (b[0] - a[0]) + dir[1] * (b[1] - a[1])) >= STRAIGHT * distance(a, b)) return true;
  }
  return false;
}

/** The road of OpenStreetMap at a place of a line. `offset`: how far to its right the carriageway is drawn there, m. */
export function stationOf(matcher: RoadMatcher, line: TlmLine, s: number, offset: number, lines: LineIndex): Station | Unclear {
  const { at: place, dir } = placeOn(line.pts, s, offset);
  const { at: own } = placeOn(line.pts, s);
  const near = new Map<OsmRoad, Candidate>();
  for (const { road, at, d, reversed } of matcher.along(line, place, dir, LOOK_REACH)) {
    if (!forCars(road)) continue;
    // the middle of the lanes, not that of the carriageway with its shoulder
    const lanes = line.offset && road.oneWay ? laneCount(road.tags.lanes) : undefined;
    const right = (at[0] - own[0]) * dir[1] - (at[1] - own[1]) * dir[0];
    const off = lanes ? Math.abs(right - (offset / line.offset) * (FIRST_LANE + (LANE * lanes) / 2)) : d;
    const known = near.get(road);
    if (!known || off < known.off) near.set(road, { road, off, right, at, reversed });
  }
  const all = [...near.values()].sort((a, b) => a.off - b.off || a.road.way - b.road.way);
  const isRamp = (c: Candidate): boolean => RAMPS.has(c.road.group);
  const ofKind = all.filter((c) => line.accepts.has(c.road.group));
  // a class that the other source can call differently (a ramp from motorway to motorway) counts only where no road of the line's own kind is near
  const other: ReadonlySet<Group> = new Set(MOTORWAYS.has(line.kind) ? ['ramp'] : line.accepts.has('ramp') ? ['trunk'] : []);
  const list = ofKind.length ? ofKind : all.filter((c) => other.has(c.road.group));
  const [best, ...rest] = list;
  if (!best) return 'none';
  const withLine = (c: Candidate): boolean => (c.road.oneWay === -1) === c.reversed;
  if (!line.divided && list.every((c) => c.road.oneWay)) {
    // the line lies between the two directions, each on its right side
    const [along, against] = [list.find((c) => withLine(c) && c.right > 0), list.find((c) => !withLine(c) && c.right < 0)];
    const values = along && against && !isOfAnother(lines, line, along, dir) && !isOfAnother(lines, line, against, dir) && valuesOfPair(along.road, against.road);
    if (values) return { roads: [along.road, against.road], values, clear: list.length === 2 };
  }
  if (best.off > MATCH_REACH) return 'none';
  // beside a ramp a street is another road
  if (line.accepts.has('ramp') && !line.access && !isRamp(best) && ofKind.some(isRamp)) return 'unclear';
  const values = (c: Candidate): string => JSON.stringify(valuesOf(c.road.tags, c.road.oneWay, c.reversed));
  const against = (c: Candidate): boolean => !!c.road.oneWay && !!best.road.oneWay && withLine(c) !== withLine(best);
  // the two directions of a street: two roads in one source, one line in the other
  if (line.divided && !best.road.oneWay) {
    const half = valuesOfHalf(best.road, best.reversed);
    return half ? { roads: [best.road], values: half, clear: !rest.some((c) => c.off - best.off < CLEAR) } : 'split';
  }
  if (!line.divided && rest.some(against)) return 'split';
  return { roads: [best.road], values: valuesOf(best.road.tags, best.road.oneWay, best.reversed), clear: !rest.some((c) => c.off - best.off < CLEAR && values(c) !== values(best)) };
}

/** What the matching found for a line. */
export interface LineMatch {
  line: TlmLine;
  stations: number;
  /** Those that found a road, also where its values do not fit. */
  found: number;
  /** The value of the line, and where it is from. */
  value?: RoadAttributes;
  beside?: true;
}

function mostCommon<T>(list: readonly T[], keyOf: (v: T) => string): { value: T; count: number } | undefined {
  const counts = new Map<string, { value: T; count: number }>();
  for (const v of list) {
    const k = keyOf(v);
    const c = counts.get(k);
    if (c) c.count++;
    else counts.set(k, { value: v, count: 1 });
  }
  // (the same choice in any order of the list)
  return [...counts].sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1))[0]?.[1];
}

/** The lanes along a line where they change (the slip lanes of its exits and entries, above all), from those of its stations; a station that does not know its own has those of the one before it. */
export function laneRuns(lanes: readonly (number | null)[], length: number): LaneRuns | undefined {
  const step = length / lanes.length;
  const runs: { lanes: number; count: number }[] = [];
  let ahead = 0;
  for (const n of lanes) {
    const last = runs[runs.length - 1];
    if (n === null && !last) ahead++;
    else if (n === null || last?.lanes === n) last!.count++;
    else runs.push({ lanes: n, count: 1 + (last ? 0 : ahead) });
  }
  // the shortest first: it goes to the longer of its neighbours
  for (;;) {
    const short = runs.length > 1 && runs.reduce((a, b) => (b.count < a.count ? b : a));
    if (!short || short.count * step >= SHORT_RUN) break;
    const i = runs.indexOf(short);
    const [before, after] = [runs[i - 1], runs[i + 1]];
    const to = !after || (before && before.count >= after.count) ? before! : after;
    to.count += short.count;
    runs.splice(i, 1);
    if (before && after && before.lanes === after.lanes) {
      before.count += after.count;
      runs.splice(runs.indexOf(after), 1);
    }
  }
  if (runs.length < 2) return undefined;
  let at = 0;
  return runs.map((r) => {
    const from = Math.round(at * step);
    at += r.count;
    return [from, r.lanes] as const;
  });
}

function matchLine(matcher: RoadMatcher, index: LineIndex, line: TlmLine, offsetAt: (s: number) => number): LineMatch & { roads: OsmRoad[] } {
  const stations = Math.max(1, Math.round(line.length / STATION_STEP));
  const all = Array.from({ length: stations }, (_, i) => stationOf(matcher, line, ((i + 0.5) * line.length) / stations, offsetAt(((i + 0.5) * line.length) / stations), index));
  const found = all.filter((x) => x !== 'none');
  const clear = found.flatMap((x) => (typeof x === 'string' || !x.clear ? [] : [x]));
  const out = { line, stations, found: found.length, roads: found.flatMap((x) => (typeof x === 'string' ? [] : x.roads)) };
  // (nothing else is like the carriageway of a motorway: what part of it found its road says it for the rest)
  if (clear.length < (line.kind === 'Autobahn' && line.divided ? MOTORWAY_SHARE : SHARE) * stations) return out;
  const values = clear.map((x) => ({ way: x.roads[0]!.way, ...x.values }));
  // the lanes with their directions belong together
  const lanes = mostCommon(values, (v) => `${v.lanes},${v.forward},${v.oneWay},${v.painted}`)!;
  const width = mostCommon(values, (v) => `${v.width}`)!;
  const value: RoadAttributes = { uuid: line.uuid, room: null, ...lanes.value, width: width.count >= SHARE * stations ? width.value.width : null, share: Math.round((lanes.count / stations) * 100) / 100 };
  const runs = line.kind === 'Autobahn' && line.divided && value.lanes ? laneRuns(all.map((x) => (typeof x === 'string' || !x.clear ? null : x.values.lanes)), line.length) : undefined;
  if (runs) value.runs = runs;
  return value.lanes || value.width || value.oneWay ? { ...out, value } : out;
}

/** A line of a road, and whether it runs the way that the road is walked. */
interface Along {
  line: number;
  forward: boolean;
}

/** The lines in the order of each road: through every node the two that go on in each other most straightly, of one class and kind. */
function roadsOfLines(lines: readonly TlmLine[]): Along[][] {
  const key = (p: P): string => `${Math.round(p[0] * 50)},${Math.round(p[1] * 50)}`;
  const ends = new Map<string, { line: number; end: 0 | 1; out: P }[]>();
  lines.forEach((l, line) => {
    for (const end of [0, 1] as const) {
      const [s, t] = end ? [l.length, Math.max(0, l.length - 5)] : [0, Math.min(5, l.length)];
      const [a, b] = [placeOn(l.pts, s).at, placeOn(l.pts, t).at];
      const d = distance(a, b) || 1;
      const k = key(a);
      ends.set(k, [...(ends.get(k) ?? []), { line, end, out: [(b[0] - a[0]) / d, (b[1] - a[1]) / d] }]);
    }
  });
  const next = new Map<string, { line: number; end: 0 | 1 }>();
  for (const list of ends.values()) {
    const pairs = list
      .flatMap((a, i) => list.slice(i + 1).map((b) => ({ a, b, turn: -(a.out[0] * b.out[0] + a.out[1] * b.out[1]) })))
      .filter(({ a, b, turn }) => a.line !== b.line && turn > STRAIGHT && lines[a.line]!.kind === lines[b.line]!.kind && lines[a.line]!.divided === lines[b.line]!.divided && (!lines[a.line]!.divided || a.end !== b.end))
      .sort((x, y) => y.turn - x.turn);
    const used = new Set<object>();
    for (const { a, b } of pairs) {
      if (used.has(a) || used.has(b)) continue;
      used.add(a).add(b);
      next.set(`${a.line} ${a.end}`, b);
      next.set(`${b.line} ${b.end}`, a);
    }
  }
  const seen = new Set<number>();
  const out: Along[][] = [];
  const walk = (first: number, from: 0 | 1): void => {
    const road: Along[] = [];
    for (let at: { line: number; end: 0 | 1 } | undefined = { line: first, end: from }; at && !seen.has(at.line); at = next.get(`${at.line} ${at.end ? 0 : 1}`)) {
      seen.add(at.line);
      road.push({ line: at.line, forward: at.end === 0 });
    }
    out.push(road);
  };
  lines.forEach((_, i) => {
    if (seen.has(i)) return;
    if (!next.has(`${i} 0`)) walk(i, 0);
    else if (!next.has(`${i} 1`)) walk(i, 1);
  });
  // rings
  lines.forEach((_, i) => { if (!seen.has(i)) walk(i, 0); });
  return out;
}

/** The values as they are seen from the other end of the line. */
const turned = (v: RoadAttributes): RoadAttributes => ({ ...v, oneWay: v.oneWay ? ((-v.oneWay) as -1 | 1) : 0, forward: v.forward && v.lanes ? v.lanes - v.forward : null });

/**
 * Fills the gaps of each road, and takes out what changes for a few metres only.
 *
 * Two blocks see different parts of a road, from either end: so each piece is
 * decided from the values that were found, never from one filled before, and
 * only from what is next to it.
 */
function smooth(found: readonly LineMatch[]): void {
  // (the same order in every block, for what starts anywhere: a road that is a ring, or a fork with two equal ways on)
  const keyOf = ({ line }: LineMatch): string => `${line.uuid} ${line.pts[0]!.join(' ')}`;
  const matches = [...found].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
  const lanesOf = (v: RoadAttributes | undefined): string => (v?.lanes ? `${v.lanes}${v.oneWay ? '>' : ''}` : '');
  const filled: [LineMatch, RoadAttributes][] = [];
  for (const road of roadsOfLines(matches.map((m) => m.line))) {
    interface Piece { m: LineMatch; forward: boolean; /** Its value along the road. */ value: RoadAttributes | undefined }
    const runs: { value: string; length: number; of: Piece[] }[] = [];
    for (const { line, forward } of road) {
      const m = matches[line]!;
      const value = m.value && (forward ? m.value : turned(m.value));
      const last = runs[runs.length - 1];
      if (last?.value === lanesOf(value)) (last.length += m.line.length), last.of.push({ m, forward, value });
      else runs.push({ value: lanesOf(value), length: m.line.length, of: [{ m, forward, value }] });
    }
    runs.forEach((r, k) => {
      const [a, b] = [runs[k - 1], runs[k + 1]];
      if (!a?.value || a.value !== b?.value || r.length > (!r.value ? GAP : r.of.every(({ m }) => m.line.kind === 'Autobahn' && m.line.divided) ? SHORT_RUN : ODD)) return;
      // where short pieces take turns, none of them is the odd one
      if (r.value && Math.min(a.length, b.length) <= r.length) return;
      const [before, after] = [a.of[a.of.length - 1]!.value!, b.of[0]!.value!];
      if (before.oneWay !== after.oneWay) return;
      const from = before.way < after.way || (before.way === after.way && before.uuid < after.uuid) ? before : after;
      const forward = before.forward === after.forward ? before.forward : null;
      for (const { m, forward: along } of r.of) {
        const { runs: _, ...value } = { ...from, forward };
        filled.push([m, { ...(along ? value : turned(value)), uuid: m.line.uuid, width: m.value?.width ?? null, room: null, share: 0 }]);
      }
    });
  }
  for (const [m, value] of filled) {
    m.value = value;
    m.beside = true;
  }
}

/**
 * One value for all pieces of a line: a package joined at the border has a line that leaves the country and comes back
 * in several pieces with the same `uuid`, and the build reads one row for it. The piece with the most stations counts.
 */
function joinPieces(matches: readonly LineMatch[]): void {
  const pieces = new Map<string, LineMatch[]>();
  for (const m of matches) (pieces.get(m.line.uuid) ?? pieces.set(m.line.uuid, []).get(m.line.uuid)!).push(m);
  for (const list of pieces.values()) {
    if (list.length < 2) continue;
    const [best] = list.filter((m) => m.value).sort((a, b) => b.stations * b.value!.share - a.stations * a.value!.share || b.stations - a.stations || a.value!.way - b.value!.way);
    // (their arc lengths begin anew in each piece)
    if (best) {
      const { runs: _, ...value } = best.value!;
      for (const m of list) m.value = value;
    }
  }
}

export interface Matched {
  lines: LineMatch[];
  /** The roads for cars of OpenStreetMap, and how much of each a line found, m. */
  roads: { road: OsmRoad; length: number; found: number }[];
}

/** The attributes of the roads for cars among rows of swissTLM3D. Roundabouts have none: their ring is one road with one width. */
export function matchRoads(map: LocalMap, rows: readonly Record<string, unknown>[], roads: readonly OsmRoad[] = osmRoads(map)): Matched {
  const matcher = new RoadMatcher(roads);
  const rings = new Set(rows.flatMap((r) => (r.kreisel === 'Wahr' ? [r.uuid] : [])));
  const all = tlmLines(rows);
  const index = lineIndex(all);
  const shifts = carriagewayShifts(all.map((l) => ({ points: l.pts.flatMap(([e, n]) => [e, n, 0]), axisOffset: l.offset, connector: l.connector })));
  const found = new Map<OsmRoad, number>();
  const lines = all.flatMap((line, i) => {
    if (line.way !== undefined || line.connector || rings.has(line.uuid) || line.accepts.has('path')) return [];
    const { roads: used, ...m } = matchLine(matcher, index, line, shifts[i]?.at ?? (() => line.offset));
    for (const r of used) found.set(r, (found.get(r) ?? 0) + line.length / m.stations);
    return [m];
  });
  smooth(lines);
  joinPieces(lines);
  fitRoom(all, new Map(lines.flatMap((m) => (m.value ? [[m.line.uuid, m.value]] : []))));
  return {
    lines,
    roads: roads.filter(forCars).map((road) => {
      const length = road.pts.reduce((s, p, i) => (i ? s + distance(p, road.pts[i - 1]!) : 0), 0);
      return { road, length, found: Math.min(length, found.get(road) ?? 0) };
    }),
  };
}
