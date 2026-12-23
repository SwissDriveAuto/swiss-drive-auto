/**
 * Compares the roads of swissTLM3D and OpenStreetMap over an area, for the
 * report `tools/osm-additions/report.ts`: how much of each class has no road
 * in the other source or lies beside it, and how many lanes the build paints
 * against how many OpenStreetMap counts, with the reason where they differ.
 */
import { distance, placeOn, type P } from '../lib/polyline.ts';
import { carriagewayShifts } from '../map/road-shift.ts';
import { classifyRoad, type RoadAttributes as TlmAttributes } from '../map/roads.ts';
import type { RoadWidth } from '../survey/format.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { RoadAttributes } from './format.ts';
import { forCars, osmRoads, RoadMatcher, SegmentIndex, STATION_STEP, tlmLines, type OsmRoad, type TlmLine } from './match.ts';
import { laneCount, lineIndex, stationOf, type LineIndex } from './road-attributes.ts';

/** The furthest that a road is looked for in the other source, m, and how far it may turn away there (cosine of 35°). */
const REACH = 25;
const TURN = 0.819;
/** The distances that the report counts, m: up to each, and beyond the last. */
export const DISTANCES = [3, 5, 10, 20] as const;

/** The classes of motorways and main roads. */
export const MAIN_TLM: ReadonlySet<string> = new Set(['Autobahn', 'Autostrasse', 'Ausfahrt', 'Einfahrt', 'Zufahrt', '10m Strasse', '8m Strasse', '6m Strasse']);
export const MAIN_OSM: ReadonlySet<string> = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].flatMap((k) => [k, `${k}_link`]));

export interface ClassDistances {
  side: 'tlm' | 'osm';
  kind: string;
  length: number;
  /** Of `length`, by the distance to the nearest road along it in the other source (`DISTANCES`; the last: none, or further). */
  within: number[];
}

/** Why the painted lanes are not those of OpenStreetMap, or cannot be compared. */
export type LaneFault = 'no road' | 'two roads' | 'divided in one source' | 'sides not mapped' | 'too narrow' | 'other value of the line';

export interface LaneComparison {
  kind: string;
  /** Roads with a lane count in OpenStreetMap, m. */
  counted: number;
  right: number;
  faults: Partial<Record<LaneFault, number>>;
  /** Roads that OpenStreetMap has without a lane count, m. */
  untagged: number;
}

/** The nearest line that runs along `dir`, whatever its level and direction of travel. */
export function nearestAlong<T extends { pts: readonly P[] }>(index: SegmentIndex<T>, p: P, dir: P, reach = REACH, pass: (item: T) => boolean = () => true): { item: T; d: number; at: P } | undefined {
  let best: { item: T; d: number; at: P } | undefined;
  for (const { item, i, d, at } of index.near(p, reach)) {
    if ((best && d >= best.d) || !pass(item)) continue;
    const [a, b] = [item.pts[i]!, item.pts[i + 1]!];
    const l = distance(a, b);
    if (l && Math.abs(dir[0] * (b[0] - a[0]) + dir[1] * (b[1] - a[1])) / l >= TURN) best = { item, d, at };
  }
  return best;
}

const lengthOf = (pts: readonly P[]): number => pts.reduce((s, p, i) => (i ? s + distance(p, pts[i - 1]!) : 0), 0);

/** The places every `spacing` metres along a line, half a step from its ends, and how much of it each stands for. */
export function* stationsOf(pts: readonly P[], length = lengthOf(pts), offset = 0, spacing = STATION_STEP): Generator<{ s: number; at: P; dir: P; step: number }> {
  const count = Math.max(1, Math.round(length / spacing));
  for (let i = 0; i < count; i++) {
    const s = ((i + 0.5) * length) / count;
    yield { s, ...placeOn(pts, s, offset), step: length / count };
  }
}

/** The lanes that a road gets painted, both directions together; undefined where its markings do not say. */
export function paintedLanes(row: TlmAttributes, widths: ReadonlyMap<string, RoadWidth> | undefined, lanes: ReadonlyMap<string, RoadAttributes>): number | undefined {
  const c = classifyRoad(row, { tunnels: true, lanes, ...(widths ? { widths } : {}) });
  if (typeof c === 'string') return undefined;
  if (c.lanes) return c.lanes[0] + c.lanes[1];
  if (c.markings === 'motorway' || c.markings.startsWith('centre') || c.markings === 'lanes-edges') return 2;
  return c.markings === 'edges' ? 1 : undefined;
}

