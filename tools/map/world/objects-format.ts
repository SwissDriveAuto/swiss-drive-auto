/**
 * The layer `objects` of a world package: single objects beside and on the
 * road, one file per road tile (tools/map/README.md, "Street objects").
 * Browser-safe.
 */
import { formatId } from '../../lib/format-id.ts';

export const OBJECTS_FORMAT = formatId('objects');
export const OBJECTS_VERSION = 1;
export const OBJECTS_FILES = 'objects/{x}_{y}.json';

/** The kinds this build writes, in the order of a file. The ids are those of the object catalogue; a reader skips a kind that it does not know. */
export const OBJECT_KINDS = ['crossing', 'street-lamp', 'traffic-light', 'bench', 'fountain', 'bus-stop', 'speed-table', 'speed-hump', 'speed-bump', 'speed-cushion'] as const;
export type PointKind = (typeof OBJECT_KINDS)[number];

/**
 * What lifts a vehicle to slow it down, and its size where OpenStreetMap has none, m (the sources are in
 * tools/map/README.md, "Speed tables and humps"). `length`: along the road, with the ramps; `ramp`: from the road up to
 * the full height. A hump and a bump are round: all ramp. `width`: across the road, absent for the whole road.
 */
export const CALMING = {
  'speed-table': { height: 0.08, length: 8, ramp: 1.5 },
  'speed-hump': { height: 0.08, length: 4, ramp: 2 },
  'speed-bump': { height: 0.04, length: 1.5, ramp: 0.75 },
  'speed-cushion': { height: 0.07, length: 4.5, ramp: 1.2, width: 1.8 },
} as const satisfies Partial<Record<PointKind, { height: number; length: number; ramp: number; width?: number }>>;
export type CalmingKind = keyof typeof CALMING;
export const isCalming = (kind: string): kind is CalmingKind => Object.hasOwn(CALMING, kind);
/**
 * The mapped parking beside the streets (parking.ts), after the other objects: a `parking-space` is the place of one
 * car, a `parking-street` a piece of a street whose parking is mapped, so none is guessed there.
 */
export const PARKING_KINDS = ['parking-space', 'parking-street'] as const;
export type ObjectKind = PointKind | (typeof PARKING_KINDS)[number];

export interface MapObject {
  kind: string;
  /**
   * The mapped object in OpenStreetMap: `n`, `w` or `r` and its number. Absent: a guessed object. Not unique: a traffic
   * light in the middle of a junction gives one at each arm, a bus stop on the road one on each side with a platform.
   */
  osm?: string;
  /** World frame, m. No height: it is that of the road or of the ground there. */
  x: number;
  z: number;
  /**
   * Radians clockwise from north, seen from above: the direction is (sin, −cos) in (x, z). A crossing: along the
   * road, 0 to π, as a road has two directions. A street lamp: where its light hangs, to the street; absent when no
   * street is near. A traffic light: where its lights point, against the traffic it is for. A bus stop: to its street.
   * A bench: where the people on it look, to the nearest road or path. A fountain has none. A parking space: where the
   * nose of its car points. A piece of a street with mapped parking, a speed table and the like: along it, 0 to π.
   */
  heading?: number;
  /** A crossing: false when it has no paint. */
  marked?: false;
  /** A bus stop: it has a shelter, a bench. */
  shelter?: true;
  bench?: true;
  /** A piece of a street with mapped parking, a speed table and the like: how long it is, m; its place is the middle. */
  length?: number;
  /** A speed table and the like: how wide it is across the road, and how high, m. */
  width?: number;
  height?: number;
  /** The parts of a mapped object that OpenStreetMap does not have and the build made up. */
  guessed?: ('length' | 'width' | 'height')[];
}

export interface ObjectsFile {
  format: typeof OBJECTS_FORMAT;
  version: typeof OBJECTS_VERSION;
  objects: MapObject[];
}
