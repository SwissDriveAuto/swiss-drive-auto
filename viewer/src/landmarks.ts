/**
 * Which buildings of the map a landmark stands for (pure; docs/make-an-object.md, "A landmark in the place of plain
 * buildings").
 *
 * A building is found by its number. Its place is looked at too: the numbers are those of one edition of the data, and
 * nothing that stands elsewhere may ever vanish. When the number is not there, the building at the same place and of
 * the same size is it. Neither: the map has changed, and the landmark is not shown.
 */
import type { ReplacedBuilding } from '../../tools/object/standard.ts';

/** A building in the frame of the world: the middle of its box and the size of it, m. */
export interface BuildingBox {
  ref?: string;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** How far the middle and each side of a building may be off, m: with its number, and without. */
export const REPLACED_TOLERANCE = { number: 10, place: 3 } as const;

export const inWorld = (r: Pick<ReplacedBuilding, 'at' | 'size'> & { id?: string }, origin: { e0: number; n0: number }): BuildingBox => ({ ...(r.id ? { ref: r.id } : {}), x: r.at[0] - origin.e0, z: origin.n0 - r.at[1], w: r.size[0], d: r.size[1] });

/** For each wanted building the index of the one it is, or -1. No building is taken twice. */
export function matchReplaced(wanted: readonly BuildingBox[], there: readonly BuildingBox[]): number[] {
  const off = (a: BuildingBox, b: BuildingBox): number => Math.max(Math.hypot(a.x - b.x, a.z - b.z), Math.abs(a.w - b.w), Math.abs(a.d - b.d));
  const taken = new Set<number>();
  const take = (w: BuildingBox, tolerance: number, fits: (b: BuildingBox) => boolean): number => {
    let best = -1;
    let least = tolerance;
    there.forEach((b, i) => {
      if (taken.has(i) || !fits(b)) return;
      const d = off(w, b);
      if (d <= least) [best, least] = [i, d];
    });
    if (best >= 0) taken.add(best);
    return best;
  };
  const byNumber = wanted.map((w) => take(w, REPLACED_TOLERANCE.number, (b) => b.ref !== undefined && b.ref === w.ref));
  return byNumber.map((i, k) => (i >= 0 ? i : take(wanted[k]!, REPLACED_TOLERANCE.place, () => true)));
}
