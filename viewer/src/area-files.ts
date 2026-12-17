/**
 * The files of a world package that cover some areas (used by
 * `PublishedSource.preload`: a race course's corridor loaded into the cache
 * before a timed run). Pure: runs under `node:test`.
 */
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_IMAGERY_HIGH, TILE_FLAG_IMAGERY_LOW } from '../../tools/map/world/types.ts';
import { tileFile } from '../../tools/map/world/quadtree.ts';
import { boxDistanceXz, layerTiles, TileTree, type Box3Like } from './tiles.ts';

/** A circle in LV95 (m): its centre and radius. */
export interface PreloadArea {
  e: number;
  n: number;
  radius: number;
}

/**
 * What to preload: the terrain tiles of every level, their land cover (game look), the buildings, the road meshes
 * and the road centrelines (driving), the far buildings, the aerial images (the imagery looks).
 */
export type PreloadKind = 'terrain' | 'ground' | 'buildings' | 'roads' | 'lines' | 'far' | 'imagery';

/** Enough to drive the areas in the game look. */
export const DEFAULT_PRELOAD_KINDS: readonly PreloadKind[] = ['terrain', 'ground', 'buildings', 'roads', 'lines'];

/** The package-relative files of the given kinds whose tiles touch any of the areas, each once, coarse terrain first. */
export function areaFiles(manifest: WorldManifest, areas: readonly PreloadArea[], kinds: readonly PreloadKind[] = DEFAULT_PRELOAD_KINDS): string[] {
  const o = manifest.origin;
  // the areas in the world frame: x = E − E0, z = −(N − N0)
  const circles = areas.filter((a) => Number.isFinite(a.e) && Number.isFinite(a.n) && a.radius >= 0).map((a) => ({ x: a.e - o.e0, z: o.n0 - a.n, r: a.radius }));
  const touches = (b: Box3Like) => circles.some((c) => boxDistanceXz(b, c.x, c.z) <= c.r);
  const want = new Set(kinds);
  const out = new Set<string>();
  const tree = new TileTree(manifest);
  const tiles = [...tree.byId.values()].filter((t) => touches(t.box)).sort((a, b) => a.level - b.level);
  for (const t of tiles) {
    if (want.has('terrain')) out.add(t.file);
    if (want.has('ground') && manifest.ground && t.flags & TILE_FLAG_GROUND) out.add(tileFile(manifest.ground.files, t));
    if (want.has('imagery') && manifest.version === 2 && manifest.imagery) {
      if (t.flags & TILE_FLAG_IMAGERY_LOW) out.add(tileFile(manifest.imagery.files.replace('{set}', 'low'), t));
      if (t.flags & TILE_FLAG_IMAGERY_HIGH) out.add(tileFile(manifest.imagery.files.replace('{set}', 'high'), t));
    }
  }
  for (const [kind, layer] of [
    ['buildings', manifest.buildings],
    ['roads', manifest.roads],
    ['lines', manifest.roadLines],
    ['far', manifest.buildingsFar],
  ] as const) {
    if (!want.has(kind)) continue;
    for (const t of layerTiles(manifest, layer)) if (touches(t.box)) out.add(t.file);
  }
  return [...out];
}
