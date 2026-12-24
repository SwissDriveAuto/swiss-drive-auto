/**
 * The OpenStreetMap additions of a map block: a small GeoPackage with what
 * the world build takes from OpenStreetMap beside swissTLM3D
 * (tools/map/README.md, "OpenStreetMap additions").
 */
import { DatabaseSync } from 'node:sqlite';
import { formatId } from '../lib/format-id.ts';
import type { Polygon, Rect } from '../lib/geometry.ts';
import type { P } from '../lib/polyline.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import type { LightColour, PlayItem, PointKind } from '../map/world/objects-format.ts';
import type { BarrierKind } from '../map/world/walls-format.ts';
import { readPaved, type PavedReach } from '../survey/format.ts';

export const ADDITIONS_FORMAT = formatId('osm-additions');
/** Raise it when the tables or what goes into them change: the build then asks to cut the blocks again. */
export const ADDITIONS_VERSION = 18;
/** How far the additions reach over the edge of their area, m: an object just outside can be moved into it. */
export const ADDITIONS_MARGIN = 50;

/** Roads that turn away from each other by no more than this are parallel, degrees. */
export const MATCH_ANGLE = 20;

/** The columns of the table `object`, besides `id` and `geom` (a point, the place as mapped). */
export const OBJECT_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT NOT NULL', 'uuid TEXT', 'direction REAL', 'marked INTEGER', 'shelter INTEGER', 'bench INTEGER', 'length REAL', 'width REAL', 'height REAL'] as const;

/** An object as mapped, with the road it belongs to. */
export interface MappedObject {
  kind: PointKind;
  /** `n`, `w` or `r` and the number. Several of a kind can have the same one: traffic lights per arm, bus stops per side. */
  osm: string;
  e: number;
  n: number;
  /** The swissTLM3D line of the road it is on; null for one beside the road, or when the road has no match. */
  uuid: string | null;
  /** Compass direction, degrees clockwise from north. A crossing, a speed table and the like: of its OpenStreetMap road, 0 to 180. A traffic light: the way its traffic drives. A bus stop on a one-way road, without a platform: the same. A lamp, a bench: where it points, if OpenStreetMap says so. */
  direction: number | null;
  /** A crossing: whether it is painted. */
  marked: boolean | null;
  /** A bus stop: whether it has a shelter, a bench. */
  shelter?: boolean;
  bench?: boolean;
  /** A speed table and the like: its size as mapped, m; absent where OpenStreetMap does not say it. */
  length?: number;
  width?: number;
  height?: number;
}

/** What OpenStreetMap says about a line of swissTLM3D: a row of the table `road_attr`. */
export interface RoadAttributes {
  uuid: string;
  /** All lanes, of both directions. */
  lanes: number | null;
  /** Of these, the ones in the direction of the line, where the two directions are counted. */
  forward: number | null;
  /** As tagged, m. */
  width: number | null;
  /** The widest it can be drawn beside the road next to it, m, where its lanes ask for more (road-room.ts). */
  room: number | null;
  /** The way of the traffic: 1 with the line, −1 against it, 0 both. */
  oneWay: -1 | 0 | 1;
  /** Whether the lanes are painted. */
  painted: boolean;
  /** Share of the stations of the line that have these lanes; 0 where the value is that of the road before and after it. */
  share: number;
  /** The way of OpenStreetMap that gave the lanes. */
  way: number;
  /** A carriageway of a motorway whose lanes change along the line: how many from which arc length on (the first from 0), m. */
  runs?: LaneRuns;
  /** The same carriageway in the cadastral survey: how far its paved ground reaches beside the line. Not in the file of the additions: the build adds it. */
  paved?: PavedReach;
}

/** Lane counts along a line: from each arc length up to the next one, m. */
export type LaneRuns = readonly (readonly [from: number, lanes: number])[];

/** The table with the `runs`: `uuid`, `at`, `lanes`. A file that was cut before it existed has none, and is still read. */
export const LANE_RUNS_TABLE = 'road_lanes';

