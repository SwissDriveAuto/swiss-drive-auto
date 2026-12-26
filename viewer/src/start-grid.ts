/** Where the vehicles of a race of several people stand at the start: side by side on the line, or in rows where the road is narrow. No rendering here, tested under `node:test`. */
import { BESIDE, HALF_WIDTH, type Place, type PlaceWorld } from './split-place.ts';

/** From one row to the next, m. */
const ROW = 8;
/** Two places are at least this far apart, m. */
const APART = 2.5;

type Spot = Pick<Place, 'x' | 'z' | 'yaw'>;

/**
 * The places of `count` vehicles, the best one first: from the left on the line `start`, then the rows behind it. A place
 * where something stands is left out while there is another one.
 */
export function startGrid(start: Spot, count: number, world: Pick<PlaceWorld, 'road' | 'ground' | 'free'>): Spot[] {
  const own = world.road(start.x, start.z, start.yaw);
  const onRoad = !!own && own.distance <= own.half;
  const columns = onRoad ? Math.max(1, Math.min(count, Math.floor((2 * (own.half - HALF_WIDTH)) / BESIDE + 1e-6) + 1)) : count;
  const [right, ahead] = [{ x: Math.cos(start.yaw), z: -Math.sin(start.yaw) }, { x: -Math.sin(start.yaw), z: -Math.cos(start.yaw) }];
  /** How far right of the start the middle of the road is, and how far from it the middle of the row can be. */
  const middle = own && onRoad ? (own.x - start.x) * right.x + (own.z - start.z) * right.z : 0;
  const room = own && onRoad ? Math.max(0, own.half - HALF_WIDTH - ((columns - 1) * BESIDE) / 2) : 0;
  const centre = Math.max(middle - room, Math.min(middle + room, 0));
  const height = world.ground(start.x, start.z);

  const spot = (column: number, row: number): Spot => {
    const side = centre + (column - (columns - 1) / 2) * BESIDE;
    const back = -row * ROW;
    const [x, z] = [start.x + right.x * side + ahead.x * back, start.z + right.z * side + ahead.z * back];
    const hit = row && onRoad ? world.road(x, z, start.yaw) : undefined;
    // the road can bend behind the line (where it ends, its nearest point is the line itself)
    return hit && hit.distance < ROW / 2 ? { x: hit.x + Math.cos(hit.yaw) * (side - middle), z: hit.z - Math.sin(hit.yaw) * (side - middle), yaw: hit.yaw } : { x, z, yaw: start.yaw };
  };
  const usable = (p: Spot): boolean => {
    const y = world.ground(p.x, p.z);
    return y !== undefined && (height === undefined || Math.abs(y - height) < 0.6 + 0.25 * Math.hypot(p.x - start.x, p.z - start.z)) && world.free({ ...p, y });
  };

  const all = Array.from({ length: count + 2 }, (_, row) => Array.from({ length: columns }, (_, column) => spot(column, row))).flat();
  const good = all.filter(usable);
  // (a place with something on it is better than none: the start of a race is cleared)
  const grid: Spot[] = [];
  for (const p of [...good, ...all.filter((p) => !good.includes(p))]) if (grid.length < count && grid.every((q) => Math.hypot(p.x - q.x, p.z - q.z) >= APART)) grid.push(p);
  return grid;
}
