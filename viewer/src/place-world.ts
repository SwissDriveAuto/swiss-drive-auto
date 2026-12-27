/** What is around a vehicle, for the places of others beside it (split-place.ts, start-grid.ts): the roads, the ground and what stands there, on one level. */
import { Vector3 } from 'three';
import type { Driving } from './drive.ts';
import type { Level } from './roadnet.ts';
import type { PlaceWorld } from './split-place.ts';

const [low, high] = [new Vector3(), new Vector3()];

/** Around the height `y` on `level`, for the vehicle of `d`. */
export function placeWorld(d: Driving, y: number, level: Level | undefined): PlaceWorld {
  const { roads, obstacles } = d.world;
  return {
    road: (x, z, yaw) => {
      const hit = roads.nearest(x, z, 15, yaw, y, level === 'tunnel');
      return hit && { x: hit.x, z: hit.z, yaw: hit.yaw, distance: hit.distance, half: hit.segment.half };
    },
    ground: (x, z) => d.groundAt(x, z, y, level),
    free(p) {
      // three circles along the vehicle, from above a kerb to the roof
      for (const along of [-1.4, 0, 1.4]) {
        const [x, z] = [p.x - Math.sin(p.yaw) * along, p.z - Math.cos(p.yaw) * along];
        if (obstacles.pushOut(low.set(x, p.y + 0.4, z), high.set(x, p.y + 1.4, z), 0.9)) return false;
      }
      return true;
    },
  };
}
