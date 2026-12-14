/**
 * The national grid of map blocks: Switzerland cut into squares of
 * BLOCK_SIZE on fixed LV95 coordinates, so every block lines up with its
 * neighbours whatever was built first. A block is one root tile of the world
 * package's terrain quadtree (16 km, refined down to 500 m) and fills in by
 * 1 km cells. Its id is the south-west corner in km, as swisstopo names its
 * 1 km tiles: `2592-1200` covers E 2 592 000–2 608 000, N 1 200 000–1 216 000.
 * Browser-safe: the block picker in the viewer shares it.
 */
import { boundingRect, polygonIntersectsRect, type MultiPolygon, type Rect } from './geometry.ts';

/** Side of a block, m. */
export const BLOCK_SIZE = 16000;
/** Side of a cell, the unit a block fills in by, m. */
export const CELL_SIZE = 1000;
/** South-west anchor of the grid, LV95 m: a multiple of 32 km, so blocks of 32 km stay possible. */
export const GRID_ANCHOR = { e: 2464000, n: 1056000 } as const;
/** The extent the grid covers: all of Switzerland with a margin, LV95 m. */
export const GRID_EXTENT: Rect = { minE: 2464000, minN: 1056000, maxE: 2848000, maxN: 1312000 };

/** A block: its id and its south-west corner, LV95 m. */
export interface Block {
  id: string;
  e: number;
  n: number;
}

const ID = /^(\d{4})-(\d{4})$/;

/** The block whose south-west corner is (e, n), LV95 m; the corner must lie on the grid. */
export function blockAt(e: number, n: number): Block {
  if ((e - GRID_ANCHOR.e) % BLOCK_SIZE !== 0 || (n - GRID_ANCHOR.n) % BLOCK_SIZE !== 0) throw new Error(`not a block corner: ${e}, ${n}`);
  return { id: `${e / 1000}-${n / 1000}`, e, n };
}

/** The block that holds the point (e, n), LV95 m. */
export function blockOf(e: number, n: number): Block {
  const snap = (v: number, a: number) => a + Math.floor((v - a) / BLOCK_SIZE) * BLOCK_SIZE;
  return blockAt(snap(e, GRID_ANCHOR.e), snap(n, GRID_ANCHOR.n));
}

/** Parses a block id (`2592-1200`); throws when it is not a block of the grid. */
export function parseBlockId(id: string): Block {
  const m = ID.exec(id.trim());
  if (!m) throw new Error(`not a block id: ${id} (expected EEEE-NNNN, the south-west corner in km)`);
  return blockAt(Number(m[1]) * 1000, Number(m[2]) * 1000);
}

/** The rectangle of a block, LV95 m. */
export function blockRect(b: Block): Rect {
  return { minE: b.e, minN: b.n, maxE: b.e + BLOCK_SIZE, maxN: b.n + BLOCK_SIZE };
}

/** The blocks that share area with a rectangle, west to east, then south to north. */
export function blocksInRect(r: Rect): Block[] {
  const out: Block[] = [];
  const first = blockOf(r.minE, r.minN);
  for (let n = first.n; n < r.maxN; n += BLOCK_SIZE) for (let e = first.e; e < r.maxE; e += BLOCK_SIZE) out.push(blockAt(e, n));
  return out;
}

/** The blocks that share area with a polygon (a canton, a selection). */
export function blocksForPolygon(polygon: MultiPolygon): Block[] {
  return blocksInRect(boundingRect(polygon)).filter((b) => polygonIntersectsRect(polygon, blockRect(b)));
}

/** The blocks within `radius` m of a point (a square around it, as the world builds tiles). */
export function blocksAround(e: number, n: number, radius: number): Block[] {
  return blocksInRect({ minE: e - radius, minN: n - radius, maxE: e + radius, maxN: n + radius });
}

/** The 1 km cells of a block, as "e,n" keys in km of their south-west corner (the keys of `regionCells`). */
export function blockCells(b: Block): string[] {
  const out: string[] = [];
  const k = BLOCK_SIZE / CELL_SIZE;
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) out.push(`${b.e / 1000 + i},${b.n / 1000 + j}`);
  return out;
}

/** The block that holds a 1 km cell key ("e,n" in km). */
export function blockOfCell(key: string): Block {
  const [e, n] = key.split(',').map(Number) as [number, number];
  return blockOf(e * 1000, n * 1000);
}
