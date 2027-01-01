/**
 * Types shared by the map build tools: road centrelines and their file, the
 * source datasets and the building node extras, in the flat world frame
 * (`tools/map/README.md` "Frame": x = E − E0, y = H (LN02),
 * z = −(N − N0)).
 */
import { formatId } from '../lib/format-id.ts';

/** How a road is drawn: hard surfaces are paved; natural ones are tracks, or paths when narrow. */
export type RoadSurface = 'paved' | 'track' | 'path';

/**
 * Road chunk GLBs carry two texture coordinate sets besides the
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
  /** Laid over a ribbon where its edge lines and verge stop (road-openings.ts): no markings; its half width is the drawn one plus 1 m. On a motorway carriageway: the second. */
  opening: 9,
  'opening-motorway': 10,
  /** The area between a motorway and its ramp (slip-lanes.ts): barred. u is the way from its middle, v the way along it in the direction of travel. A viewer from before it draws plain asphalt. */
  gore: 11,
} as const;

/**
 * Added to the style code of a road vertex inside a tunnel (world packages
 * with tunnels): the viewer lights it like the tunnel instead of by the
 * sun. Codes below it are the plain style codes.
 */
export const ROAD_TUNNEL_CODE = 64;

/**
 * Added to the style code, times the number of the lanes (`lanesCode`,
 * road-lanes.ts): the lanes in the direction of the line plus 8 times those
 * against it. Only where they are not the ones that the style has anyway (the
 * roads with more than two lanes of a build with OpenStreetMap data). A
 * motorway with both numbers has slip lanes: those of an exit are the second
 * number, those of an entry the first; the first is the larger one or equal at
 * an exit. The sum is always the number of the lanes.
 */
export const ROAD_LANES_CODE = 128;

/** Height error allowed where a quad between two stations of a road twists with a changing cross-fall, m. */
const TWIST_TOLERANCE = 0.01;
/** In how many pieces a road is drawn between two stations with the cross-falls `b0` and `b1`, `ext` m wide on each side. A viewer that lays something on the road divides it the same way. */
export const twistPieces = (b0: number, b1: number, ext: number): number => Math.max(1, Math.min(64, Math.ceil((Math.abs(b1 - b0) * ext) / 2 / TWIST_TOLERANCE)));

/** One road or path centreline inside the square, world frame. */
export interface RoadCentreline {
  /** The swissTLM3D class (`objektart`). */
  kind: string;
  surface: RoadSurface;
  /** Drawn width, m. */
  width: number;
  /** The width of its class, m, where the drawn one was measured in the cadastral survey, comes from OpenStreetMap or is that of a tunnel with two lanes: it says what kind of street it is (its rank, its parked cars and crossings). */
  classWidth?: number;
  /** Where the drawn width comes from, when not from its class: the cadastral survey, or OpenStreetMap (a tagged width, or its lanes). Absent also in older packages. */
  widthSource?: 'survey' | 'osm';
  /** The lanes painted, in the direction of the line and against it, where OpenStreetMap counts them. */
  lanes?: readonly [forward: number, backward: number];
  /** The road itself comes from OpenStreetMap; absent: from the `source` of the file. */
  source?: 'osm';
  /** On a bridge, dam or footbridge: `points` carry the deck heights; otherwise the heights follow the terrain only roughly. */
  carried: boolean;
  /**
   * In a tunnel (world packages with tunnels; absent elsewhere): the
   * profile is the tunnel's own deck under the terrain; `name` is the
   * tunnel's name where the data has one. The tube's size follows from the
   * width and shoulder (tools/map/tunnels.ts). `roof`: a low tunnel's flat
   * roof is this high over the deck, m (absent: an arch). `walkway`: the room
   * between the verge and the wall, m (absent: TUBE_WALKWAY).
   */
  tunnel?: { name?: string; roof?: number; walkway?: number };
  /** Flat `[x, y, z, x, y, z, …]`, world frame, rounded to centimetres. With a `profile`, y is the road surface on the centreline there. */
  points: number[];
  /**
   * The driving surface (absent in older packages): knots as flat
   * `[s, h, b, s, h, b, …]`, s the distance along `points` from the first one
   * (m), h the road height on the centreline (world y, m) and b the cross-fall
   * (slope towards the left of the line's direction); linear in between. The
   * surface at lateral offset u (left positive) is h + b · u, held level
   * beyond `width / 2 + shoulder`. The road meshes are built from it.
   */
  profile?: number[];
  /** Width of the soft shoulder drawn beyond each side of the road, m. */
  shoulder?: number;
  /**
   * Where the drawn road is wider or narrower than its `width` (before a
   * tunnel, and where its width changes): knots as flat `[s, by, s, by, …]`,
   * s as in `profile` and by how much further each side reaches than
   * `width / 2`, m (below 0: less far); linear in between. Absent where the
   * road has one width, and in older packages.
   */
  taper?: number[];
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
   * world frame (x, z; towards the line's left, mitred), where two lines join
   * or a tile's edge cuts the line (the same in both tiles); null where it is
   * the end segment's own left normal. Absent in older
   * files, where the viewer mitres joins itself.
   */
  endOffsets?: [[number, number] | null, [number, number] | null];
}

/** A junction patch: the road surface where lines meet, as drawn (a fan of triangles from the centre around the ring). */
export interface RoadJunction {
  /** Flat `[x, y, z, …]`, world frame: the centre (the node), then the ring counter-clockwise seen from above; y is the road surface. */
  points: number[];
}

/** A road tile file (`roads/lines/<x>_<y>.json`): the road and path lines of the tile, clipped to it. */
export interface RoadLinesFile {
  format: typeof ROAD_LINES_FORMAT;
  version: 1;
  /** Where its lines come from that do not say it themselves (absent in older packages: not known from the file). */
  source?: 'swisstopo';
  lines: RoadCentreline[];
  /** The junction patches with their node in the square: there the car drives on the patch. */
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
