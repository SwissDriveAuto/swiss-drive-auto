/**
 * Terrain tiles of a world package since format version 2 (`tools/map/README.md`
 * "Layout"): the
 * heights of one tile's posts only, no mesh and no image. The positions,
 * texture coordinates and triangles follow from the tile's square and the
 * post count, so the viewer builds the mesh itself (the same mesh the build
 * wrote as GLB in version 1: posts row by row from the north-west corner,
 * then a skirt hanging down along the edge). The aerial imagery is a layer
 * of its own (`imagery/`). Browser-safe (no Node imports): the build writes
 * this format, the viewer reads it.
 *
 * A terrain file (`terrain/{level}/{x}_{y}.bin`, gzip-compressed) holds a
 * 24-byte header and the (n + 1)² heights as unsigned 16-bit steps above the
 * tile's lowest post, each row as differences from the post to its west (the
 * first post of a row from the first post of the row above), which makes the
 * file small after gzip. A step is (highest − lowest) / 65535, at least 1 mm:
 * under 1 cm on almost every 500 m tile, about 3 cm on a 16 km root spanning
 * 2,000 m.
 *
 * Version 2 of the file (the header's version field) adds one byte per border
 * post after the heights, in `skirtBorder` order: the skirt's depth under
 * that post as a share of the header's depth (0 to 255). The build writes it
 * only where a tile's skirt is shortened (over a road tunnel, which the skirt
 * would otherwise hang through); version 1 has the full depth everywhere.
 */

export const TERRAIN_MAGIC = 0x48545456; // "VTTH", little-endian
export const TERRAIN_HEADER_BYTES = 24;

/** A decoded terrain file. */
export interface TerrainTile {
  /** Posts per side minus one (the tile has n × n cells). */
  n: number;
  /** Depth of the skirt below the edge posts, m. */
  skirt: number;
  /** (n + 1)² heights, row by row from the north, m (LN02). */
  heights: Float32Array;
  /** Version 2: the skirt's depth under each border post (`skirtBorder` order), m; absent, `skirt` everywhere. */
  skirts?: Float32Array;
}

/**
 * Encodes a terrain tile (before gzip). `minStep`: the coarsest height step allowed, m (default 1 mm;
 * coarser steps pack smaller). `skirts`: the skirt's depth under each border post (`skirtBorder` order),
 * rounded down to a 255th of `skirt`; written (version 2) only when one is shorter than `skirt`.
 */
export function encodeTerrain(t: { n: number; skirt: number; heights: ArrayLike<number>; minStep?: number; skirts?: ArrayLike<number> }): Uint8Array {
  const count = (t.n + 1) ** 2;
  if (t.heights.length !== count) throw new Error(`terrain: ${t.heights.length} heights for ${t.n + 1}² posts`);
  const borders = 4 * t.n;
  if (t.skirts && t.skirts.length !== borders) throw new Error(`terrain: ${t.skirts.length} skirt depths for ${borders} border posts`);
  const shares = t.skirts && Array.from(t.skirts, (d) => Math.max(0, Math.min(255, Math.floor((255 * d) / t.skirt + 1e-9))));
  const shortened = shares?.some((q) => q < 255) ? shares : undefined;
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < count; k++) {
    lo = Math.min(lo, t.heights[k]!);
    hi = Math.max(hi, t.heights[k]!);
  }
  const step = Math.max((hi - lo) / 65535, t.minStep ?? 0.001);
  const out = new Uint8Array(TERRAIN_HEADER_BYTES + count * 2 + (shortened ? borders : 0));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, TERRAIN_MAGIC, true);
  dv.setUint16(4, shortened ? 2 : 1, true);
  dv.setUint16(6, t.n, true);
  dv.setFloat64(8, lo, true);
  dv.setFloat32(16, step, true);
  dv.setFloat32(20, t.skirt, true);
  const s = t.n + 1;
  const q = new Uint16Array(count);
  for (let k = 0; k < count; k++) q[k] = Math.min(65535, Math.max(0, Math.round((t.heights[k]! - lo) / step)));
  for (let j = 0; j < s; j++)
    for (let i = 0; i < s; i++) {
      const k = j * s + i;
      const prev = i > 0 ? q[k - 1]! : j > 0 ? q[k - s]! : 0;
      dv.setUint16(TERRAIN_HEADER_BYTES + k * 2, (q[k]! - prev) & 0xffff, true);
    }
  if (shortened) out.set(shortened, TERRAIN_HEADER_BYTES + count * 2);
  return out;
}

