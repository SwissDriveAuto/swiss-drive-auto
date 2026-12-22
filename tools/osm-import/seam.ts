/**
 * The ground of a strip across the border, without a step where swisstopo's
 * heights end and the open data begins. Only the open data changes:
 *
 * 1. It is moved by its offset to swissALTI3D, measured where both exist
 *    (`measureOffsets`): per square kilometre, once for open ground and once
 *    for forest, as GLO-30 shows the tree tops there, about 10 m above the
 *    ground; and per lake.
 * 2. What still differs along the edge of the Swiss heights is added in full
 *    beside it and fades out over `SEAM_BLEND` m (`joinHeights`).
 */
import { CELL_SIZE } from '../lib/blocks.ts';
import type { Converter } from '../lib/crs.ts';
import type { Rect } from '../lib/geometry.ts';
import type { RasterTile } from '../map/sources.ts';
import { Mosaic } from '../map/world/mosaic.ts';
import { bareGround, BUILT_UP, sampleRaster, TREES, type Raster } from './rasters.ts';

/** The resolution the map build reads its finest terrain at, m. */
export const GROUND_GSD = 2;
/** The distance from the Swiss heights over which the open data goes back to its own, m. */
export const SEAM_BLEND = 300;

/** Pixels of the lattice per side of a cell. */
const SIDE = CELL_SIZE / GROUND_GSD;
const keyOf = (e: number, n: number): string => `${Math.floor(e / CELL_SIZE)},${Math.floor(n / CELL_SIZE)}`;
type Heights = (e: number, n: number) => number;

/** A pixel at the edge of the Swiss heights: its middle and its height. */
export type EdgePoint = readonly [e: number, n: number, h: number];

/** swisstopo's heights in one lattice of `GROUND_GSD`, read by the map build's own reader; NaN in the holes of a file. */
export class SwissGround {
  private readonly cells: ReadonlyMap<string, Float32Array>;

  private constructor(cells: ReadonlyMap<string, Float32Array>) {
    this.cells = cells;
  }

  static async read(tiles: readonly RasterTile[]): Promise<SwissGround> {
    const cells = new Map<string, Float32Array>();
    const mosaic = new Mosaic(tiles, 'height');
    try {
      for (const { rect } of tiles) {
        const key = keyOf(rect.minE, rect.minN);
        if (cells.has(key)) continue;
        const { grid } = await mosaic.read(rect, GROUND_GSD);
        const heights = new Float32Array(SIDE * SIDE);
        for (let r = 0; r < SIDE; r++)
          for (let c = 0; c < SIDE; c++) {
            const [e, n] = [rect.minE + (c + 0.5) * GROUND_GSD, rect.minN + (r + 0.5) * GROUND_GSD];
            heights[r * SIDE + c] = grid.data[Math.floor((grid.maxN - n) / grid.res) * grid.width + Math.floor((e - grid.minE) / grid.res)]!;
          }
        cells.set(key, heights);
      }
    } finally {
      await mosaic.closeAll();
    }
    return new SwissGround(cells);
  }

  /** The height of a pixel, counted from the origin of the grid; NaN without data. */
  private at(c: number, r: number): number {
    const [e, n] = [Math.floor(c / SIDE), Math.floor(r / SIDE)];
    return this.cells.get(`${e},${n}`)?.[(r - n * SIDE) * SIDE + c - e * SIDE] ?? Number.NaN;
  }

  /** The pixels where the open data goes on: beside a hole, or beside one of the cells it fills (`beyond`). */
  edge(beyond: ReadonlySet<string>): EdgePoint[] {
    const out: EdgePoint[] = [];
    for (const [key, heights] of this.cells) {
      const [e, n] = key.split(',').map((v) => Number(v) * SIDE) as [number, number];
      const empty = (c: number, r: number): boolean => {
        if (c >= 0 && r >= 0 && c < SIDE && r < SIDE) return Number.isNaN(heights[r * SIDE + c]!);
        const beside = `${Math.floor((e + c) / SIDE)},${Math.floor((n + r) / SIDE)}`;
        // another cell of the country may only not have been read
        return this.cells.has(beside) ? Number.isNaN(this.at(e + c, n + r)) : beyond.has(beside);
      };
      for (let r = 0; r < SIDE; r++)
        for (let c = 0; c < SIDE; c++) {
          const h = heights[r * SIDE + c]!;
          if (!Number.isNaN(h) && (empty(c - 1, r) || empty(c + 1, r) || empty(c, r - 1) || empty(c, r + 1))) out.push([(e + c + 0.5) * GROUND_GSD, (n + r + 0.5) * GROUND_GSD, h]);
        }
    }
    return out;
  }

