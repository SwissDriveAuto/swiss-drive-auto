/**
 * Where a house package sits in the map's world frame (`tools/map/README.md`
 * "Frame", docs/house-schema.md "manifest.json"): the house-local point `anchor.local`
 * goes to the anchor's LV95 position, the house turns by `rotation_deg` about +Y,
 * and house-local y = 0 goes to `anchor.height_ln02`, or, when that is null,
 * to the height chosen from the terrain under the footprint (footprint.ts
 * `groundFloorHeight`); `anchor.height_offset` is added to either.
 */
import type { Manifest, Vec2 } from '../../tools/house/types.ts';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import { groundFloorHeight, groundStats, samplePolygon, type Footprint, type GroundStats } from './footprint.ts';

export interface Placement {
  /** World position of the house-local origin. */
  x: number;
  y: number;
  z: number;
  /** Rotation about +Y, radians, counter-clockwise seen from above (three.js `rotation.y`). */
  yaw: number;
}

/** A placement with the terrain found under the footprint (world heights), when there was a footprint and terrain. */
export interface HousePlacement extends Placement {
  ground?: GroundStats;
}

export const IDENTITY: Placement = { x: 0, y: 0, z: 0, yaw: 0 };

/** Spacing of the terrain samples under the footprint, m. */
export const GROUND_SAMPLING = 0.5;

/** World (x, z) of the house anchor. */
export function anchorWorld(m: Pick<Manifest, 'anchor'>, origin: { e0: number; n0: number }): { x: number; z: number } {
  return { x: m.anchor.lv95_e - origin.e0, z: -(m.anchor.lv95_n - origin.n0) };
}

/**
 * Placement of the house. `groundAt` gives the terrain height at a world
 * (x, z). Without `height_ln02` the height comes from the terrain under
 * `footprint` (the house-local outline of the lowest level and its door
 * fronts), or, without a footprint, from the terrain at the anchor.
 */
export function placeHouse(
  m: Pick<Manifest, 'anchor' | 'rotation_deg'>,
  origin: { e0: number; n0: number },
  groundAt: (x: number, z: number) => number | undefined,
  footprint?: Pick<Footprint, 'outline' | 'doors'>,
): HousePlacement {
  const a = anchorWorld(m, origin);
  const yaw = ((m.rotation_deg ?? 0) * Math.PI) / 180;
  const [lx, lz] = m.anchor.local ?? [0, 0];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // world = anchor + R(yaw)·(p − local), with R(yaw)·(dx, dz) = (dx·c + dz·s, −dx·s + dz·c)
  const flat: Placement = { x: a.x - (lx * c + lz * s), y: 0, z: a.z - (-lx * s + lz * c), yaw };
  const heights = (points: readonly Vec2[]): number[] =>
    points.flatMap(([x, z]) => {
      const w = toWorld(flat, x, 0, z);
      const g = groundAt(w.x, w.z);
      return g === undefined ? [] : [g];
    });
  const ground = footprint ? groundStats(heights(samplePolygon(footprint.outline, GROUND_SAMPLING))) : undefined;
  let y: number;
  if (m.anchor.height_ln02 !== undefined && m.anchor.height_ln02 !== null) y = m.anchor.height_ln02;
  else if (ground) y = groundFloorHeight(ground, heights(footprint!.doors));
  else y = groundAt(a.x, a.z) ?? 0;
  y += m.anchor.height_offset ?? 0;
  return { ...flat, y, ...(ground ? { ground } : {}) };
}

/** World position of a house-local point. */
export function toWorld(p: Placement, x: number, y: number, z: number): { x: number; y: number; z: number } {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  return { x: p.x + x * c + z * s, y: p.y + y, z: p.z - x * s + z * c };
}

/** House-local position of a world point (the inverse of `toWorld`). */
export function toLocal(p: Placement, x: number, y: number, z: number): { x: number; y: number; z: number } {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  const [dx, dz] = [x - p.x, z - p.z];
  return { x: dx * c - dz * s, y: y - p.y, z: dx * s + dz * c };
}

/** The inside of the placed house as a box: over the bounds of its lowest level, from just under its floor up to `top` (world height). */
export function houseBox(fp: Pick<Footprint, 'outline' | 'floor'>, placement: Placement, top: number): OpeningBox {
  const xs = fp.outline.map((p) => p[0]);
  const zs = fp.outline.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const c = toWorld(placement, (x0 + x1) / 2, fp.floor, (z0 + z1) / 2);
  return [c.x, c.z, Math.cos(placement.yaw), -Math.sin(placement.yaw), (x1 - x0) / 2, (z1 - z0) / 2, c.y, 0, 0.5, top - c.y];
}
