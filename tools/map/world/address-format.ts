/**
 * The address layer of a world package (`tools/map/README.md` "Layout"): per 1 km
 * tile the building addresses, the named and numbered roads, the motorway
 * exits and the settlement areas, for the viewer's line that says where the
 * player is (`viewer/README.md` "Location and coordinates"). Browser-safe (no Node imports): the viewer reads these types.
 *
 * Coordinates are in the world frame (`tools/map/README.md` "Frame"),
 * in decimetres relative to the tile's north-west corner (x0, z0); lines and
 * rings are delta-encoded (nav-format.ts). Strings (street names, house
 * numbers, postcode and locality, route numbers, exit names) are in one table
 * per tile and referenced by index (−1: none). Names and addresses live only
 * in these private package files.
 */

import { formatId } from '../../lib/format-id.ts';

export const ADDRESS_TILE_FORMAT = formatId('address-tile');

/** Per address: x, z (dm from the tile corner), street, house number, postcode and locality (`names` indices). */
export const ADDRESS_FIELDS = 5;
/** Per road line: class (`NAV_CLASSES` index), street name, route number, municipality (`names` indices or −1), number of points in `roadGeom`. */
export const ROAD_FIELDS = 5;
/** Per exit: x, z (dm from the tile corner), kind (`EXIT_KINDS` index), number, name (`names` indices or −1). */
export const EXIT_FIELDS = 5;
/** Motorway exits (swissTLM3D Ausfahrt, Ein- und Ausfahrt) and junctions between motorways (Verzweigung). */
export const EXIT_KINDS = ['exit', 'junction'] as const;
export type ExitKind = (typeof EXIT_KINDS)[number];

/** One address tile: `nav/address/{x}_{y}.json`. */
export interface AddressTileFile {
  format: typeof ADDRESS_TILE_FORMAT;
  version: 1;
  /** North-west corner of the tile, world frame, m. */
  x0: number;
  z0: number;
  names: string[];
  addresses: number[];
  roads: number[];
  /** The road lines' points (x, z in dm from the tile corner), each line delta-encoded on its own. */
  roadGeom: number[];
  exits: number[];
  /** Settlement areas: per area its name index, then its outer ring (x, z in dm from the tile corner, delta-encoded), clipped to the tile. */
  localities: number[][];
}

/** The address layer in the manifest (`manifest.json` → `address`). */
export interface AddressManifest {
  /** Tile files: the pattern with `{x}` and `{y}` replaced. */
  files: string;
  /** Side of a tile, m. */
  size: number;
  /** North-west corner of the tile grid, world frame, m (tile (x, y) starts at originX + x·size, originZ + y·size). */
  originX: number;
  originZ: number;
  /** Tiles that exist, as `[x, y]`. */
  tiles: [number, number][];
  /** For the record: what the tiles hold (a road or a locality cut by a tile edge counts once per tile). */
  counts: { addresses: number; roads: number; exits: number; localities: number };
}
