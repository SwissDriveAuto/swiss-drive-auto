/** How high the ground is where trees are planted (trees.ts), from the terrain that is loaded. */
import { quarterOf, type Box2, type TreeSource } from './trees.ts';

interface Tile {
  id: string;
  level: number;
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
  children: readonly Tile[];
}
interface Heights {
  at(x: number, z: number): number | undefined;
}

/** A hair's breadth between boxes that share an edge, m. */
const EDGE = 1e-6;
const within = (a: Box2, b: Box2): boolean => b.minX <= a.minX + EDGE && b.maxX >= a.maxX - EDGE && b.minZ <= a.minZ + EDGE && b.maxZ >= a.maxZ - EDGE;

/**
 * The finest terrain over `box` (`heightsOf`: what is loaded of a tile): the finest tile that covers all of it, and in
 * its quarters their own tiles. So the cards, whose cells are as large as four tiles of the finest level, stand as high
 * as the 3D trees, and none goes up or down when one takes the place of the other.
 */
export function treeHeights(roots: readonly Tile[], box: Box2, heightsOf: (id: string) => Heights | undefined): ReturnType<TreeSource['heights']> {
  const [cx, cz] = [(box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2];
  let whole: Heights | undefined;
  let level = -1;
  let list = roots;
  for (;;) {
    const t = list.find((n) => within(box, n.box) && cx >= n.box.minX && cx <= n.box.maxX && cz >= n.box.minZ && cz <= n.box.maxZ);
    if (!t) break;
    const h = heightsOf(t.id);
    if (h) {
      whole = h;
      level = t.level;
    }
    list = t.children;
  }
  const quarters = list.flatMap((t) => {
    const heights = within(t.box, box) ? heightsOf(t.id) : undefined;
    return heights ? [{ bit: quarterOf(box, (t.box.minX + t.box.maxX) / 2, (t.box.minZ + t.box.maxZ) / 2), box: t.box, heights }] : [];
  });
  // (without anything under the rest of it the cell waits)
  if (!whole && quarters.length < 4) return undefined;
  return {
    at(x, z) {
      for (const q of quarters) if (x >= q.box.minX && x < q.box.maxX && z >= q.box.minZ && z < q.box.maxZ) return q.heights.at(x, z) ?? whole?.at(x, z);
      return whole?.at(x, z);
    },
    level: quarters.length === 4 ? list[0]!.level : level,
    fineQuarters: quarters.reduce((bits, q) => bits | q.bit, 0),
  };
}
