/**
 * Which tiles of a world package to show and to load (no rendering here, so
 * it runs under `node:test`).
 *
 * - **Terrain levels by screen-space error:** a terrain tile is refined into
 *   its children while one pixel of its aerial image would cover more than
 *   `tau` screen pixels at the tile's nearest point (its texel size × the
 *   camera's focal length in pixels / distance). Tiles outside the view
 *   refine only at `outOfView` times the error, so turning round never shows
 *   holes but costs little. A refined tile is merged again only once the
 *   error has dropped below `tau / hysteresis`, so tiles at the boundary do
 *   not flicker. `minRefine` forces a level near the camera (the roads need
 *   the terrain fitted under them).
 * - **No holes:** a tile is drawn in place of its children until every one of
 *   them is ready (loaded and uploaded); a tile that is wanted but not ready
 *   is drawn as its nearest ready ancestor.
 * - **Budget:** when the wanted tiles would use more memory than the budget,
 *   the error threshold is raised step by step until they fit. Loaded tiles
 *   that are not needed are kept as a cache and unloaded least recently used
 *   first (farthest first among equals) once the budget is exceeded.
 * - **Several views** (two people at one screen): one selection for all of
 *   them. A tile is refined when any view asks for it, and is as urgent as for
 *   the view that needs it most; there is one budget for all.
 * - **Layers** (buildings, far buildings, roads, road lines) are loaded within
 *   a distance of the nearest camera, with the same hysteresis.
 */
import type { WorldLayer, WorldManifest, WorldTerrainTile } from '../../tools/map/world/types.ts';
import { TILE_FLAG_EMPTY, TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_HIGH, TILE_FLAG_IMAGERY_LOW, TILE_FLAG_NO_IMAGERY, TILE_FLAG_PARTLY_EMPTY, TILE_FLAG_REFINABLE } from '../../tools/map/world/types.ts';
import type { GroundLookId } from './scenery.ts';
import { tileFile, tileId, tileXz } from '../../tools/map/world/quadtree.ts';

export interface Box3Like {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface TileNode {
  id: string;
  level: number;
  x: number;
  y: number;
  /** World-frame box (heights from the manifest). */
  box: Box3Like;
  /** Ground size of one image pixel, m. */
  texel: number;
  /** Relative to the package folder. */
  file: string;
  /** Estimated GPU memory of the tile when loaded in the current ground look (its geometry and the textures it brings), bytes (`TileTree.setLook`). */
  bytes: number;
  parent: TileNode | undefined;
  /** Built children (only when all planned ones are built: `refinable`). */
  children: TileNode[];
  refinable: boolean;
  empty: 'none' | 'part' | 'all';
  /** The manifest's flags of the tile (types.ts `TILE_FLAG_*`). */
  flags: number;
}

/** GPU memory of a texture of `size`² RGBA8 with mipmaps, bytes. */
export const textureBytes = (size: number): number => Math.round((size * size * 4 * 4) / 3);
/** GPU memory of a terrain tile's geometry (positions, uvs, 16-bit indices, skirt), bytes. */
export const terrainGeometryBytes = (posts: number): number => {
  const v = (posts + 1) ** 2 + 4 * posts;
  return v * 20 + (posts * posts * 6 + 4 * posts * 6) * 2;
};

/**
 * GPU memory of a version 2 terrain tile's own geometry, bytes: positions,
 * and normals in the game look (the texture coordinates and the triangles are
 * shared by all tiles).
 */
export const terrainPositionBytes = (posts: number, normals: boolean): number => ((posts + 1) ** 2 + 4 * posts) * (normals ? 24 : 12);

/**
 * The tile whose image a tile shows in an imagery look of a version 2
 * package: itself or its nearest ancestor with an image of the set (in the
 * high look the nearest with a high or a low image), or undefined.
 */
export function imageryOwner(t: TileNode, look: 'low' | 'high'): { node: TileNode; set: 'low' | 'high' } | undefined {
  // no imagery under it (the national base): the game ground stands in, not an ancestor's empty image
  if (t.flags & TILE_FLAG_NO_IMAGERY) return undefined;
  for (let n: TileNode | undefined = t; n; n = n.parent) {
    if (look === 'high' && n.flags & TILE_FLAG_IMAGERY_HIGH) return { node: n, set: 'high' };
    if (n.flags & TILE_FLAG_IMAGERY_LOW) return { node: n, set: 'low' };
  }
  return undefined;
}

export class TileTree {
  readonly roots: TileNode[] = [];
  readonly byId = new Map<string, TileNode>();
  /** The manifest the tiles come from (`extend` replaces it with a grown one). */
  manifest: WorldManifest;
  private look: GroundLookId = 'high';

