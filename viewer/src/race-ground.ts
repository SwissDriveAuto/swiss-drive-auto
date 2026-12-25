/**
 * How much of a race leads over gravel or grass (pure, no DOM), for a vehicle that is slow there (the go-kart): read
 * from the files of road lines along the whole course, which is known before anything of it is loaded to drive on.
 */
import type { RoadCentreline, RoadLinesFile, RoadSurface } from '../../tools/map/types.ts';
import type { LegLine } from './race-estimate.ts';
import { runGates, type Pose, type RaceDoc } from './race-model.ts';
import { piecesOf } from './road-middle.ts';

/** From this share on it is much, and the driver is told before the start. */
export const MUCH_LOOSE = 0.1;
/** The course is looked at in steps of this, m. */
const STEP = 25;
/** A place this far beside a road still counts as on it (the lines of routes and gates are not exactly in its middle), m. */
const BESIDE = 3;
/** A route that begins or ends farther than this from its gate is not the way, m. */
const OFF_ROUTE = 30;

/** The box around each road line, minX, minZ, maxX, maxZ: a long race asks for thousands of places. */
const boxes = new WeakMap<RoadCentreline, readonly [number, number, number, number]>();
function boxOf(line: RoadCentreline): readonly [number, number, number, number] {
  let box = boxes.get(line);
  if (!box) {
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < line.points.length; i += 3) {
      [minX, maxX] = [Math.min(minX, line.points[i]!), Math.max(maxX, line.points[i]!)];
      [minZ, maxZ] = [Math.min(minZ, line.points[i + 2]!), Math.max(maxZ, line.points[i + 2]!)];
    }
    const reach = line.width / 2 + BESIDE;
    boxes.set(line, (box = [minX - reach, minZ - reach, maxX + reach, maxZ + reach]));
  }
  return box;
}

/** The best surface of the roads at (x, z): where a paved road crosses a track, it is paved. */
function surfaceIn(files: readonly RoadLinesFile[], x: number, z: number): RoadSurface | undefined {
  let best: RoadSurface | undefined;
  for (const { lines } of files)
    for (const line of lines) {
      const [minX, minZ, maxX, maxZ] = boxOf(line);
      if (best === line.surface || x < minX || x > maxX || z < minZ || z > maxZ) continue;
      for (const { half, ax, az, bx, bz } of piecesOf(line)) {
        const reach = half + BESIDE;
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(ax + dx * t - x, az + dz * t - z) > reach) continue;
        if (line.surface === 'paved') return 'paved';
        best = line.surface;
        break;
      }
    }
  return best;
}

/**
 * The share of the course (0 to 1) that is not paved: tracks and paths, and open ground where the way from gate to gate
 * follows no road. `leg` gives the line of the road route between two gates (undefined: straight on), `linesAt` the
 * files of road lines at a place, undefined outside the map, which does not count.
 */
export async function looseShare(race: RaceDoc, leg: (a: Pose, b: Pose) => LegLine, linesAt: (x: number, z: number) => Promise<readonly RoadLinesFile[] | undefined>): Promise<number> {
  let [all, loose] = [0, 0];
  let prev: Pose | undefined = race.start;
  // one lap says it for all
  for (const gate of runGates({ ...race, laps: 1 })) {
    if (!prev) break;
    const route = leg(prev, gate);
    // a gate far from every road: the route is the one of the nearest road, which nobody takes
    const line = route && route.length >= 3 && Math.hypot(route[0]! - prev.x, route[1]! - prev.z) < OFF_ROUTE && Math.hypot(route[route.length - 3]! - gate.x, route[route.length - 2]! - gate.z) < OFF_ROUTE ? route : undefined;
    const way: [number, number][] = [[prev.x, prev.z]];
    if (line) for (let i = 0; i + 2 < line.length; i += 3) way.push([line[i]!, line[i + 1]!]);
    way.push([gate.x, gate.z]);
    let next = STEP / 2;
    for (let i = 1; i < way.length; i++) {
      const [[ax, az], [bx, bz]] = [way[i - 1]!, way[i]!];
      const length = Math.hypot(bx - ax, bz - az);
      for (; next < length; next += STEP) {
        const [x, z] = [ax + ((bx - ax) * next) / length, az + ((bz - az) * next) / length];
        const files = await linesAt(x, z);
        if (!files) continue;
        const surface = surfaceIn(files, x, z);
        all++;
        // on a route there is a road, also where none is drawn (a junction, a connector); not between it and a gate beside it
        const onRoute = line && i > 1 && i < way.length - 1;
        if (surface ? surface !== 'paved' : !onRoute) loose++;
      }
      next -= length;
    }
    prev = gate;
  }
  return all ? loose / all : 0;
}