/** Decodes a terrain file (after gunzip). */
export function decodeTerrain(bytes: Uint8Array): TerrainTile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < TERRAIN_HEADER_BYTES || dv.getUint32(0, true) !== TERRAIN_MAGIC) throw new Error('not a terrain tile');
  const version = dv.getUint16(4, true);
  if (version !== 1 && version !== 2) throw new Error(`terrain tile of unknown version ${version}`);
  const n = dv.getUint16(6, true);
  const lo = dv.getFloat64(8, true);
  const step = dv.getFloat32(16, true);
  const skirt = dv.getFloat32(20, true);
  const s = n + 1;
  const borders = version === 2 ? 4 * n : 0;
  if (bytes.byteLength < TERRAIN_HEADER_BYTES + s * s * 2 + borders) throw new Error('terrain tile: too short');
  const heights = new Float32Array(s * s);
  const q = new Uint16Array(s * s);
  for (let j = 0; j < s; j++)
    for (let i = 0; i < s; i++) {
      const k = j * s + i;
      const prev = i > 0 ? q[k - 1]! : j > 0 ? q[k - s]! : 0;
      q[k] = (prev + dv.getUint16(TERRAIN_HEADER_BYTES + k * 2, true)) & 0xffff;
      heights[k] = lo + q[k]! * step;
    }
  if (!borders) return { n, skirt, heights };
  const shares = bytes.subarray(TERRAIN_HEADER_BYTES + s * s * 2, TERRAIN_HEADER_BYTES + s * s * 2 + borders);
  return { n, skirt, heights, skirts: Float32Array.from(shares, (q) => (q / 255) * skirt) };
}

/** The border posts (i, j) walked clockwise seen from above, as the skirt hangs from them: north edge west to east, then east, south, west. */
export function skirtBorder(n: number): [number, number][] {
  const border: [number, number][] = [];
  for (let i = 0; i < n; i++) border.push([i, 0]);
  for (let j = 0; j < n; j++) border.push([n, j]);
  for (let i = n; i > 0; i--) border.push([i, n]);
  for (let j = n; j > 0; j--) border.push([0, j]);
  return border;
}

/**
 * The triangles of a terrain tile of n × n cells with its skirt: the grid's
 * cells split along the north-east to south-west diagonal, counter-clockwise
 * seen from above (x east, z south), then the skirt's strips. The vertices
 * are the (n + 1)² posts row by row, then one per border post at the skirt's foot.
 */
export function terrainIndices(n: number): Uint16Array | Uint32Array {
  const border = 4 * n;
  const out = indexArray(n, n * n * 6 + border * 6);
  let o = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) o = cell(out, o, n + 1, i, j);
  skirt(out, o, n);
  return out;
}

const indexArray = (n: number, count: number): Uint16Array | Uint32Array => ((n + 1) ** 2 + 4 * n <= 65535 ? new Uint16Array(count) : new Uint32Array(count));

function cell(out: Uint16Array | Uint32Array, o: number, s: number, i: number, j: number): number {
  const k = j * s + i;
  out[o++] = k;
  out[o++] = k + s;
  out[o++] = k + 1;
  out[o++] = k + 1;
  out[o++] = k + s;
  out[o++] = k + s + 1;
  return o;
}

function skirt(out: Uint16Array | Uint32Array, o: number, n: number): number {
  const s = n + 1;
  const border = skirtBorder(n);
  for (let k = 0; k < border.length; k++) {
    const next = (k + 1) % border.length;
    const a = border[k]![1] * s + border[k]![0];
    const b = border[next]![1] * s + border[next]![0];
    out[o++] = a;
    out[o++] = b;
    out[o++] = s * s + k;
    out[o++] = b;
    out[o++] = s * s + next;
    out[o++] = s * s + k;
  }
  return o;
}

/**
 * The sides, in cells, of the square patches a terrain tile can be drawn in
 * with fewer triangles, the largest first; each divides the one before it.
 */
export const THIN_PATCHES = [50, 10] as const;

/** Per patch of one side (row by row): how far its simple shape lies above and below the posts at most, m. */
export interface PatchErrors {
  side: number;
  above: Float32Array;
  below: Float32Array;
}

/**
 * A patch in its simple shape is a fan from its middle post to every post
 * along its edge: the edge stays as it is, so patches of any shape meet
 * without a gap. Returns how far that shape is from the full grid inside,
 * for every patch of the tile and every side of `THIN_PATCHES` that fits the
 * tile: at the posts, and at the middle of every cell, where the grid's
 * diagonal can lie apart from all four posts' plane (a ridge across it).
 */
