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

/** The strips of the skirt, from one post of the edge to the next (`used`: only from those that are drawn). */
function skirt(out: Uint16Array | Uint32Array, o: number, n: number, used?: Uint8Array): number {
  const s = n + 1;
  // each with its vertex at the skirt's foot
  const border = skirtBorder(n).flatMap(([i, j], k): [number, number][] => (used && !used[j * s + i] ? [] : [[j * s + i, s * s + k]]));
  for (let k = 0; k < border.length; k++) {
    const [a, footA] = border[k]!;
    const [b, footB] = border[(k + 1) % border.length]!;
    out[o++] = a;
    out[o++] = b;
    out[o++] = footA;
    out[o++] = b;
    out[o++] = footB;
    out[o++] = footA;
  }
  return o;
}

/**
 * How far a terrain tile may be drawn off its heights without each of its posts, so that it can be drawn with few
 * triangles (`thinTerrainIndices`).
 *
 * The tile lies in a square whose side is a power of two, cut into two right triangles; each can be cut again from its
 * right angle to the middle of its long side, down to half a cell (a right-triangulated irregular network, as Evans,
 * Kirkpatrick and Townsend describe it). The post in the middle of a long side belongs to the one or two triangles on
 * that side. Its number is the most that they lie off the heights anywhere, with everything their halves are off, so a
 * post is never left out while one that is cut later is needed, and the triangles meet without a gap.
 */
export interface ThinPosts {
  /** Cells along the side of that square. */
  side: number;
  heights: ArrayLike<number>;
  /** Per post of the square, row by row: how far its triangles lie over and under the heights at most (`code`). */
  above: Uint8Array;
  below: Uint8Array;
}

/** Lengths in a byte, eight steps to each doubling, from half a millimetre on: rounded up here, down in `most`. */
const bits = new DataView(new ArrayBuffer(4));
const CODE_FROM = (127 - 11) << 3;
const bitsOf = (metres: number): number => (bits.setFloat32(0, metres), bits.getUint32(0));
/** The highest code of what may be off by `metres` (−1: nothing may be left out). */
const most = (metres: number): number => (metres < 0 ? -1 : Math.max(0, (bitsOf(metres) >>> 20) - CODE_FROM));
function codes(metres: Float32Array): Uint8Array {
  const raw = new Uint32Array(metres.buffer, metres.byteOffset, metres.length);
  const out = new Uint8Array(metres.length);
  // (what is less than a micrometre off is rounding)
  for (let i = 0; i < raw.length; i++) if (metres[i]! > 1e-6) out[i] = Math.min(255, Math.max(1, (raw[i]! >>> 20) - CODE_FROM + (raw[i]! & 0xfffff ? 1 : 0)));
  return out;
}

/** More than any triangle is off, m: such a post is never left out. */
const ALWAYS = 1e9;

/** Per side of the square the triangles from the largest to those of one cell: the two ends of the long side of each (x, y, x, y). */
const triangleTables = new Map<number, { ends: Uint16Array; built: number }>();
function* trianglesOf(side: number, slice: number): Generator<undefined, Uint16Array, void> {
  const count = Math.max(0, side * side * 2 - 2);
  let table = triangleTables.get(side);
  if (!table) {
    const ends = new Uint16Array(count * 4);
    if (count) ends.set([side, side, 0, 0, 0, 0, side, side]);
    table = { ends, built: Math.min(2, count) };
    triangleTables.set(side, table);
  }
  const { ends } = table;
  while (table.built < count) {
    const end = Math.min(table.built + slice, count);
    for (let i = table.built; i < end; i++) {
      // Read the path from the low bits up. The bit below the leading 1 chooses this child.
      const id = i + 2;
      const child = 1 << (30 - Math.clz32(id));
      const p = ((child | (id & (child - 1))) - 2) * 4;
      const ax = ends[p]!;
      const ay = ends[p + 1]!;
      const bx = ends[p + 2]!;
      const by = ends[p + 3]!;
      const mx = (ax + bx) >> 1;
      const my = (ay + by) >> 1;
      const cx = mx + my - ay;
      const cy = my + ax - mx;
      const left = id & child;
      ends[i * 4] = left ? cx : bx;
      ends[i * 4 + 1] = left ? cy : by;
      ends[i * 4 + 2] = left ? ax : cx;
      ends[i * 4 + 3] = left ? ay : cy;
    }
    // Another tile can pick up here even if this one is unloaded before it resumes.
    table.built = end;
    yield;
  }
  return ends;
}

/** How far the middle of a cell lies over the heights where its diagonal runs from the north-west to the south-east, not as in `terrainIndices`. */
const turned = (h: ArrayLike<number>, s: number, i: number, j: number): number => (h[j * s + i]! + h[(j + 1) * s + i + 1]! - h[j * s + i + 1]! - h[(j + 1) * s + i]!) / 2;

/**
 * The posts of the edge that a tile always needs, whatever its heights: those with a shorter skirt than the others and
 * the ones beside them. Between two posts the skirt runs straight, so without them it would hang into the tunnel below.
 */
export function shortSkirtPosts({ n, skirt, skirts }: Pick<TerrainTile, 'n' | 'skirt' | 'skirts'>): number[] {
  if (!skirts) return [];
  const short = (k: number): boolean => skirts[(k + skirts.length) % skirts.length]! < skirt;
  return skirtBorder(n).flatMap(([i, j], k) => (short(k - 1) || short(k) || short(k + 1) ? [j * (n + 1) + i] : []));
}