  constructor(manifest: WorldManifest) {
    this.manifest = manifest;
    this.addTiles(manifest.terrain.tiles);
  }

  /**
   * Adds the tiles of a grown manifest (the same grid and frame with more blocks: a neighbour joined) that are not in
   * the tree yet; the tiles there already stay as they are. Returns the tiles added.
   */
  extend(manifest: WorldManifest): TileNode[] {
    this.manifest = manifest;
    return this.addTiles(manifest.terrain.tiles.filter((t) => !this.byId.has(tileId({ level: t[0], x: t[1], y: t[2] }))));
  }

  private addTiles(tiles: readonly WorldTerrainTile[]): TileNode[] {
    const m = this.manifest;
    const added: TileNode[] = [];
    for (const t of tiles) {
      const [level, x, y, minY, maxY, f] = t;
      const level0 = m.levels[level]!;
      const xz = tileXz(m.grid, { level, x, y }, m.origin);
      const id = tileId({ level, x, y });
      const node: TileNode = {
        id,
        level,
        x,
        y,
        box: { minX: xz.minX, maxX: xz.maxX, minZ: xz.minZ, maxZ: xz.maxZ, minY, maxY },
        texel: level0.metresPerPixel,
        file: tileFile(m.terrain.files, { level, x, y }),
        bytes: 0,
        parent: undefined,
        children: [],
        refinable: (f & TILE_FLAG_REFINABLE) !== 0,
        empty: f & TILE_FLAG_EMPTY ? 'all' : f & TILE_FLAG_PARTLY_EMPTY ? 'part' : 'none',
        flags: f,
      };
      this.byId.set(id, node);
      added.push(node);
    }
    const isNew = new Set(added);
    for (const node of added) {
      if (node.level === 0) {
        this.roots.push(node);
        continue;
      }
      const parent = this.byId.get(tileId({ level: node.level - 1, x: node.x >> 1, y: node.y >> 1 }));
      if (parent) {
        node.parent = parent;
        parent.children.push(node);
      } else this.roots.push(node); // orphan (parent not built): treat as a root
    }
    // an orphan whose parent came now is a root no more
    for (let i = this.roots.length - 1; i >= 0; i--) {
      const r = this.roots[i]!;
      if (r.level === 0 || r.parent || isNew.has(r)) continue;
      const parent = this.byId.get(tileId({ level: r.level - 1, x: r.x >> 1, y: r.y >> 1 }));
      if (!parent) continue;
      r.parent = parent;
      parent.children.push(r);
      this.roots.splice(i, 1);
    }
    for (const node of added) if (node.refinable && node.children.length === 0) node.refinable = false;
    this.setLook(this.look);
    return added;
  }

  /**
   * Sets every tile's estimated memory for a ground look. Version 1: the
   * geometry and, in the imagery look, the embedded image. Version 2: the
   * positions, and the images the tile owns that the look shows (a tile that
   * shows its ancestor's image costs nothing more). The game look adds the
   * land cover's two textures.
   */
  setLook(look: GroundLookId): void {
    this.look = look;
    const m = this.manifest;
    const ground = m.ground ? 2 * textureBytes(m.ground.size) : 0;
    for (const n of this.byId.values()) {
      const image = n.flags & TILE_FLAG_EMPTY ? 256 : m.levels[n.level]!.texture;
      const game = look === 'game' && n.flags & TILE_FLAG_GROUND ? ground : 0;
      if (m.version === 1) n.bytes = terrainGeometryBytes(m.posts) + (look === 'game' && game ? game : textureBytes(image));
      else {
        let own = 0;
        if (look !== 'game' && n.flags & TILE_FLAG_IMAGERY_LOW) own += textureBytes(image);
        if (look === 'high' && n.flags & TILE_FLAG_IMAGERY_HIGH) own += textureBytes(image);
        n.bytes = terrainPositionBytes(m.posts, look === 'game') + own + game;
      }
    }
  }

  /** The finest tile containing (x, z), up to `maxLevel`, that the selection can reach: it refines only through refinable tiles (in a partial build, a tile with some children built is not). */
  loadableAt(x: number, z: number, maxLevel = Infinity): TileNode | undefined {
    let best: TileNode | undefined;
    let list = this.roots;
    for (;;) {
      const n = list.find((t) => x >= t.box.minX && x <= t.box.maxX && z >= t.box.minZ && z <= t.box.maxZ);
      if (!n || n.level > maxLevel) return best;
      best = n;
      if (!n.refinable) return best;
      list = n.children;
    }
  }

