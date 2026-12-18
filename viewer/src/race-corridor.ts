/**
 * The area a race course needs loaded before a timed run (a host preloads it, see `PublishedWorld.preload`): the
 * course from the start through every checkpoint to the finish (a circuit goes back to the start), widened by a
 * margin on both sides, as circles in LV95. Pure: runs under `node:test`.
 */
import type { PreloadArea } from './area-files.ts';
import type { RaceDoc } from './race-model.ts';

/** How far either side of the course's straight legs is covered, m. */
export const CORRIDOR_MARGIN = 150;

/**
 * Circles in LV95 that cover every point within `margin` metres of the course's legs (straight lines from gate to
 * gate, the start and the finish included). Centres lie at most `margin` apart along a leg and the radius is
 * `margin · √(5/4)`, so the strip between two neighbours is still `margin` wide on each side. Empty when the race has
 * no start or no known origin (its coordinates cannot be placed on the map).
 */
export function raceCorridor(race: RaceDoc, margin = CORRIDOR_MARGIN): PreloadArea[] {
  const o = race.package.origin;
  if (!race.start || !o || !(margin > 0)) return [];
  const course = [race.start, ...race.checkpoints, ...(race.kind === 'sprint' && race.finish ? [race.finish] : []), ...(race.kind === 'circuit' ? [race.start] : [])];
  const radius = Math.ceil(margin * Math.sqrt(1.25));
  // scene x = E − e0, z = −(N − n0)
  const area = (x: number, z: number): PreloadArea => ({ e: o.e0 + x, n: o.n0 - z, radius });
  const out: PreloadArea[] = [area(course[0]!.x, course[0]!.z)];
  for (let i = 1; i < course.length; i++) {
    const a = course[i - 1]!;
    const b = course[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / margin));
    for (let s = 1; s <= steps; s++) out.push(area(a.x + ((b.x - a.x) * s) / steps, a.z + ((b.z - a.z) * s) / steps));
  }
  return out;
}
