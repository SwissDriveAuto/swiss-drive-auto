/**
 * The village package (spec §5.1, P2 slice): terrain chunks with draped
 * aerial imagery and building chunks as GLB files in the flat world frame
 * (spec §4.1: x = E − E0, y = H (LN02), z = −(N − N0)), listed by
 * `manifest.json`. See tools/village/README.md.
 */

/** Axis-aligned box in the world frame, metres. */
export interface WorldBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface TerrainChunk {
  /** Relative to the package folder. */
  file: string;
  /** Distance between height posts, m. */
  spacing: number;
  triangles: number;
  texture: { width: number; height: number; metresPerPixel: number; bytes: number };
}

export interface BuildingChunk {
  file: string;
  buildings: number;
  triangles: number;
}

export interface RoadChunk {
  file: string;
  triangles: number;
  /** Length of road and path lines drawn in the chunk, m. */
  length: number;
}

export interface VillageChunk {
  /** `<column>_<row>`, column from west, row from north. */
  id: string;
  /** Square of ground the chunk covers, world frame (x east, z south). */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bounds: WorldBounds;
  terrain: TerrainChunk;
  buildings?: BuildingChunk;
  roads?: RoadChunk;
}

/** Roads and paths of swissTLM3D in the square. */
export interface RoadSummary {
  /** Per swissTLM3D road class (`objektart`): line features drawn and their length inside the square, m. */
  classes: { kind: string; width: number; segments: number; length: number }[];
  /** Line features left out: tunnels (and lines inside buildings), and classes without a road width (ferries, car trains, via ferratas). */
  skipped: { tunnel: number; other: number };
  triangles: number;
}

export interface SourceDataset {
  dataset: string;
  collection: string;
  /** Dataset dates (years) of the tiles used. */
  dates: string[];
  tiles: number;
}

export interface VillageManifest {
  format: 'village-twin-village';
  version: 1;
  generator: string;
  created: string;
  /** Site origin (E0, N0) in LV95 metres; heights are LN02. */
  origin: { e0: number; n0: number };
  crs: { horizontal: 'EPSG:2056'; vertical: 'LN02'; frame: string };
  /** Side of the square, m; the square is centred on the origin. */
  size: number;
  chunkSize: number;
  chunks: VillageChunk[];
  totals: {
    terrainTriangles: number;
    buildingTriangles: number;
    buildings: number;
    buildingsWithEgid: number;
    /** Buildings whose roof colour was sampled from the aerial imagery (absent in packages without building colours). */
    buildingsWithRoofColour?: number;
    textureBytes: number;
  };
  sources: SourceDataset[];
  /** Absent when the package was built without swissTLM3D. */
  roads?: RoadSummary;
  attribution: string;
}

export const VILLAGE_FORMAT = 'village-twin-village';
export const ATTRIBUTION = '© swisstopo';

/** Node `extras` of a building in a building chunk GLB. */
export interface BuildingExtras {
  kind: 'building';
  /** Building id from the source (gml:id). */
  id: string;
  /** Federal building ID, when the source has one (the first, if it has several). */
  egid?: number;
  /** All federal building IDs of the volume, when it has more than one. */
  egids?: number[];
  /** Colours (sRGB `#rrggbb`) of the coloured look, also stored as vertex colours; `roofSampled` is false when the roof had no imagery under it and got the plain roof colour. */
  colours?: { wall: string; roof: string; roofSampled: boolean };
}
