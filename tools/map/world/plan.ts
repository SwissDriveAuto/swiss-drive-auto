/**
 * The plan of a world package: which terrain tiles exist at which level,
 * which building, road and far-building tiles there are, and in which order
 * they are built (coarse levels first, then the fine ones outward from the
 * centre, so a partly built package is already usable around the centre).
 */
import type { Rect } from '../../lib/geometry.ts';
import { ancestorAt, childrenOf, extendGrid, gridFor, lvOverlap, tileId, tileRect, tilesIn, tileSize } from './quadtree.ts';
import { GROUND_SIZE } from './ground-format.ts';
import type { TileAddress, WorldGrid, WorldLevel } from './types.ts';

export interface WorldShape {
  /** Side of a leaf tile, m (default 500). */
  leafSize: number;
  /** Number of levels (default 6: 16 km roots down to 500 m leaves). */
  levels: number;
  /** Height posts per tile side (default 250: 2 m at the leaves). */
  posts: number;
  /** Image side of a tile, pixels (default 2048: about 24 cm at the leaves). */
  texture: number;
  /** Image side of the roots (default 1024; they are only seen from far). */
  rootTexture: number;
  /** Image side of a tile without any source data (artificial ground only). */
  emptyTexture: number;
  /** The terrain of levels with posts this close or closer is fitted under the roads, and roads are drawn over them, m (default 8). */
  roadsFitSpacing: number;
  /** Side of a detailed building and road tile, m (default 1000; must be a tile size of the tree). */
  layerSize: number;
  /** Side of a far-building tile, m (default 4000). */
  farSize: number;
  /** Side of a ground (land-cover) image, pixels (default 256: 2 m at the leaves). */
  ground: number;
}

export const DEFAULT_SHAPE: WorldShape = { leafSize: 500, levels: 6, posts: 250, texture: 2048, rootTexture: 1024, emptyTexture: 256, roadsFitSpacing: 8, layerSize: 1000, farSize: 4000, ground: GROUND_SIZE };

export interface PlannedTile {
  t: TileAddress;
  id: string;
  rect: Rect;
  /** Some terrain source covers part of it. */
  data: boolean;
  /** Source data covers all of it (no fill needed). */
  full: boolean;
  /** Ids of the planned children. */
  children: string[];
  /** Build order: smaller first. */
  priority: number;
}

/**
 * The national base (spec v0.22): the coarse levels over a whole country
 * around the region of detail. The grid grows by whole roots to cover
 * `extent`; every root over it exists (as fill where there is no data), and
 * tiles that meet the country (`inside`) are refined down to level
 * `levels − 1`.
 */
export interface NationalPlan {
  extent: Rect;
  inside: (r: Rect) => boolean;
  levels: number;
}

export interface WorldPlan {
  shape: WorldShape;
  grid: WorldGrid;
  levels: WorldLevel[];
  area: Rect;
  /** What the package covers: the area, and the national base's extent when there is one. */
  extent: Rect;
  origin: { e0: number; n0: number };
  terrain: Map<string, PlannedTile>;
  national?: NationalPlan;
  /** Level of the building and road tiles, and of the far-building tiles. */
  layerLevel: number;
  farLevel: number;
  /** Building and road tiles (on the layer level's grid) over the area. */
  cells: PlannedTile[];
  far: PlannedTile[];
}

const levelOfSize = (grid: WorldGrid, size: number): number => {
  for (let l = 0; l < grid.levels; l++) if (Math.abs(tileSize(grid, l) - size) < 1e-6) return l;
  throw new Error(`the tile size ${size} m is not a level of the tree (root ${grid.rootSize} m, ${grid.levels} levels)`);
};

export function worldLevels(grid: WorldGrid, shape: WorldShape): WorldLevel[] {
  return Array.from({ length: grid.levels }, (_, level) => {
    const size = tileSize(grid, level);
    const spacing = size / shape.posts;
    const texture = level === 0 ? shape.rootTexture : shape.texture;
    const metresPerPixel = size / texture;
    return { level, size, spacing, texture, metresPerPixel, geometricError: Math.max(metresPerPixel / 2, spacing / 4), roadsFitted: spacing <= shape.roadsFitSpacing + 1e-9 };
  });
}

