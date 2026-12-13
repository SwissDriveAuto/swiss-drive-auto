/**
 * Where a house package sits in the village world frame (spec §4.1,
 * docs/house-schema.md "manifest.json"): the house-local point `anchor.local`
 * goes to the anchor's LV95 position, the house turns by `rotation_deg` about +Y,
 * and house-local y = 0 goes to `anchor.height_ln02` (or the terrain there).
 */
import type { Manifest } from '../../tools/house/types.ts';

export interface Placement {
  /** World position of the house-local origin. */
  x: number;
  y: number;
  z: number;
  /** Rotation about +Y, radians, counter-clockwise seen from above (three.js `rotation.y`). */
  yaw: number;
}

export const IDENTITY: Placement = { x: 0, y: 0, z: 0, yaw: 0 };

/** World (x, z) of the house anchor. */
export function anchorWorld(m: Pick<Manifest, 'anchor'>, origin: { e0: number; n0: number }): { x: number; z: number } {
  return { x: m.anchor.lv95_e - origin.e0, z: -(m.anchor.lv95_n - origin.n0) };
}

/**
 * Placement of the house. `groundAt` gives the terrain height at a world
 * (x, z); it is used when the manifest has no `height_ln02`.
 */
export function placeHouse(m: Pick<Manifest, 'anchor' | 'rotation_deg'>, origin: { e0: number; n0: number }, groundAt: (x: number, z: number) => number | undefined): Placement {
  const a = anchorWorld(m, origin);
  const yaw = ((m.rotation_deg ?? 0) * Math.PI) / 180;
  const [lx, lz] = m.anchor.local ?? [0, 0];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // world = anchor + R(yaw)·(p − local), with R(yaw)·(dx, dz) = (dx·c + dz·s, −dx·s + dz·c)
  const y = m.anchor.height_ln02 ?? groundAt(a.x, a.z) ?? 0;
  return { x: a.x - (lx * c + lz * s), y, z: a.z - (-lx * s + lz * c), yaw };
}

/** World position of a house-local point. */
export function toWorld(p: Placement, x: number, y: number, z: number): { x: number; y: number; z: number } {
  const c = Math.cos(p.yaw);
  const s = Math.sin(p.yaw);
  return { x: p.x + x * c + z * s, y: p.y + y, z: p.z - x * s + z * c };
}
