/**
 * Matches the lines of swissTLM3D with the roads of OpenStreetMap: at a place
 * on a line, which OpenStreetMap road is this one? (Design: tools/osm-import/README.md, "Matching".)
 * An object on a road needs it to find its line (cut.ts); the attributes of
 * the roads (lanes, width, one-way) need it for every station of a line.
 */
import { distance, footOn, placeOn, type P } from '../lib/polyline.ts';
import { classifyRoad, isMotorwayAccess, ROAD_COLUMNS, sourceOf, type RoadAttributes } from '../map/roads.ts';
import { parseGpkgLines } from '../map/geopackage.ts';
import type { LocalMap } from '../osm-import/features.ts';
import { isOneWay } from '../osm-import/roads.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { MATCH_ANGLE } from './format.ts';

/** How far apart the stations of a line are, how far an OpenStreetMap road may lie from one, m, and how far it may turn away, degrees (`MATCH_ANGLE`). Start values, from the design. */
export const STATION_STEP = 10;
export const MATCH_REACH = 5;

/** What a road is, so that a slip road never takes the motorway beside it, and a street never the footpath. */
export type Group = 'motorway' | 'trunk' | 'ramp' | 'link' | 'road' | 'track' | 'path';
/** Where it runs. A gallery or an underpass (`covered`) is a tunnel in one source and an open road in the other. */
type Level = 'open' | 'bridge' | 'tunnel' | 'covered';

/** A line of swissTLM3D (or of the tables that tools/osm-import writes in its form). */
export interface TlmLine {
  uuid: string;
  /** The class (`objektart`). */
  kind: string;
  pts: P[];
  /** The height at each point, m. */
  zs: number[];
  length: number;
  /** The drawn road lies this far to the right of the line, m (`axisOffset`). */
  offset: number;
  /** One carriageway of a divided street, or a ramp: the line is its left edge (`leftEdge`), however wide it is drawn. */
  leftEdge: boolean;
  /** The width of its class, m. */
  width: number;
  accepts: ReadonlySet<Group>;
  level: Level;
  /** One carriageway of a divided road: its traffic runs in the direction of the line. */
  divided: boolean;
  /** An access road of a motorway (roads.ts, `isMotorwayAccess`): OpenStreetMap has it as a link, or as the trunk road that it is. */
  access?: true;
  /** It only ties two lines together (roads.ts, `isConnector`). */
  connector: boolean;
  /** The OpenStreetMap way that tools/osm-import made the line of: nothing to look for. */
  way?: number;
}

/** A road of OpenStreetMap. */
export interface OsmRoad {
  way: number;
  tags: Tags;
  refs: readonly number[];
  pts: P[];
  group: Group;
  level: Level;
  /** The way the traffic runs along the points: 1 with them, −1 against them, 0 both. */
  oneWay: -1 | 0 | 1;
}

/** The OpenStreetMap road at a place of a line. */
export interface RoadMatch {
  road: OsmRoad;
  /** From the middle of the drawn road, m. */
  distance: number;
  /** The road runs against the line: its left and right, and its forward and backward, are swapped. */
  reversed: boolean;
}

const RAMPS = new Set(['Ausfahrt', 'Einfahrt', 'Verbindung', 'Zufahrt', 'Dienstzufahrt', 'Raststaette']);

function acceptedBy(kind: string, access: boolean): ReadonlySet<Group> {
  if (access) return new Set(['ramp', 'link', 'road', 'trunk']);
  if (kind === 'Autobahn' || kind === 'Autostrasse') return new Set(['motorway', 'trunk']);
  if (RAMPS.has(kind)) return new Set(['ramp', 'link', 'road']);
  if (/^[12]m Weg/.test(kind) || kind === 'Markierte Spur') return new Set(['path', 'track']);
  // (a street of 3 m can be a field track in OpenStreetMap; an importer's trunk road has a class by its lanes)
  return new Set(kind === '3m Strasse' ? ['road', 'link', 'track'] : ['road', 'link', 'track', 'trunk']);
}

/** The columns that `tlmLines` reads, for `featuresInRect` on `ROADS_TABLE`. */
export const MATCH_COLUMNS = [...ROAD_COLUMNS, 'uuid'] as const;