  /**
   * The ground as the map shows it: these heights where there are any, also
   * beyond the border, and the open data (`open`) elsewhere and in their
   * holes. Buildings and roads stand on this one. Holes are filled pixel by
   * pixel as in `filledHeights`, so heights between two pixels agree too, also
   * across the edge of a cell.
   */
  joined(open: Heights): Heights {
    const at = (c: number, r: number): number => {
      const h = this.at(c, r);
      return Number.isNaN(h) ? open((c + 0.5) * GROUND_GSD, (r + 0.5) * GROUND_GSD) : h;
    };
    return (e, n) => {
      const [x, y] = [e / GROUND_GSD - 0.5, n / GROUND_GSD - 0.5];
      const [c, r] = [Math.floor(x), Math.floor(y)];
      // no file at any of the four pixels
      if (![0, 1].some((i) => [0, 1].some((j) => this.cells.has(`${Math.floor((c + i) / SIDE)},${Math.floor((r + j) / SIDE)}`)))) return open(e, n);
      const [tx, ty] = [x - c, y - r];
      return (at(c, r) * (1 - tx) + at(c + 1, r) * tx) * (1 - ty) + (at(c, r + 1) * (1 - tx) + at(c + 1, r + 1) * tx) * ty;
    };
  }
}

/** Half the side of the square the share of trees is taken over, m: GLO-30 blurs the edge of a forest. */
const TREE_REACH = 30;

/** The share (0–255) of set pixels in the square of `TREE_REACH` round each pixel of a mask; `gsd`: the size of a pixel, m. */
export function treeShare(mask: Uint8Array, width: number, height: number, gsd: number): Uint8Array {
  const reach = Math.round(TREE_REACH / gsd);
  const out = new Uint8Array(width * height);
  // per column the set pixels in the rows round the current one, moved on row by row
  const column = new Uint32Array(width);
  const add = (row: number, sign: number): void => {
    if (row >= 0 && row < height) for (let c = 0; c < width; c++) column[c]! += sign * mask[row * width + c]!;
  };
  for (let r = 0; r < reach; r++) add(r, 1);
  for (let r = 0; r < height; r++) {
    add(r + reach, 1);
    add(r - reach - 1, -1);
    const rows = Math.min(height, r + reach + 1) - Math.max(0, r - reach);
    let sum = 0;
    for (let c = 0; c < reach; c++) sum += column[c] ?? 0;
    for (let c = 0; c < width; c++) {
      sum += (column[c + reach] ?? 0) - (column[c - reach - 1] ?? 0);
      out[r * width + c] = Math.round((255 * sum) / (rows * (Math.min(width, c + reach + 1) - Math.max(0, c - reach))));
    }
  }
  return out;
}

/** The lakes of a surface model: a raster with the number of the lake at its pixels and at those of its shore (0: none), and the height of each by its number. */
export interface Lakes {
  raster: Raster;
  levels: readonly number[];
}