/** Compares the roads of an area. `inside`: which places count. */
export function compareRoads(map: LocalMap, rows: readonly Record<string, unknown>[], attributes: ReadonlyMap<string, RoadAttributes>, inside: (p: P) => boolean, widths?: ReadonlyMap<string, RoadWidth>): { classes: ClassDistances[]; lanes: LaneComparison[] } {
  const roads = osmRoads(map).filter(forCars);
  const lines = tlmLines(rows);
  const [tlm, osm] = [new SegmentIndex(lines.filter((l) => !l.accepts.has('path'))), new SegmentIndex(roads)];
  const classes = new Map<string, ClassDistances>();
  const count = (side: ClassDistances['side'], kind: string, d: number, step: number): void => {
    const c = classes.get(`${side} ${kind}`) ?? classes.set(`${side} ${kind}`, { side, kind, length: 0, within: [...DISTANCES, 0].map(() => 0) }).get(`${side} ${kind}`)!;
    c.length += step;
    const i = DISTANCES.findIndex((x) => d <= x);
    c.within[i < 0 ? DISTANCES.length : i]! += step;
  };
  for (const r of roads) if (MAIN_OSM.has(r.tags.highway!)) for (const { at, dir, step } of stationsOf(r.pts)) if (inside(at)) count('osm', r.tags.highway!, nearestAlong(tlm, at, dir)?.d ?? Infinity, step);
  const matcher = new RoadMatcher(roads);
  const index = lineIndex(lines);
  const shifts = carriagewayShifts(lines.map((l) => ({ points: l.pts.flatMap(([e, n]) => [e, n, 0]), axisOffset: l.offset, connector: l.connector })));
  const byId = new Map(rows.map((r) => [r.uuid, r]));
  const lanes = new Map<string, LaneComparison>();
  lines.forEach((line, i) => {
    const row = byId.get(line.uuid) as unknown as TlmAttributes;
    if (!MAIN_TLM.has(line.kind) || line.connector) return;
    const painted = paintedLanes(row, widths, attributes);
    const c = lanes.get(line.kind) ?? lanes.set(line.kind, { kind: line.kind, counted: 0, right: 0, faults: {}, untagged: 0 }).get(line.kind)!;
    for (const { s, at, dir, step } of stationsOf(line.pts, line.length, line.offset)) {
      if (!inside(at)) continue;
      const near = nearestAlong(osm, at, dir);
      count('tlm', line.kind, near?.d ?? Infinity, step);
      if (row.kreisel === 'Wahr') continue;
      const { real, fault } = realLanes(matcher, index, line, s, shifts[i]?.at(s) ?? line.offset, near?.item);
      if (real === undefined) {
        c.untagged += step;
        continue;
      }
      c.counted += step;
      const value = attributes.get(line.uuid);
      if (painted === real) c.right += step;
      else {
        const why: LaneFault = fault ?? (value?.lanes !== real ? 'other value of the line' : real % 2 && !value.oneWay && !value.forward && real > 1 ? 'sides not mapped' : 'too narrow');
        c.faults[why] = (c.faults[why] ?? 0) + step;
      }
    }
  });
  return { classes: [...classes.values()], lanes: [...lanes.values()] };
}

/** The lanes that OpenStreetMap counts at a place of a line, of both carriageways where the line is the middle of the two. */
function realLanes(matcher: RoadMatcher, index: LineIndex, line: TlmLine, s: number, offset: number, near: OsmRoad | undefined): { real?: number; fault?: LaneFault } {
  const m = stationOf(matcher, line, s, offset, index);
  if (typeof m !== 'string') return { ...real(m.values.lanes ?? undefined), ...(m.clear ? {} : { fault: 'two roads' as const }) };
  return { ...real(near && laneCount(near.tags.lanes)), fault: m === 'none' ? 'no road' : m === 'split' ? 'divided in one source' : 'two roads' };
}
const real = (n: number | undefined): { real?: number } => (n === undefined ? {} : { real: n });

