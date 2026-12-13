/**
 * Reads swisstopo raster tiles (cloud-optimised GeoTIFFs: swissALTI3D as
 * LZW float32 heights, SWISSIMAGE as JPEG-compressed YCbCr) into one grid
 * covering a rectangle, choosing the coarsest overview that is still as fine
 * as asked for, and samples that grid bilinearly.
 */
import { fromFile, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import { rectsOverlap, type Rect } from '../lib/geometry.ts';
import type { RasterTile } from './sources.ts';

export type RasterKind = 'height' | 'rgb';

/**
 * A north-up raster in LV95: pixel (col, row) covers
 * E ∈ [minE + col·res, minE + (col + 1)·res], N ∈ [maxN − (row + 1)·res, maxN − row·res].
 */
export interface Grid {
  minE: number;
  maxN: number;
  res: number;
  width: number;
  height: number;
  bands: number;
  /** Row-major, bands interleaved. Heights use NaN for no data. */
  data: Float32Array | Uint8Array;
}

/** Bilinear sample of `band` at (e, n); heights with no data around fall back to the nearest valid pixel, else NaN. */
export function sample(grid: Grid, e: number, n: number, band = 0): number {
  const fx = Math.min(Math.max((e - grid.minE) / grid.res - 0.5, 0), grid.width - 1);
  const fy = Math.min(Math.max((grid.maxN - n) / grid.res - 0.5, 0), grid.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, grid.width - 1);
  const y1 = Math.min(y0 + 1, grid.height - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const b = grid.bands;
  const d = grid.data;
  const v00 = d[(y0 * grid.width + x0) * b + band]!;
  const v10 = d[(y0 * grid.width + x1) * b + band]!;
  const v01 = d[(y1 * grid.width + x0) * b + band]!;
  const v11 = d[(y1 * grid.width + x1) * b + band]!;
  const v = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
  if (!Number.isNaN(v)) return v;
  const nearest = [
    [v00, (1 - tx) * (1 - ty)],
    [v10, tx * (1 - ty)],
    [v01, (1 - tx) * ty],
    [v11, tx * ty],
  ].filter(([val]) => !Number.isNaN(val!));
  nearest.sort((a, c) => c[1]! - a[1]!);
  return nearest[0]?.[0] ?? Number.NaN;
}

interface Level {
  image: GeoTIFFImage;
  res: number;
}

interface OpenTile {
  tiff: GeoTIFF;
  /** Top-left corner of the full-resolution image. */
  originE: number;
  originN: number;
  levels: Level[];
}

export interface ReadInfo {
  /** Resolution of the grid, m. */
  res: number;
  /** Ground sample distance of the tiles used. */
  gsd: number;
  tiles: RasterTile[];
  /** 1 km cells of the rectangle without a tile. */
  missingCells: number;
}

/** The 1 km cells (LV95 km grid) that share area with `rect`. */
export function cellsOf(rect: Rect): Rect[] {
  const out: Rect[] = [];
  for (let e = Math.floor(rect.minE / 1000) * 1000; e < rect.maxE; e += 1000) {
    for (let n = Math.floor(rect.minN / 1000) * 1000; n < rect.maxN; n += 1000) {
      const cell = { minE: e, minN: n, maxE: e + 1000, maxN: n + 1000 };
      if (rectsOverlap(cell, rect)) out.push(cell);
    }
  }
  return out;
}

/**
 * Picks one resolution of tiles for `rect`: among the resolutions that cover
 * the most 1 km cells, the coarsest one that is at most `wanted`, else the finest.
 */
export function chooseTiles(tiles: readonly RasterTile[], rect: Rect, wanted: number): { gsd: number; tiles: RasterTile[]; missingCells: number } | undefined {
  const cells = cellsOf(rect);
  const byGsd = new Map<number, RasterTile[]>();
  for (const t of tiles) if (rectsOverlap(t.rect, rect)) byGsd.set(t.gsd, [...(byGsd.get(t.gsd) ?? []), t]);
  if (byGsd.size === 0) return undefined;
  const covered = (ts: RasterTile[]) => cells.filter((c) => ts.some((t) => rectsOverlap(t.rect, c))).length;
  const best = Math.max(...[...byGsd.values()].map(covered));
  const gsds = [...byGsd.keys()].filter((g) => covered(byGsd.get(g)!) === best).sort((a, b) => a - b);
  const gsd = [...gsds].reverse().find((g) => g <= wanted * 1.001) ?? gsds[0]!;
  return { gsd, tiles: byGsd.get(gsd)!, missingCells: cells.length - best };
}

export class RasterReader {
  private readonly open = new Map<string, Promise<OpenTile>>();
  readonly kind: RasterKind;
  readonly tiles: readonly RasterTile[];

  constructor(tiles: readonly RasterTile[], kind: RasterKind) {
    this.tiles = tiles;
    this.kind = kind;
  }

  private openTile(tile: RasterTile): Promise<OpenTile> {
    let p = this.open.get(tile.file);
    if (!p) {
      p = (async () => {
        const tiff = await fromFile(tile.file);
        const count = await tiff.getImageCount();
        const first = await tiff.getImage(0);
        const [originE, originN] = first.getOrigin() as [number, number];
        const res0 = Math.abs(first.getResolution()[0]!);
        const levels: Level[] = [];
        for (let i = 0; i < count; i++) {
          const image = i === 0 ? first : await tiff.getImage(i);
          levels.push({ image, res: (res0 * first.getWidth()) / image.getWidth() });
        }
        return { tiff, originE, originN, levels };
      })();
      this.open.set(tile.file, p);
    }
    return p;
  }

  /**
   * Reads the tiles covering `rect` into one grid whose resolution is the
   * coarsest available level not coarser than `wanted` metres (or the finest
   * one), padded by one pixel so samples at the edge interpolate properly.
   */
  async read(rect: Rect, wanted: number): Promise<{ grid: Grid; info: ReadInfo }> {
    const choice = chooseTiles(this.tiles, rect, wanted);
    if (!choice) throw new Error('no raster tiles cover the area');
    const opened = await Promise.all(choice.tiles.map((t) => this.openTile(t)));
    const levelOf = (o: OpenTile): Level => [...o.levels].reverse().find((l) => l.res <= wanted * 1.001) ?? o.levels[0]!;
    const res = Math.max(...opened.map((o) => levelOf(o).res));
    const minE = Math.floor(rect.minE / res - 1) * res;
    const maxN = Math.ceil(rect.maxN / res + 1) * res;
    const width = Math.ceil((rect.maxE - minE) / res + 1);
    const height = Math.ceil((maxN - rect.minN) / res + 1);
    const bands = this.kind === 'rgb' ? 3 : 1;
    const data = this.kind === 'rgb' ? new Uint8Array(width * height * 3).fill(128) : new Float32Array(width * height).fill(Number.NaN);
    for (const o of opened) {
      const level = o.levels.find((l) => Math.abs(l.res - res) < 1e-9) ?? levelOf(o);
      const lw = level.image.getWidth();
      const lh = level.image.getHeight();
      // grid pixel (col, row) ↔ level pixel (col + dx, row + dy)
      const dx = Math.round((minE - o.originE) / level.res);
      const dy = Math.round((o.originN - maxN) / level.res);
      const x0 = Math.max(0, dx);
      const y0 = Math.max(0, dy);
      const x1 = Math.min(lw, dx + width);
      const y1 = Math.min(lh, dy + height);
      if (x1 <= x0 || y1 <= y0) continue;
      const window = [x0, y0, x1, y1];
      const src =
        this.kind === 'rgb'
          ? ((await level.image.readRGB({ window, interleave: true })) as unknown as Uint8Array)
          : ((await level.image.readRasters({ window, interleave: true })) as unknown as Float32Array);
      const nodata = this.kind === 'height' ? Number(level.image.getGDALNoData() ?? Number.NaN) : Number.NaN;
      const w = x1 - x0;
      for (let row = y0; row < y1; row++) {
        const s = (row - y0) * w * bands;
        const d = ((row - dy) * width + (x0 - dx)) * bands;
        if (this.kind === 'height') {
          for (let k = 0; k < w; k++) {
            const v = src[s + k]!;
            data[d + k] = v === nodata || v < -1000 ? Number.NaN : v;
          }
        } else {
          data.set(src.subarray(s, s + w * bands), d);
        }
      }
    }
    return { grid: { minE, maxN, res, width, height, bands, data }, info: { res, gsd: choice.gsd, tiles: choice.tiles, missingCells: choice.missingCells } };
  }

  async close(): Promise<void> {
    for (const p of this.open.values()) await (await p).tiff.close();
    this.open.clear();
  }
}