/** How much of a class of roads the matching found: `tlm`, the lines of swissTLM3D that found a road of OpenStreetMap; `osm`, the other way round. Lines that meet the area, m. */
export interface MatchStats {
  side: 'tlm' | 'osm';
  kind: string;
  lines: number;
  length: number;
  /** Those that found their road along most of their length. */
  foundLines: number;
  foundLength: number;
  /** Of `length`, the roads that have a lane count, and the ones that have it from the road before and after them. */
  lanesLength: number;
  besideLength: number;
}

/** A road that found none in the other source: the `uuid` of its line, or `w` and the number of its way. */
export interface UnmatchedRoad {
  side: 'tlm' | 'osm';
  id: string;
  kind: string;
  length: number;
}

/** A place where OpenStreetMap has other roads than swissTLM3D (changed.ts): a row of the table `road_group`. */
export interface RoadGroup {
  /** Its middle and its size, m. */
  e: number;
  n: number;
  size: number;
  /** New roads and old ones that are gone, m. */
  added: number;
  gone: number;
  /** When each source saw it last: `YYYY-MM`. */
  tlm: string;
  osm: string;
  /** Why swissTLM3D stays there; null where the roads of OpenStreetMap are taken. */
  kept: string | null;
}

/** The points of a line in a package: E, N and height, one after the other. */
const pointsOf = (l: ArrayLike<number>): P[] => Array.from({ length: l.length / 3 }, (_, i): P => [l[i * 3]!, l[i * 3 + 1]!]);

const readTable = <T>(file: string, sql: string, optional?: string): T[] => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (optional && !db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(optional)) return [];
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
};

/** The places of an additions file where the two sources have other roads. */
export const readRoadGroups = (file: string): RoadGroup[] => readTable<RoadGroup>(file, 'SELECT e, n, size, added, gone, tlm, osm, kept FROM road_group ORDER BY e, n');

/** What OpenStreetMap says about the lines, by `uuid`, from the additions of one or more areas. Of two values for a line, the one that more of it has. `survey`: the cut whose paved ground beside the motorways is added. */
export function readRoadAttributes(files: readonly string[], survey?: string): Map<string, RoadAttributes> {
  const out = new Map<string, RoadAttributes>();
  for (const file of files) {
    const runs = new Map<string, [number, number][]>();
    for (const r of readTable<{ uuid: string; at: number; lanes: number }>(file, `SELECT uuid, at, lanes FROM ${LANE_RUNS_TABLE} ORDER BY uuid, at`, LANE_RUNS_TABLE)) runs.set(r.uuid, [...(runs.get(r.uuid) ?? []), [r.at, r.lanes]]);
    for (const { painted, ...r } of readTable<Omit<RoadAttributes, 'painted'> & { painted: number }>(file, 'SELECT uuid, lanes, forward, width, room, one_way AS oneWay, painted, share, way FROM road_attr ORDER BY uuid')) {
      const known = out.get(r.uuid);
      if (!known || r.share > known.share || (r.share === known.share && r.way < known.way)) out.set(r.uuid, { ...r, painted: painted === 1, ...(runs.has(r.uuid) ? { runs: runs.get(r.uuid)! } : {}) });
    }
  }
  for (const [uuid, paved] of survey ? readPaved(survey) : []) {
    const known = out.get(uuid);
    if (known) known.paved = paved;
  }
  return out;
}

/** How the roads of an additions file were matched, and the longest ones without a match. */
export const readMatching = (file: string): { classes: MatchStats[]; unmatched: UnmatchedRoad[] } => ({
  classes: readTable<MatchStats>(file, 'SELECT side, kind, lines, length, found_lines AS foundLines, found_length AS foundLength, lanes_length AS lanesLength, beside_length AS besideLength FROM road_match ORDER BY side DESC, kind'),
  unmatched: readTable<UnmatchedRoad>(file, 'SELECT side, id, kind, length FROM road_unmatched ORDER BY length DESC, id'),
});

