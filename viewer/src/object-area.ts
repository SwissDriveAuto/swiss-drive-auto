/**
 * Where the objects of a filled area stand (pure; object-doc.ts `PlacedArea`). World frame, as object-plot.ts.
 *
 * They stand on a grid that begins at the first point of the boundary and is turned as the objects are. What is random
 * about one (`scatter`) comes from its place in the grid and the seed, so it is the same after each load, and an object
 * stays where it is while another corner of the boundary is pulled.
 */
import { hash } from './hash.ts';
import type { Size } from './object-doc.ts';
import { inRing, toLocal, toWorld, type Plot } from './object-plot.ts';

type Point = readonly [x: number, z: number];

/** How the objects of an area stand. */
export interface Fill {
  /** From the middle of one to the next, both ways, m. */
  every: number;
  size: Size;
  heading: number;
  /** 0: an even grid that all look out of the same way; 1: each anywhere in its cell, looking anywhere. */
  scatter: number;
  seed: number;
}

/** The middles of the cells of the grid that lie inside the ring, row by row; at most `max`. */
function cellsIn(ring: readonly Point[], { every, heading }: Pick<Fill, 'every' | 'heading'>, max: number): [i: number, j: number][] {
  const [x, z] = ring[0]!;
  const local = ring.map(([px, pz]) => toLocal({ x, z, heading }, px, pz));
  const rows = local.map((p) => p[1] / every);
  const out: [number, number][] = [];
  // (only inside the ring: a long thin area across the grid is no more work than another)
  for (let j = Math.floor(Math.min(...rows)); j <= Math.max(...rows); j++) {
    const at = (j + 0.5) * every;
    const cuts = local
      .flatMap(([ax, az], k) => {
        const [bx, bz] = local[(k + 1) % local.length]!;
        return az <= at === bz <= at ? [] : [ax + ((at - az) / (bz - az)) * (bx - ax)];
      })
      .sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2)
      for (let i = Math.ceil(cuts[k]! / every - 0.5); (i + 0.5) * every < cuts[k + 1]!; i++) {
        if (out.length === max) return out;
        out.push([i, j]);
      }
  }
  return out;
}

/** How many objects an area has, counted up to `max`. */
export const countIn = (ring: readonly Point[], fill: Pick<Fill, 'every' | 'heading'>, max: number): number => cellsIn(ring, fill, max).length;

/** The plots of the objects in an area; at most `max`. */
export function areaPlots(ring: readonly Point[], fill: Fill, max: number): Plot[] {
  const { every, size, heading, scatter, seed } = fill;
  const [x, z] = ring[0]!;
  return cellsIn(ring, fill, max).map(([i, j]) => {
    /** From -1 to 1. */
    const random = (n: number): number => (hash(i, j, seed * 3 + n) * 2 - 1) * scatter;
    const place = (di: number, dj: number): Point => toWorld({ x, z, heading }, (i + 0.5 + di) * every, (j + 0.5 + dj) * every);
    let at = place(0, 0);
    if (scatter) {
      const moved = place(random(0) / 2, random(1) / 2);
      // (nothing leaves the area)
      if (inRing(ring, moved[0], moved[1])) at = moved;
    }
    return { x: at[0], z: at[1], heading: heading + random(2) * 180, size };
  });
}
