/**
 * The world package (`tools/map/README.md` "World package"):
 * a large area as a quadtree of terrain and imagery tiles plus tiled
 * buildings and roads, for a viewer that loads by distance. Browser-safe (no Node imports): the viewer reads these types.
 *
 * Frame (`tools/map/README.md` "Frame"): x = E − E0, y = H (LN02),
 * z = −(N − N0), metres, vertices already in the world frame.
 */
import type { SourceDataset } from '../types.ts';
import type { MapManifest } from './nav-format.ts';
import type { AddressManifest } from './address-format.ts';
import type { RailsManifest } from './rails-format.ts';
import { formatId } from '../../lib/format-id.ts';
import type { LocalFrame } from '../../lib/tmerc.ts';

export const WORLD_FORMAT = formatId('world');
/**
 * Version 1: terrain tiles are GLBs with their aerial image embedded.
 * Version 2: terrain tiles hold heights only (terrain-format.ts)
 * and the imagery is a layer of its own in two quality sets (`imagery`).
 */
export const WORLD_VERSION = 2;

/** The quadtree: roots of `rootSize` m in a grid whose north-west corner is (originE, originN); level L tiles are rootSize / 2^L. */
export interface WorldGrid {
  /** North-west corner of the root grid, LV95, m. */
  originE: number;
  originN: number;
  rootSize: number;
  /** Roots east-west and north-south. */
  cols: number;
  rows: number;
  /** Number of levels; the leaves are level `levels - 1`. */
  levels: number;
  /**
   * First root column and row (0 or negative; default 0): a national base
   * adds roots west and north of the origin without renumbering
   * the tiles already built, so roots run from x0 to cols − 1 and y0 to rows − 1.
   */
  x0?: number;
  y0?: number;
}

/** A tile address: level, column from the west and row from the north within that level's grid. */
export interface TileAddress {
  level: number;
  x: number;
  y: number;
}

/** What one level of the terrain quadtree is made of. */
export interface WorldLevel {
  level: number;
  /** Side of a tile, m. */
  size: number;
  /** Height post spacing, m (size / posts per side). */
  spacing: number;
  /** Side of a tile's aerial image, pixels. */
  texture: number;
  /** Ground size of one image pixel, m. */
  metresPerPixel: number;
  /**
   * Geometric error in the sense of 3D Tiles, m: the largest error a viewer
   * makes by drawing this level instead of the finest one (half the image
   * pixel of this level, or the post spacing's terrain error, whichever is larger).
   */
  geometricError: number;
  /** Whether the terrain of this level is fitted under the roads (only levels whose roads are drawn). */
  roadsFitted: boolean;
}

/**
 * A built terrain tile, compact: `[level, x, y, minY, maxY, flags]`. Flags:
 * bits 0–3 the children that are built (NW, NE, SW, SE); bit 4 set when all
 * children the plan has are built, so the tile may be refined; bit 5 when
 * part of the tile has no source data (shown as artificial ground); bit 6 when
 * none of it has; bit 7 when its ground (land-cover) file is built; bit 8
 * when its image of the low imagery set is built, bit 9 when its image of
 * the high set is (version 2).
 */
export type WorldTerrainTile = [level: number, x: number, y: number, minY: number, maxY: number, flags: number];

export const TILE_FLAG_REFINABLE = 16;
export const TILE_FLAG_PARTLY_EMPTY = 32;
export const TILE_FLAG_EMPTY = 64;
export const TILE_FLAG_GROUND = 128;
export const TILE_FLAG_IMAGERY_LOW = 256;
export const TILE_FLAG_IMAGERY_HIGH = 512;
/** The tile's terrain is fitted under the national roads although its level is coarser than the `roadsFitted` levels (national base). */
export const TILE_FLAG_ROADS_FITTED = 1024;
/** No aerial imagery lies under the tile: the imagery looks show the game look's ground there. */
export const TILE_FLAG_NO_IMAGERY = 2048;