  /** The finest built tile containing world point (x, z) whose level is at most `maxLevel`. */
  finestAt(x: number, z: number, maxLevel = Infinity): TileNode | undefined {
    let best: TileNode | undefined;
    let list = this.roots;
    for (;;) {
      const n = list.find((t) => x >= t.box.minX && x <= t.box.maxX && z >= t.box.minZ && z <= t.box.maxZ);
      if (!n || n.level > maxLevel) return best;
      best = n;
      list = n.children;
    }
  }
}

export interface View {
  x: number;
  y: number;
  z: number;
  /** Screen pixels per unit of size at distance 1 (viewport height / (2 tan(fov / 2))). */
  focal: number;
  /** Whether the box is (about) in view; undefined means everything is. */
  inView?: (box: Box3Like) => boolean;
}

export interface SelectOptions {
  /** Screen pixels one image pixel may cover before the tile is refined. */
  tau: number;
  /** A refined tile merges again only below tau / hysteresis. */
  hysteresis: number;
  /** Tiles out of view refine only at this many times the error. */
  outOfView: number;
  /** Always refine tiles of a level below `level` within `distance` m of the camera (horizontal). */
  minRefine?: { level: number; distance: number };
  /** Budget for the wanted tiles, bytes. */
  budgetBytes: number;
  /** Roots farther than this (horizontal, m) are left out: beyond the fog (a national base has hundreds of roots). */
  horizon?: number;
}

/** Distance from point (x, y, z) to a box, m (0 inside). */
export function boxDistance(b: Box3Like, x: number, y: number, z: number): number {
  const dx = Math.max(b.minX - x, 0, x - b.maxX);
  const dy = Math.max(b.minY - y, 0, y - b.maxY);
  const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
  return Math.hypot(dx, dy, dz);
}

/** Horizontal distance from (x, z) to a box. */
export const boxDistanceXz = (b: Box3Like, x: number, z: number): number => Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ));

export interface Point3Like {
  x: number;
  y: number;
  z: number;
}

/** Distance from the nearest of `points` to a box, m (0 inside; Infinity without points). */
export function nearestDistance(b: Box3Like, points: readonly Point3Like[]): number {
  let d = Infinity;
  for (let i = 0; i < points.length; i++) d = Math.min(d, boxDistance(b, points[i]!.x, points[i]!.y, points[i]!.z));
  return d;
}

/** Horizontal distance from the nearest of `points` to a box, m. */
export function nearestDistanceXz(b: Box3Like, points: readonly Point3Like[]): number {
  let d = Infinity;
  for (let i = 0; i < points.length; i++) d = Math.min(d, boxDistanceXz(b, points[i]!.x, points[i]!.z));
  return d;
}

export interface Selection {
  /** Tiles to draw: they cover the built area without overlaps. */
  display: TileNode[];
  /** Tiles to have loaded, most urgent first (coarse before fine, near before far, in view before out of view). */
  want: TileNode[];
  /** The error threshold used (raised from `tau` when over budget). */
  tau: number;
  /** Tiles that are refined now (kept for the next frame's hysteresis). */
  refined: Set<string>;
  /** Estimated GPU memory of `want`, bytes. */
  bytes?: number;
}

/**
 * Chooses the terrain tiles to draw and to load for all `views` together. `ready(id)` says whether a
 * tile can be drawn now; `previous` is the last selection's refined set.
 */
export function selectTerrain(tree: TileTree, views: readonly View[], opts: SelectOptions, ready: (id: string) => boolean, previous: ReadonlySet<string> = new Set()): Selection {
  let o = opts;
  for (let attempt = 0; ; attempt++) {
    const sel = selectOnce(tree, views, o, ready, previous);
    const bytes = sel.want.reduce((s, t) => s + t.bytes, 0);
    if (bytes <= opts.budgetBytes || attempt >= 12) return { ...sel, bytes };
    // coarser everywhere; after a few steps also a smaller radius of the levels kept for the roads
    o = { ...o, tau: o.tau * 1.25, ...(attempt >= 4 && o.minRefine ? { minRefine: { ...o.minRefine, distance: o.minRefine.distance * 0.7 } } : {}) };
  }
}