/** The drawn roads among rows of swissTLM3D, tunnels included. */
export function tlmLines(rows: readonly Record<string, unknown>[]): TlmLine[] {
  return rows.flatMap((row) => {
    const c = classifyRoad(row as unknown as RoadAttributes, { tunnels: true });
    if (typeof c === 'string' || !(row.geom instanceof Uint8Array) || typeof row.uuid !== 'string') return [];
    const access = isMotorwayAccess(row as unknown as RoadAttributes);
    const way = /^w(\d+)-\d+$/.exec(row.uuid)?.[1];
    return parseGpkgLines(row.geom).flatMap((flat): TlmLine[] => {
      const pts: P[] = [];
      const zs: number[] = [];
      for (let i = 0; i + 2 < flat.length; i += 3) {
        const p: P = [flat[i]!, flat[i + 1]!];
        if (pts.length && distance(p, pts[pts.length - 1]!) <= 1e-6) continue;
        pts.push(p);
        zs.push(flat[i + 2]!);
      }
      if (pts.length < 2) return [];
      return [{
        uuid: row.uuid as string,
        kind: c.kind,
        pts,
        zs,
        length: pts.reduce((s, p, i) => (i ? s + distance(p, pts[i - 1]!) : 0), 0),
        offset: c.axisOffset,
        leftEdge: !!c.leftEdge && !sourceOf(row.uuid).osm,
        width: c.width,
        accepts: acceptedBy(c.kind, access),
        level: c.tunnel ? 'tunnel' : c.covered ? 'covered' : c.carried ? 'bridge' : 'open',
        divided: (row as unknown as RoadAttributes).richtungsgetrennt === 'Wahr',
        connector: !!c.connector,
        ...(access ? { access } : {}),
        ...(way ? { way: Number(way) } : {}),
      }];
    });
  });
}

/** Where the road of a line is drawn, point by point: a carriageway beside its line, also that of a divided street and a ramp (tools/map/street-shift.ts). */
export function drawnPoints(l: TlmLine): readonly P[] {
  const offset = l.offset || (l.leftEdge ? l.width / 2 : 0);
  if (!offset) return l.pts;
  return l.pts.map((p, k) => {
    const [a, b] = [l.pts[Math.max(0, k - 1)]!, l.pts[Math.min(l.pts.length - 1, k + 1)]!];
    const d = distance(a, b) || 1;
    return [p[0] + ((b[1] - a[1]) / d) * offset, p[1] - ((b[0] - a[0]) / d) * offset];
  });
}

const GROUPS: Readonly<Record<string, Group>> = {
  motorway: 'motorway', trunk: 'trunk', motorway_link: 'ramp', trunk_link: 'ramp',
  primary: 'road', secondary: 'road', tertiary: 'road', residential: 'road', unclassified: 'road', living_street: 'road', road: 'road', service: 'road', pedestrian: 'road', busway: 'road',
  primary_link: 'link', secondary_link: 'link', tertiary_link: 'link',
  track: 'track', path: 'path', footway: 'path', cycleway: 'path', bridleway: 'path', steps: 'path',
};
/** Ways along or across a road that swissTLM3D takes as part of it. */
const ROADSIDE = new Set(['sidewalk', 'crossing', 'traffic_island']);
const isSet = (v: string | undefined): boolean => !!v && v !== 'no';

/** Whether the way is for cars: a crossing on it crosses a street. */
export const forCars = (r: Pick<OsmRoad, 'group'>): boolean => r.group !== 'path';

/** The roads and paths of an extract. */
export function osmRoads(map: LocalMap): OsmRoad[] {
  const out: OsmRoad[] = [];
  for (const w of map.osm.ways.values()) {
    const t = w.tags;
    const group = t.highway ? GROUPS[t.highway] : undefined;
    if (!group || t.area === 'yes' || ROADSIDE.has(t.footway ?? '') || ROADSIDE.has(t.path ?? '') || ROADSIDE.has(t.cycleway ?? '')) continue;
    // (a way at the country's border can lack nodes)
    const pts = map.points(w.refs);
    if (pts.length < 2) continue;
    out.push({ way: w.id, tags: t, refs: w.refs, pts, group, level: isSet(t.tunnel) && t.tunnel !== 'building_passage' ? 'tunnel' : isSet(t.bridge) ? 'bridge' : 'open', oneWay: !isOneWay(t) ? 0 : t.oneway === '-1' ? -1 : 1 });
  }
  return out.sort((a, b) => a.way - b.way);
}

