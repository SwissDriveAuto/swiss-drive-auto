/**
 * Reads swisstopo raster tiles of mixed resolutions into one grid, choosing
 * per 1 km cell the coarsest resolution (a tile's own or one of its
 * overviews) that is still as fine as asked for, else the finest there is.
 * Unlike `RasterReader` (one resolution for the whole rectangle) this suits
 * large tiles that span areas with 0.5 m / 10 cm and 2 m data, and it says
 * where there is no data: heights are NaN there, images get an alpha band.
 */
import { fromFile, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import type { Rect } from '../../lib/geometry.ts';
import { cellsOf, type Grid, type RasterKind } from '../raster.ts';
import type { RasterTile } from '../sources.ts';

interface Level {
  image: GeoTIFFImage;
  res: number;
}

interface OpenTile {
  tiff: GeoTIFF;
  originE: number;
  originN: number;
  levels: Level[];
}

export interface MosaicInfo {
  /** Resolution of the grid, m. */
  res: number;
  /** Source tiles read. */
  tiles: RasterTile[];
  /** Cells of the rectangle without data. */
  missingCells: number;
  /** Cells of the rectangle. */
  cells: number;
}

const cellKey = (e: number, n: number): string => `${Math.floor(e / 1000)},${Math.floor(n / 1000)}`;

/**
 * The resolution a tile of full resolution `gsd` gives for `wanted`, assuming
 * overviews halve down to `maxLevels` levels: the coarsest gsd·2^k ≤ wanted.
 */
export function bestLevelRes(gsd: number, wanted: number, maxLevels = 8): number {
  if (gsd > wanted * 1.001) return gsd;
  const k = Math.min(maxLevels, Math.floor(Math.log2((wanted * 1.001) / gsd)));
  return gsd * 2 ** k;
}

/**
 * Per cell, the tile to read: the one whose best level is the coarsest that is fine enough, else the finest tile.
 * When two give the same level, the one with the coarser full resolution: it needs less reduction.
 */
export function chooseCellTile(candidates: readonly RasterTile[], wanted: number): RasterTile | undefined {
  let best: RasterTile | undefined;
  let bestRes = 0;
  for (const t of candidates) {
    const r = bestLevelRes(t.gsd, wanted);
    const fine = r <= wanted * 1.001;
    const bestFine = best !== undefined && bestRes <= wanted * 1.001;
    if (!best || (fine && (!bestFine || r > bestRes || (r === bestRes && t.gsd > best.gsd))) || (!fine && !bestFine && r < bestRes)) {
      best = t;
      bestRes = r;
    }
  }
  return best;
}

export class Mosaic {
  readonly kind: RasterKind;
  private readonly byCell = new Map<string, RasterTile[]>();
  private readonly open = new Map<string, Promise<OpenTile>>();
  /** Whether open data stands in for some cells (a strip across the border). */
  readonly mixed: boolean;
  /** Most files kept open at once (each holds a file handle and decoded headers). */
  private readonly maxOpen: number;

  constructor(tiles: readonly RasterTile[], kind: RasterKind, maxOpen = 32) {
    this.kind = kind;
    this.maxOpen = maxOpen;
    this.mixed = tiles.some((t) => t.entry.open);
    for (const t of tiles) {
      const k = cellKey(t.rect.minE + 1, t.rect.minN + 1);
      this.byCell.set(k, [...(this.byCell.get(k) ?? []), t]);
    }
  }

  /** Whether any tile covers part of `rect`. */
  covers(rect: Rect): boolean {
    return cellsOf(rect).some((c) => this.byCell.has(cellKey(c.minE + 1, c.minN + 1)));
  }

  private async openTile(tile: RasterTile): Promise<OpenTile> {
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
   * Reads `rect` at about `wanted` m per pixel. The grid's resolution is the
   * one most cells give (with open data among them, the one most of the ground has; cells of another resolution are resampled into it),
   * padded by a pixel so samples at the edge interpolate. Heights without data
   * are NaN; images have four bands, the fourth 255 where there is data.
   */
  async read(rect: Rect, wanted: number): Promise<{ grid: Grid; info: MosaicInfo }> {
    const cells = cellsOf(rect);
    const chosen: { cell: Rect; tile: RasterTile }[] = [];
    let missing = 0;
    for (const cell of cells) {
      const tile = chooseCellTile(this.byCell.get(cellKey(cell.minE + 1, cell.minN + 1)) ?? [], wanted);
      if (tile) chosen.push({ cell, tile });
      else missing++;
    }
    // the resolution most cells give (from the file names; a file with fewer overviews is resampled); next to open data
    // counted by area, as a tile's margin only touches its neighbours, which are much coarser beyond the border
    const votes = new Map<number, number>();
    for (const c of chosen) {
      const r = bestLevelRes(c.tile.gsd, wanted);
      const w = Math.min(rect.maxE, c.cell.maxE) - Math.max(rect.minE, c.cell.minE);
      const h = Math.min(rect.maxN, c.cell.maxN) - Math.max(rect.minN, c.cell.minN);
      votes.set(r, (votes.get(r) ?? 0) + (this.mixed ? w * h : 1));
    }
    const res = chosen.length ? [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0] : wanted;
    const minE = Math.floor(rect.minE / res - 1) * res;
    const maxN = Math.ceil(rect.maxN / res + 1) * res;
    const width = Math.ceil((rect.maxE - minE) / res + 1);
    const height = Math.ceil((maxN - rect.minN) / res + 1);
    const bands = this.kind === 'rgb' ? 4 : 1;
    const data = this.kind === 'rgb' ? new Uint8Array(width * height * 4) : new Float32Array(width * height).fill(Number.NaN);
    const grid: Grid = { minE, maxN, res, width, height, bands, data };
    // one cell at a time, so a large read keeps few files open
    for (const c of chosen) {
      if (!this.open.has(c.tile.file) && this.open.size >= this.maxOpen) await this.closeAll();
      const open = await this.openTile(c.tile);
      const level = [...open.levels].reverse().find((l) => l.res <= wanted * 1.001) ?? open.levels[0]!;
      await this.paint({ cell: c.cell, open, level }, grid);
    }
    return { grid, info: { res, tiles: chosen.map((c) => c.tile), missingCells: missing, cells: cells.length } };
  }

  /** Copies (or resamples) one cell's level into the grid, over the part of the grid inside the cell. */
  private async paint(c: { cell: Rect; open: OpenTile; level: Level }, g: Grid): Promise<void> {
    const { level, open, cell } = c;
    const lw = level.image.getWidth();
    const lh = level.image.getHeight();
    // grid pixels whose centres are in the cell
    const gx0 = Math.max(0, Math.ceil((cell.minE - g.minE) / g.res - 0.5));
    const gx1 = Math.min(g.width - 1, Math.ceil((cell.maxE - g.minE) / g.res - 0.5) - 1);
    const gy0 = Math.max(0, Math.ceil((g.maxN - cell.maxN) / g.res - 0.5));
    const gy1 = Math.min(g.height - 1, Math.ceil((g.maxN - cell.minN) / g.res - 0.5) - 1);
    if (gx1 < gx0 || gy1 < gy0) return;
    // the source window covering them, plus a pixel for interpolation
    const e0 = g.minE + gx0 * g.res;
    const e1 = g.minE + (gx1 + 1) * g.res;
    const n1 = g.maxN - gy0 * g.res;
    const n0 = g.maxN - (gy1 + 1) * g.res;
    const sx0 = Math.max(0, Math.floor((e0 - open.originE) / level.res) - 1);
    const sx1 = Math.min(lw, Math.ceil((e1 - open.originE) / level.res) + 1);
    const sy0 = Math.max(0, Math.floor((open.originN - n1) / level.res) - 1);
    const sy1 = Math.min(lh, Math.ceil((open.originN - n0) / level.res) + 1);
    if (sx1 <= sx0 || sy1 <= sy0) return;
    const window = [sx0, sy0, sx1, sy1];
    const sw = sx1 - sx0;
    const sh = sy1 - sy0;
    const src =
      this.kind === 'rgb'
        ? ((await level.image.readRGB({ window, interleave: true })) as unknown as Uint8Array)
        : ((await level.image.readRasters({ window, interleave: true })) as unknown as Float32Array);
    const nodata = this.kind === 'height' ? Number(level.image.getGDALNoData() ?? Number.NaN) : Number.NaN;
    const d = g.data;
    const same = Math.abs(level.res - g.res) < 1e-9;
    for (let gy = gy0; gy <= gy1; gy++) {
      const n = g.maxN - (gy + 0.5) * g.res;
      const fy = (open.originN - n) / level.res - 0.5 - sy0;
      for (let gx = gx0; gx <= gx1; gx++) {
        const e = g.minE + (gx + 0.5) * g.res;
        const fx = (e - open.originE) / level.res - 0.5 - sx0;
        const o = gy * g.width + gx;
        if (this.kind === 'height') {
          let v: number;
          if (same) {
            const ix = Math.min(sw - 1, Math.max(0, Math.round(fx)));
            const iy = Math.min(sh - 1, Math.max(0, Math.round(fy)));
            v = src[iy * sw + ix]!;
            if (v === nodata || v < -1000) v = Number.NaN;
          } else v = bilinear(src, sw, sh, 1, 0, fx, fy, nodata);
          d[o] = v;
        } else {
          for (let b = 0; b < 3; b++) {
            if (same) {
              const ix = Math.min(sw - 1, Math.max(0, Math.round(fx)));
              const iy = Math.min(sh - 1, Math.max(0, Math.round(fy)));
              d[o * 4 + b] = src[(iy * sw + ix) * 3 + b]!;
            } else d[o * 4 + b] = Math.round(bilinear(src, sw, sh, 3, b, fx, fy, Number.NaN));
          }
          d[o * 4 + 3] = 255;
        }
      }
    }
  }

  async closeAll(): Promise<void> {
    const all = [...this.open.values()];
    this.open.clear();
    for (const p of all) await (await p).tiff.close();
  }
}

/** Bilinear sample of band `b` at fractional pixel (fx, fy), clamped; NaN or no-data values are skipped. */
function bilinear(src: ArrayLike<number>, w: number, h: number, bands: number, b: number, fx: number, fy: number, nodata: number): number {
  const x = Math.min(Math.max(fx, 0), w - 1);
  const y = Math.min(Math.max(fy, 0), h - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const tx = x - x0;
  const ty = y - y0;
  let sum = 0;
  let ws = 0;
  for (const [xx, yy, wgt] of [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x1, y0, tx * (1 - ty)],
    [x0, y1, (1 - tx) * ty],
    [x1, y1, tx * ty],
  ] as const) {
    const v = src[(yy * w + xx) * bands + b]!;
    if (Number.isNaN(v) || v === nodata || v < -1000 || wgt === 0) continue;
    sum += v * wgt;
    ws += wgt;
  }
  return ws > 0 ? sum / ws : Number.NaN;
}
