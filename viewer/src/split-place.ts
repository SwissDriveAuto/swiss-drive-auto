/** Where the second person's vehicle stands when they join: beside the first one, on the road. No rendering here, tested under `node:test`. */

export interface Place {
  x: number;
  /** The height of the wheels. */
  y: number;
  z: number;
  yaw: number;
}

/** What is around the first vehicle, on its level (the tunnel it is in, not the road above). */
export interface PlaceWorld {
  /** The nearest road, facing as `yaw` does as far as it can. */
  road(x: number, z: number, yaw: number): { x: number; z: number; yaw: number; distance: number; half: number } | undefined;
  /** The ground near the first vehicle's height. */
  ground(x: number, z: number): number | undefined;
  /** Whether no wall, trunk or post is there for a vehicle. */
  free(p: Place): boolean;
}

/** From the middle of one vehicle to the middle of the other one beside it, m. */
export const BESIDE = 3;
/** Behind (negative) or ahead, along the road, when there is no room beside, m. */
const ALONG = [-8, 8, -14, 14, -22, 22, -32] as const;
/** What a vehicle needs of the road on each side of its middle, m. */
export const HALF_WIDTH = 0.9;

/** A place for a second vehicle next to `at`, or undefined when there is none. */
export function placeBeside(at: Place, world: PlaceWorld): Place | undefined {
  const right = { x: Math.cos(at.yaw), z: -Math.sin(at.yaw) };
  const own = world.road(at.x, at.z, at.yaw);
  const onRoad = !!own && own.distance <= own.half;
  /** How far right of the road's middle the first vehicle is. */
  const lane = own && onRoad ? (at.x - own.x) * Math.cos(own.yaw) - (at.z - own.z) * Math.sin(own.yaw) : 0;

  const usable = (x: number, z: number, yaw: number): Place | undefined => {
    const way = Math.hypot(x - at.x, z - at.z);
    if (way < BESIDE - 0.5) return undefined;
    const y = world.ground(x, z);
    // (not on a wall beside the road or down the slope under it)
    if (y === undefined || Math.abs(y - at.y) > 0.6 + 0.25 * way) return undefined;
    const p = { x, y, z, yaw };
    // nothing between the two
    return world.free(p) && world.free({ x: (x + at.x) / 2, y: (y + at.y) / 2, z: (z + at.z) / 2, yaw }) ? p : undefined;
  };

  for (const side of [-BESIDE, BESIDE]) {
    const [x, z] = [at.x + right.x * side, at.z + right.z * side];
    const hit = onRoad ? world.road(x, z, at.yaw) : undefined;
    if (onRoad && !(hit && hit.distance + HALF_WIDTH <= hit.half)) continue;
    const p = usable(x, z, at.yaw);
    if (p) return p;
  }
  for (const along of ALONG) {
    const [x, z] = [at.x - Math.sin(at.yaw) * along, at.z - Math.cos(at.yaw) * along];
    const hit = onRoad ? world.road(x, z, at.yaw) : undefined;
    if (onRoad && !(hit && hit.distance < Math.abs(along) / 2)) continue;
    const room = hit ? Math.max(0, hit.half - HALF_WIDTH) : 0;
    const off = Math.max(-room, Math.min(room, lane));
    const p = hit ? usable(hit.x + Math.cos(hit.yaw) * off, hit.z - Math.sin(hit.yaw) * off, hit.yaw) : usable(x, z, at.yaw);
    if (p) return p;
  }
  return undefined;
}
