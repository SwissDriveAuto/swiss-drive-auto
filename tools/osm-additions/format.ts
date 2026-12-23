/**
 * The OpenStreetMap additions of a map block: a small GeoPackage with what
 * the world build takes from OpenStreetMap beside swissTLM3D
 * (tools/map/README.md, "OpenStreetMap additions").
 */
import { formatId } from '../lib/format-id.ts';
import type { Rect } from '../lib/geometry.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import type { ObjectKind } from '../map/world/objects-format.ts';

export const ADDITIONS_FORMAT = formatId('osm-additions');
/** Raise it when the tables or what goes into them change: the build then asks to cut the blocks again. */
export const ADDITIONS_VERSION = 2;
/** How far the additions reach over the edge of their area, m: an object just outside can be moved into it. */
export const ADDITIONS_MARGIN = 50;

/** Roads that turn away from each other by no more than this are parallel, degrees. */
export const MATCH_ANGLE = 20;

/** The columns of the table `object`, besides `id` and `geom` (a point, the place as mapped). */
export const OBJECT_COLUMNS = ['kind TEXT NOT NULL', 'osm TEXT NOT NULL', 'uuid TEXT', 'direction REAL', 'marked INTEGER', 'shelter INTEGER', 'bench INTEGER'] as const;

/** An object as mapped, with the road it belongs to. */
export interface MappedObject {
  kind: ObjectKind;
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
  return (featuresInRect(file, 'object', ['kind', 'osm', 'uuid', 'direction', 'marked', 'shelter', 'bench'], rect) as { kind: ObjectKind; osm: string; uuid: string | null; direction: number | null; marked: number | null; shelter: number | null; bench: number | null; geom: Uint8Array }[]).map(({ geom, marked, shelter, bench, ...r }) => {
    const [e, n] = parseGpkg(geom).points[0]!;
    return { ...r, e: e!, n: n!, marked: marked === null ? null : marked === 1, ...(shelter ? { shelter: true } : {}), ...(bench ? { bench: true } : {}) };
  });
}