function selectOnce(tree: TileTree, views: readonly View[], opts: SelectOptions, ready: (id: string) => boolean, previous: ReadonlySet<string>): Selection {
  const refined = new Set<string>();
  const want: { t: TileNode; key: number }[] = [];
  const display: TileNode[] = [];
  /** Whether the view asks for the tile's children: `d` is its distance, `was` says that the tile is refined already. */
  const asks = (t: TileNode, view: View, d: number, inView: boolean, was: boolean): boolean => {
    const factor = inView ? 1 : opts.outOfView;
    const sse = (t.texel * view.focal) / Math.max(d, 1e-3);
    const threshold = (opts.tau * factor) / (was ? opts.hysteresis : 1);
    if (sse > threshold) return true;
    const mr = opts.minRefine;
    return !!mr && t.level < mr.level && boxDistanceXz(t.box, view.x, view.z) < mr.distance * (was ? opts.hysteresis : 1);
  };
  /** Visits a tile; returns the tiles that cover it for drawing, or undefined when nothing ready covers all of it. */
  const visit = (t: TileNode): TileNode[] | undefined => {
    const was = previous.has(t.id);
    let key = Infinity;
    let refine = false;
    for (let i = 0; i < views.length; i++) {
      const view = views[i]!;
      const inView = !view.inView || view.inView(t.box) || boxDistanceXz(t.box, view.x, view.z) < 300;
      const d = boxDistance(t.box, view.x, view.y, view.z);
      key = Math.min(key, t.level * 1e6 + (inView ? 0 : 5e5) + Math.min(d, 4.99e5));
      refine ||= t.refinable && asks(t, view, d, inView, was);
    }
    want.push({ t, key });
    if (!refine) return ready(t.id) ? [t] : undefined;
    refined.add(t.id);
    const parts: TileNode[] = [];
    let covered = true;
    for (const c of t.children) {
      const sub = visit(c);
      if (sub) parts.push(...sub);
      else covered = false;
    }
    if (covered) return parts;
    // a child is not ready yet: the tile itself stands in for all of them
    return ready(t.id) ? [t] : undefined;
  };
  for (const r of tree.roots) {
    if (opts.horizon !== undefined && nearestDistanceXz(r.box, views) > opts.horizon) continue;
    const cover = visit(r);
    if (cover) display.push(...cover);
  }
  want.sort((a, b) => a.key - b.key);
  return { display, want: want.map((w) => w.t), tau: opts.tau, refined };
}

export interface Resident {
  id: string;
  bytes: number;
  /** Frame (or time) the tile was last wanted. */
  lastUsed: number;
  /** Distance from the nearest camera, m (farther goes first among equally old tiles). */
  distance: number;
}

/**
 * Which loaded tiles to unload so the total stays within `budgetBytes`: never
 * those in `keep`; the least recently used first, the farthest first among
 * equally old ones.
 */
export function planUnload(loaded: readonly Resident[], keep: ReadonlySet<string>, budgetBytes: number): string[] {
  let total = loaded.reduce((s, t) => s + t.bytes, 0);
  if (total <= budgetBytes) return [];
  const candidates = loaded.filter((t) => !keep.has(t.id)).sort((a, b) => a.lastUsed - b.lastUsed || b.distance - a.distance);
  const out: string[] = [];
  for (const t of candidates) {
    if (total <= budgetBytes) break;
    out.push(t.id);
    total -= t.bytes;
  }
  return out;
}

export interface LayerTile {
  /** `<x>_<y>` on the layer's grid. */
  id: string;
  x: number;
  y: number;
  box: Box3Like;
  file: string;
  count: number;
  triangles: number;
}

/** The tiles of a layer, with their world-frame boxes. */
export function layerTiles(m: WorldManifest, layer: WorldLayer | undefined): LayerTile[] {
  if (!layer) return [];
  return layer.tiles.map(([x, y, minY, maxY, count, triangles]) => {
    const xz = tileXz(m.grid, { level: layer.level, x, y }, m.origin);
    const finite = Number.isFinite(minY) && Number.isFinite(maxY);
    return {
      id: `${x}_${y}`,
      x,
      y,
      box: { ...xz, minY: finite ? minY : 0, maxY: finite ? maxY : 0 },
      file: tileFile(layer.files, { level: layer.level, x, y }),
      count,
      triangles,
    };
  });
}

/**
 * The layer tiles to have loaded: those within `radius` m of the nearest of
 * `points` (3D distance to their box), or within `radius · hysteresis` when already
 * loaded. Nearest first.
 */
export function selectLayer<T extends LayerTile>(tiles: readonly T[], points: readonly Point3Like[], radius: number, hysteresis: number, loaded: (id: string) => boolean): T[] {
  const out: { t: T; d: number }[] = [];
  for (const t of tiles) {
    const d = nearestDistance(t.box, points);
    // (in every frame, for all tiles of the open blocks: `loaded` is asked only where its answer matters)
    if (d <= radius || (d <= radius * hysteresis && loaded(t.id))) out.push({ t, d });
  }
  return out.sort((a, b) => a.d - b.d).map((o) => o.t);
}
