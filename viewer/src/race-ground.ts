/**
 * How much of a race leads over gravel or grass (pure, no DOM), for a vehicle that is slow there (the go-kart): read
 * from the files of road lines along the whole course, which is known before anything of it is loaded to drive on.
 */
import type { RoadLinesFile, RoadSurface } from '../../tools/map/types.ts';
import type { LegLine } from './race-estimate.ts';
import { runGates, type Pose, type RaceDoc } from './race-model.ts';
import { piecesOf } from './road-middle.ts';

/** From this share on it is much, and the driver is told before the start. */
export const MUCH_LOOSE = 0.1;
/** The course is looked at in steps of this, m. */
const STEP = 25;
/** A place this far beside a road still counts as on it (the lines of routes and gates are not exactly in its middle), m. */
const BESIDE = 3;

/** The best surface of the roads at (x, z): where a paved road crosses a track, it is paved. */
function surfaceIn(files: readonly RoadLinesFile[], x: number, z: number): RoadSurface | undefined {
  let best: RoadSurface | undefined;
  for (const { lines } of files)
    for (const line of lines) {
      if (best === line.surface) continue;
      for (const { half, ax, az, bx, bz } of piecesOf(line)) {
        const reach = half + BESIDE;
        if (Math.min(ax, bx) - reach > x || Math.max(ax, bx) + reach < x || Math.min(az, bz) - reach > z || Math.max(az, bz) + reach < z) continue;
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
 * files of road lines at a place; a place without a file is outside the map and does not count.
 */
export async function looseShare(race: RaceDoc, leg: (a: Pose, b: Pose) => LegLine, linesAt: (x: number, z: number) => Promise<readonly RoadLinesFile[]>): Promise<number> {
  let [all, loose] = [0, 0];
  let prev: Pose | undefined = race.start;
  // one lap says it for all
  for (const gate of runGates({ ...race, laps: 1 })) {
    if (!prev) break;
    const line = leg(prev, gate);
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
        if (!files.length) continue;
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