/** Finds the lakes of a surface model: GLO-30 gives still water one exact height, which no other ground has. */
export function stillWater(surface: Raster): Lakes {
  const { width, height, data } = surface;
  const water = new Uint8Array(width * height);
  for (let r = 1; r + 1 < height; r++)
    for (let c = 1; c + 1 < width; c++) {
      const h = data[r * width + c]!;
      let flat = true;
      for (let y = -1; y <= 1 && flat; y++) for (let x = -1; x <= 1; x++) if (data[(r + y) * width + c + x] !== h) flat = false;
      // the whole flat square is water
      if (flat) for (let y = -1; y <= 1; y++) water.fill(1, (r + y) * width + c - 1, (r + y) * width + c + 2);
    }
  // lakes apart can have the same height, so each gets a number of its own
  const ids = new Float32Array(width * height);
  const levels = [Number.NaN];
  for (let start = 0; start < water.length; start++) {
    if (!water[start] || ids[start]) continue;
    const id = levels.push(data[start]!) - 1;
    const todo = [start];
    ids[start] = id;
    for (let i = todo.pop(); i !== undefined; i = todo.pop())
      for (const [k, inside] of [[i - 1, i % width > 0], [i + 1, i % width < width - 1], [i - width, true], [i + width, true]] as const)
        if (inside && water[k] && !ids[k] && data[k] === levels[id]) {
          ids[k] = id;
          todo.push(k);
        }
  }
  // and one pixel of its shore
  for (let r = 0, i = 0; r < height; r++)
    for (let c = 0; c < width; c++, i++) {
      if (!water[i]) continue;
      for (let y = Math.max(0, r - 1); y <= Math.min(height - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(width - 1, c + 1); x++) if (!water[y * width + x]) ids[y * width + x] = ids[i]!;
    }
  return { raster: { ...surface, bands: 1, data: ids }, levels };
}

/** How much of a point is lake (0–1, falling to 0 over one pixel beside the shore), and how much of it each lake, by its number: between two that lie close together both count. */
export interface LakePoint {
  share: number;
  of: ReadonlyMap<number, number>;
}

/** A point without a lake. */
export const NO_LAKE: LakePoint = { share: 0, of: new Map() };

export function lakeAt({ raster }: Lakes, x: number, y: number): LakePoint {
  const [fx, fy] = [(x - raster.x0) / raster.dx - 0.5, (raster.y0 - y) / raster.dy - 0.5];
  const [c, r] = [Math.floor(fx), Math.floor(fy)];
  let share = 0;
  let of: Map<number, number> | undefined;
  for (let j = 0; j <= 1; j++)
    for (let i = 0; i <= 1; i++) {
      if (c + i < 0 || r + j < 0 || c + i >= raster.width || r + j >= raster.height) continue;
      const id = raster.data[(r + j) * raster.width + c + i]!;
      const w = Math.abs(1 - i - (fx - c)) * Math.abs(1 - j - (fy - r));
      if (!id || w === 0) continue;
      share += w;
      of ??= new Map();
      of.set(id, (of.get(id) ?? 0) + w);
    }
  return of ? { share: Math.min(1, share), of } : NO_LAKE;
}

/** The open data the offsets are measured on. */
export interface OpenSources {
  crs: Converter;
  /** The surface model as it comes, and its lakes (`stillWater`). */
  surface: Raster;
  lakes: Lakes;
  /** Added to its heights to come near LN02, m. */
  lift: number;
  /** The class of ESA WorldCover at a point. */
  cover: (e: number, n: number) => number;
}

export interface Offsets {
  /** What to add to the open height at a point with this share of trees and of lake, m. */
  at(e: number, n: number, trees: number, lake: LakePoint): number;
  /** The open height without an offset, m. */
  raw: Heights;
  /** Smallest and largest offset used so far, m; undefined where none was measured. */
  range(kind: 'open' | 'forest'): [number, number] | undefined;
}

/** Distance between the points the offset is measured at, m. */
const OFFSET_STEP = 50;
/** Ground with a share of trees up to the first counts as open, from the second on as forest. */
const OPEN_SHARE = 0.1;
const FOREST_SHARE = 0.9;
/** The offset of a square kilometre is the median of the points within the first of these distances that has enough of them, km. */
const OFFSET_REACHES = [3, 6];
const OFFSET_POINTS = 100;
/** The Swiss files this far from a cell can change its height, km: the offset at a point lies between those of the next cells. */
export const OFFSET_MARGIN = Math.max(...OFFSET_REACHES) + 1;

const median = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1]!;

/**
 * Measures how far the open heights lie from the Swiss ones, in all of
 * `tiles`. The offset at a place depends only on what lies within
 * `OFFSET_MARGIN` of it, so blocks imported one by one get the same: hence
 * nothing from the OpenStreetMap extract is used here, and built-up ground,
 * whose roofs are taken off with it, is left out.
 */