/** Looks through all triangles of a tile at once. */
export function thinPosts(heights: ArrayLike<number>, n: number, keep?: readonly number[]): ThinPosts {
  const steps = thinPostsSteps(heights, n, keep, Infinity);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Prepare the shared table and then look through a tile, at most `slice` triangles per step. The posts in `keep` are never left out. */
export function* thinPostsSteps(heights: ArrayLike<number>, n: number, keep: readonly number[] = [], slice = 2000): Generator<undefined, ThinPosts, void> {
  const s = n + 1;
  let side = 1;
  while (side < n) side *= 2;
  const w = side + 1;
  const above = new Float32Array(w * w);
  const below = new Float32Array(w * w);
  for (const k of keep) {
    const m = Math.floor(k / s) * w + (k % s);
    above[m] = below[m] = ALWAYS;
  }
  const triangles = yield* trianglesOf(side, slice);
  const count = triangles.length / 4;
  /** The first of the smallest ones, whose halves are half a cell each. */
  const smallest = count - side * side;
  let up = 0;
  let down = 0;
  /** What the half cell whose long side runs from (ax, ay) to (bx, by) is off, if its diagonal is not that of the tile. */
  const half = (ax: number, ay: number, bx: number, by: number): void => {
    const i = Math.min(ax, bx);
    const j = Math.min(ay, by);
    if (ax < bx !== ay < by || i >= n || j >= n) return;
    const d = turned(heights, s, i, j);
    if (d > up) up = d;
    else if (-d > down) down = -d;
  };
  const look = (from: number, to: number): void => {
    for (let i = from; i >= to; i--) {
      const ax = triangles[i * 4]!;
      const ay = triangles[i * 4 + 1]!;
      const bx = triangles[i * 4 + 2]!;
      const by = triangles[i * 4 + 3]!;
      const mx = (ax + bx) >> 1;
      const my = (ay + by) >> 1;
      const cx = mx + my - ay;
      const cy = my + ax - mx;
      // (all of it beyond the tile)
      if (Math.min(ax, bx, cx) >= n || Math.min(ay, by, cy) >= n) continue;
      const m = my * w + mx;
      if (Math.max(ax, bx, cx) > n || Math.max(ay, by, cy) > n) {
        // across the edge of the tile: always cut
        above[m] = below[m] = ALWAYS;
        continue;
      }
      up = 0;
      down = 0;
      if (i >= smallest) {
        half(cx, cy, ax, ay);
        half(bx, by, cx, cy);
      } else {
        const left = ((ay + cy) >> 1) * w + ((ax + cx) >> 1);
        const right = ((by + cy) >> 1) * w + ((bx + cx) >> 1);
        up = Math.max(above[left]!, above[right]!);
        down = Math.max(below[left]!, below[right]!);
      }
      const d = (heights[ay * s + ax]! + heights[by * s + bx]!) / 2 - heights[my * s + mx]!;
      if (d > 0) up += d;
      else down -= d;
      if (up > above[m]!) above[m] = up;
      if (down > below[m]!) below[m] = down;
    }
  };
  for (let i = count - 1; i >= 0; i -= slice) {
    look(i, Math.max(0, i - slice + 1));
    yield;
  }
  return { side, heights, above: codes(above), below: codes(below) };
}

/**
 * The triangles of a terrain tile like `terrainIndices`, but as few as lie at most `above` over and `below` under those
 * (m) everywhere: far fewer over flat land, and as many as before where the land needs them. The skirt hangs from the
 * posts of the edge that are left.
 */
export function thinTerrainIndices(n: number, posts: ThinPosts, above: number, below: number): Uint16Array | Uint32Array {
  const s = n + 1;
  const w = posts.side + 1;
  const { heights } = posts;
  const [over, under] = [most(above), most(below)];
  const out = indexArray(n, n * n * 6 + 4 * n * 6);
  const used = new Uint8Array(s * s);
  let o = 0;
  const draw = (a: number, b: number, c: number): void => {
    out[o++] = a;
    out[o++] = b;
    out[o++] = c;
    used[a] = used[b] = used[c] = 1;
  };
  const cut = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void => {
    if (Math.min(ax, bx, cx) >= n || Math.min(ay, by, cy) >= n) return;
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1) {
      const mx = (ax + bx) >> 1;
      const my = (ay + by) >> 1;
      const m = my * w + mx;
      if (posts.above[m]! > over || posts.below[m]! > under) {
        cut(cx, cy, ax, ay, mx, my);
        cut(bx, by, cx, cy, mx, my);
        return;
      }
    } else if (ax < bx === ay < by) {
      // half a cell with the other diagonal: where that is too far off, both halves are here, and make the two of the tile
      const i = Math.min(ax, bx);
      const j = Math.min(ay, by);
      const d = turned(heights, s, i, j);
      if (d > above || -d > below) {
        const k = j * s + i;
        if (cx > i) draw(k, k + s, k + 1);
        else draw(k + 1, k + s, k + s + 1);
        return;
      }
    }
    draw(ay * s + ax, by * s + bx, cy * s + cx);
  };
  const { side } = posts;
  cut(0, 0, side, side, side, 0);
  cut(side, side, 0, 0, 0, side);
  return out.slice(0, skirt(out, o, n, used));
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
