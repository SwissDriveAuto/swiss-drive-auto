/**
 * The ground layer of a world package (`tools/map/README.md` "Layout", Ground): per terrain
 * tile a small land-cover image that the viewer's game look shades the
 * terrain from, plus, in the finest tiles, the single trees of swissTLM3D.
 * Browser-safe (no Node imports): the build writes this format, the viewer
 * reads it.
 *
 * A ground file (`ground/{level}/{x}_{y}.bin`, gzip-compressed) holds, after
 * a 16-byte header, two RGBA planes of `size` × `size` pixels (north-west
 * corner first, rows to the south, like the terrain's image) whose eight
 * channels are the share (0–255) of each surface in the pixel; whatever is
 * left is grass or meadow. Then the single trees: per tree its position in
 * the tile as two 16-bit numbers, east and south of the north-west corner in
 * 1/65536 of the tile side.
 *
 * Tiles with pixels of 8 m or less may carry a clearance plane
 * after the trees (header flag `GROUND_FLAG_CLEARANCE`): per pixel two bytes,
 * the distance from the pixel's centre to the nearest edge of (0) a drawn
 * road, track or bridge 2 m wide or more (shoulders included) or a building's
 * plan rectangle, and (1) a narrower path; negative inside, in steps of
 * `CLEARANCE_STEP` from `CLEARANCE_MIN`. The viewer keeps generated trees
 * clear of them by their crown (roads) or trunk (paths). Readers before it
 * ignore the extra bytes.
 *
 * After that may come the lawn plane (header flag `GROUND_FLAG_LAWN`), one byte per pixel: the share of it that is
 * the mown grass of a public park, always a part of the grass or, where the trees of the park stand on it, of the forest.
 * Only a look: nothing else asks for it, and it is no part of the race build (race-build.ts). Only tiles with a park have
 * it, with pixels of `LAWN_MAX_PIXEL` or less.
 *
 * Last may come the vineyard plane (header flag `GROUND_FLAG_VINES`), two bytes per pixel, one after the other for the
 * whole tile: first the share of each pixel that is planted with vines, always a part of the grass, then the direction of
 * the rows there (`rowNormal`; 0 where nothing is planted). A row is a line in the national grid (`rowAt`), so the rows of
 * two tiles, two levels or two blocks meet. As the lawn it is only a look, and only tiles with a vineyard have it, with
 * pixels of `VINES_MAX_PIXEL` or less.
 */

export const GROUND_MAGIC = 0x31475456; // "VTG1", little-endian
export const GROUND_HEADER_BYTES = 16;
/** Side of a ground image, pixels (2 m at the 500 m leaves, 62.5 m at the 16 km roots). */
export const GROUND_SIZE = 256;
/** Header flag (uint32 at byte 12): the clearance plane follows the trees. */
export const GROUND_FLAG_CLEARANCE = 1;
/** Header flag: the lawn plane follows, after the clearance plane if there is one. */
export const GROUND_FLAG_LAWN = 2;
/** The lawn of parks is stored for tiles whose pixels are at most this large, m: beyond, a park is a few pixels. */
export const LAWN_MAX_PIXEL = 16;
/** Header flag: the vineyard plane follows, after the lawn plane if there is one. */
export const GROUND_FLAG_VINES = 4;
/** Vineyards are stored for tiles whose pixels are at most this large, m, as the lawn. */
export const VINES_MAX_PIXEL = 16;
/** The rows of vines run in one of so many directions over half a turn: 180° / `DIRECTIONS` from the east against the clock. */
export const DIRECTIONS = 256;
/** From one row of vines to the next, m. */
export const ROW_SPACING = 2;
/** Clearance value 0 means this distance, m; 255 means CLEARANCE_MIN + 255 × CLEARANCE_STEP (23.875 m) or more. */
export const CLEARANCE_MIN = -8;
export const CLEARANCE_STEP = 0.125;
export const CLEARANCE_MAX = CLEARANCE_MIN + 255 * CLEARANCE_STEP;
/** Clearance is stored for tiles whose pixels are at most this large, m (finer than that the field means little for trees). */
export const CLEARANCE_MAX_PIXEL = 8;

/** The eight surface channels: plane A then plane B, RGBA each. Grass is what is left. */
export const GROUND_CHANNELS = ['forest', 'rock', 'scree', 'snow', 'water', 'wetland', 'gravel', 'asphalt'] as const;
export type GroundChannel = (typeof GROUND_CHANNELS)[number];

/**
 * The land-cover classes the build paints, with their share of each surface.
 * Sparse classes ("locker", open forest) are part grass, so the viewer also
 * plants fewer trees there.
 */
