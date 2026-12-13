/**
 * Quadtree addressing of the world package: tile sizes, rectangles in LV95
 * and in the world frame, parents and children, ids and file names.
 * Browser-safe; the build and the viewer share it.
 */
import type { TileAddress, WorldGrid } from './types.ts';

/** LV95 rectangle (as tools/lib/geometry.ts `Rect`, repeated here so this file has no Node-side imports). */
export interface LvRect {
  minE: number;
  minN: number;
  maxE: number;
  maxN: number;
}

/** World-frame rectangle (x east, z south). */
export interface XzRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const tileSize = (g: WorldGrid, level: number): number => g.rootSize / 2 ** level;

/** Tiles per side of the level's grid. */
export const levelCols = (g: WorldGrid, level: number): number => g.cols * 2 ** level;
export const levelRows = (g: WorldGrid, level: number): number => g.rows * 2 ** level;

export function tileRect(g: WorldGrid, t: TileAddress): LvRect {
  const s = tileSize(g, t.level);
  const minE = g.originE + t.x * s;
  const maxN = g.originN - t.y * s;
  return { minE, maxE: minE + s, minN: maxN - s, maxN };
}

/** The tile's square in the world frame of origin (e0, n0). */
export function tileXz(g: WorldGrid, t: TileAddress, origin: { e0: number; n0: number }): XzRect {
  const r = tileRect(g, t);
  return { minX: r.minE - origin.e0, maxX: r.maxE - origin.e0, minZ: origin.n0 - r.maxN, maxZ: origin.n0 - r.minN };
}

export const tileId = (t: TileAddress): string => `${t.level}/${t.x}_${t.y}`;

export function parseTileId(id: string): TileAddress | undefined {
  const m = /^(\d+)\/(\d+)_(\d+)$/.exec(id);
  return m ? { level: Number(m[1]), x: Number(m[2]), y: Number(m[3]) } : undefined;
}

export const parentOf = (t: TileAddress): TileAddress | undefined => (t.level > 0 ? { level: t.level - 1, x: t.x >> 1, y: t.y >> 1 } : undefined);

/** The four children in the order NW, NE, SW, SE (bit k of a child mask is child k). */
export const childrenOf = (t: TileAddress): TileAddress[] => [
  { level: t.level + 1, x: 2 * t.x, y: 2 * t.y },
  { level: t.level + 1, x: 2 * t.x + 1, y: 2 * t.y },
  { level: t.level + 1, x: 2 * t.x, y: 2 * t.y + 1 },
  { level: t.level + 1, x: 2 * t.x + 1, y: 2 * t.y + 1 },
];

/** Index (0–3) of a tile among its parent's children. */
export const childIndex = (t: TileAddress): number => (t.x & 1) + 2 * (t.y & 1);

/** The ancestor of `t` at `level` (≤ t.level). */
export function ancestorAt(t: TileAddress, level: number): TileAddress {
  const k = t.level - level;
  return { level, x: t.x >> k, y: t.y >> k };
}

/** The tile of `level` that contains LV95 point (e, n) (west and north edges included), or undefined outside the grid. */
export function tileAt(g: WorldGrid, level: number, e: number, n: number): TileAddress | undefined {
  const s = tileSize(g, level);
  const x = Math.floor((e - g.originE) / s);
  const y = Math.floor((g.originN - n) / s);
  if (x < 0 || y < 0 || x >= levelCols(g, level) || y >= levelRows(g, level)) return undefined;
  return { level, x, y };
}

/** Fills a file pattern such as `terrain/{level}/{x}_{y}.glb`. */
export const tileFile = (pattern: string, t: { level?: number; x: number; y: number }): string =>
  pattern.replace('{level}', String(t.level ?? '')).replace('{x}', String(t.x)).replace('{y}', String(t.y));

/**
 * The root grid for an area: the north-west corner snapped down/up to whole
 * kilometres (so leaf tiles line up with the 1 km swisstopo tiles when the
 * leaf size divides 1 km or is a multiple of it), roots of
 * `leafSize · 2^(levels − 1)` m, as many as needed to cover the area.
 */
export function gridFor(area: LvRect, leafSize: number, levels: number): WorldGrid {
  const rootSize = leafSize * 2 ** (levels - 1);
  const originE = Math.floor(area.minE / 1000) * 1000;
  const originN = Math.ceil(area.maxN / 1000) * 1000;
  return {
    originE,
    originN,
    rootSize,
    cols: Math.max(1, Math.ceil((area.maxE - originE) / rootSize - 1e-9)),
    rows: Math.max(1, Math.ceil((originN - area.minN) / rootSize - 1e-9)),
    levels,
  };
}

/** True when the rectangles share interior area. */
export const lvOverlap = (a: LvRect, b: LvRect): boolean => a.minE < b.maxE && b.minE < a.maxE && a.minN < b.maxN && b.minN < a.maxN;

/** The tiles of `level` that overlap `rect`. */
export function tilesIn(g: WorldGrid, level: number, rect: LvRect): TileAddress[] {
  const s = tileSize(g, level);
  const x0 = Math.max(0, Math.floor((rect.minE - g.originE) / s));
  const x1 = Math.min(levelCols(g, level) - 1, Math.ceil((rect.maxE - g.originE) / s) - 1);
  const y0 = Math.max(0, Math.floor((g.originN - rect.maxN) / s));
  const y1 = Math.min(levelRows(g, level) - 1, Math.ceil((g.originN - rect.minN) / s) - 1);
  const out: TileAddress[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ level, x, y });
  return out;
}
