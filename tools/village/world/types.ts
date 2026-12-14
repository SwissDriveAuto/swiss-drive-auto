/**
 * The world package (spec §12, "loading by distance and level of detail"):
 * the village package grown to a large area as a quadtree of terrain and
 * imagery tiles plus tiled buildings and roads, for a viewer that loads by
 * distance. Browser-safe (no Node imports): the viewer reads these types.
 *
 * Frame as in the village package (spec §4.1): x = E − E0, y = H (LN02),
 * z = −(N − N0), metres, vertices already in the world frame.
 */
import type { SourceDataset } from '../types.ts';
import type { MapManifest } from './nav-format.ts';
import type { AddressManifest } from './address-format.ts';

export const WORLD_FORMAT = 'village-twin-world';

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
 * none of it has; bit 7 when its ground (land-cover) file is built.
 */
export type WorldTerrainTile = [level: number, x: number, y: number, minY: number, maxY: number, flags: number];

export const TILE_FLAG_REFINABLE = 16;
export const TILE_FLAG_PARTLY_EMPTY = 32;
export const TILE_FLAG_EMPTY = 64;
export const TILE_FLAG_GROUND = 128;

/** A building, road or far-building tile on the grid of a given level: `[x, y, minY, maxY, count, triangles]`. */
export type WorldLayerTile = [x: number, y: number, minY: number, maxY: number, count: number, triangles: number];

export interface WorldLayer {
  /** Quadtree level whose grid this layer is cut on. */
  level: number;
  /** File of tile (x, y): the pattern with `{x}` and `{y}` replaced. */
  files: string;
  tiles: WorldLayerTile[];
}

export interface WorldManifest {
  format: typeof WORLD_FORMAT;
  version: 1;
  generator: string;
  created: string;
  /** Site origin (E0, N0) in LV95 metres; heights are LN02. The house and the start view are around it. */
  origin: { e0: number; n0: number };
  crs: { horizontal: 'EPSG:2056'; vertical: 'LN02'; frame: string };
  /** The area the package covers (the extent square), world frame. Nothing is built outside it; the viewer keeps the player inside. */
  area: { minX: number; maxX: number; minZ: number; maxZ: number };
  grid: WorldGrid;
  levels: WorldLevel[];
  /** Terrain posts per tile side (the same at every level). */
  posts: number;
  /** Terrain tiles: `terrain/{level}/{x}_{y}.glb`. */
  terrain: { files: string; tiles: WorldTerrainTile[] };
  /** Detailed buildings (LOD2, merged walls and roofs, with a building index in `extras`). */
  buildings?: WorldLayer;
  /** Far buildings: one box per building, merged, for a coarser level (see `farBuildingsCells`). */
  buildingsFar?: WorldLayer;
  /** Road and path surfaces (one mesh per tile, as in the village package). */
  roads?: WorldLayer;
  /** Road centrelines with driving profiles, one `village-twin-road-lines` file per road tile. */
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
  totals: { terrainTiles: number; terrainTriangles: number; buildings: number; buildingTriangles: number; roadTriangles: number; textureBytes: number; bytes: number };
  /** How much of the plan is built: tiles per level planned and built. */
  progress: { level: number; planned: number; built: number }[];
  sources: SourceDataset[];
  attribution: string;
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
