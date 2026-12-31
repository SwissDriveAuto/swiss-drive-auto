/**
 * Places beside and on a street, for what the game guesses there
 * (street-life.ts, street-details.ts): slots along a street from its own
 * start, and numbers seeded by the place in the map (not in the scene, whose
 * origin is that of the block a player starts in). So the same thing stands
 * in the same place every time and for every player.
 */
import { hash } from './procedural.ts';
import type { RoadNetwork, Segment } from './roadnet.ts';
import { PAVED, type StreetGround } from './sidewalks.ts';

/** Where the scene's (0, 0) lies in the map (the manifest's `origin`), m. */
export interface MapOrigin {
  e0: number;
  n0: number;
}
export const NO_ORIGIN: MapOrigin = { e0: 0, n0: 0 };

/** Whole centimetres; what lies on a centimetre or half way to the next is far from the edge, so it is the same number whatever the origin. */
const cm = (v: number): number => Math.floor(v * 100 + 0.75);
/** A number of 0 … 1 for a square of `size` cm of the map, whichever origin the scene has. */
const seed = (o: MapOrigin, x: number, z: number, size: number, salt: number): number => hash(Math.floor(cm(x + o.e0) / size) & 0xfffff, Math.floor(cm(z - o.n0) / size) & 0xfffff, salt);
/** By the place, to the decimetre. */
export const placeSeed = (o: MapOrigin, x: number, z: number, salt: number): number => seed(o, x, z, 10, salt);
/** By the stretch of street, 45 m: how full it is. */
export const stretchSeed = (o: MapOrigin, x: number, z: number): number => seed(o, x, z, 4500, 961);

/** What kind of street a segment is, by the half width of its class: a measured width changes a little along a street, and what stands beside it must not come and go with that. */
export const kindOf = (s: Segment): number => s.classHalf ?? s.half;

/** The middle of the street at each step of `step` m along a segment, for what stands beside it: the same places whatever part of the street is asked for. */
export function eachSlot(roads: Pick<RoadNetwork, 'junctionAt'>, s: Segment, step: number, within: (x: number, z: number) => boolean, fn: (d: number) => void): void {
  for (let k = Math.ceil((s.s0 - step / 2) / step); (k + 0.5) * step < s.s0 + s.length; k++) {
    const d = (k + 0.5) * step - s.s0;
    if (d < 0) continue;
    const px = s.ax + ((s.bx - s.ax) / s.length) * d;
    const pz = s.az + ((s.bz - s.az) / s.length) * d;
    if (within(px, pz) && roads.junctionAt(px, pz) === undefined) fn(d);
  }
}

/** Free and paved around a spot beside a street. */
export const isFree = (ground: (x: number, z: number) => StreetGround | undefined, x: number, z: number, room: number): boolean => {
  const g = ground(x, z);
  return !!g && g.paved >= PAVED && g.clear >= room;
};