/** The objects of an additions file in a rectangle. */
export function readObjects(file: string, rect: Rect): MappedObject[] {
  return (featuresInRect(file, 'object', ['kind', 'osm', 'uuid', 'direction', 'marked', 'shelter', 'bench', 'length', 'width', 'height'], rect) as { kind: PointKind; osm: string; uuid: string | null; direction: number | null; marked: number | null; shelter: number | null; bench: number | null; length: number | null; width: number | null; height: number | null; geom: Uint8Array }[]).map(({ geom, marked, shelter, bench, length, width, height, ...r }) => {
    const [e, n] = parseGpkg(geom).points[0]!;
    return { ...r, e: e!, n: n!, marked: marked === null ? null : marked === 1, ...(shelter ? { shelter: true } : {}), ...(bench ? { bench: true } : {}), ...(length ? { length } : {}), ...(width ? { width } : {}), ...(height ? { height } : {}) };
  });
}

/** `parking`: beside a street. `green`: a lawn, a bed or water in a square, which stays as it is. */
export type AreaKind = 'parking' | 'square' | 'pedestrian' | 'green';
/** How the cars stand to the street. */
export type Orientation = 'parallel' | 'diagonal' | 'perpendicular';

/** The columns of the table `area`, besides `id` and `geom` (a multipolygon). */
export const AREA_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT NOT NULL', 'gravel INTEGER NOT NULL', 'orientation TEXT', 'capacity INTEGER'] as const;
/** The columns of the table `parking_street`, besides `id` and `geom` (a line): a road of a street whose parking is mapped. */
export const STREET_COLUMNS = ['osm TEXT NOT NULL'] as const;

export interface MappedArea {
  kind: AreaKind;
  osm: string;
  polygons: Polygon[];
  /** Its surface is mapped as gravel or the like. */
  gravel: boolean;
  /** A parking: as mapped. */
  orientation: Orientation | null;
  capacity: number | null;
}

export interface MappedStreet {
  osm: string;
  pts: P[];
}

/** The areas of an additions file whose box meets a rectangle. */
export function readAreas(file: string, rect: Rect): MappedArea[] {
  return (featuresInRect(file, 'area', ['kind', 'osm', 'gravel', 'orientation', 'capacity'], rect) as { kind: AreaKind; osm: string; gravel: number; orientation: Orientation | null; capacity: number | null; geom: Uint8Array }[]).map(({ kind, osm, gravel, orientation, capacity, geom }) => ({ kind, osm, polygons: parseGpkg(geom).polygons, gravel: gravel === 1, orientation, capacity }));
}

/** The streets with mapped parking of an additions file whose box meets a rectangle. */
export function readParkingStreets(file: string, rect: Rect): MappedStreet[] {
  return (featuresInRect(file, 'parking_street', ['osm'], rect) as { osm: string; geom: Uint8Array }[]).flatMap(({ osm, geom }) => parseGpkg(geom).lines.map((l) => ({ osm, pts: pointsOf(l) })));
}

/** The columns of the table `pitch`, besides `id` and `geom` (a polygon). */
export const PITCH_COLUMNS = ['osm TEXT NOT NULL', 'sports TEXT NOT NULL', 'surface TEXT', 'shape TEXT NOT NULL', 'hoops INTEGER'] as const;

/** A sports pitch, of whatever sports. */
export interface MappedPitch {
  osm: string;
  /** As tagged (`soccer`, `basketball`), each once; empty where OpenStreetMap does not say it. */
  sports: string[];
  /** As tagged. */
  surface: string | null;
  /** `lines`: a rectangle of swissTLM3D, the painted lines. `area`: as OpenStreetMap has it, with the edge around the lines. */
  shape: 'lines' | 'area';
  /** How many baskets it has, as tagged; null where OpenStreetMap does not say it. */
  hoops: number | null;
  /** Closed. */
  ring: [number, number][];
}