/** The two quality sets of the imagery layer. */
export type ImagerySet = 'low' | 'high';

/**
 * The imagery layer (version 2): one JPEG per terrain tile and set,
 * `imagery/{set}/{level}/{x}_{y}.jpg`, the tile's square north up. The low
 * set covers the coarse levels whose pixel is about the 2 m of the canton
 * imagery or larger, everywhere; the high set the finer levels, only where
 * imagery finer than 2 m was downloaded. A tile without an image of its own
 * shows the part of its nearest ancestor's image (in the high state the
 * nearest with a high or a low image, in the low state the nearest with a
 * low one), so coarse pixels are never stored twice.
 */
export interface WorldImagery {
  /** File of a tile's image: the pattern with `{set}`, `{level}`, `{x}` and `{y}` replaced. */
  files: string;
  sets: Record<ImagerySet, { levels: number[]; tiles: number; bytes: number }>;
}

/** A building, road or far-building tile on the grid of a given level: `[x, y, minY, maxY, count, triangles]`. */
export type WorldLayerTile = [x: number, y: number, minY: number, maxY: number, count: number, triangles: number];

export interface WorldLayer {
  /** Quadtree level whose grid this layer is cut on. */
  level: number;
  /** File of tile (x, y): the pattern with `{x}` and `{y}` replaced. */
  files: string;
  tiles: WorldLayerTile[];
}

/**
 * The cadastral survey in a package: per layer made with it (`roads`: the measured widths, which also shape what is
 * fitted to the roads; `ground`; `walls`) the cantons and the days of their extracts, YYYY-MM-DD.
 */
export type SurveyRecord = Record<string, { canton: string; date: string }[]>;

/** The OpenStreetMap data added to a package: per layer that holds some, or is made from one that does, the days of the extracts, YYYY-MM-DD. */
export type OsmRecord = Record<string, string[]>;

/**
 * The source files with OpenStreetMap data behind the layers of a package, per layer: paths in the data folder of the
 * build (`swisstopo/`) with their checksums. The publisher offers them with the block (ODbL 4.6) and does not publish
 * this record.
 */
export type OsmFiles = Record<string, { path: string; sha256: string; size: number }[]>;