export function terrainPatchErrors(heights: ArrayLike<number>, n: number): PatchErrors[] {
  const s = n + 1;
  return THIN_PATCHES.filter((side) => n % side === 0).map((side) => {
    const m = n / side;
    const h = side / 2;
    const above = new Float32Array(m * m);
    const below = new Float32Array(m * m);
    for (let q = 0; q < m; q++)
      for (let p = 0; p < m; p++) {
        const mid = (q * side + h) * s + p * side + h;
        const c = heights[mid]!;
        const post = (a: number, b: number): number => heights[mid + b * s + a]!;
        /** The fan's height at (a, b) posts from the middle (not the middle itself). */
        const fan = (a: number, b: number): number => {
          const r = Math.max(Math.abs(a), Math.abs(b));
          // the ray from the middle through the point meets the edge between two posts
          const wide = Math.abs(a) === r;
          const along = ((wide ? b : a) / r) * h;
          const k = Math.min(h - 1, Math.floor(along));
          const at = (w: number): number => (wide ? post(Math.sign(a) * h, w) : post(w, Math.sign(b) * h));
          const edge = at(k) + (along - k) * (at(k + 1) - at(k));
          return c + (r / h) * (edge - c);
        };
        let up = 0;
        let down = 0;
        const measure = (d: number): void => {
          if (d > up) up = d;
          else if (-d > down) down = -d;
        };
        for (let b = 1 - h; b < h; b++)
          for (let a = 1 - h; a < h; a++) if (a || b) measure(fan(a, b) - post(a, b));
        // the grid splits each cell along its diagonal from the north-east to the south-west post
        for (let b = -h; b < h; b++) for (let a = -h; a < h; a++) measure(fan(a + 0.5, b + 0.5) - (post(a + 1, b) + post(a, b + 1)) / 2);
        above[q * m + p] = up;
        below[q * m + p] = down;
      }
    return { side, above, below };
  });
}

/**
 * The triangles of a terrain tile like `terrainIndices`, with every patch
 * drawn as a simple fan where that lies at most `above` over and `below`
 * under the posts (m): far fewer triangles over flat land.
 */
export function thinTerrainIndices(n: number, errors: readonly PatchErrors[], above: number, below: number): Uint16Array | Uint32Array {
  const s = n + 1;
  const out = indexArray(n, n * n * 6 + 4 * n * 6);
  let o = 0;
  const draw = (level: number, i0: number, j0: number, side: number): void => {
    const e = errors[level];
    if (!e) {
      for (let j = j0; j < j0 + side; j++) for (let i = i0; i < i0 + side; i++) o = cell(out, o, s, i, j);
      return;
    }
    for (let j = j0; j < j0 + side; j += e.side)
      for (let i = i0; i < i0 + side; i += e.side) {
        const k = (j / e.side) * (n / e.side) + i / e.side;
        if (e.above[k]! > above || e.below[k]! > below) {
          draw(level + 1, i, j, e.side);
          continue;
        }
        const mid = (j + e.side / 2) * s + i + e.side / 2;
        const corner = j * s + i;
        for (let w = 0; w < e.side; w++) {
          // north, east, south, west edge, counter-clockwise seen from above
          const edges = [corner + w + 1, corner + w, corner + (w + 1) * s + e.side, corner + w * s + e.side, corner + e.side * s + w, corner + e.side * s + w + 1, corner + w * s, corner + (w + 1) * s];
          for (let k2 = 0; k2 < 8; k2 += 2) {
            out[o++] = mid;
            out[o++] = edges[k2]!;
            out[o++] = edges[k2 + 1]!;
          }
        }
      }
  };
  draw(0, 0, 0, n);
  return out.slice(0, skirt(out, o, n));
}

/** Texture coordinates of the vertices (u east, v south, (0, 0) the north-west corner, as the images are stored top row first). */
export function terrainUvs(n: number): Float32Array {
  const s = n + 1;
  const border = skirtBorder(n);
  const out = new Float32Array((s * s + border.length) * 2);
  for (let j = 0; j < s; j++)
    for (let i = 0; i < s; i++) {
      out[(j * s + i) * 2] = i / n;
      out[(j * s + i) * 2 + 1] = j / n;
    }
  border.forEach(([i, j], k) => {
    out[(s * s + k) * 2] = i / n;
    out[(s * s + k) * 2 + 1] = j / n;
  });
  return out;
}

/** World-frame positions of the vertices of a tile whose square is `box` (x east, z south). */
export function terrainPositions(t: TerrainTile, box: { minX: number; maxX: number; minZ: number; maxZ: number }): Float32Array {
  const { n, heights, skirt, skirts } = t;
  const s = n + 1;
  const border = skirtBorder(n);
  const out = new Float32Array((s * s + border.length) * 3);
  const dx = (box.maxX - box.minX) / n;
  const dz = (box.maxZ - box.minZ) / n;
  for (let j = 0; j < s; j++)
    for (let i = 0; i < s; i++) {
      const k = j * s + i;
      out[k * 3] = box.minX + i * dx;
      out[k * 3 + 1] = heights[k]!;
      out[k * 3 + 2] = box.minZ + j * dz;
    }
  border.forEach(([i, j], k) => {
    const o = (s * s + k) * 3;
    out[o] = box.minX + i * dx;
    out[o + 1] = heights[j * s + i]! - (skirts?.[k] ?? skirt);
    out[o + 2] = box.minZ + j * dz;
  });
  return out;
}