/** The pitches of an additions file whose box meets a rectangle. */
export function readPitches(file: string, rect: Rect): MappedPitch[] {
  return (featuresInRect(file, 'pitch', ['osm', 'sports', 'surface', 'shape', 'hoops'], rect) as (Omit<MappedPitch, 'sports' | 'ring'> & { sports: string; geom: Uint8Array })[]).map(({ sports, geom, ...r }) => ({ ...r, sports: sports ? sports.split(';') : [], ring: parseGpkg(geom).polygons[0]![0]! }));
}

/** The columns of the table `pitch_fence`, besides `id` and `geom` (a line). */
export const PITCH_FENCE_COLUMNS = ['osm TEXT NOT NULL', 'height REAL'] as const;

/** A fence of wire around or beside sports courts. */
export interface MappedPitchFence {
  osm: string;
  /** As tagged, m. */
  height: number | null;
  line: P[];
}

/** The fences of courts of an additions file whose box meets a rectangle. */
export function readPitchFences(file: string, rect: Rect): MappedPitchFence[] {
  return (featuresInRect(file, 'pitch_fence', ['osm', 'height'], rect) as { osm: string; height: number | null; geom: Uint8Array }[]).flatMap(({ geom, ...r }) => parseGpkg(geom).lines.map((l) => ({ ...r, line: pointsOf(l) })));
}

/** The columns of the table `track`, besides `id` and `geom` (a polygon). */
export const TRACK_COLUMNS = ['osm TEXT NOT NULL', 'shape TEXT NOT NULL', 'surface TEXT', 'lanes INTEGER', 'width REAL'] as const;

/** A running track. */
export interface MappedTrack {
  osm: string;
  /** `area`: its paved ground. `line`: a closed line along its lanes. `strip`: an open line, as wide as its `width` or its `lanes` say, else as usual. */
  shape: 'area' | 'line' | 'strip';
  /** As tagged; null where OpenStreetMap does not say it. */
  surface: string | null;
  lanes: number | null;
  width: number | null;
  /** The outline and the holes, closed. */
  polygon: Polygon;
}

/** The running tracks of an additions file whose box meets a rectangle. */
export function readTracks(file: string, rect: Rect): MappedTrack[] {
  return (featuresInRect(file, 'track', ['osm', 'shape', 'surface', 'lanes', 'width'], rect) as (Omit<MappedTrack, 'polygon'> & { geom: Uint8Array })[]).map(({ geom, ...r }) => ({ ...r, polygon: parseGpkg(geom).polygons[0]! }));
}

/** The columns of the table `airport`, besides `id` and `geom` (a line). */
export const AIRPORT_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT NOT NULL', 'detail TEXT', 'names TEXT', 'width REAL', 'displaced_a REAL', 'displaced_b REAL', 'stopway_a REAL', 'stopway_b REAL', 'height REAL'] as const;

/** Before a runway, before a runway in bad weather (farther away), or before another taxiway. */
export type HoldingKind = 'runway' | 'ils' | 'intermediate';

/**
 * What a light is for: at the edges of a runway (red ones at its end), at the threshold, on the centre line, in the
 * touchdown zone, before the runway (`approach`), at the edges and on the centre line of a taxiway, before a runway.
 */
export type LightKind = 'edge' | 'threshold' | 'centre' | 'touchdown' | 'approach' | 'taxiway-edge' | 'taxiway-centre' | 'stop-bar' | 'guard';

export type { LightColour };

