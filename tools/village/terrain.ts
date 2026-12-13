/**
 * Chunks of the village square and the terrain mesh of a chunk: a regular
 * grid of height posts in the world frame, with texture coordinates for the
 * chunk's aerial image and a skirt around the edge that hides the cracks
 * between neighbours of different resolution.
 */
import type { Rect } from '../lib/geometry.ts';
import { Mesh } from '../house/mesh.ts';
import { sample, type Grid } from './raster.ts';

/** Site origin (E0, N0), LV95 metres. */
export interface Origin {
  e0: number;
  n0: number;
}

/** World frame of spec §4.1: x = E − E0, y = H, z = −(N − N0). */
export const toWorld = (o: Origin, e: number, n: number, h: number): [number, number, number] => [e - o.e0, h, -(n - o.n0)];

/** Detail of a chunk, chosen by the distance of its centre from the site centre. */
export interface Lod {
  /** Chebyshev distance (max of |dE|, |dN|) of the chunk centre from the site centre, up to which this level applies, m. */
  within: number;
  /** Height post spacing, m. */
  spacing: number;
  /** Side of the chunk's aerial image, pixels. */
  texture: number;
}

/**
 * Default detail levels for 500 m chunks: 2 m posts and 2048 px (≈ 25 cm)
 * imagery in the central square kilometre, 4 m / 1024 px (≈ 50 cm) up to
 * 1 km out, 8 m / 512 px (≈ 1 m) beyond.
 */
export const DEFAULT_LODS: readonly Lod[] = [
  { within: 500, spacing: 2, texture: 2048 },
  { within: 1000, spacing: 4, texture: 1024 },
  { within: Infinity, spacing: 8, texture: 512 },
];

export interface ChunkPlan {
  id: string;
  col: number;
  row: number;
  /** LV95. */
  rect: Rect;
  lod: Lod;
}

/** Splits the square into equal chunks of at most `chunkSize` metres, row 0 in the north. */
export function planChunks(square: Rect, centre: { e: number; n: number }, chunkSize: number, lods: readonly Lod[] = DEFAULT_LODS): ChunkPlan[] {
  const width = square.maxE - square.minE;
  const height = square.maxN - square.minN;
  const cols = Math.max(1, Math.ceil(width / chunkSize - 1e-9));
  const rows = Math.max(1, Math.ceil(height / chunkSize - 1e-9));
  const out: ChunkPlan[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const rect: Rect = {
        minE: square.minE + (col * width) / cols,
        maxE: square.minE + ((col + 1) * width) / cols,
        maxN: square.maxN - (row * height) / rows,
        minN: square.maxN - ((row + 1) * height) / rows,
      };
      const d = Math.max(Math.abs((rect.minE + rect.maxE) / 2 - centre.e), Math.abs((rect.minN + rect.maxN) / 2 - centre.n));
      const lod = lods.find((l) => d <= l.within) ?? lods[lods.length - 1]!;
      out.push({ id: `${col}_${row}`, col, row, rect, lod });
    }
  }
  return out;
}

export interface TerrainMeshOptions {
  /** Depth of the skirt below the edge posts, m. */
  skirt?: number;
}

/**
 * Grid mesh over `rect` with posts about `spacing` apart (exactly on the
 * chunk edges, so equal neighbours share their edge heights). UV (0, 0) is
 * the north-west corner, as glTF images are stored top row first.
 */
export function terrainMesh(rect: Rect, spacing: number, heights: Grid, origin: Origin, { skirt = 20 }: TerrainMeshOptions = {}): Mesh {
  const w = rect.maxE - rect.minE;
  const h = rect.maxN - rect.minN;
  const nx = Math.max(1, Math.round(w / spacing));
  const ny = Math.max(1, Math.round(h / spacing));
  const mesh = new Mesh();
  const vertex = (i: number, j: number, drop: number): number => {
    const e = rect.minE + (i * w) / nx;
    const n = rect.maxN - (j * h) / ny;
    let height = sample(heights, e, n);
    if (Number.isNaN(height)) height = 0;
    mesh.positions.push(...toWorld(origin, e, n, height - drop));
    mesh.uvs.push(i / nx, j / ny);
    return mesh.positions.length / 3 - 1;
  };
  const stride = nx + 1;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) vertex(i, j, 0);
  const at = (i: number, j: number) => j * stride + i;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      // counter-clockwise seen from above (x east, z south)
      mesh.indices.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
    }
  }
  if (skirt > 0) {
    // walk the border clockwise seen from above; each edge gets a vertical strip hanging down
    const border: [number, number][] = [];
    for (let i = 0; i < nx; i++) border.push([i, 0]);
    for (let j = 0; j < ny; j++) border.push([nx, j]);
    for (let i = nx; i > 0; i--) border.push([i, ny]);
    for (let j = ny; j > 0; j--) border.push([0, j]);
    const low = border.map(([i, j]) => vertex(i, j, skirt));
    for (let k = 0; k < border.length; k++) {
      const a = at(...border[k]!);
      const b = at(...border[(k + 1) % border.length]!);
      const la = low[k]!;
      const lb = low[(k + 1) % border.length]!;
      mesh.indices.push(a, b, la, b, lb, la);
    }
  }
  return mesh;
}
