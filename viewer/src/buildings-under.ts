/**
 * Which plain buildings and which other objects an object of the player's own stands on (pure; viewer/ENGINE.md, "Objects of a plugin"): by the
 * turned rectangle of its size and what the building's own triangles cover in plan, so a yard is no building.
 */
import { BOX_STRIDE } from './building-plans.ts';
import { turnOf } from './landmark-solid.ts';

/** The place that an object covers, in the frame of the world, m; `heading` in degrees. */
export interface ObjectGround {
  x: number;
  z: number;
  width: number;
  length: number;
  heading: number;
}

/** A plain building of the map that an object of a plugin stands on. `id`, `at` and `size` are as in `place.replaces`. */
export interface BuildingUnder {
  id: string;
  /** The middle of the box around it, LV95 east and north, m. */
  at: readonly [east: number, north: number];
  /** The size of this box from west to east and from south to north, m. */
  size: readonly [width: number, depth: number];
  /** From its lowest to its highest point, m; it can begin a little under the ground. */
  height: number;
  /** How much of the building is under the object, 0 to 1. */
  share: number;
}

/**
 * An object stands on a building when they share this much of the smaller of the two: a small model in a large building
 * does, and a large one over a shed. A neighbour that only touches it, or that it reaches into a little, does not.
 */
export const UNDER_SHARE = 0.25;

/** A plan is measured on so many cells in each direction. */
const CELLS = 64;

/** How far an object goes from its middle at most, m. */
export const groundReach = (g: ObjectGround): number => Math.hypot(g.width, g.length) / 2;

/** The part of the building, 0 to 1, under an object that stands on it; undefined: it does not. `plan`: `buildingPlan`; `boxes`, `i`: its box (`buildingBoxes`). */
export function shareUnder(plan: () => readonly number[], boxes: Float32Array, i: number, g: ObjectGround): number | undefined {
  const o = i * BOX_STRIDE;
  const [minX, minZ, maxX, maxZ] = [boxes[o]!, boxes[o + 2]!, boxes[o + 3]!, boxes[o + 5]!];
  const r = groundReach(g);
  if (minX >= g.x + r || maxX <= g.x - r || minZ >= g.z + r || maxZ <= g.z - r || !(minX < maxX && minZ < maxZ)) return undefined;
  const triangles = plan();
  // as the object sees it, so that also a narrow one gets all the cells
  const a = turnOf(g.heading);
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const turned: number[] = [];
  const both: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k < triangles.length; k += 2) {
    const [dx, dz] = [triangles[k]! - g.x, triangles[k + 1]! - g.z];
    const [x, z] = [dx * cos - dz * sin, dx * sin + dz * cos];
    turned.push(x, z);
    both[0] = Math.min(both[0], x);
    both[1] = Math.min(both[1], z);
    both[2] = Math.max(both[2], x);
    both[3] = Math.max(both[3], z);
  }
  const shared = coveredArea(turned, [Math.max(both[0], -g.width / 2), Math.max(both[1], -g.length / 2), Math.min(both[2], g.width / 2), Math.min(both[3], g.length / 2)]);
  if (!shared) return undefined;
  const whole = coveredArea(triangles, [minX, minZ, maxX, maxZ]);
  return shared >= UNDER_SHARE * Math.min(whole, g.width * g.length) ? Math.min(1, shared / whole) : undefined;
}

/** Whether more than half of an object is under another one, both as the turned rectangles of their sizes. */
export function mostlyUnder(g: ObjectGround, over: ObjectGround): boolean {
  const a = turnOf(g.heading);
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, k]) => {
    const [x, z] = [(i! * g.width) / 2, (k! * g.length) / 2];
    return [g.x + x * cos + z * sin, g.z - x * sin + z * cos] as const;
  });
  const [xs, zs] = [corners.map(([x]) => x), corners.map(([, z]) => z)];
  const box = new Float32Array([Math.min(...xs), 0, Math.min(...zs), Math.max(...xs), 0, Math.max(...zs)]);
  return (shareUnder(() => [0, 1, 2, 0, 2, 3].flatMap((i) => corners[i]!), box, 0, over) ?? 0) > 0.5;
}

/** What the triangles (x, z of three corners each) cover of a rectangle, m²: each place once, however many lie over each other. */
function coveredArea(triangles: readonly number[], [x0, z0, x1, z1]: readonly [number, number, number, number]): number {
  if (!(x0 < x1 && z0 < z1)) return 0;
  const [w, d] = [(x1 - x0) / CELLS, (z1 - z0) / CELLS];
  const seen = new Uint8Array(CELLS * CELLS);
  let n = 0;
  const cells = (a: number, b: number, c: number, from: number, step: number): [number, number] => [Math.max(0, Math.ceil((Math.min(a, b, c) - from) / step - 0.5)), Math.min(CELLS - 1, Math.floor((Math.max(a, b, c) - from) / step - 0.5))];
  for (let t = 0; t < triangles.length; t += 6) {
    const [ax, az, bx, bz, cx, cz] = triangles.slice(t, t + 6) as [number, number, number, number, number, number];
    const turn = Math.sign((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
    // (a wall that stands upright covers nothing)
    if (!turn) continue;
    const [i0, i1] = cells(ax, bx, cx, x0, w);
    const [k0, k1] = cells(az, bz, cz, z0, d);
    for (let k = k0; k <= k1; k++)
      for (let i = i0; i <= i1; i++) {
        const [x, z] = [x0 + (i + 0.5) * w, z0 + (k + 0.5) * d];
        if (seen[k * CELLS + i] || ((bx - ax) * (z - az) - (bz - az) * (x - ax)) * turn < 0 || ((cx - bx) * (z - bz) - (cz - bz) * (x - bx)) * turn < 0 || ((ax - cx) * (z - cz) - (az - cz) * (x - cx)) * turn < 0) continue;
        seen[k * CELLS + i] = 1;
        n++;
      }
  }
  return n * w * d;
}
