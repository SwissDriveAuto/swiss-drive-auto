/**
 * The ground of a strip across the border, without a step where swisstopo's
 * heights end and the open data begins. Only the open data changes:
 *
 * 1. Its height offset is measured against swissALTI3D where both exist, for
 *    each square kilometre, once for open ground and once for forest: GLO-30
 *    shows the tree tops there, about 10 m above the ground.
 * 2. What still differs along the edge of the Swiss heights is added in full
 *    beside it and fades out over `SEAM_BLEND` m.
 */
import { CELL_SIZE } from '../lib/blocks.ts';
import type { Rect } from '../lib/geometry.ts';
import type { RasterTile } from '../map/sources.ts';
import { Mosaic } from '../map/world/mosaic.ts';
import { sampleRaster, type Raster } from './rasters.ts';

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

  /** Every `step`-th pixel with data, in both directions. */
  *points(step: number): Generator<EdgePoint> {
    for (const key of this.cells.keys()) {
      const [e, n] = key.split(',').map((v) => Number(v) * SIDE) as [number, number];
      for (let r = step >> 1; r < SIDE; r += step)
        for (let c = step >> 1; c < SIDE; c += step) {
          const h = this.at(e + c, n + r);
          if (!Number.isNaN(h)) yield [(e + c + 0.5) * GROUND_GSD, (n + r + 0.5) * GROUND_GSD, h];
        }
    }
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

/** Half the side of the square the share of trees is taken over, pixels of the open heights: GLO-30 blurs the edge of a forest. */
const TREE_REACH = 3;

/** The share of set pixels in the square round each pixel of a mask. */
export function shareAround(mask: Uint8Array, width: number, height: number, reach = TREE_REACH): Float32Array {
  // sums over the rectangle from the corner to each pixel
  const w = width + 1;
  const sums = new Float64Array(w * (height + 1));
  for (let r = 0; r < height; r++) {
    let row = 0;
    for (let c = 0; c < width; c++) {
      row += mask[r * width + c]!;
      sums[(r + 1) * w + c + 1] = sums[r * w + c + 1]! + row;
    }
  }
  const out = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    const [r0, r1] = [Math.max(0, r - reach), Math.min(height, r + reach + 1)];
    for (let c = 0; c < width; c++) {
      const [c0, c1] = [Math.max(0, c - reach), Math.min(width, c + reach + 1)];
      out[r * width + c] = (sums[r1 * w + c1]! - sums[r0 * w + c1]! - sums[r1 * w + c0]! + sums[r0 * w + c0]!) / ((c1 - c0) * (r1 - r0));
    }
  }
  return out;
}

/**
 * Where a surface model shows a lake (1, else 0), with one pixel of its shore:
 * GLO-30 gives still water one exact height, which no other ground has.
 */
export function stillWater(surface: Raster): Raster {
  const { width, height, data } = surface;
  const out = new Uint8Array(width * height);
  for (let r = 1; r + 1 < height; r++)
    for (let c = 1; c + 1 < width; c++) {
      const h = data[r * width + c]!;
      let flat = true;
      for (let y = -1; y <= 1 && flat; y++) for (let x = -1; x <= 1; x++) if (data[(r + y) * width + c + x] !== h) flat = false;
      if (!flat) continue;
      // the flat square is water to its edge; the next pixel is the shore
      for (let y = Math.max(0, r - 2); y <= Math.min(height - 1, r + 2); y++) for (let x = Math.max(0, c - 2); x <= Math.min(width - 1, c + 2); x++) out[y * width + x] = 1;
    }
  return { ...surface, bands: 1, data: out };
}

/** The open heights, with the share of trees and of lakes at each of their pixels (0–1). */
export interface OpenGround {
  heights: Raster;
  trees: Float32Array;
  lakes: Float32Array;
}

/** Distance between the points the offset is measured at, m. */
const OFFSET_STEP = 50;
/** Ground with a share of trees up to the first counts as open, from the second on as forest. */
const OPEN_SHARE = 0.1;
const FOREST_SHARE = 0.9;
/** The offset of a square kilometre is the median of the points this far round it, km; farther where they are too few. */
const OFFSET_REACH = 3;
const OFFSET_POINTS = 100;

const median = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1]!;

/** The offset (Swiss height less open height) per square kilometre of the open heights' rectangle, from the differences found in each. */
function offsetGrid(rect: Rect, found: ReadonlyMap<string, readonly number[]>): Raster {
  const [e0, n1] = [Math.floor(rect.minE / CELL_SIZE), Math.ceil(rect.maxN / CELL_SIZE)];
  const width = Math.ceil(rect.maxE / CELL_SIZE) - e0;
  const height = n1 - Math.floor(rect.minN / CELL_SIZE);
  const data = new Float32Array(width * height);
  const cells = [...found].map(([key, list]) => ({ at: key.split(',').map(Number) as [number, number], list }));
  const total = cells.reduce((s, c) => s + c.list.length, 0);
  if (total)
    for (let r = 0; r < height; r++)
      for (let c = 0; c < width; c++) {
        let near: number[] = [];
        for (let reach = OFFSET_REACH; near.length < Math.min(total, OFFSET_POINTS); reach *= 2) near = cells.filter(({ at }) => Math.hypot(at[0] - e0 - c, n1 - 1 - r - at[1]) <= reach).flatMap((x) => x.list);
        data[r * width + c] = median(near);
      }
  return { x0: e0 * CELL_SIZE, y0: n1 * CELL_SIZE, dx: CELL_SIZE, dy: CELL_SIZE, width, height, bands: 1, data };
}

