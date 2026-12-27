/**
 * What must be there before a player may see a place after a jump, or at the start of the game: the files without which
 * the picture near them would still change. No rendering here, tested under `node:test`; world-package.ts asks for these
 * files first while a screen covers the game, and says when all is drawn (`WorldStreamer.view`).
 *
 * A file that arrived is not yet a picture: a terrain tile is drawn only when its three neighbours of the same parent
 * are there too, and a road only when all the ground under its tile is drawn at the level the roads are fitted to.
 * Before, the coarse ground is seen, without the roads, with vehicles and grass sunk into it. So the needed files are
 * looked up from the picture: the tiles that will be drawn, and what they wait for.
 */
import { boxDistance, nearestDistance, type Box3Like, type TileNode, type View } from './tiles.ts';

export const FINISHED_VIEW = {
  /** Everything this near is finished, also behind the player: they may turn round at once, m. */
  around: 250,
  /** Farther away, in view, the ground may be coarser than it will be, up to this many screen pixels for one of its image's. */
  error: 6,
  /** Roads in view this far away are drawn, m. */
  roads: 800,
  /** So are the walls, m. */
  walls: 400,
  /** So are buildings, m. */
  buildings: 600,
  /** The land cover for the trees in view this far away is there, m. */
  trees: 600,
  /** Blocks of a published map this near are open: their hills stand behind the place, m. */
  blocks: 5000,
  /** The road centrelines (bridges, crossings, parked cars), m. */
  lines: 600,
} as const;

export interface ViewItem {
  kind: 'terrain' | 'imagery' | 'buildings' | 'far' | 'roads' | 'walls' | 'lines' | 'objects' | 'ground';
  id: string;
  box: Box3Like;
}

export interface ViewQuery {
  /** What the view wants loaded, by key. */
  wanted: ReadonlyMap<string, ViewItem>;
  tile(id: string): TileNode | undefined;
  /** The terrain tiles that are drawn as their children. */
  refined: ReadonlySet<string>;
  /** Of all people at the screen: it goes when the picture of each is finished. */
  views: readonly View[];
  /** The terrain level the roads are fitted to: over coarser ground they are not drawn. */
  fittedLevel: number;
  /** The keys of the files that give a terrain tile its look (land cover, image). */
  looks(tile: TileNode): readonly string[];
}

const overlaps = (a: Box3Like, b: Box3Like): boolean => a.maxX > b.minX && a.minX < b.maxX && a.maxZ > b.minZ && a.minZ < b.maxZ;

/** The keys of `wanted` that the picture near the player needs (with several views: near any of them). */
export function neededForView(q: ViewQuery): Set<string> {
  const F = FINISHED_VIEW;
  const { views } = q;
  /** Within `reach` in view, or near on any side. */
  const seen = (b: Box3Like, reach: number): boolean =>
    views.some(({ x, y, z, inView }) => {
      const d = boxDistance(b, x, y, z);
      return d <= F.around || (d <= reach && (!inView || inView(b)));
    });
  /** Ground that is near, or in view and so coarse that it would still change visibly. */
  const plain = (t: TileNode): boolean =>
    views.some(({ x, y, z, focal, inView }) => {
      if (boxDistance(t.box, x, y, z) <= F.around) return true;
      return (!inView || inView(t.box)) && (!t.parent || (t.parent.texel * focal) / Math.max(boxDistance(t.parent.box, x, y, z), 1e-3) > F.error);
    });
  const needed = new Set<string>();
  const roads: Box3Like[] = [];
  const terrain: TileNode[] = [];
  for (const [key, w] of q.wanted) {
    if (w.kind === 'terrain') {
      const t = q.tile(w.id);
      if (t) terrain.push(t);
    } else if (w.kind === 'roads' || w.kind === 'walls') {
      if (!seen(w.box, w.kind === 'roads' ? F.roads : F.walls)) continue;
      needed.add(key);
      roads.push(w.box);
    } else if (w.kind === 'buildings' ? seen(w.box, F.buildings) : w.kind === 'lines' ? nearestDistance(w.box, views) <= F.lines : w.kind === 'objects' ? nearestDistance(w.box, views) <= F.around : w.kind === 'ground' && !q.tile(w.id)?.children.length && seen(w.box, F.trees)) needed.add(key);
  }
  /** The tiles that must be ready so that these are drawn. */
  const ground = new Set<TileNode>();
  for (const t of terrain) {
    if (!plain(t) && !(t.level <= q.fittedLevel && roads.some((r) => overlaps(r, t.box)))) continue;
    // a tile is drawn only together with the others of its parent, and so on up
    ground.add(t);
    for (let n = t; n.parent; n = n.parent) for (const c of n.parent.children) ground.add(c);
  }
  for (const t of ground) {
    // (a tile whose children are all drawn is not seen itself; a root counts as part of the world only once it is there)
    const hidden = q.refined.has(t.id) && t.children.every((c) => ground.has(c));
    for (const key of hidden ? (t.parent ? [] : [`terrain:${t.id}`]) : [`terrain:${t.id}`, ...q.looks(t)]) if (q.wanted.has(key)) needed.add(key);
  }
  return needed;
}
