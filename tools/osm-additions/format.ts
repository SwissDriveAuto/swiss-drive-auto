/**
 * The OpenStreetMap additions of a map block: a small GeoPackage with what
 * the world build takes from OpenStreetMap beside swissTLM3D
 * (tools/map/README.md, "OpenStreetMap additions").
 */
import { formatId } from '../lib/format-id.ts';
import type { Polygon, Rect } from '../lib/geometry.ts';
import type { P } from '../lib/polyline.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import type { PointKind } from '../map/world/objects-format.ts';

export const ADDITIONS_FORMAT = formatId('osm-additions');
/** Raise it when the tables or what goes into them change: the build then asks to cut the blocks again. */
export const ADDITIONS_VERSION = 3;
/** How far the additions reach over the edge of their area, m: an object just outside can be moved into it. */
export const ADDITIONS_MARGIN = 50;

/** Roads that turn away from each other by no more than this are parallel, degrees. */
export const MATCH_ANGLE = 20;

/** The columns of the table `object`, besides `id` and `geom` (a point, the place as mapped). */
export const OBJECT_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT NOT NULL', 'uuid TEXT', 'direction REAL', 'marked INTEGER', 'shelter INTEGER', 'bench INTEGER'] as const;

/** An object as mapped, with the road it belongs to. */
export interface MappedObject {
  kind: PointKind;
  /** `n`, `w` or `r` and the number. Several of a kind can have the same one: traffic lights per arm, bus stops per side. */
  osm: string;
  e: number;
  n: number;
  /** The swissTLM3D line of the road it is on; null for one beside the road, or when the road has no match. */
  uuid: string | null;
  /** Compass direction, degrees clockwise from north. A crossing: of its OpenStreetMap road, 0 to 180. A traffic light: the way its traffic drives. A bus stop on a one-way road, without a platform: the same. A lamp, a bench: where it points, if OpenStreetMap says so. */
  direction: number | null;
  /** A crossing: whether it is painted. */
  marked: boolean | null;
  /** A bus stop: whether it has a shelter, a bench. */
  shelter?: boolean;
  bench?: boolean;
}

/** The objects of an additions file in a rectangle. */
export function readObjects(file: string, rect: Rect): MappedObject[] {
  return (featuresInRect(file, 'object', ['kind', 'osm', 'uuid', 'direction', 'marked', 'shelter', 'bench'], rect) as { kind: PointKind; osm: string; uuid: string | null; direction: number | null; marked: number | null; shelter: number | null; bench: number | null; geom: Uint8Array }[]).map(({ geom, marked, shelter, bench, ...r }) => {
    const [e, n] = parseGpkg(geom).points[0]!;
    return { ...r, e: e!, n: n!, marked: marked === null ? null : marked === 1, ...(shelter ? { shelter: true } : {}), ...(bench ? { bench: true } : {}) };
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
  return (featuresInRect(file, 'parking_street', ['osm'], rect) as { osm: string; geom: Uint8Array }[]).flatMap(({ osm, geom }) => parseGpkg(geom).lines.map((l) => ({ osm, pts: Array.from({ length: l.length / 3 }, (_, i): P => [l[i * 3]!, l[i * 3 + 1]!]) })));
}
