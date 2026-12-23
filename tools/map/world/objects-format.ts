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
export const OBJECT_KINDS = ['crossing', 'street-lamp'] as const;
export type ObjectKind = (typeof OBJECT_KINDS)[number];

export interface MapObject {
  kind: string;
  /** The mapped object in OpenStreetMap: `n`, `w` or `r` and its number. Absent: a guessed object. */
  osm?: string;
  /** World frame, m. No height: it is that of the road or of the ground there. */
  x: number;
  z: number;
  /**
   * Radians clockwise from north, seen from above: the direction is (sin, −cos) in (x, z). A crossing: along the
   * road, 0 to π, as a road has two directions. A street lamp: where its light hangs, to the street; absent when no
   * street is near.
   */
  heading?: number;
  /** A crossing: false when it has no paint. */
  marked?: false;
}

export interface ObjectsFile {
  format: typeof OBJECTS_FORMAT;
  version: typeof OBJECTS_VERSION;
  objects: MapObject[];
}