export async function measureOffsets(tiles: readonly RasterTile[], { crs, surface, lakes, lift, cover }: OpenSources): Promise<Offsets> {
  const smooth = bareGround(surface, () => 0);
  const raw: Heights = (e, n) => {
    const g = crs.toWgs84({ e, n });
    return sampleRaster(smooth, g.lon, g.lat, 0, true) + lift;
  };
  const found = { open: new Map<string, number[]>(), forest: new Map<string, number[]>() };
  const water = new Map<number, number[]>();
  const put = <K>(map: Map<K, number[]>, key: K, v: number): void => {
    const list = map.get(key);
    if (list) list.push(v);
    else map.set(key, [v]);
  };
  const classify = (e: number, n: number): 'open' | 'forest' | undefined => {
    let [trees, all] = [0, 0];
    for (let y = -TREE_REACH; y <= TREE_REACH; y += TREE_REACH / 2)
      for (let x = -TREE_REACH; x <= TREE_REACH; x += TREE_REACH / 2) {
        const c = cover(e + x, n + y);
        if (c === BUILT_UP) return undefined;
        if (c === TREES) trees++;
        all++;
      }
    return trees <= all * OPEN_SHARE ? 'open' : trees >= all * FOREST_SHARE ? 'forest' : undefined;
  };
  const mosaic = new Mosaic(tiles, 'height');
  try {
    for (const { rect } of tiles) {
      const { grid } = await mosaic.read(rect, 10);
      for (let n = rect.minN + OFFSET_STEP / 2; n < rect.maxN; n += OFFSET_STEP)
        for (let e = rect.minE + OFFSET_STEP / 2; e < rect.maxE; e += OFFSET_STEP) {
          const h = grid.data[Math.floor((grid.maxN - n) / grid.res) * grid.width + Math.floor((e - grid.minE) / grid.res)]!;
          const g = crs.toWgs84({ e, n });
          const lake = lakeAt(lakes, g.lon, g.lat);
          const d = h - raw(e, n);
          if (!Number.isFinite(d)) continue;
          if (lake.share > 0) {
            // on the water itself, not on its shore
            const [id] = lake.of.keys();
            if (lake.share > 0.999 && lake.of.size === 1 && Math.abs(h - d - lift - lakes.levels[id!]!) < 0.01) put(water, id!, d);
            continue;
          }
          const kind = classify(e, n);
          if (kind) put(found[kind], keyOf(e, n), d);
        }
    }
  } finally {
    await mosaic.closeAll();
  }
  const ofLake = new Map([...water].map(([id, list]) => [id, median(list)]));

  /** The offset measured round a cell, undefined with too few points. */
  const measured = (kind: 'open' | 'forest', e: number, n: number): number | undefined => {
    for (const reach of OFFSET_REACHES) {
      const near: number[] = [];
      for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (Math.hypot(x, y) <= reach) for (const v of found[kind].get(`${e + x},${n + y}`) ?? []) near.push(v);
      if (near.length >= OFFSET_POINTS) return median(near);
    }
    return undefined;
  };
  const ranges: { open?: [number, number]; forest?: [number, number] } = {};
  const note = (kind: 'open' | 'forest', v: number | undefined): number | undefined => {
    const r = ranges[kind];
    if (v !== undefined) ranges[kind] = r ? [Math.min(r[0], v), Math.max(r[1], v)] : [v, v];
    return v;
  };
  const cells = new Map<string, readonly [open: number, forest: number]>();
  const ofCell = (e: number, n: number): readonly [number, number] => {
    const key = `${e},${n}`;
    let v = cells.get(key);
    if (!v) {
      const open = note('open', measured('open', e, n)) ?? 0;
      cells.set(key, (v = [open, note('forest', measured('forest', e, n)) ?? open]));
    }
    return v;
  };
  return {
    at: (e, n, trees, { share, of }) => {
      let lake = 0;
      for (const [id, part] of of) lake += part * (ofLake.get(id) ?? 0);
      if (share === 1) return lake;
      // between the middles of the four cells round the point
      const [x, y] = [e / CELL_SIZE - 0.5, n / CELL_SIZE - 0.5];
      const [c, r] = [Math.floor(x), Math.floor(y)];
      let land = 0;
      for (let j = 0; j <= 1; j++)
        for (let i = 0; i <= 1; i++) {
          const w = Math.abs(1 - i - (x - c)) * Math.abs(1 - j - (y - r));
          const [open, forest] = ofCell(c + i, r + j);
          land += w * (open * (1 - trees) + forest * trees);
        }
      return lake + (1 - share) * land;
    },
    raw,
    range: (kind) => ranges[kind],
  };
}

/** Side of the squares the points of the edge are kept in, m. */
const BIN = 100;
/** What differs along the edge of the Swiss heights, spread over the ground beside it. */
class EdgeDifference {
  private readonly bins = new Map<number, number[]>();
  private readonly around = new Map<number, Float64Array>();

  /** `points`: E, N and the difference there, one after the other. */
  constructor(points: readonly number[]) {
    for (let i = 0; i < points.length; i += 3) {
      const key = this.key(Math.floor(points[i]! / BIN), Math.floor(points[i + 1]! / BIN));
      const list = this.bins.get(key);
      if (list) list.push(points[i]!, points[i + 1]!, points[i + 2]!);
      else this.bins.set(key, [points[i]!, points[i + 1]!, points[i + 2]!]);
    }
  }