/** Side of the squares the points of the edge are kept in, m. */
const BIN = 100;
/** A cell of the open data this near to the edge gets heights as fine as the Swiss ones, m. */
const FINE_REACH = 20;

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
  /** The open heights as the map takes them: moved by the offset and joined to the Swiss ones. */
  open: Heights;
  /** The cells of the open data beside the edge, whose heights must be written as fine as the Swiss ones. */
  fine: ReadonlySet<string>;
  /** Length of the edge, km. */
  length: number;
  /** Smallest and largest offset measured, m; undefined where there is no such ground. */
  offset: { open?: [number, number]; forest?: [number, number] };
  /** Median size of the height difference along the edge, m: as the sources come, and with the offset. */
  difference: [before: number, after: number];
}

/** Fits the open heights to the Swiss ones; `beyond` lists the cells that get open data. The Swiss heights stay as they are. */
export function joinHeights(ground: OpenGround, swiss: SwissGround, beyond: ReadonlySet<string>): Seam {
  const { heights } = ground;
  const raw: Heights = (e, n) => sampleRaster(heights, e, n);
  const trees = { ...heights, data: ground.trees };
  const lakes = { ...heights, data: ground.lakes };
  // no trees on a lake, so its surface moves as one
  const forest: Heights = (e, n) => sampleRaster(trees, e, n) * (1 - sampleRaster(lakes, e, n));
  const rect: Rect = { minE: heights.x0, maxE: heights.x0 + heights.width * heights.dx, minN: heights.y0 - heights.height * heights.dy, maxN: heights.y0 };
  const inRect = (e: number, n: number): boolean => e > rect.minE && e < rect.maxE && n > rect.minN && n < rect.maxN;

  // ---- the offset
  const found = { open: new Map<string, number[]>(), forest: new Map<string, number[]>() };
  for (const [e, n, h] of swiss.points(OFFSET_STEP / GROUND_GSD)) {
    if (!inRect(e, n)) continue;
    const share = forest(e, n);
    const list = share <= OPEN_SHARE ? found.open : share >= FOREST_SHARE ? found.forest : undefined;
    if (!list) continue;
    const key = keyOf(e, n);
    const cell = list.get(key);
    if (cell) cell.push(h - raw(e, n));
    else list.set(key, [h - raw(e, n)]);
  }
  // a kind of ground that lies nowhere in the Swiss part takes the offset of the other
  const grids = { open: offsetGrid(rect, found.open.size ? found.open : found.forest), forest: offsetGrid(rect, found.forest.size ? found.forest : found.open) };
  const moved: Raster = { ...heights, data: new Float32Array(heights.data.length) };
  for (let r = 0, i = 0; r < heights.height; r++)
    for (let c = 0; c < heights.width; c++, i++) {
      const [e, n] = [heights.x0 + (c + 0.5) * heights.dx, heights.y0 - (r + 0.5) * heights.dy];
      const share = ground.trees[i]! * (1 - ground.lakes[i]!);
      moved.data[i] = heights.data[i]! + sampleRaster(grids.open, e, n) * (1 - share) + sampleRaster(grids.forest, e, n) * share;
    }
  const base: Heights = (e, n) => sampleRaster(moved, e, n);

  // ---- the rest, along the edge
  const [all, water]: [number[], number[]] = [[], []];
  const fine = new Set<string>();
  const sizes: [number[], number[]] = [[], []];
  for (const [e, n, h] of swiss.edge(beyond)) {
    if (!inRect(e, n)) continue;
    const rest = h - base(e, n);
    all.push(e, n, rest);
    if (sampleRaster(lakes, e, n) > 0.5) water.push(e, n, rest);
    sizes[0].push(Math.abs(h - raw(e, n)));
    sizes[1].push(Math.abs(rest));
    for (const x of [-FINE_REACH, FINE_REACH]) for (const y of [-FINE_REACH, FINE_REACH]) if (beyond.has(keyOf(e + x, n + y))) fine.add(keyOf(e + x, n + y));
  }
  const [land, lake] = [new EdgeDifference(all), new EdgeDifference(water)];
  const range = ({ data }: Raster, map: ReadonlyMap<string, unknown>): [number, number] | undefined => {
    let [least, most] = [Infinity, -Infinity];
    for (const v of data) [least, most] = [Math.min(least, v), Math.max(most, v)];
    return map.size ? [least, most] : undefined;
  };
  const [open, wooded] = [range(grids.open, found.open), range(grids.forest, found.forest)];
  return {
    open: (e, n) => {
      const share = sampleRaster(lakes, e, n);
      // a lake follows its own difference only: that of its shore would bend the water
      return base(e, n) + (share < 1 ? land.at(e, n) * (1 - share) : 0) + (share > 0 ? lake.at(e, n) * share : 0);
    },
    fine,
    length: (all.length / 3) * GROUND_GSD / 1000,
    offset: { ...(open ? { open } : {}), ...(wooded ? { forest: wooded } : {}) },
    difference: sizes[0].length ? [median(sizes[0]), median(sizes[1])] : [0, 0],
  };
}