export const GROUND_CLASSES = {
  grass: {},
  forest: { forest: 1 },
  openForest: { forest: 0.5 },
  shrubForest: { forest: 0.7 },
  copse: { forest: 0.85 },
  rock: { rock: 1 },
  sparseRock: { rock: 0.55 },
  boulders: { rock: 0.4, scree: 0.6 },
  sparseBoulders: { rock: 0.2, scree: 0.35 },
  scree: { scree: 1 },
  sparseScree: { scree: 0.5 },
  snow: { snow: 1 },
  water: { water: 1 },
  wetland: { wetland: 1 },
  gravel: { gravel: 1 },
  asphalt: { asphalt: 1 },
  /** A footpath under trees: mostly hidden by the canopy from above, but no tree stands on it. */
  forestPath: { forest: 0.6, gravel: 0.4 },
  /** The paved ground beside a motorway: the asphalt of its road, without the slabs that a viewer shows on pavements and squares. The wetland in it is only the sign (nothing else has both, `isTarmac` in the shader of viewer/src/ground-material.ts); a viewer that does not know it draws slabs. */
  tarmac: { asphalt: 0.85, wetland: 0.15 },
} as const satisfies Record<string, Partial<Record<GroundChannel, number>>>;
export type GroundClass = keyof typeof GROUND_CLASSES;
export const GROUND_CLASS_IDS: readonly GroundClass[] = Object.keys(GROUND_CLASSES) as GroundClass[];

/** A decoded ground file. */
export interface GroundTile {
  size: number;
  /** Plane A (forest, rock, scree, snow) and plane B (water, wetland, gravel, asphalt), RGBA, `size`² × 4 bytes each. */
  a: Uint8Array;
  b: Uint8Array;
  /** Single trees: x, y pairs in 1/65536 of the tile side from its north-west corner (x east, y south). */
  trees: Uint16Array;
  /** Optional clearance plane, `size`² × 2 bytes: distance to roads and buildings, distance to narrow paths (see the file comment). */
  clearance?: Uint8Array;
  /** Optional: the share of mown grass, `size`² bytes. */
  lawn?: Uint8Array;
  /** Optional: the share of vineyard, `size`² bytes, then the direction of the rows, `size`² bytes. */
  vines?: Uint8Array;
}

/** The unit vector across the rows of a direction, as east and north. */
export const rowNormal = (direction: number): [e: number, n: number] => {
  const a = (direction * Math.PI) / DIRECTIONS;
  return [-Math.sin(a), Math.cos(a)];
};

/** Where a place (LV95, m) lies between the rows of a direction: a whole number is on a row, and the next one is the next row. */
export function rowAt(direction: number, e: number, n: number): number {
  const [ne, nn] = rowNormal(direction);
  return (e * ne + n * nn) / ROW_SPACING;
}

/** A clearance distance (m) as its byte. */
export const encodeClearance = (d: number): number => Math.max(0, Math.min(255, Math.round((d - CLEARANCE_MIN) / CLEARANCE_STEP)));

/**
 * Clearance channel `ch` (0 roads and buildings, 1 narrow paths) at (u, v) in
 * the tile (0–1 from its north-west corner, east and south), m: bilinear
 * between pixel centres, linear beyond the outer centres (a distance field
 * stays nearly linear there); undefined without the plane.
 */
export function clearanceAt(tile: GroundTile, u: number, v: number, ch: 0 | 1): number | undefined {
  const c = tile.clearance;
  if (!c) return undefined;
  return CLEARANCE_MIN + bilinear(tile.size, u, v, (x, y) => c[(y * tile.size + x) * 2 + ch]!) * CLEARANCE_STEP;
}

/** A value of the pixels (`at`) at (u, v) in a tile of `n` × `n` (0–1 from its north-west corner): bilinear between pixel centres, linear beyond the outer ones. */
function bilinear(n: number, u: number, v: number, at: (x: number, y: number) => number): number {
  const fx = u * n - 0.5;
  const fy = v * n - 0.5;
  const i = Math.min(n - 2, Math.max(0, Math.floor(fx)));
  const j = Math.min(n - 2, Math.max(0, Math.floor(fy)));
  const s = fx - i;
  const t = fy - j;
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * s;
  const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * s;
  return top + (bottom - top) * t;
}

/**
 * The hard ground at (u, v) in the tile (as `clearanceAt`), as the surface of a road like it: `paved` where at least
 * half of it is asphalt (roads, squares, car parks, pavements), `track` where asphalt and gravel make half (yards,
 * car parks and squares of gravel, tracks); undefined on all other ground.
 */
export function hardGroundOf(tile: GroundTile, u: number, v: number): 'paved' | 'track' | undefined {
  const [gravel, asphalt] = [2, 3].map((k) => bilinear(tile.size, u, v, (x, y) => tile.b[(y * tile.size + x) * 4 + k]!)) as [number, number];
  return asphalt >= 127.5 ? 'paved' : asphalt + gravel >= 127.5 ? 'track' : undefined;
}

