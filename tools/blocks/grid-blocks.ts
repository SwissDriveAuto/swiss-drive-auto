/** The blocks that hold Swiss land, worked out from the overview map (`ch-overview.json`). Browser-safe: the block picker reads it. */
import { BLOCK_SIZE, blockAt, GRID_ANCHOR, GRID_EXTENT } from '../lib/blocks.ts';
import { decodeLine, type Overview } from './overview-format.ts';

export interface GridBlock {
  id: string;
  /** South-west corner in overview units. */
  x: number;
  y: number;
  /** 1 km cells whose centre lies in Switzerland. */
  land: number;
  cantons: string[];
  /** Of these cells, how many are in each canton. */
  byCanton: Record<string, number>;
}

/** Point in a ring (flat, decoded), even-odd. */
function inRing(r: readonly number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i]!;
    const yi = r[i + 1]!;
    const xj = r[j]!;
    const yj = r[j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The blocks of the grid that hold Swiss land, with their land cells and cantons. */
export function gridBlocks(ov: Overview): GridBlock[] {
  const cantons = ov.cantons.map((c) => {
    const rings = c.rings.map(decodeLine);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rings)
      for (let i = 0; i < r.length; i += 2) {
        minX = Math.min(minX, r[i]!);
        maxX = Math.max(maxX, r[i]!);
        minY = Math.min(minY, r[i + 1]!);
        maxY = Math.max(maxY, r[i + 1]!);
      }
    return { code: c.code, rings, minX, minY, maxX, maxY };
  });
  const size = BLOCK_SIZE / ov.unit;
  const cell = 1000 / ov.unit;
  const out: GridBlock[] = [];
  for (let e = GRID_EXTENT.minE; e < GRID_EXTENT.maxE; e += BLOCK_SIZE)
    for (let n = GRID_EXTENT.minN; n < GRID_EXTENT.maxN; n += BLOCK_SIZE) {
      const x = (e - GRID_ANCHOR.e) / ov.unit;
      const y = (n - GRID_ANCHOR.n) / ov.unit;
      const near = cantons.filter((c) => c.maxX >= x && c.minX <= x + size && c.maxY >= y && c.minY <= y + size);
      if (!near.length) continue;
      let land = 0;
      const byCanton: Record<string, number> = {};
      for (let i = 0; i < size / cell; i++)
        for (let j = 0; j < size / cell; j++) {
          const px = x + (i + 0.5) * cell;
          const py = y + (j + 0.5) * cell;
          const c = near.find((k) => k.rings.some((r) => inRing(r, px, py)));
          if (c) {
            land++;
            byCanton[c.code] = (byCanton[c.code] ?? 0) + 1;
          }
        }
      if (land) out.push({ id: blockAt(e, n).id, x, y, land, cantons: Object.keys(byCanton).sort(), byCanton });
    }
  return out;
}