/** Something of an airport. */
export interface MappedAirport {
  /**
   * A `runway` from one end of its paving to the other, the middle line of a `taxiway`, a `holding` line across one (its
   * runway is on the left), a `stand`, whose line ends at the nose of the aircraft, a `light`, whose line goes from it 1 m
   * along its beam (both points are the same when it shines all round), a `windsock` (both points the same), a `fence`, the
   * closed outline of a `terminal`, a `hangar` or a control `tower`, or a `gate` (both points the same).
   */
  kind: 'runway' | 'taxiway' | 'holding' | 'stand' | 'light' | 'windsock' | 'fence' | 'terminal' | 'hangar' | 'tower' | 'gate';
  osm: string;
  line: P[];
  /** A runway: `hard` or `grass`. A holding line: its `HoldingKind`. A stand: `line`, or `point` when only its place is mapped. A light: its `LightKind` and its colour (`edge white`). A gate: `upper` when it is above the ground floor. */
  detail?: string;
  /** The rest only for a runway. Its names, first the one at the first point (`14/32`). */
  names?: string;
  width?: number;
  /** At its two ends: from the end to the threshold, and the paving for emergencies beyond the end, m. */
  displaced?: [number, number];
  stopway?: [number, number];
  /** A fence, m. */
  height?: number;
}

/** What an additions file has of airports, where its box meets a rectangle. */
export function readAirports(file: string, rect: Rect): MappedAirport[] {
  type Row = { kind: MappedAirport['kind']; osm: string; detail: string | null; names: string | null; width: number | null; displaced_a: number; displaced_b: number; stopway_a: number; stopway_b: number; height: number | null; geom: Uint8Array };
  return (featuresInRect(file, 'airport', AIRPORT_COLUMNS.map((c) => c.split(' ')[0]!), rect) as unknown as Row[]).flatMap(({ geom, ...r }) =>
    parseGpkg(geom).lines.map((l): MappedAirport => ({
      kind: r.kind, osm: r.osm, line: pointsOf(l), ...(r.detail === null ? {} : { detail: r.detail }),
      ...(r.kind === 'runway' ? { names: r.names!, width: r.width!, displaced: [r.displaced_a, r.displaced_b], stopway: [r.stopway_a, r.stopway_b] } : {}),
      ...(r.height === null ? {} : { height: r.height }),
    })),
  );
}

/** The columns of the table `park`, besides `id` and `geom` (a multipolygon). */
export const PARK_COLUMNS = ['source TEXT NOT NULL'] as const;

/** The ground of a public park. swissTLM3D and OpenStreetMap can both have the same one: they are painted over each other. */
export interface MappedPark {
  /** The OpenStreetMap id, or the `uuid` of swissTLM3D. */
  source: string;
  polygons: Polygon[];
}

/** The parks of an additions file whose box meets a rectangle. */
export function readParks(file: string, rect: Rect): MappedPark[] {
  return (featuresInRect(file, 'park', ['source'], rect) as { source: string; geom: Uint8Array }[]).map(({ source, geom }) => ({ source, polygons: parseGpkg(geom).polygons }));
}

/** The columns of the table `park_path`, besides `id` and `geom` (a line). */
export const PARK_PATH_COLUMNS = ['osm TEXT NOT NULL', 'surface TEXT', 'width REAL NOT NULL'] as const;

/** A piece of a path in a park that swissTLM3D does not have. */
export interface MappedParkPath {
  osm: string;
  /** As tagged; null where OpenStreetMap does not say it. */
  surface: string | null;
  /** As tagged, else as usual for its class, m. */
  width: number;
  line: P[];
}

/** The paths in parks of an additions file whose box meets a rectangle. */
export function readParkPaths(file: string, rect: Rect): MappedParkPath[] {
  return (featuresInRect(file, 'park_path', ['osm', 'surface', 'width'], rect) as { osm: string; surface: string | null; width: number; geom: Uint8Array }[]).flatMap(({ geom, ...r }) => parseGpkg(geom).lines.map((l) => ({ ...r, line: pointsOf(l) })));
}

/** The columns of the table `flower_bed`, besides `id` and `geom` (a multipolygon). */
export const FLOWER_BED_COLUMNS = ['osm TEXT NOT NULL'] as const;

export interface MappedFlowerBed {
  osm: string;
  polygons: Polygon[];
}

