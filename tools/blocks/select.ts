/**
 * A selection of map: cantons, blocks, squares around points and single cells, resolved to
 * the blocks it touches and, per block, the 1 km cells to build. A whole
 * block is all its 256 cells; a canton is its cells plus a margin of
 * `margin` cells around them, so a canton build ends a little past its
 * border instead of at a wall, and a later build of the neighbour fills the
 * rest of the shared blocks. Pure: the canton outlines come in as polygons.
 */
import { blockCells, blockOfCell, blockRect, blocksAround, parseBlockId, type Block } from '../lib/blocks.ts';
import { polygonIntersectsRect, type MultiPolygon } from '../lib/geometry.ts';
import { regionCells } from '../map/world/region.ts';

/** What the user asked for. */
export interface Selection {
  /** Canton outlines by code. */
  cantons?: { code: string; polygon: MultiPolygon }[];
  /** Block ids (`2592-1200`): whole blocks. */
  blocks?: string[];
  /** Squares of side 2·radius around points (e.g. the site): whole blocks they touch. */
  around?: { e: number; n: number; radius: number }[];
  /** Single 1 km cells ("e,n" in km). */
  cells?: string[];
  /** Cells added around canton cells, km (default 1). */
  margin?: number;
}

/** A block of the selection and the cells to build in it ("e,n" keys in km). */
export interface SelectedBlock {
  block: Block;
  cells: string[];
}

/** The blocks of a selection, sorted by id, each with its cells sorted. */
export function resolveSelection(sel: Selection): SelectedBlock[] {
  const byBlock = new Map<string, { block: Block; cells: Set<string> }>();
  const add = (b: Block, cells: Iterable<string>) => {
    const entry = byBlock.get(b.id) ?? { block: b, cells: new Set<string>() };
    byBlock.set(b.id, entry);
    for (const c of cells) entry.cells.add(c);
  };
  for (const id of sel.blocks ?? []) {
    const b = parseBlockId(id);
    add(b, blockCells(b));
  }
  for (const a of sel.around ?? []) for (const b of blocksAround(a.e, a.n, a.radius)) add(b, blockCells(b));
  for (const c of sel.cells ?? []) add(blockOfCell(c), [c]);
  const margin = sel.margin ?? 1;
  for (const c of sel.cantons ?? []) for (const cell of withMargin(regionCells(c.polygon), margin)) add(blockOfCell(cell), [cell]);
  return [...byBlock.values()]
    .map(({ block, cells }) => ({ block, cells: [...cells].sort(cellOrder) }))
    .sort((a, b) => a.block.id.localeCompare(b.block.id));
}

/** The cells plus every cell within `margin` cells of one of them (a square ring). */
export function withMargin(cells: readonly string[], margin: number): string[] {
  const out = new Set(cells);
  if (margin <= 0) return [...out];
  for (const c of cells) {
    const [e, n] = c.split(',').map(Number) as [number, number];
    for (let de = -margin; de <= margin; de++) for (let dn = -margin; dn <= margin; dn++) out.add(`${e + de},${n + dn}`);
  }
  return [...out];
}

/** The canton codes whose outline meets a block (for labels and the picker). */
export function cantonsOfBlock(b: Block, cantons: readonly { code: string; polygon: MultiPolygon }[]): string[] {
  return cantons.filter((c) => polygonIntersectsRect(c.polygon, blockRect(b))).map((c) => c.code);
}

/** Merges cells already built in a block with new ones (a block grows; it never loses cells by a later build). */
export function mergeCells(built: readonly string[] | undefined, added: readonly string[]): string[] {
  return [...new Set([...(built ?? []), ...added])].sort(cellOrder);
}

/** South to north, then west to east. */
function cellOrder(a: string, b: string): number {
  const [ae, an] = a.split(',').map(Number) as [number, number];
  const [be, bn] = b.split(',').map(Number) as [number, number];
  return an - bn || ae - be;
}
