/**
 * The village package (spec §5.1, P2 slice): terrain chunks with draped
 * aerial imagery and building chunks as GLB files in the flat world frame
 * (spec §4.1: x = E − E0, y = H (LN02), z = −(N − N0)), listed by
 * `manifest.json`. See tools/village/README.md.
 */

/** How a road is drawn: hard surfaces are paved; natural ones are tracks, or paths when narrow. */
import { formatId } from '../lib/format-id.ts';

export type RoadSurface = 'paved' | 'track' | 'path';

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
  /** The centrelines of the drawn lines (for the viewer's driving mode); absent in packages built before it. */
  lines?: { file: string; count: number; length: number };
}

/**
 * Road chunk GLBs (since v0.12) carry two texture coordinate sets besides the
 * plain vertex colours: `TEXCOORD_0` = (u, v): u the lateral position from
 * the centreline in metres (left of the line's direction positive, the drawn
 * edge at ± (half width + shoulder)), v the distance along the line in metres;
 * `TEXCOORD_1` = (half width of the road in metres, style code), the code
 * being `ROAD_STYLE_CODES[style] * 4 + ROAD_SURFACE_CODES[surface]`.
 */
/** Width of the soft shoulder drawn beyond each side of a road, by surface, m. */
export const ROAD_SHOULDERS: Readonly<Record<RoadSurface, number>> = { paved: 0.45, track: 0.35, path: 0.25 };
export const ROAD_SURFACE_CODES: Readonly<Record<RoadSurface, number>> = { paved: 0, track: 1, path: 2 };
export const ROAD_STYLE_CODES = {
  none: 0,
  'centre-dashed': 1,
  'centre-dashed-edges': 2,
  'centre-solid-edges': 3,
  'lanes-edges': 4,
  motorway: 5,
  edges: 6,
  /** A junction patch or a round cap: no markings. */
  junction: 7,
  /** The side face of a bridge deck. */
  'deck-side': 8,
} as const;

/**
 * Added to the style code of a road vertex inside a tunnel (world packages
 * since spec v0.24): the viewer lights it like the tunnel instead of by the
 * sun. Codes below it are the plain style codes.
 */
export const ROAD_TUNNEL_CODE = 64;

/** One road or path centreline inside the square, world frame. */
export interface RoadCentreline {
  /** The swissTLM3D class (`objektart`). */
  kind: string;
  surface: RoadSurface;
  /** Drawn width, m. */
  width: number;
  /** On a bridge, dam or footbridge: `points` carry the deck heights; otherwise the heights follow the terrain only roughly. */
  carried: boolean;
  /**
   * In a tunnel (world packages since spec v0.24; absent elsewhere): the
   * profile is the tunnel's own deck under the terrain; `name` is the
   * tunnel's name where the data has one. The tube's size follows from the
   * width and shoulder (tools/village/tunnels.ts).
   */
  tunnel?: { name?: string };
  /** Flat `[x, y, z, x, y, z, …]`, world frame, rounded to centimetres. With a `profile`, y is the road surface on the centreline there. */
  points: number[];
  /**
   * The driving surface (since v0.12; absent in older packages): knots as flat
   * `[s, h, b, s, h, b, …]`, s the distance along `points` from the first one
   * (m), h the road height on the centreline (world y, m) and b the cross-fall
   * (slope towards the left of the line's direction); linear in between. The
   * surface at lateral offset u (left positive) is h + b · u, held level
   * beyond `width / 2 + shoulder`. The road meshes are built from it.
   */
  profile?: number[];
  /** Width of the soft shoulder drawn beyond each side of the road, m (since v0.12). */
  shoulder?: number;
  /**
   * Per end (first point, last point): whether the road stops dead there with
   * a round cap (no other line meets it). Absent in older files, where the
   * viewer counts the line ends meeting there; a file cut out of a larger
   * network (world package tiles, the square's edge) needs it, as a line cut
   * at the file's edge goes on in the next file.
   */
  caps?: [boolean, boolean];
  /**
   * Per end: the lateral unit offset of the drawn road's end station in the
   * world frame (x, z; towards the line's left, mitred), where two lines join;
   * null where it is the end segment's own left normal. Absent in older
   * files, where the viewer mitres joins itself.
   */
  endOffsets?: [[number, number] | null, [number, number] | null];
}

/** A junction patch: the road surface where lines meet, as drawn (a fan of triangles from the centre around the ring). */
export interface RoadJunction {
  /** Flat `[x, y, z, …]`, world frame: the centre (the node), then the ring counter-clockwise seen from above; y is the road surface. */
  points: number[];
}

/** `roads/lines.json`: every drawn road and path line, clipped to the square. */
export interface RoadLinesFile {
  format: typeof ROAD_LINES_FORMAT;
  version: 1;
  lines: RoadCentreline[];
  /** The junction patches with their node in the square (since v0.12): there the car drives on the patch. */
  junctions?: RoadJunction[];
}

export const ROAD_LINES_FORMAT = formatId('road-lines');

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