const sameLevel = (a: Level, b: Level): boolean => a === b || (a === 'covered' && b !== 'bridge');

const CELL = 50;

/** The segments of many lines by the ground they cover. */
export class SegmentIndex<T extends { pts: readonly P[] }> {
  private readonly cells = new Map<string, { item: T; i: number }[]>();

  constructor(items: Iterable<T>) {
    for (const item of items)
      for (let i = 0; i + 1 < item.pts.length; i++) {
        const [a, b] = [item.pts[i]!, item.pts[i + 1]!];
        for (const k of this.keys(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))) {
          const list = this.cells.get(k);
          if (list) list.push({ item, i });
          else this.cells.set(k, [{ item, i }]);
        }
      }
  }

  private *keys(minE: number, minN: number, maxE: number, maxN: number): Generator<string> {
    for (let x = Math.floor(minE / CELL); x <= Math.floor(maxE / CELL); x++) for (let y = Math.floor(minN / CELL); y <= Math.floor(maxN / CELL); y++) yield `${x},${y}`;
  }

  /** The segments whose nearest place is within `reach` of p (one across several cells can come more than once). */
  *near(p: P, reach: number): Generator<{ item: T; i: number; at: P; d: number }> {
    for (const k of this.keys(p[0] - reach, p[1] - reach, p[0] + reach, p[1] + reach))
      for (const { item, i } of this.cells.get(k) ?? []) {
        const { at, d } = footOn(p, item.pts[i]!, item.pts[i + 1]!);
        if (d <= reach) yield { item, i, at, d };
      }
  }
}

const COS_ANGLE = Math.cos((MATCH_ANGLE * Math.PI) / 180);

export class RoadMatcher {
  private readonly index: SegmentIndex<OsmRoad>;
  private readonly byWay: ReadonlyMap<number, OsmRoad>;

  constructor(roads: readonly OsmRoad[]) {
    this.index = new SegmentIndex(roads);
    this.byWay = new Map(roads.map((r) => [r.way, r]));
  }

  /** The roads within `reach` of a place that run along `dir` at the same level as the line, and in the direction of travel of a carriageway: every segment, of any class. */
  *along(line: TlmLine, p: P, dir: P, reach: number): Generator<{ road: OsmRoad; at: P; d: number; reversed: boolean }> {
    for (const { item: road, i, at, d } of this.index.near(p, reach)) {
      if (!sameLevel(line.level, road.level)) continue;
      const [a, b] = [road.pts[i]!, road.pts[i + 1]!];
      const along = (dir[0] * (b[0] - a[0]) + dir[1] * (b[1] - a[1])) / distance(a, b);
      if (!(Math.abs(along) >= COS_ANGLE)) continue;
      const reversed = along < 0;
      if (line.divided && road.oneWay && (road.oneWay === -1) !== reversed) continue;
      yield { road, at, d, reversed };
    }
  }

  /** The OpenStreetMap road of a line `s` metres along it: the nearest that is parallel, at the same level, of a fitting class and direction of travel. */
  at(line: TlmLine, s: number): RoadMatch | undefined {
    const { at: p, dir } = placeOn(line.pts, s, line.offset);
    if (line.way !== undefined) {
      const road = this.byWay.get(line.way);
      // (the importer turns the line of a one-way street into the direction of its traffic)
      return road && { road, distance: 0, reversed: road.oneWay === -1 };
    }
    let best: RoadMatch | undefined;
    for (const { road, d, reversed } of this.along(line, p, dir, MATCH_REACH)) {
      if (!line.accepts.has(road.group) || (best && (d > best.distance || (d === best.distance && road.way >= best.road.way)))) continue;
      best = { road, distance: d, reversed };
    }
    return best;
  }

  /**
   * The match at a station every `STATION_STEP` metres, half a step from each end (a short line has one in its middle);
   * with `within` only at the stations whose place passes it.
   */
  stations(line: TlmLine, within?: (at: P) => boolean): (RoadMatch | undefined)[] {
    const count = Math.max(1, Math.round(line.length / STATION_STEP));
    const all = Array.from({ length: count }, (_, i) => ((i + 0.5) * line.length) / count);
    return all.filter((s) => !within || within(placeOn(line.pts, s, line.offset).at)).map((s) => this.at(line, s));
  }
}