export interface WorldManifest {
  format: typeof WORLD_FORMAT;
  /** 1: terrain GLBs with embedded images; 2: terrain heights and the imagery layer. */
  version: 1 | 2;
  generator: string;
  created: string;
  /** Site origin (E0, N0) in LV95 metres; heights are LN02. The house and the start view are around it. */
  origin: { e0: number; n0: number };
  crs: { horizontal: 'EPSG:2056'; vertical: 'LN02'; frame: string } | { horizontal: 'local'; vertical: 'EGM2008'; frame: string; projection: LocalFrame };
  /** The area the package covers (the extent square), world frame. Nothing is built outside it; the viewer keeps the player inside. */
  area: { minX: number; maxX: number; minZ: number; maxZ: number };
  grid: WorldGrid;
  levels: WorldLevel[];
  /** Terrain posts per tile side (the same at every level). */
  posts: number;
  /** Terrain tiles: `terrain/{level}/{x}_{y}.glb` (version 1) or `.bin` (version 2, terrain-format.ts). */
  terrain: { files: string; tiles: WorldTerrainTile[] };
  /** The aerial imagery in two quality sets (version 2). */
  imagery?: WorldImagery;
  /** Detailed buildings (LOD2, merged walls and roofs, with a building index in `extras`). */
  buildings?: WorldLayer;
  /** Far buildings: one box per building, merged, for a coarser level (see `farBuildingsCells`). */
  buildingsFar?: WorldLayer;
  /** Road and path surfaces (one mesh per tile). */
  roads?: WorldLayer;
  /** Road centrelines with driving profiles, one `yourmap-road-lines` file per road tile. */
  roadLines?: WorldLayer;
  /**
   * Land cover per terrain tile for the viewer's game look (format in
   * ground-format.ts): `ground/{level}/{x}_{y}.bin`, an image of `size`²
   * pixels; the terrain tiles that have one carry TILE_FLAG_GROUND.
   */
  ground?: { files: string; size: number; tiles: number };
  /** The full-screen map's tiles, the road graph for routes and the place index for search (layer `map`, nav-format.ts). */
  map?: MapManifest;
  /** Building addresses, named and numbered roads, motorway exits and settlement areas per 1 km tile, for the viewer's location line (layer `address`, address-format.ts). */
  address?: AddressManifest;
  /**
   * Single objects on and beside the roads, one file per road tile (layer `objects`, objects-format.ts); the tiles have
   * no heights (0) and the number of objects. Only in packages built with OpenStreetMap data.
   */
  objects?: WorldLayer;
  /** Road tunnels: the portal files of the road networks (tunnels.ts); the tunnel lines themselves are in the road tiles. Absent in packages built before. */
  tunnels?: WorldTunnels;
  /** The railway tracks as paths (layer `rails`, rails-format.ts). Absent in packages built before, and without a railway. */
  rails?: RailsManifest;
  /** The walls beside the roads, one file per road tile (layer `walls`, walls-format.ts); the count is metres of wall. Only in packages built with them. */
  walls?: WorldLayer;
  /** Which build of the layers that can change a race this is (race-build.ts): one entry, in a world of joined blocks one for each block. Absent in packages built before, and while a build runs. */
  raceBuild?: RaceBuild[];
  totals: { terrainTiles: number; terrainTriangles: number; buildings: number; buildingTriangles: number; roadTriangles: number; textureBytes: number; bytes: number };
  /** How much of the plan is built: tiles per level planned and built. */
  progress: { level: number; planned: number; built: number }[];
  sources: SourceDataset[];
  /** The cadastral survey in the layers; absent in a package without it. Not in `sources`, from which the stamps of races are made. */
  survey?: SurveyRecord;
  /** The OpenStreetMap data added to the layers; absent in a package without it. Not in `sources` either. */
  osm?: OsmRecord;
  /** The source files behind the layers with OpenStreetMap data; absent in a package without it, and in a published one. */
  osmFiles?: OsmFiles;
  attribution: string;
}

/** The manifest's `tunnels` key: `yourmap-tunnels` files (the region's and the national base's) and how many portals, tunnel lines and metres of tunnel they hold. */
export interface WorldTunnels {
  files: string[];
  portals: number;
  lines: number;
  length: number;
}

/**
 * The groups of layers that can change how a race drives, each with an id of its own (race-build.ts). A group is what
 * counts in the same races, whatever the race classes are called: viewer/src/race-build.ts says in which.
 */
export type RaceGroup = 'roads' | 'tunnels' | 'terrain' | 'buildings' | 'ground' | 'objects' | 'walls' | 'rails';

/** The race build of a package or block: ids that change when what is in the files of a group changes. */
export interface RaceBuild {
  /** The south-west corner in km, `<E>-<N>`: a block's id. */
  id: string;
  /** What it covers, in the package's coordinates (LV95), m. */
  area: { minE: number; minN: number; maxE: number; maxN: number };
  /** 8 hex digits per `RaceGroup`; without the groups the package has no files of. */
  groups: Record<string, string>;
}

/** `extras` of the root node of a detailed building tile. */
export interface BuildingTileExtras {
  kind: 'buildings';
  tile: string;
  /** Per building: id, EGID(s), and its triangles in the `walls` and `roofs` meshes as [first, count]. */
  buildings: { id: string; egid?: number; egids?: number[]; walls: [number, number]; roofs: [number, number] }[];
  /** Collision groups: the triangles of each group (buildings of one sub-square of `cell` m) in `walls` and `roofs`, with its box. */
  groups: { walls: [number, number]; roofs: [number, number]; min: [number, number, number]; max: [number, number, number] }[];
}

/** Triangles per box in a far building tile: box k is triangles k·FAR_BOX_TRIANGLES … */
export const FAR_BOX_TRIANGLES = 10;