/**
 * Plans the tiles. A terrain tile exists when it overlaps the area and either
 * it or its parent has source data, so a tile with data always has all the
 * children it needs inside the area (those without data become artificial
 * ground), and the tree stops one level below the last data.
 * `coverage(rect)` tells how much of a rectangle the terrain sources cover: 'none', 'part' or 'all'.
 * `region(rect)` tells whether a rectangle meets the region of detail (e.g. a
 * canton's outline; default: the whole area): only tiles that meet it are
 * refined, and only building and road tiles that meet it are planned. A
 * refined tile always gets all four children (those beyond the region stay
 * coarse), so the tree covers the area's square without holes.
 */
export function planWorld(area: Rect, origin: { e0: number; n0: number }, coverage: (r: Rect) => 'none' | 'part' | 'all', shape: WorldShape = DEFAULT_SHAPE, region: (r: Rect) => boolean = () => true, national?: NationalPlan): WorldPlan {
  // the area's own grid, so tile ids do not depend on the national base
  const own = gridFor(area, shape.leafSize, shape.levels);
  const grid = national ? extendGrid(own, national.extent) : own;
  const extent = national ? { minE: Math.min(area.minE, national.extent.minE), minN: Math.min(area.minN, national.extent.minN), maxE: Math.max(area.maxE, national.extent.maxE), maxN: Math.max(area.maxN, national.extent.maxN) } : area;
  const levels = worldLevels(grid, shape);
  const layerLevel = levelOfSize(grid, shape.layerSize);
  const farLevel = levelOfSize(grid, shape.farSize);
  const terrain = new Map<string, PlannedTile>();
  const dist = (r: Rect) => Math.hypot((r.minE + r.maxE) / 2 - origin.e0, (r.minN + r.maxN) / 2 - origin.n0);
  /** Coarse levels first (by level, then distance); finer levels by the distance of their layer-level ancestor, that ancestor before its children. */
  const priority = (t: TileAddress, rect: Rect): number => {
    if (t.level < layerLevel) return t.level * 1e7 + dist(rect);
    const a = ancestorAt(t, layerLevel);
    return layerLevel * 1e7 + 1e6 + dist(tileRect(grid, a)) * 10 + (t.level - layerLevel);
  };
  /** `parentRefines`: the parent has data and meets the region (or the country), so this tile exists even without data of its own. */
  const visit = (t: TileAddress, parentRefines: boolean): void => {
    const rect = tileRect(grid, t);
    const inArea = lvOverlap(rect, area);
    if (!inArea && !(national && lvOverlap(rect, national.extent))) return;
    const cov = coverage(rect);
    const data = cov !== 'none';
    const inRegion = region(rect);
    const detail = inArea && data && inRegion;
    const nationalRefines = !!national && t.level + 1 < national.levels && national.inside(rect);
    if (!parentRefines && !detail && !(national && t.level === 0)) return;
    const id = tileId(t);
    const tile: PlannedTile = { t, id, rect, data, full: cov === 'all', children: [], priority: priority(t, rect) };
    terrain.set(id, tile);
    if (t.level + 1 >= grid.levels || !(detail || nationalRefines)) return;
    for (const c of childrenOf(t)) {
      visit(c, true);
      if (terrain.has(tileId(c))) tile.children.push(tileId(c));
    }
  };
  for (let y = grid.y0 ?? 0; y < grid.rows; y++) for (let x = grid.x0 ?? 0; x < grid.cols; x++) visit({ level: 0, x, y }, false);

  const layerTiles = (level: number): PlannedTile[] =>
    tilesIn(grid, level, area).flatMap((t) => {
      const rect = tileRect(grid, t);
      return region(rect) ? [{ t, id: `${t.x}_${t.y}`, rect, data: true, full: true, children: [], priority: priority(t, rect) }] : [];
    });
  return { shape, grid, levels, area, extent, origin, terrain, ...(national ? { national } : {}), layerLevel, farLevel, cells: layerTiles(layerLevel), far: layerTiles(farLevel) };
}