/** The flower beds of an additions file whose box meets a rectangle. */
export function readFlowerBeds(file: string, rect: Rect): MappedFlowerBed[] {
  return (featuresInRect(file, 'flower_bed', ['osm'], rect) as { osm: string; geom: Uint8Array }[]).map(({ osm, geom }) => ({ osm, polygons: parseGpkg(geom).polygons }));
}

/** The columns of the table `playground`, besides `id` and `geom` (a multipolygon, or a point). */
export const PLAYGROUND_COLUMNS = ['osm TEXT NOT NULL', 'surface TEXT', 'items INTEGER NOT NULL'] as const;
/** Those that are mapped as a point have a table of their own: a table has one sort of geometry. */
export const PLAYGROUND_POINTS = 'playground_point';

export interface MappedPlayground {
  osm: string;
  /** As tagged; null where OpenStreetMap does not say it. */
  surface: string | null;
  /** How many of its items are mapped, of any kind, also of those that nobody draws. */
  items: number;
  /** Its ground; empty for one that is mapped as a point. */
  polygons: Polygon[];
  /** Of a point. */
  at?: P;
}

/** The playgrounds of an additions file whose box meets a rectangle. */
export function readPlaygrounds(file: string, rect: Rect): MappedPlayground[] {
  const read = (table: string): (Omit<MappedPlayground, 'polygons' | 'at'> & { geom: Uint8Array })[] => featuresInRect(file, table, ['osm', 'surface', 'items'], rect) as ReturnType<typeof read>;
  return [...read('playground').map(({ geom, ...r }) => ({ ...r, polygons: parseGpkg(geom).polygons })), ...read(PLAYGROUND_POINTS).map(({ geom, ...r }): MappedPlayground => ({ ...r, polygons: [], at: parseGpkg(geom).points[0]! as unknown as P }))];
}

/** The columns of the table `play_item`, besides `id` and `geom` (a point, its middle). */
export const PLAY_ITEM_COLUMNS = ['osm TEXT NOT NULL', 'item TEXT NOT NULL', 'direction REAL', 'length REAL', 'width REAL', 'seats INTEGER'] as const;

/** A piece of playground equipment. */
export interface MappedPlayItem {
  osm: string;
  item: PlayItem;
  e: number;
  n: number;
  /** Compass direction along its length, degrees; a slide: the way down. Null where neither a tag nor its shape says it. */
  direction: number | null;
  /** As its shape says, m. */
  length: number | null;
  width: number | null;
  /** The seats of a swing. */
  seats: number | null;
}

/** The playground equipment of an additions file in a rectangle. */
export function readPlayItems(file: string, rect: Rect): MappedPlayItem[] {
  return (featuresInRect(file, 'play_item', ['osm', 'item', 'direction', 'length', 'width', 'seats'], rect) as (Omit<MappedPlayItem, 'e' | 'n'> & { geom: Uint8Array })[]).map(({ geom, ...r }) => {
    const [e, n] = parseGpkg(geom).points[0]!;
    return { ...r, e: e!, n: n! };
  });
}

/** The columns of the table `barrier`, besides `id` and `geom` (a line). */
export const BARRIER_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT NOT NULL', 'height REAL'] as const;

/** A guardrail, a concrete or a noise barrier near a road, or a fence along a motorway, as mapped. */
export interface MappedBarrier {
  kind: BarrierKind;
  osm: string;
  line: P[];
  /** As tagged, m. */
  height?: number;
}

/** The barriers of an additions file whose box meets a rectangle. */
export function readBarriers(file: string, rect: Rect): MappedBarrier[] {
  return (featuresInRect(file, 'barrier', ['kind', 'osm', 'height'], rect) as { kind: BarrierKind; osm: string; height: number | null; geom: Uint8Array }[]).flatMap(({ kind, osm, height, geom }) =>
    parseGpkg(geom).lines.map((l): MappedBarrier => ({ kind, osm, line: Array.from({ length: l.length / 3 }, (_, i): P => [l[i * 3]!, l[i * 3 + 1]!]), ...(height === null ? {} : { height }) })),
  );
}
