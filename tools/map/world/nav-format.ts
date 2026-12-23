/**
 * The map and navigation layer of a world package (`viewer/README.md`
 * "Map and routes"): the drawing data of the full-screen map (`map/`), a routable
 * road graph and a place index for search (`nav/`). Browser-safe (no Node
 * imports): the viewer reads these types and decodes the files with the
 * helpers below.
 *
 * Coordinates are in the world frame (`tools/map/README.md` "Frame"),
 * stored as integers of a quantum (decimetres for the graph) so the JSON stays
 * small; polylines are delta-encoded (the first point absolute, then the
 * differences). Names live only in these private package files.
 */

import { formatId } from '../../lib/format-id.ts';

export const NAV_FORMAT = formatId('nav');
export const PLACES_FORMAT = formatId('places');
export const MAP_TILE_FORMAT = formatId('map-tile');

/**
 * Road classes of the graph, by code (the index). From swissTLM3D `objektart`:
 * motorway Autobahn, expressway Autostrasse, ramp Einfahrt / Ausfahrt,
 * road10 / road8 / road6 / road4 / road3 the "10m" … "3m Strasse",
 * link Verbindung, access Zufahrt / Dienstzufahrt (a motorway access road, a
 * `Zufahrt` of a Hochleistungsstrasse, is road6), square Platz / Raststaette,
 * path2 "2m Weg", path1 "1m Weg" and the path fragments, trail Markierte Spur.
 */
export const NAV_CLASSES = ['motorway', 'expressway', 'ramp', 'road10', 'road8', 'road6', 'road4', 'link', 'road3', 'access', 'square', 'path2', 'path1', 'trail'] as const;
export type NavClass = (typeof NAV_CLASSES)[number];

/** The class of a road by its `objektart` (but for the access roads of a motorway, which are road6: nav-class.ts). */
export const CLASS_OF: Readonly<Record<string, NavClass>> = {
  Autobahn: 'motorway',
  Autostrasse: 'expressway',
  Einfahrt: 'ramp',
  Ausfahrt: 'ramp',
  '10m Strasse': 'road10',
  '8m Strasse': 'road8',
  '6m Strasse': 'road6',
  '4m Strasse': 'road4',
  Verbindung: 'link',
  '3m Strasse': 'road3',
  Zufahrt: 'access',
  Dienstzufahrt: 'access',
  Platz: 'square',
  Raststaette: 'square',
  '2m Weg': 'path2',
  '2m Wegfragment': 'path1',
  '1m Weg': 'path1',
  '1m Wegfragment': 'path1',
  'Markierte Spur': 'trail',
};

/** Edge flags. `car`: cars may drive there; `oneway`: cars only in the edge's direction (from → to); `foot`: walkers may use it; `roundabout`: part of a roundabout. */
export const NAV_FLAG = { car: 1, oneway: 2, tunnel: 4, bridge: 8, foot: 16, roundabout: 32 } as const;

/** Driving speed per class, km/h (a plain estimate for the fastest route; swissTLM3D has no speed limits). */
export const CAR_SPEED_KMH: Readonly<Record<NavClass, number>> = {
  motorway: 110,
  expressway: 90,
  ramp: 55,
  road10: 70,
  road8: 65,
  road6: 55,
  road4: 45,
  link: 35,
  road3: 28,
  access: 18,
  square: 12,
  path2: 10,
  path1: 6,
  trail: 4,
};
/** Walking speed, km/h (the same everywhere: the shortest walk is the fastest). */
export const FOOT_SPEED_KMH = 4.5;

/**
 * `nav/graph.json`: the road and path network of the whole area as a graph.
 * Nodes are the line ends of swissTLM3D (where lines meet); edges are the
 * lines between them, with their simplified geometry for drawing the route.
 */
export interface NavGraphFile {
  format: typeof NAV_FORMAT;
  version: 1;
  /** Node positions, world frame, decimetres: x0, z0, x1, z1, … */
  nodes: number[];
  /** Per edge, `EDGE_FIELDS` numbers: from node, to node, class code, flags, name index (−1: none), length (dm, along the line on the ground). */
  edges: number[];
  /** Points per edge in `geom`. */
  counts: number[];
  /** Edge geometry from its from node to its to node, decimetres: per edge the first point (x, z, y) absolute, then the differences. y is the line's own height (LN02). */
  geom: number[];
  /** Street names (an edge's name index points here). */
  names: string[];
}
export const EDGE_FIELDS = 6;

