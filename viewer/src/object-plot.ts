/**
 * The rectangle that a placed object covers in plan, and how the handles on the map change it (pure). World frame:
 * x east, z south. In the object's own frame +x is its right and −z the way it looks, as for all shapes of the street
 * furniture; a heading is in degrees clockwise from north.
 */
import type { PlacedObject, Size } from './object-doc.ts';

export interface Plot {
  x: number;
  z: number;
  heading: number;
  size: Size;
}

/** The smallest and the largest width and length, m. */
export interface SizeLimits {
  width: readonly [min: number, max: number];
  length: readonly [min: number, max: number];
}

/** The map's coordinates of the world's origin. */
export interface Origin {
  e0: number;
  n0: number;
}

const round = (v: number, step: number): number => Math.round(v / step) * step;
/** Without the tail of a binary fraction (12.3, not 12.300000000000001). */
export const tidy = (v: number, digits: number): number => Number(v.toFixed(digits));
export const clamp = (v: number, [min, max]: readonly [number, number]): number => Math.min(max, Math.max(min, v));

/** A heading of 0 up to 360 degrees. */
export const cleanHeading = (deg: number): number => tidy(((deg % 360) + 360) % 360, 1) % 360;

/** A size in tenths of a metre, within the limits. */
export const cleanSize = ([w, l]: Size, limits: SizeLimits): Size => [clamp(tidy(w, 1), limits.width), clamp(tidy(l, 1), limits.length)];

/** Points of the map in the world, and back as they are saved (to the centimetre). */
export const worldPoints = (points: readonly (readonly [number, number])[], { e0, n0 }: Origin): [x: number, z: number][] => points.map(([e, n]) => [e - e0, n0 - n]);
export const savedPoints = (points: readonly (readonly [number, number])[], { e0, n0 }: Origin): [east: number, north: number][] => points.map(([x, z]) => [tidy(x + e0, 2), tidy(n0 - z, 2)]);

export const plotOf = (o: Pick<PlacedObject, 'at' | 'heading' | 'size'>, { e0, n0 }: Origin): Plot => ({ x: o.at[0] - e0, z: n0 - o.at[1], heading: o.heading, size: o.size });

/** The place of a plot as it is saved (to the centimetre). */
export const placeOfPlot = (p: Plot, { e0, n0 }: Origin): Pick<PlacedObject, 'at' | 'heading' | 'size'> => ({ at: savedPoints([[p.x, p.z]], { e0, n0 })[0]!, heading: p.heading, size: p.size });

/** A point of the plot's own frame in the world. */
export function toWorld(p: Pick<Plot, 'x' | 'z' | 'heading'>, lx: number, lz: number): [x: number, z: number] {
  const a = (p.heading * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [p.x + lx * c - lz * s, p.z + lx * s + lz * c];
}

/** A point of the world in the plot's own frame. */
export function toLocal(p: Pick<Plot, 'x' | 'z' | 'heading'>, x: number, z: number): [lx: number, lz: number] {
  const a = (p.heading * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return [(x - p.x) * c + (z - p.z) * s, (z - p.z) * c - (x - p.x) * s];
}

/** The corners as signs of (right, back): front left first, then clockwise as seen from above. */
export const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
export type Corner = (typeof CORNERS)[number];

export const cornersOf = (p: Plot, more = 0): [number, number][] => CORNERS.map(([sx, sz]) => toWorld(p, sx * (p.size[0] / 2 + more), sz * (p.size[1] / 2 + more)));

/** Whether (x, z) is on the plot or at most `more` m beside it. */
export function onPlot(p: Plot, x: number, z: number, more = 0): boolean {
  const [lx, lz] = toLocal(p, x, z);
  return Math.abs(lx) <= p.size[0] / 2 + more && Math.abs(lz) <= p.size[1] / 2 + more;
}

/** The plot with a corner pulled to (x, z): the opposite corner stays. */
export function pullCorner(p: Plot, [sx, sz]: Corner, x: number, z: number, limits: SizeLimits): Plot {
  const [w, l] = p.size;
  const [lx, lz] = toLocal(p, x, z);
  const size = cleanSize([lx * sx + w / 2, lz * sz + l / 2], limits);
  const [cx, cz] = toWorld(p, (sx * (size[0] - w)) / 2, (sz * (size[1] - l)) / 2);
  return { ...p, x: cx, z: cz, size };
}

/** The plot between two corners at a heading. `along`: whether the type is longer than wide; the longer side becomes the length then (or the width). */
export function plotBetween(a: { x: number; z: number }, b: { x: number; z: number }, heading: number, limits: SizeLimits, along: boolean): Plot {
  let turned = heading;
  let [lx, lz] = toLocal({ ...a, heading }, b.x, b.z);
  if (Math.abs(lz) > Math.abs(lx) !== along && lx && lz) {
    turned = cleanHeading(heading + 90);
    [lx, lz] = toLocal({ ...a, heading: turned }, b.x, b.z);
  }
  const size = cleanSize([Math.abs(lx), Math.abs(lz)], limits);
  const [x, z] = toWorld({ ...a, heading: turned }, ((lx < 0 ? -1 : 1) * size[0]) / 2, ((lz < 0 ? -1 : 1) * size[1]) / 2);
  return { x, z, heading: turned, size };
}

/** The heading from the plot's middle to (x, z), in whole degrees, or the nearest step of 45° counted from the heading `steps`. */
export const headingTo = (p: Pick<Plot, 'x' | 'z'>, x: number, z: number, steps?: number): number => {
  const to = (Math.atan2(x - p.x, p.z - z) * 180) / Math.PI;
  return cleanHeading(steps === undefined ? Math.round(to) : steps + round(to - steps, 45));
};

/** Whether (x, z) lies inside a ring of points; the last one leads back to the first. */
export function inRing(ring: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let inside = false;
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]!;
    if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
  });
  return inside;
}
