/**
 * The ground layer of a world package (spec §12, "game ground"): per terrain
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
 */

export const GROUND_MAGIC = 0x31475456; // "VTG1", little-endian
export const GROUND_HEADER_BYTES = 16;
/** Side of a ground image, pixels (2 m at the 500 m leaves, 62.5 m at the 16 km roots). */
export const GROUND_SIZE = 256;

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
}

/** The uncompressed bytes of a ground file. */
export function encodeGround(tile: GroundTile): Uint8Array {
  const n = tile.size * tile.size * 4;
  if (tile.a.length !== n || tile.b.length !== n) throw new Error('ground: plane size does not match');
  const out = new Uint8Array(GROUND_HEADER_BYTES + 2 * n + tile.trees.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GROUND_MAGIC, true);
  dv.setUint16(4, tile.size, true);
  dv.setUint16(6, GROUND_CHANNELS.length, true);
  dv.setUint32(8, tile.trees.length / 2, true);
  out.set(tile.a, GROUND_HEADER_BYTES);
  out.set(tile.b, GROUND_HEADER_BYTES + n);
  const trees = new DataView(out.buffer, GROUND_HEADER_BYTES + 2 * n);
  for (let i = 0; i < tile.trees.length; i++) trees.setUint16(i * 2, tile.trees[i]!, true);
  return out;
}

/** Reads the uncompressed bytes of a ground file. */
export function decodeGround(bytes: Uint8Array): GroundTile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < GROUND_HEADER_BYTES || dv.getUint32(0, true) !== GROUND_MAGIC) throw new Error('ground: not a ground file');
  const size = dv.getUint16(4, true);
  if (dv.getUint16(6, true) !== GROUND_CHANNELS.length) throw new Error('ground: unexpected channel count');
  const count = dv.getUint32(8, true);
  const n = size * size * 4;
  if (bytes.byteLength < GROUND_HEADER_BYTES + 2 * n + count * 4) throw new Error('ground: file is truncated');
  const o = bytes.byteOffset + GROUND_HEADER_BYTES;
  const a = bytes.slice(GROUND_HEADER_BYTES, GROUND_HEADER_BYTES + n);
  const b = bytes.slice(GROUND_HEADER_BYTES + n, GROUND_HEADER_BYTES + 2 * n);
  const trees = new Uint16Array(count * 2);
  const tv = new DataView(bytes.buffer, o + 2 * n, count * 4);
  for (let i = 0; i < trees.length; i++) trees[i] = tv.getUint16(i * 2, true);
  return { size, a, b, trees };
}

/** The share (0–1) of a channel at pixel (px, py) of a decoded tile. */
export function groundShare(tile: GroundTile, channel: GroundChannel, px: number, py: number): number {
  const k = GROUND_CHANNELS.indexOf(channel);
  const plane = k < 4 ? tile.a : tile.b;
  return plane[(py * tile.size + px) * 4 + (k % 4)]! / 255;
}