  private readonly key = (x: number, y: number): number => x * 1e6 + y;

  /** The points that can lie within `SEAM_BLEND` of a square. */
  private near(x: number, y: number): Float64Array {
    const key = this.key(x, y);
    let list = this.around.get(key);
    if (!list) {
      const reach = Math.ceil(SEAM_BLEND / BIN);
      const all: number[] = [];
      for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) for (const v of this.bins.get(this.key(x + i, y + j)) ?? []) all.push(v);
      this.around.set(key, (list = Float64Array.from(all)));
    }
    return list;
  }

  /**
   * The difference at a point: the mean of those along the edge, the nearest
   * weighing the most (by the cube of the distance, so beside the edge only
   * the next few metres count, and farther away a longer part), less and less
   * up to `SEAM_BLEND` from it.
   */
  at(e: number, n: number): number {
    const list = this.near(Math.floor(e / BIN), Math.floor(n / BIN));
    const most = SEAM_BLEND ** 2;
    let [nearest, sum, weights] = [most, 0, 0];
    for (let i = 0; i < list.length; i += 3) {
      const [x, y] = [list[i]! - e, list[i + 1]! - n];
      const d2 = x * x + y * y;
      if (d2 >= most) continue;
      if (d2 < 1e-6) return list[i + 2]!;
      if (d2 < nearest) nearest = d2;
      const fade = 1 - d2 / most;
      const w = (fade * fade) / (d2 * Math.sqrt(d2));
      sum += list[i + 2]! * w;
      weights += w;
    }
    if (!weights) return 0;
    const t = Math.sqrt(nearest) / SEAM_BLEND;
    return (sum / weights) * (1 - t * t * (3 - 2 * t));
  }
}

export interface Seam {
  /** The open heights as the map takes them: joined to the Swiss ones. */
  open: Heights;
  /** The cells of the open data within `SEAM_BLEND` of the edge: their heights must be written as fine as the Swiss ones. */
  fine: ReadonlySet<string>;
  /** Length of the edge, km. */
  length: number;
  /** Median size of the height difference along the edge, m: as the sources come, and with the offset. */
  difference: [before: number, after: number];
}

/**
 * Joins the open heights to the Swiss ones, which stay as they are.
 * `heights`: the open heights with their offset; `lakes`: the share of lake
 * (0–255) at each of its pixels; `raw`: the open heights without the offset;
 * `beyond`: the cells that get open data.
 */
export function joinHeights(heights: Raster, lakes: Uint8Array, raw: Heights, swiss: SwissGround, beyond: ReadonlySet<string>): Seam {
  const base: Heights = (e, n) => sampleRaster(heights, e, n);
  const lakeRaster = { ...heights, data: lakes };
  const lakeShare: Heights = (e, n) => sampleRaster(lakeRaster, e, n) / 255;
  const rect: Rect = { minE: heights.x0, maxE: heights.x0 + heights.width * heights.dx, minN: heights.y0 - heights.height * heights.dy, maxN: heights.y0 };
  const [all, water]: [number[], number[]] = [[], []];
  const fine = new Set<string>();
  const sizes: [number[], number[]] = [[], []];
  for (const [e, n, h] of swiss.edge(beyond)) {
    const rest = h - base(e, n);
    if (e < rect.minE || e > rect.maxE || n < rect.minN || n > rect.maxN || !Number.isFinite(rest)) continue;
    all.push(e, n, rest);
    if (lakeShare(e, n) > 0.5) water.push(e, n, rest);
    sizes[0].push(Math.abs(h - raw(e, n)));
    sizes[1].push(Math.abs(rest));
    for (const x of [-SEAM_BLEND, SEAM_BLEND]) for (const y of [-SEAM_BLEND, SEAM_BLEND]) if (beyond.has(keyOf(e + x, n + y))) fine.add(keyOf(e + x, n + y));
  }
  const [land, lake] = [new EdgeDifference(all), new EdgeDifference(water)];
  return {
    open: (e, n) => {
      const share = lakeShare(e, n);
      // a lake follows its own difference only: that of its shore would bend the water
      return base(e, n) + (share < 1 ? land.at(e, n) * (1 - share) : 0) + (share > 0 ? lake.at(e, n) * share : 0);
    },
    fine,
    length: ((all.length / 3) * GROUND_GSD) / 1000,
    difference: sizes[0].length ? [median(sizes[0]), median(sizes[1])] : [0, 0],
  };
}