/** Place kinds of the search index, by code. */
export const PLACE_KINDS = ['town', 'locality', 'station', 'stop', 'pier', 'lift', 'street'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** One place: name, kind code, world x and z (m, rounded), a rank (settlements: population class 0–6; streets: length, m; stops: 0) and an optional area (the street's municipality). */
export type Place = [name: string, kind: number, x: number, z: number, rank: number, area?: string];

/** `nav/places.json`: names to search for. */
export interface PlacesFile {
  format: typeof PLACES_FORMAT;
  version: 1;
  /** The LV95 point (m) the places' x (east) and z (south) count from; absent in a package's own index (the package's origin). */
  origin?: { e0: number; n0: number };
  places: Place[];
}

/** Line classes of the map tiles, drawn in this order (later on top). */
export const MAP_LINE_CLASSES = ['stream', 'trail', 'path', 'track', 'tunnel', 'minor', 'road', 'main', 'major', 'ramp', 'expressway', 'motorway', 'cable', 'railtunnel', 'rail', 'border'] as const;
export type MapLineClass = (typeof MAP_LINE_CLASSES)[number];
/** Area classes of the map tiles, drawn in this order. */
export const MAP_AREA_CLASSES = ['rock', 'scrub', 'forest', 'water', 'building'] as const;
export type MapAreaClass = (typeof MAP_AREA_CLASSES)[number];

/** One level of the map tiles. */
export interface MapLevel {
  /** Side of a tile, m. */
  size: number;
  /** Coordinate unit of its tiles, m. */
  quantum: number;
  /** The viewer uses this level while one screen pixel covers at least this many metres. */
  minMetresPerPixel: number;
  /** Tile files: the pattern with `{x}` and `{y}` replaced. */
  files: string;
  /** Tiles that exist (column from the west, row from the north), as `[x, y]`. */
  tiles: [number, number][];
}

/** The map and navigation files of a world package (`manifest.json` → `map`). */
export interface MapManifest {
  /** North-west corner of the map tile grid, world frame, m. */
  originX: number;
  originZ: number;
  levels: MapLevel[];
  /** The graph and the place index, relative to the package. */
  graph: string;
  places: string;
  /**
   * The national border on its own, for the minimap: map tile files (`MapTileFile`, only the line class `border`),
   * relative to the package. Absent where no border runs through the package, and in older packages.
   */
  border?: string[];
  /** Counts for the record: graph nodes and edges, places by kind. */
  counts: { nodes: number; edges: number; places: Partial<Record<PlaceKind, number>> };
}

/**
 * One map tile: polylines and polygons of its square (clipped to it with a
 * small margin), in units of `q` relative to the tile's north-west corner
 * (x0, z0), delta-encoded. A polygon is a list of rings (outer first, holes after).
 */
export interface MapTileFile {
  format: typeof MAP_TILE_FORMAT;
  version: 1;
  x0: number;
  z0: number;
  q: number;
  lines: Partial<Record<MapLineClass, number[][]>>;
  areas: Partial<Record<MapAreaClass, number[][][]>>;
}

/** Delta-encodes points (`dims` numbers each, already integers). */
export function deltaEncode(points: readonly number[], dims: number): number[] {
  const out = new Array<number>(points.length);
  for (let i = 0; i < points.length; i++) out[i] = i < dims ? points[i]! : points[i]! - points[i - dims]!;
  return out;
}

/** The inverse of `deltaEncode`, scaled by `scale` and shifted by `offset` per dimension. */
export function deltaDecode(data: readonly number[], dims: number, scale = 1, offset: readonly number[] = [], into?: Float64Array | Float32Array): Float64Array | Float32Array {
  const out = into ?? new Float64Array(data.length);
  const acc = new Array<number>(dims).fill(0);
  for (let i = 0; i < data.length; i++) {
    const d = i % dims;
    acc[d]! += data[i]!;
    out[i] = acc[d]! * scale + (offset[d] ?? 0);
  }
  return out;
}

/** Folds a name for search: lower case, accents removed (é → e, ü → u), apostrophes and dashes as spaces. */
export function foldName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`´\-–./,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
