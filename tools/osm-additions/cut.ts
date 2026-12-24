/**
 * Cuts what the world build takes from OpenStreetMap out of an extract, into
 * one small GeoPackage per map block (format.ts). The extract changes with
 * every edit in the area; this file changes only with what the build uses:
 * its rows have a fixed order and it names no date. The manifest has the date.
 */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { blockRect, type Block } from '../lib/blocks.ts';
import { LV95 } from '../lib/crs.ts';
import { formatBytes } from '../lib/format.ts';
import { featuresChecksum, LOCAL_SRS, LV95_SRS, writePackage, type FeatureRow, type PackageContents, type SqlValue } from '../lib/geopackage-write.ts';
import { pointInPolygon } from '../house/geometry.ts';
import { pad, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { distance, footOf, placeOn, type P } from '../lib/polyline.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { ROADS_MARGIN } from '../map/road-margins.ts';
import { boxOf, editedRows, NEW_ROAD_COLUMNS, NEW_ROADS_TABLE, OLD_ROADS_TABLE, type RoadEdits } from '../map/newer-roads.ts';
import { sample } from '../map/raster.ts';
import { ROADS_TABLE } from '../map/roads.ts';
import { ADDITIONS_COLLECTION, fingerprint, roadEntries, selectFiles, type RasterTile, type SourceFile } from '../map/sources.ts';
import { CALMING, isCalming, OBJECT_KINDS, type CalmingKind, type PointKind } from '../map/world/objects-format.ts';
import { BARRIER_KINDS, type BarrierKind } from '../map/world/walls-format.ts';
import { Mosaic } from '../map/world/mosaic.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { cutOf } from '../osm-import/cut.ts';
import { LocalMap } from '../osm-import/features.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { readExtract, type Tags } from '../osm-import/pbf.ts';
import { frameBbox } from '../osm-import/rasters.ts';
import { readManifest, replaceEntries, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { areasOf, isInside } from './areas.ts';
import { airportsOf, PAVED_REACH, pavedGround, TLM_PAVED } from './airports.ts';
import { barriersOf } from './barriers.ts';
import { CAR_PARK_COLUMNS, CAR_PARK_LANE_COLUMNS, carParksOf, carParksSummary, TLM_AREAS, type MappedCarPark, type MappedLane } from './car-parks.ts';
import { lengthOf } from './fences.ts';
import { pitchesOf, pitchFencesOf, PITCHES_REACH, TLM_PITCHES } from './pitches.ts';
import { compassOf } from './compass.ts';
import { busStops } from './bus-stops.ts';
import { parksOf, PARKS_MARGIN, TLM_PARKS, type ParksCut } from './parks.ts';
import { tracksOf } from './tracks.ts';
import { ADDITIONS_FORMAT, ADDITIONS_MARGIN, ADDITIONS_VERSION, AIRPORT_COLUMNS, AREA_COLUMNS, BARRIER_COLUMNS, FLOWER_BED_COLUMNS, LANE_RUNS_TABLE, OBJECT_COLUMNS, PARK_COLUMNS, PARK_PATH_COLUMNS, PITCH_COLUMNS, PITCH_FENCE_COLUMNS, PLAY_ITEM_COLUMNS, PLAYGROUND_COLUMNS, PLAYGROUND_POINTS, STREET_COLUMNS, TRACK_COLUMNS, type AreaKind, type MappedAirport, type MappedArea, type MappedBarrier, type MappedObject, type MappedParkPath, type MappedPitch, type MappedPitchFence, type MappedPlayground, type MappedPlayItem, type MappedStreet, type MappedTrack, type MatchStats, type RoadAttributes, type RoadGroup, type UnmatchedRoad } from './format.ts';
import { forCars, MATCH_COLUMNS, osmRoads, RoadMatcher, SegmentIndex, STATION_STEP, tlmLines, type OsmRoad, type TlmLine } from './match.ts';
import { ATTRIBUTES_REACH, laneCount, matchRoads } from './road-attributes.ts';
import { AROUND, DATE_COLUMNS, LARGEST_GROUP, type ChangedGroup } from './changed.ts';
import { NETWORK, newerRoads, type NewRoad } from './replace.ts';
import { trafficLights } from './signals.ts';

export const additionsItem = (area: string): string => `osm-additions_${area}`;

/** A crossing may lie this far from the middle of its road, m (as the build moves it, tools/map/world/objects.ts). */
const CROSSING_REACH = 8;
/** A table is straight: a stretch of road that is mapped as one and is longer than this is left out, m. */
const LONGEST_TABLE = 25;
/** An object with only a tunnel within this distance is in it, m. */
const TUNNEL_REACH = 10;
/** A traffic light is moved at most this far back from its place, m (tools/map/world/objects.ts). */
const LIGHT_REACH = 25;
/** The road of an extract is read this far beyond the area, m. */
export const READ_MARGIN = Math.max(ROADS_MARGIN + ATTRIBUTES_REACH, ROADS_MARGIN + LARGEST_GROUP + AROUND);

/** The columns that finding and changing the newer roads reads. */
export const CHANGE_COLUMNS = [...new Set([...MATCH_COLUMNS, ...DATE_COLUMNS, ...NEW_ROAD_COLUMNS])];

const cm = (v: number): number => Math.round(v * 100) / 100;
/** The order of OpenStreetMap ids: nodes, then ways, by number. */
const compareIds = (a: string, b: string): number => (a[0] === b[0] ? Number(a.slice(1)) - Number(b.slice(1)) : a < b ? -1 : 1);

const inside = (r: Rect, e: number, n: number): boolean => e >= r.minE && e < r.maxE && n >= r.minN && n < r.maxN;

const UNMARKED = new Set(['unmarked', 'informal', 'no']);

/** Whether a crossing is painted. `crossing:markings` says it, else the kind of crossing; without either it counts as painted. */
export function isMarked(t: Tags): boolean {
  const markings = t['crossing:markings'];
  if (markings) return markings !== 'no';
  return !t.crossing || !t.crossing.split(';').every((v) => UNMARKED.has(v.trim()));
}

/** What of `traffic_calming` lifts a vehicle. Of several values the first one here counts. */
const CALMING_TAGS: readonly (readonly [string, CalmingKind])[] = [['table', 'speed-table'], ['choked_table', 'speed-table'], ['hump', 'speed-hump'], ['cushion', 'speed-cushion'], ['bump', 'speed-bump']];
const calmingKind = (t: Tags): CalmingKind | undefined => {
  const values = t.traffic_calming?.split(';').map((v) => v.trim());
  return values && CALMING_TAGS.find(([v]) => values.includes(v))?.[1];
};

/** A size tag in metres, when it is between these; undefined else. */
function metres(v: string | undefined, least: number, most: number): number | undefined {
  const m = /^(\d+(?:[.,]\d+)?)\s*(m|cm)?$/.exec(v?.trim() ?? '');
  const size = m ? Number(m[1]!.replace(',', '.')) / (m[2] === 'cm' ? 100 : 1) : 0;
  return size >= least && size <= most ? size : undefined;
}

/** The sizes of a speed table and the like that are mapped and believable. The width of one that goes across the whole road is that of the road. */
function calmingSize(kind: CalmingKind, t: Tags): Pick<MappedObject, 'length' | 'width' | 'height'> {
  const { ramp, ...spec } = CALMING[kind];
  const length = metres(t.length, 2 * ramp, LONGEST_TABLE);
  const width = 'width' in spec ? metres(t.width, 1, 3) : undefined;
  const height = metres(t.height, 0.02, 0.15);
  return { ...(length ? { length } : {}), ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

/** What stands beside the road and needs no road of its own, by its tags. */
function besideKind(t: Tags): PointKind | undefined {
  if (t.highway === 'street_lamp') return 'street-lamp';
  return t.amenity === 'bench' ? 'bench' : t.amenity === 'fountain' || t.amenity === 'drinking_water' ? 'fountain' : undefined;
}

/** A spout this near the edge of a basin belongs to it, m. */
const RIM = 1;
const middleOf = (pts: readonly P[]): P => {
  const [es, ns] = [pts.map((q) => q[0]), pts.map((q) => q[1])];
  return [(Math.min(...es) + Math.max(...es)) / 2, (Math.min(...ns) + Math.max(...ns)) / 2];
};

/** The compass direction of a line that runs along (e, n), degrees from 0 to 180. */
const compassLine = ([e, n]: P): number => (Math.round((Math.atan2(e, n) * 1800) / Math.PI + 3600) % 1800) / 10;

/** The compass direction of a road at one of its nodes, degrees from 0 to 180: from the point before to the point after it. */
function bearingAt(map: LocalMap, road: OsmRoad, node: number): number | null {
  const i = road.refs.indexOf(node);
  const [a, b] = [map.at(road.refs[Math.max(0, i - 1)]!), map.at(road.refs[Math.min(road.refs.length - 1, i + 1)]!)];
  if (!a || !b || (a[0] === b[0] && a[1] === b[1])) return null;
  return compassLine([b[0] - a[0], b[1] - a[1]]);
}

/** Why an object of the extract is not in the additions. */
export type Dropped = 'tunnel' | 'no-road' | 'inside' | 'private' | 'double' | 'long';

export interface KindStats {
  /** In the area, without the margin round it. */
  kept: number;
  /** Of these, on a road that a line of swissTLM3D was found for. */
  matched: number;
  dropped: Partial<Record<Dropped, number>>;
}

export interface Additions {
  objects: MappedObject[];
  /** Parking beside the streets, squares and pedestrian areas, and the streets whose parking is mapped. */
  areas: MappedArea[];
  streets: MappedStreet[];
  stats: Record<PointKind, KindStats>;
  /** Per class of swissTLM3D: the stations in the area, and those with an OpenStreetMap road. */
  roads: Record<string, { stations: number; matched: number }>;
}

/** The line of swissTLM3D that a point on one of these OpenStreetMap roads belongs to: the nearest line which has one of them there. */
export function lineOf(p: readonly [number, number], roads: readonly OsmRoad[], lines: SegmentIndex<TlmLine>, matcher: RoadMatcher): TlmLine | undefined {
  const near = new Set<TlmLine>();
  for (const { item } of lines.near(p, CROSSING_REACH + 6)) near.add(item);
  let best: { line: TlmLine; d: number } | undefined;
  for (const line of near) {
    const { s, d: axis } = footOf(line.pts, p);
    // (a motorway line runs along the edge of its road)
    const d = Math.max(0, axis - line.offset);
    if (d > CROSSING_REACH || (best && (d > best.d || (d === best.d && line.uuid >= best.line.uuid)))) continue;
    // also a little before and after it: where a road is cut in two, the point can lie beside the neighbour's piece
    const found = [0, -STATION_STEP / 2, STATION_STEP / 2, -STATION_STEP, STATION_STEP].some((ds) => {
      const at = s + ds;
      const m = at >= 0 && at <= line.length ? matcher.at(line, at) : undefined;
      return !!m && roads.includes(m.road);
    });
    if (found) best = { line, d };
  }
  return best?.line;
}

/** What an area takes from OpenStreetMap: objects also from the margin round it. */
export function additionsOf(map: LocalMap, rows: readonly Record<string, unknown>[], rect: Rect): Additions {
  const roads = osmRoads(map);
  const matcher = new RoadMatcher(roads);
  const tlm = tlmLines(rows);
  const lines = new SegmentIndex(tlm);
  const ways = new SegmentIndex(roads);
  const wide = pad(rect, ADDITIONS_MARGIN);
  const onRoad = new Set(map.osm.nodes.filter((x) => x.tags.highway === 'crossing' || calmingKind(x.tags)).map((x) => x.id));
  const roadsAt = new Map<number, OsmRoad[]>();
  for (const r of roads) for (const id of new Set(r.refs)) if (onRoad.has(id)) roadsAt.set(id, [...(roadsAt.get(id) ?? []), r]);
  const objects: MappedObject[] = [];
  const stats = Object.fromEntries(OBJECT_KINDS.map((k) => [k, { kept: 0, matched: 0, dropped: {} } satisfies KindStats])) as Additions['stats'];
  const drop = (kind: PointKind, p: P | undefined, why: Dropped): void => {
    if (p && inside(rect, ...p)) stats[kind].dropped[why] = (stats[kind].dropped[why] ?? 0) + 1;
  };
  const add = (kind: PointKind, osm: string, p: P, more: Partial<MappedObject> = {}): void => {
    if (!inside(wide, ...p)) return;
    const o: MappedObject = { kind, osm, e: cm(p[0]), n: cm(p[1]), uuid: null, direction: null, marked: null, ...more };
    if (inside(rect, ...p)) {
      stats[kind].kept++;
      if (o.uuid !== null) stats[kind].matched++;
    }
    objects.push(o);
  };
  const inTunnel = (p: P): boolean => {
    const near = [...ways.near(p, TUNNEL_REACH)];
    return near.length > 0 && near.every((r) => r.item.level === 'tunnel');
  };
  /** Why an object beside the road is not taken. A lamp under the ground was always counted with the tunnels. */
  const unfit = (kind: PointKind, t: Tags, p: P): Dropped | undefined => {
    if (kind === 'street-lamp') return isInside(t) || inTunnel(p) ? 'tunnel' : undefined;
    if (isInside(t) || Number(t.level) > 0) return 'inside';
    if (t.access === 'private' || t.access === 'no') return 'private';
    // (a bench can stand in the park over a tunnel)
    return kind === 'bus-stop' && inTunnel(p) ? 'tunnel' : undefined;
  };
  const beside = (kind: PointKind, osm: string, t: Tags, p: P): void => {
    if (!inside(wide, ...p)) return;
    const why = unfit(kind, t, p);
    if (why) drop(kind, p, why);
    else add(kind, osm, p, { direction: compassOf(t.direction) });
  };
  // the basins that are ways: the spout in one is not a second fountain
  const basins = [...map.osm.ways.values()].filter((w) => besideKind(w.tags) === 'fountain').flatMap((w) => {
    const pts = map.points(w.refs);
    const middle = pts.length ? middleOf(pts) : undefined;
    return middle && !unfit('fountain', w.tags, middle) ? [{ pts, middle, reach: Math.max(...pts.map((q) => distance(q, middle))) + RIM }] : [];
  });
  const inBasin = (p: P): boolean => basins.some(({ pts, middle, reach }) => distance(p, middle) <= reach && (pointInPolygon([...p], pts) || (pts.length > 1 && footOf(pts, p).d <= RIM)));
  for (const x of map.osm.nodes) {
    const p = map.at(x.id);
    if (!p || !inside(wide, ...p)) continue;
    const kind = besideKind(x.tags);
    if (kind === 'fountain' && inBasin(p)) drop(kind, p, 'double');
    else if (kind) beside(kind, `n${x.id}`, x.tags, p);
    const calming = calmingKind(x.tags);
    if (!onRoad.has(x.id)) continue;
    const on = (roadsAt.get(x.id) ?? []).filter(forCars);
    const why = !on.length ? 'no-road' : on.every((r) => r.level === 'tunnel') ? 'tunnel' : undefined;
    const place = why ? undefined : { uuid: lineOf(p, on, lines, matcher)?.uuid ?? null, direction: bearingAt(map, on[0]!, x.id) };
    if (x.tags.highway === 'crossing') {
      if (place) add('crossing', `n${x.id}`, p, { ...place, marked: isMarked(x.tags) });
      else drop('crossing', p, why!);
    }
    if (calming) {
      if (place) add(calming, `n${x.id}`, p, { ...place, ...calmingSize(calming, x.tags) });
      else drop(calming, p, why!);
    }
  }
  // a stretch of road can be a table: the middle of it
  for (const road of roads) {
    if (calmingKind(road.tags) !== 'speed-table' || !forCars(road)) continue;
    const length = road.pts.reduce((sum, q, i) => (i ? sum + distance(road.pts[i - 1]!, q) : 0), 0);
    const { at, dir } = placeOn(road.pts, length / 2);
    if (!inside(wide, ...at)) continue;
    if (road.level === 'tunnel') drop('speed-table', at, 'tunnel');
    else if (length > LONGEST_TABLE) drop('speed-table', at, 'long');
    else add('speed-table', `w${road.way}`, at, { uuid: lineOf(at, [road], lines, matcher)?.uuid ?? null, direction: compassLine(dir), ...calmingSize('speed-table', road.tags), length: cm(Math.max(length, 2 * CALMING['speed-table'].ramp)) });
  }
  // a long bench or the basin of a fountain can be a way: the middle of it
  for (const w of map.osm.ways.values()) {
    const kind = besideKind(w.tags);
    const pts = kind && kind !== 'street-lamp' ? map.points(w.refs) : [];
    if (!pts.length) continue;
    beside(kind!, `w${w.id}`, w.tags, middleOf(pts));
  }
  const lights = trafficLights(map, roads);
  for (const a of lights.approaches) {
    if (inside(wide, ...a.at)) add('traffic-light', `n${a.node}`, a.at, { uuid: lineOf(a.on, [a.road], lines, matcher)?.uuid ?? null, direction: (Math.round(a.direction * 10) % 3600) / 10 });
  }
  for (const { node, why } of lights.dropped) drop('traffic-light', map.at(node), why);
  for (const node of lights.merged) drop('traffic-light', map.at(node), 'double');
  const stops = busStops(map, roads);
  for (const s of stops.stops) {
    const why = inside(wide, ...s.at) ? unfit('bus-stop', s.tags, s.at) : undefined;
    if (why) drop('bus-stop', s.at, why);
    else add('bus-stop', `n${s.node}`, s.at, { direction: s.direction === undefined ? null : (Math.round(s.direction * 10) % 3600) / 10, shelter: s.shelter, bench: s.bench });
  }
  for (const node of stops.merged) drop('bus-stop', map.at(node), 'double');
  objects.sort((a, b) => OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) || compareIds(a.osm, b.osm) || (a.direction ?? 0) - (b.direction ?? 0) || a.e - b.e || a.n - b.n);
  const byKind: Additions['roads'] = {};
  for (const line of tlm) {
    const k = (byKind[line.kind] ??= { stations: 0, matched: 0 });
    const found = matcher.stations(line, (at) => inside(rect, ...at));
    k.stations += found.length;
    k.matched += found.filter(Boolean).length;
  }
  return { objects, ...areasOf(map, roads, wide), stats, roads: byKind };
}

/** The newer roads of an area: the places, and what they change in the road table. */
export interface NewerCut {
  groups: RoadGroup[];
  old: string[];
  roads: NewRoad[];
}

/** Where a build of the area takes its roads from OpenStreetMap: the groups that meet the roads it reads (`ROADS_MARGIN`), each looked at as a whole, so that the areas on both sides of an edge change the same. */
export async function newerCutOf(map: LocalMap, rowsIn: (r: Rect) => readonly Record<string, unknown>[], rect: Rect, terrain: readonly RasterTile[], more: { railsIn?: (r: Rect) => readonly Record<string, unknown>[]; date?: string } = {}): Promise<NewerCut> {
  const heights = new Mosaic(terrain, 'height');
  try {
    const results = await newerRoads(
      {
        map,
        rows: rowsIn(pad(rect, READ_MARGIN + NETWORK)),
        ...(more.railsIn ? { rails: more.railsIn(pad(rect, READ_MARGIN + NETWORK)) } : {}),
        ...(more.date ? { date: more.date } : {}),
        groundIn: async (r) => {
          if (!heights.covers(r)) return () => Number.NaN;
          const { grid } = await heights.read(r, GROUND_STEP);
          return (e, n) => sample(grid, e, n);
        },
      },
      pad(rect, ROADS_MARGIN),
    );
    const metres = (list: ChangedGroup['added'] | ChangedGroup['gone']): number => Math.round(list.reduce((s, x) => s + x.to - x.from, 0));
    const month = (t: number): string => (t ? new Date(t * 1000).toISOString().slice(0, 7) : '');
    return {
      groups: results.map(({ group: g }) => ({ e: Math.round((g.rect.minE + g.rect.maxE) / 2), n: Math.round((g.rect.minN + g.rect.maxN) / 2), size: Math.round(Math.max(g.rect.maxE - g.rect.minE, g.rect.maxN - g.rect.minN)), added: metres(g.added), gone: metres(g.gone), tlm: month(g.tlmDate), osm: month(g.osmDate), kept: g.kept ?? null })),
      old: results.flatMap((x) => x.replacement?.old ?? []).sort(),
      roads: results.flatMap((x) => x.replacement?.roads ?? []),
    };
  } finally {
    await heights.closeAll();
  }
}

/** The ground under a new road is read at this resolution, m. */
const GROUND_STEP = 2;

const newRoadRow = (r: NewRoad, srs: number): FeatureRow => ({ values: NEW_ROAD_COLUMNS.map((c) => r.values[c]), ...geometryBlob({ values: {}, line: r.line }, srs)! });

/** The road table as the build reads it with these changes. */
export function editsOfCut(cut: NewerCut, srs: number): RoadEdits | undefined {
  if (!cut.old.length && !cut.roads.length) return undefined;
  return { old: new Set(cut.old), roads: cut.roads.map((r) => ({ row: { ...r.values, geom: newRoadRow(r, srs).blob }, box: boxOf(r.line) })) };
}

/** What the roads of an area take from OpenStreetMap, and how well the two sources fit together. */
export interface RoadCut {
  rows: RoadAttributes[];
  classes: MatchStats[];
  unmatched: UnmatchedRoad[];
}

/** A road counts as found when this share of its length is. */
const FOUND = 0.6;
/** Roads that swissTLM3D has as a track or a yard, or leaves out: counted, but not named one by one. */
const MINOR = new Set(['service', 'track', 'pedestrian']);

/** The attributes of the lines that a build of the area reads (`ROADS_MARGIN` around it). `rows`: so many metres more (`ATTRIBUTES_REACH`), so that the areas on both sides of an edge find the same. */
export function roadCutOf(map: LocalMap, rows: readonly Record<string, unknown>[], rect: Rect): RoadCut {
  const { lines, roads } = matchRoads(map, rows);
  const meets = (r: Rect, pts: readonly P[]): boolean => {
    const [es, ns] = [pts.map((q) => q[0]), pts.map((q) => q[1])];
    return rectsOverlap(r, { minE: Math.min(...es), minN: Math.min(...ns), maxE: Math.max(...es), maxN: Math.max(...ns) });
  };
  const wide = pad(rect, ROADS_MARGIN);
  const stats = new Map<string, MatchStats>();
  const unmatched: UnmatchedRoad[] = [];
  const count = (side: MatchStats['side'], id: string, kind: string, length: number, share: number, lanes: boolean, beside: boolean): void => {
    let s = stats.get(`${side} ${kind}`);
    if (!s) stats.set(`${side} ${kind}`, (s = { side, kind, lines: 0, length: 0, foundLines: 0, foundLength: 0, lanesLength: 0, besideLength: 0 }));
    s.lines++;
    s.length += length;
    if (share >= FOUND) {
      s.foundLines++;
      s.foundLength += length;
    } else if (!MINOR.has(kind)) unmatched.push({ side, id, kind, length: Math.round(length) });
    if (lanes) s.lanesLength += length;
    if (beside) s.besideLength += length;
  };
  for (const { line, stations, found, value, beside } of lines) if (meets(rect, line.pts)) count('tlm', line.uuid, line.kind, line.length, found / stations, !!value?.lanes, !!beside);
  for (const { road, length, found } of roads) if (length && meets(rect, road.pts)) count('osm', `w${road.way}`, road.tags.highway!, length, found / length, !!laneCount(road.tags.lanes), false);
  // (the pieces of one line have the same value: one row)
  const values = new Set(lines.flatMap(({ line, value }) => (value && meets(wide, line.pts) ? [value] : [])));
  return {
    rows: [...values].sort((a, b) => (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0)),
    classes: [...stats.values()].map((s) => ({ ...s, length: Math.round(s.length), foundLength: Math.round(s.foundLength), lanesLength: Math.round(s.lanesLength), besideLength: Math.round(s.besideLength) })).sort((a, b) => (`${a.side} ${a.kind}` < `${b.side} ${b.kind}` ? -1 : 1)),
    unmatched: unmatched.sort((a, b) => (`${a.side} ${a.id}` < `${b.side} ${b.id}` ? -1 : 1)),
  };
}

const attributeValues = (r: RoadAttributes): SqlValue[] => [r.uuid, r.lanes, r.forward, r.width, r.room, r.oneWay, Number(r.painted), r.share, r.way];

const runRows = (rows: readonly RoadAttributes[]): SqlValue[][] => rows.flatMap((r) => (r.runs ?? []).map(([at, lanes]) => [r.uuid, at, lanes]));

/** The tables of the roads: only `road_attr` and the lanes along the motorways shape a package, the others are for the report (tools/map/road-report.ts). */
const roadTables = (c: RoadCut, newer: NewerCut): NonNullable<PackageContents['attributes']> => {
  const table = (name: string, columns: string, rows: readonly SqlValue[][]) => ({
    name,
    create: `CREATE TABLE ${name} (${columns})`,
    fill: (db: DatabaseSync): void => {
      const insert = db.prepare(`INSERT INTO ${name} VALUES (${columns.split(',').map(() => '?').join(', ')})`);
      for (const r of rows) insert.run(...r);
    },
  });
  return [
    table('road_attr', 'uuid TEXT PRIMARY KEY NOT NULL, lanes INTEGER, forward INTEGER, width REAL, room REAL, one_way INTEGER NOT NULL, painted INTEGER NOT NULL, share REAL NOT NULL, way INTEGER NOT NULL', c.rows.map(attributeValues)),
    table(LANE_RUNS_TABLE, 'uuid TEXT NOT NULL, at INTEGER NOT NULL, lanes INTEGER NOT NULL', runRows(c.rows)),
    table('road_match', 'side TEXT NOT NULL, kind TEXT NOT NULL, lines INTEGER NOT NULL, length INTEGER NOT NULL, found_lines INTEGER NOT NULL, found_length INTEGER NOT NULL, lanes_length INTEGER NOT NULL, beside_length INTEGER NOT NULL', c.classes.map((s) => [s.side, s.kind, s.lines, s.length, s.foundLines, s.foundLength, s.lanesLength, s.besideLength])),
    table('road_unmatched', 'side TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, length INTEGER NOT NULL', c.unmatched.map((u) => [u.side, u.id, u.kind, u.length])),
    table(OLD_ROADS_TABLE, 'line TEXT PRIMARY KEY NOT NULL', newer.old.map((id) => [id])),
    table('road_group', 'e INTEGER NOT NULL, n INTEGER NOT NULL, size INTEGER NOT NULL, added INTEGER NOT NULL, gone INTEGER NOT NULL, tlm TEXT NOT NULL, osm TEXT NOT NULL, kept TEXT', newer.groups.map((g) => [g.e, g.n, g.size, g.added, g.gone, g.tlm, g.osm, g.kept])),
  ];
};

const objectRow = (o: MappedObject, srs: number): FeatureRow => ({ values: [o.kind, o.osm, o.uuid, o.direction, o.marked === null ? null : Number(o.marked), ...(o.kind === 'bus-stop' ? [Number(!!o.shelter), Number(!!o.bench)] : [null, null]), o.length ?? null, o.width ?? null, o.height ?? null], ...geometryBlob({ values: {}, point: [o.e, o.n] }, srs)! });

const areaRow = (a: MappedArea, srs: number): FeatureRow => ({ values: [a.kind, a.osm, Number(a.gravel), a.orientation, a.capacity], ...geometryBlob({ values: {}, polygons: a.polygons }, srs)! });
const pitchRow = (p: MappedPitch, srs: number): FeatureRow => ({ values: [p.osm, p.sports.join(';'), p.surface, p.shape, p.hoops], ...geometryBlob({ values: {}, polygons: [[p.ring]] }, srs)! });
const trackRow = (t: MappedTrack, srs: number): FeatureRow => ({ values: [t.osm, t.shape, t.surface, t.lanes, t.width], ...geometryBlob({ values: {}, polygons: [t.polygon] }, srs)! });
const pitchFenceRow = (f: MappedPitchFence, srs: number): FeatureRow => ({ values: [f.osm, f.height], ...geometryBlob({ values: {}, line: f.line.flatMap(([e, n]) => [cm(e), cm(n), NaN]) }, srs)! });
const outlineRow = (values: SqlValue[], polygons: Polygon[], srs: number): FeatureRow => ({ values, ...geometryBlob({ values: {}, polygons }, srs)! });
const parkPathRow = (p: MappedParkPath, srs: number): FeatureRow => ({ values: [p.osm, p.surface, p.width], ...geometryBlob({ values: {}, line: p.line.flatMap(([e, n]) => [cm(e), cm(n), NaN]) }, srs)! });
const playgroundPointRow = (p: MappedPlayground, srs: number): FeatureRow => ({ values: [p.osm, p.surface, p.items], ...geometryBlob({ values: {}, point: [...p.at!] }, srs)! });
const playItemRow = (i: MappedPlayItem, srs: number): FeatureRow => ({ values: [i.osm, i.item, i.direction, i.length, i.width, i.seats], ...geometryBlob({ values: {}, point: [i.e, i.n] }, srs)! });
const airportRow = (a: MappedAirport, srs: number): FeatureRow => ({ values: [a.kind, a.osm, a.detail ?? null, a.names ?? null, a.width ?? null, ...(a.displaced ?? [null, null]), ...(a.stopway ?? [null, null]), a.height ?? null], ...geometryBlob({ values: {}, line: a.line.flatMap(([e, n]) => [cm(e), cm(n), NaN]) }, srs)! });
const barrierRow = (b: MappedBarrier, srs: number): FeatureRow => ({ values: [b.kind, b.osm, b.height ?? null], ...geometryBlob({ values: {}, line: b.line.flatMap(([e, n]) => [cm(e), cm(n), NaN]) }, srs)! });
const carParkRow = (p: MappedCarPark, srs: number): FeatureRow => ({ values: [p.kind, p.osm, Number(p.unpaved), p.capacity], ...geometryBlob({ values: {}, polygons: p.polygons }, srs)! });
const carParkLaneRow = (l: MappedLane, srs: number): FeatureRow => ({ values: [l.osm], ...geometryBlob({ values: {}, line: l.line.flatMap(([e, n]) => [cm(e), cm(n), NaN]) }, srs)! });
const streetRow = (s: MappedStreet, srs: number): FeatureRow => ({ values: [s.osm], ...geometryBlob({ values: {}, line: s.pts.flatMap(([e, n]) => [e, n, NaN]) }, srs)! });

/** An area to cut and where its OpenStreetMap data is. */
export interface CutArea {
  /** The id of the block, or a name. */
  name: string;
  rect: Rect;
  read: () => Promise<{ map: LocalMap; date: string }>;
}

export interface CutAdditionsOptions {
  swisstopoDir: string;
  areas: readonly CutArea[];
  /** The swissTLM3D file, or the tables an import wrote in its place. */
  roads: SourceFile;
  /** Whether the coordinates are LV95. */
  lv95: boolean;
  /** Whether a finished file is still the one to record, by the manifest as it is then (default: yes). */
  isCurrent?: (area: string, current: readonly ManifestEntry[]) => boolean;
  log: (line: string) => void;
}

/**
 * Cuts the areas and records the files. A file is named after its contents,
 * so a new one never replaces an older one, and the manifest names it only
 * when it is complete: a build that runs meanwhile reads the bytes it started with.
 */
export async function cutAdditions(o: CutAdditionsOptions): Promise<ManifestEntry[]> {
  const { swisstopoDir, log } = o;
  const before = (await readManifest(swisstopoDir))?.entries ?? [];
  const gpkg = await extractFirstEntry(o.roads.file, log);
  const target = path.join(swisstopoDir, ADDITIONS_COLLECTION);
  await mkdir(target, { recursive: true });
  // in the same folder, so a finished file is only renamed
  const tmp = await mkdtemp(path.join(target, 'cut-'));
  const done: ManifestEntry[] = [];
  let recorded: ManifestEntry[] = [];
  try {
    for (const { name, rect, read } of o.areas) {
      const t0 = performance.now();
      const { map, date } = await read();
      const srs = o.lv95 ? LV95_SRS : LOCAL_SRS;
      const terrain = selectFiles(before, swisstopoDir, pad(rect, READ_MARGIN + NETWORK)).terrain;
      const newer = await newerCutOf(map, (r) => featuresInRect(gpkg, ROADS_TABLE, CHANGE_COLUMNS, r, 'geom', { optional: true }), rect, terrain, { date, railsIn: (r) => featuresInRect(gpkg, 'tlm_oev_eisenbahn', ['kunstbaute'], r, 'geom', { optional: true }) });
      // the objects and the lanes belong to the roads that the build has then
      const edits = editsOfCut(newer, srs);
      const rowsIn = (r: Rect): Record<string, unknown>[] => editedRows(featuresInRect(gpkg, ROADS_TABLE, MATCH_COLUMNS, r, 'geom', { optional: true }), edits, MATCH_COLUMNS, r);
      const cut = additionsOf(map, rowsIn(pad(rect, ADDITIONS_MARGIN + LIGHT_REACH)), rect);
      const around = rowsIn(pad(rect, ROADS_MARGIN + ATTRIBUTES_REACH));
      const roads = roadCutOf(map, around, rect);
      const fields = featuresInRect(gpkg, TLM_PITCHES, [], pad(rect, PITCHES_REACH), 'geom', { optional: true }).flatMap((r) => parseGpkg(r.geom as Uint8Array).polygons);
      const pitches = pitchesOf(map, fields, rect);
      const pitchFences = pitchFencesOf(map, rect);
      const tracks = tracksOf(map, rect);
      const paved = featuresInRect(gpkg, TLM_PAVED, ['objektart'], pad(rect, PAVED_REACH), 'geom', { optional: true }).map((r) => ({ objektart: r.objektart, polygons: parseGpkg(r.geom as Uint8Array).polygons }));
      const green = parksOf(map, featuresInRect(gpkg, TLM_PARKS, ['uuid', 'objektart'], pad(rect, PARKS_MARGIN), 'geom', { optional: true }).map((r) => ({ uuid: String(r.uuid), objektart: r.objektart, polygons: parseGpkg(r.geom as Uint8Array).polygons })), new SegmentIndex(tlmLines(rowsIn(pad(rect, PARKS_MARGIN + LIGHT_REACH)))), rect);
      const airports = airportsOf(map, pavedGround(paved), rect);
      const barriers = barriersOf(map, tlmLines(around), rect, new Set([...airports.filter((a) => a.kind === 'fence'), ...pitchFences].map((f) => f.osm)));
      const lots = featuresInRect(gpkg, TLM_AREAS, ['objektart'], pad(rect, ADDITIONS_MARGIN), 'geom', { optional: true }).map((r) => ({ objektart: r.objektart, polygons: parseGpkg(r.geom as Uint8Array).polygons }));
      const carParks = carParksOf(map, osmRoads(map), lots, rect);
      const features = [
        { name: 'object', columns: OBJECT_COLUMNS, geometry: 'POINT', rows: cut.objects.map((x) => objectRow(x, srs)) },
        { name: 'area', columns: AREA_COLUMNS, geometry: 'MULTIPOLYGON', rows: cut.areas.map((x) => areaRow(x, srs)) },
        { name: 'parking_street', columns: STREET_COLUMNS, geometry: 'LINESTRING', rows: cut.streets.map((x) => streetRow(x, srs)) },
        { name: 'pitch', columns: PITCH_COLUMNS, geometry: 'MULTIPOLYGON', rows: pitches.map((x) => pitchRow(x, srs)) },
        { name: 'pitch_fence', columns: PITCH_FENCE_COLUMNS, geometry: 'LINESTRING', rows: pitchFences.map((x) => pitchFenceRow(x, srs)) },
        { name: 'track', columns: TRACK_COLUMNS, geometry: 'MULTIPOLYGON', rows: tracks.map((x) => trackRow(x, srs)) },
        { name: 'park', columns: PARK_COLUMNS, geometry: 'MULTIPOLYGON', rows: green.parks.map((x) => outlineRow([x.source], x.polygons, srs)) },
        { name: 'park_path', columns: PARK_PATH_COLUMNS, geometry: 'LINESTRING', rows: green.paths.map((x) => parkPathRow(x, srs)) },
        { name: 'flower_bed', columns: FLOWER_BED_COLUMNS, geometry: 'MULTIPOLYGON', rows: green.beds.map((x) => outlineRow([x.osm], x.polygons, srs)) },
        { name: 'playground', columns: PLAYGROUND_COLUMNS, geometry: 'MULTIPOLYGON', rows: green.playgrounds.filter((x) => !x.at).map((x) => outlineRow([x.osm, x.surface, x.items], x.polygons, srs)) },
        { name: PLAYGROUND_POINTS, columns: PLAYGROUND_COLUMNS, geometry: 'POINT', rows: green.playgrounds.filter((x) => x.at).map((x) => playgroundPointRow(x, srs)) },
        { name: 'play_item', columns: PLAY_ITEM_COLUMNS, geometry: 'POINT', rows: green.items.map((x) => playItemRow(x, srs)) },
        { name: 'airport', columns: AIRPORT_COLUMNS, geometry: 'LINESTRING', rows: airports.map((x) => airportRow(x, srs)) },
        { name: 'barrier', columns: BARRIER_COLUMNS, geometry: 'LINESTRING', rows: barriers.map((x) => barrierRow(x, srs)) },
        { name: 'car_park', columns: CAR_PARK_COLUMNS, geometry: 'MULTIPOLYGON', rows: carParks.parks.map((x) => carParkRow(x, srs)) },
        { name: 'car_park_lane', columns: CAR_PARK_LANE_COLUMNS, geometry: 'LINESTRING', rows: carParks.lanes.map((x) => carParkLaneRow(x, srs)) },
        { name: NEW_ROADS_TABLE, columns: NEW_ROAD_COLUMNS.map((c) => `${c} TEXT`), geometry: 'LINESTRING', rows: newer.roads.map((x) => newRoadRow(x, srs)) },
      ];
      const file = path.join(tmp, `${name}.gpkg`);
      writePackage(file, { rect: pad(rect, ADDITIONS_MARGIN), srs, features, attributes: roadTables(roads, newer), meta: { format: ADDITIONS_FORMAT, version: String(ADDITIONS_VERSION), roads: fingerprint(o.roads) } });
      const bytes = await readFile(file);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const asset = `${name}-${sha256.slice(0, 12)}.gpkg`;
      if (!existsSync(path.join(target, asset))) await rename(file, path.join(target, asset));
      const tables = Object.fromEntries(features.filter((f) => f.name !== NEW_ROADS_TABLE).map((f) => [f.name, featuresChecksum(f.rows)]));
      if (roads.rows.length) tables.road_attr = createHash('sha256').update([...roads.rows.map(attributeValues), ...runRows(roads.rows)].map((v) => `${v.join(',')}\n`).join('')).digest('hex');
      if (edits) tables[NEW_ROADS_TABLE] = createHash('sha256').update(newer.old.join('\n')).update(featuresChecksum(newer.roads.map((x) => newRoadRow(x, srs)))).digest('hex');
      done.push({ dataset: 'osm-additions', collection: ADDITIONS_COLLECTION, item: additionsItem(name), itemDate: date, asset, size: bytes.length, sha256, path: `${ADDITIONS_COLLECTION}/${asset}`, href: '', additions: { version: ADDITIONS_VERSION, rect: [rect.minE, rect.minN, rect.maxE, rect.maxN], tables } });
      const old = before.find((e) => e.collection === ADDITIONS_COLLECTION && e.item === additionsItem(name));
      log(`${name}: ${summary(cut)}, ${pitches.length} sports pitches (${pitches.filter((p) => p.shape === 'lines').length} with their lines in swissTLM3D) with ${pitchFences.length} fences, ${tracks.length} running tracks, ${parksSummary(green)}, ${airports.length ? `${airports.filter((a) => a.kind === 'runway').length} runways, ${airports.filter((a) => a.kind === 'stand').length} stands of aircraft, ${airports.filter((a) => a.kind === 'light').length} lights of airports, ` : ''}${barriersSummary(barriers)}${carParksSummary(carParks)}${lanesSummary(roads)}${newerSummary(newer)}, ${formatBytes(bytes.length)}, ${((performance.now() - t0) / 1000).toFixed(1)} s${old?.sha256 === sha256 ? ', unchanged' : ''}`);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
    // also what was cut before an error
    if (done.length) {
      await replaceEntries(
        swisstopoDir,
        (current) => {
          recorded = done.filter((e) => o.isCurrent?.(e.item.slice(additionsItem('').length), current) ?? true);
          return recorded;
        },
        'osm-additions',
      );
      for (const e of done) if (!recorded.includes(e)) log(`${e.asset}: not recorded, its extract or swissTLM3D was replaced meanwhile; cut it again`);
    }
  }
  return recorded;
}

const percent = (part: number, all: number): string => `${all ? Math.round((part / all) * 100) : 0}%`;

const NAMES: Readonly<Record<PointKind, string>> = { crossing: 'crossings', 'street-lamp': 'street lamps', 'traffic-light': 'traffic lights', bench: 'benches', fountain: 'fountains', 'bus-stop': 'bus stops', 'speed-table': 'speed tables', 'speed-hump': 'speed humps', 'speed-bump': 'speed bumps', 'speed-cushion': 'speed cushions' };
const WHY: Readonly<Record<Dropped, string>> = { 'no-road': 'on no street', tunnel: 'in a tunnel', inside: 'indoors or on another floor', private: 'private', double: 'mapped twice', long: `longer than ${LONGEST_TABLE} m` };

/** The counts of a cut in words, for the log. */
function summary({ stats, areas, streets, roads }: Additions): string {
  const kinds = OBJECT_KINDS.map((k) => {
    const { kept, matched, dropped } = stats[k];
    const notes = [...(k === 'crossing' || k === 'traffic-light' || isCalming(k) ? [`${percent(matched, kept)} with their road`] : []), ...(Object.keys(dropped).length ? [`left out: ${(Object.keys(WHY) as Dropped[]).filter((w) => dropped[w]).map((w) => `${dropped[w]} ${WHY[w]}`).join(', ')}`] : [])];
    return `${kept} ${NAMES[k]}${notes.length ? ` (${notes.join('; ')})` : ''}`;
  });
  const all = Object.values(roads).reduce((a, r) => ({ stations: a.stations + r.stations, matched: a.matched + r.matched }), { stations: 0, matched: 0 });
  const count = (...of: AreaKind[]): number => areas.filter((a) => of.includes(a.kind)).length;
  return `${kinds.join(', ')}, ${count('parking')} parking areas beside ${streets.length} roads, ${count('square', 'pedestrian')} squares and pedestrian areas, ${percent(all.matched, all.stations)} of the roads and paths matched`;
}

const parksSummary = ({ parks, paths, beds, playgrounds, items, closed, other }: ParksCut): string =>
  `${parks.length} parks with ${Math.round(paths.reduce((s, p) => s + lengthOf(p.line), 0))} m of paths that swissTLM3D does not have, ${beds.length} flower beds, ${playgrounds.length} playgrounds (${playgrounds.filter((p) => !p.items).length} without equipment) and ${items.length} pieces of equipment (left out: ${closed} private, ${other} of other kinds)`;

function lanesSummary({ classes }: RoadCut): string {
  const own = classes.filter((c) => c.side === 'tlm');
  const sum = (key: 'length' | 'foundLength' | 'lanesLength'): number => own.reduce((s, c) => s + c[key], 0);
  return `lanes for ${Math.round(sum('lanesLength') / 1000)} of ${Math.round(sum('length') / 1000)} km of streets (${percent(sum('foundLength'), sum('length'))} matched)`;
}

const BARRIER_NAMES: Readonly<Record<BarrierKind, string>> = { guardrail: 'guardrails', concrete: 'concrete barriers', noise: 'noise barriers', fence: 'fences along a motorway' };

/** The barriers beside the roads, counted and in metres. */
const barriersSummary = (barriers: readonly MappedBarrier[]): string =>
  BARRIER_KINDS.map((k) => {
    const own = barriers.filter((b) => b.kind === k);
    return `${own.length} ${BARRIER_NAMES[k]} (${Math.round(own.reduce((s, b) => s + lengthOf(b.line), 0))} m), `;
  }).join('');

function newerSummary({ groups }: NewerCut): string {
  if (!groups.length) return '';
  const taken = groups.filter((g) => g.kept === null).length;
  return `, other roads than swissTLM3D at ${groups.length} places, taken at ${taken}`;
}

/** Cuts blocks of the Swiss grid out of their extracts (`osm-import cut`). */
export async function cutBlockAdditions(o: { swisstopoDir: string; blocks: readonly Block[]; roads: SourceFile; log: (line: string) => void }): Promise<ManifestEntry[]> {
  const manifest = await readManifest(o.swisstopoDir);
  const areas = o.blocks.flatMap((b): CutArea[] => {
    const extract = cutOf(manifest, b.id);
    if (!extract) {
      o.log(`${b.id}: no OpenStreetMap extract, not cut (npm run osm:import -- cut)`);
      return [];
    }
    const rect = blockRect(b);
    return [{ name: b.id, rect, read: async () => ({ map: new LocalMap(await readExtract(path.resolve(o.swisstopoDir, extract.path), frameBbox(LV95, rect, READ_MARGIN), undefined, { dates: true }), LV95), date: extract.itemDate }) }];
  });
  const roadsNow = (current: readonly ManifestEntry[]): boolean => {
    // the release that a build would read now, not only one that is still listed
    const [newest] = roadEntries(current);
    return newest?.path === o.roads.entry.path && newest.sha256 === o.roads.entry.sha256;
  };
  return cutAdditions({ ...o, areas, lv95: true, isCurrent: (block, current) => cutOf({ entries: [...current] }, block)?.sha256 === cutOf(manifest, block)?.sha256 && roadsNow(current) });
}