/** The uncompressed bytes of a ground file. */
export function encodeGround(tile: GroundTile): Uint8Array {
  const n = tile.size * tile.size * 4;
  if (tile.a.length !== n || tile.b.length !== n) throw new Error('ground: plane size does not match');
  const c = tile.clearance;
  if (c && c.length !== tile.size * tile.size * 2) throw new Error('ground: clearance size does not match');
  const { lawn, vines } = tile;
  if (lawn && lawn.length !== tile.size * tile.size) throw new Error('ground: lawn size does not match');
  if (vines && vines.length !== tile.size * tile.size * 2) throw new Error('ground: vineyard size does not match');
  const out = new Uint8Array(GROUND_HEADER_BYTES + 2 * n + tile.trees.byteLength + (c?.length ?? 0) + (lawn?.length ?? 0) + (vines?.length ?? 0));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GROUND_MAGIC, true);
  dv.setUint16(4, tile.size, true);
  dv.setUint16(6, GROUND_CHANNELS.length, true);
  dv.setUint32(8, tile.trees.length / 2, true);
  dv.setUint32(12, (c ? GROUND_FLAG_CLEARANCE : 0) | (lawn ? GROUND_FLAG_LAWN : 0) | (vines ? GROUND_FLAG_VINES : 0), true);
  out.set(tile.a, GROUND_HEADER_BYTES);
  out.set(tile.b, GROUND_HEADER_BYTES + n);
  const trees = new DataView(out.buffer, GROUND_HEADER_BYTES + 2 * n);
  for (let i = 0; i < tile.trees.length; i++) trees.setUint16(i * 2, tile.trees[i]!, true);
  if (c) out.set(c, GROUND_HEADER_BYTES + 2 * n + tile.trees.byteLength);
  if (lawn) out.set(lawn, out.length - lawn.length - (vines?.length ?? 0));
  if (vines) out.set(vines, out.length - vines.length);
  return out;
}

/** Reads the uncompressed bytes of a ground file. */
export function decodeGround(bytes: Uint8Array): GroundTile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < GROUND_HEADER_BYTES || dv.getUint32(0, true) !== GROUND_MAGIC) throw new Error('ground: not a ground file');
  const size = dv.getUint16(4, true);
  if (dv.getUint16(6, true) !== GROUND_CHANNELS.length) throw new Error('ground: unexpected channel count');
  const count = dv.getUint32(8, true);
  const flags = dv.getUint32(12, true);
  const n = size * size * 4;
  const cn = flags & GROUND_FLAG_CLEARANCE ? size * size * 2 : 0;
  const ln = flags & GROUND_FLAG_LAWN ? size * size : 0;
  const vn = flags & GROUND_FLAG_VINES ? size * size * 2 : 0;
  if (bytes.byteLength < GROUND_HEADER_BYTES + 2 * n + count * 4 + cn + ln + vn) throw new Error('ground: file is truncated');
  const o = bytes.byteOffset + GROUND_HEADER_BYTES;
  const a = bytes.slice(GROUND_HEADER_BYTES, GROUND_HEADER_BYTES + n);
  const b = bytes.slice(GROUND_HEADER_BYTES + n, GROUND_HEADER_BYTES + 2 * n);
  const trees = new Uint16Array(count * 2);
  const tv = new DataView(bytes.buffer, o + 2 * n, count * 4);
  for (let i = 0; i < trees.length; i++) trees[i] = tv.getUint16(i * 2, true);
  const c0 = GROUND_HEADER_BYTES + 2 * n + count * 4;
  return { size, a, b, trees, ...(cn ? { clearance: bytes.slice(c0, c0 + cn) } : {}), ...(ln ? { lawn: bytes.slice(c0 + cn, c0 + cn + ln) } : {}), ...(vn ? { vines: bytes.slice(c0 + cn + ln, c0 + cn + ln + vn) } : {}) };
}

/** The bytes of a ground file without what is only a look, the lawns and the vineyards: those that the same tile has where nobody knows them. */
export function withoutLooks(bytes: Uint8Array): Uint8Array {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < GROUND_HEADER_BYTES || dv.getUint32(0, true) !== GROUND_MAGIC) return bytes;
  const flags = dv.getUint32(12, true);
  const pixels = dv.getUint16(4, true) ** 2;
  const extra = (flags & GROUND_FLAG_LAWN ? pixels : 0) + (flags & GROUND_FLAG_VINES ? 2 * pixels : 0);
  if (!extra) return bytes;
  const out = bytes.slice(0, bytes.byteLength - extra);
  new DataView(out.buffer).setUint32(12, flags & ~(GROUND_FLAG_LAWN | GROUND_FLAG_VINES), true);
  return out;
}

/** The share (0–1) of a channel at pixel (px, py) of a decoded tile. */
export function groundShare(tile: GroundTile, channel: GroundChannel, px: number, py: number): number {
  const k = GROUND_CHANNELS.indexOf(channel);
  const plane = k < 4 ? tile.a : tile.b;
  return plane[(py * tile.size + px) * 4 + (k % 4)]! / 255;
}
