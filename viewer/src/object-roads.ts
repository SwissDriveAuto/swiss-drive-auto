/** Whether something that grows would stand on a road (pure): the tool "Objects" refuses that for trees, shrubs and hedges (`offRoad` in object-catalog.ts). It goes by the drawn roads of the files of the map, which can be read anywhere on the map. */
import type { RoadLinesFile } from '../../tools/map/types.ts';
import { isStrip, lineType, plotsOf, plotType } from './object-catalog.ts';
import { asArea, asLine, asPlaced, pathOf, type ObjectItem } from './object-doc.ts';
import { nearestOn, type Point } from './object-line.ts';
import { plotOf, worldPoints, type Origin } from './object-plot.ts';

/** A narrower one is a footpath, m. */
const ROAD_WIDTH = 2.5;
/** Half of what a trunk or a shrub takes at least, m. */
const TRUNK = 0.3;
/** The files of roads are asked for once in a square of this side, m. */
const STEP = 8;

/** What must be free: a point, or a line with its half width. */
export interface Spot {
  path: readonly Point[];
  half: number;
}

/** The places of a thing that no road may cross; none for one that can stand on a road. */
export function spotsOf(item: ObjectItem, origin: Origin): Spot[] {
  const object = asPlaced(item);
  if (object) {
    const { x, z } = plotOf(object, origin);
    return plotType(object.type)?.offRoad ? [{ path: [[x, z]], half: TRUNK }] : [];
  }
  const line = asLine(item) ?? asArea(item);
  const type = line && lineType(line.type);
  if (!line || !type?.offRoad) return [];
  const points = worldPoints(line.points, origin);
  if (!isStrip(type)) return plotsOf(type, line, points).map(({ x, z }) => ({ path: [[x, z]], half: TRUNK }));
  return line.kind === 'line' ? [{ path: pathOf(points, line.closed), half: type.width / 2 }] : [];
}

const cross = (a: Point, b: Point, p: Point): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const meet = (a: Point, b: Point, c: Point, d: Point): boolean => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
/** From one path to another, m (0 where they cross). */
function between(p: readonly Point[], q: readonly Point[]): number {
  for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) if (meet(p[i - 1]!, p[i]!, q[j - 1]!, q[j]!)) return 0;
  const least = (from: readonly Point[], to: readonly Point[]): number => (to.length > 1 ? Math.min(...from.map(([x, z]) => nearestOn(to, x, z).distance)) : Infinity);
  return Math.min(least(p, q), least(q, p));
}

/** Whether a road crosses one of the spots. A tunnel lies under them. */
export function onRoad(spots: readonly Spot[], files: readonly RoadLinesFile[]): boolean {
  for (const { lines } of files)
    for (const { points: p, width, tunnel } of lines) {
      if (tunnel || width < ROAD_WIDTH) continue;
      for (let i = 3; i < p.length; i += 3) {
        const piece: Point[] = [[p[i - 3]!, p[i - 1]!], [p[i]!, p[i + 2]!]];
        const [minX, maxX, minZ, maxZ] = [Math.min(piece[0]![0], piece[1]![0]), Math.max(piece[0]![0], piece[1]![0]), Math.min(piece[0]![1], piece[1]![1]), Math.max(piece[0]![1], piece[1]![1])];
        for (const { path, half } of spots) {
          const room = width / 2 + half;
          const beside = (k: 0 | 1, min: number, max: number): boolean => path.every((q) => q[k] < min - room) || path.every((q) => q[k] > max + room);
          if (!beside(0, minX, maxX) && !beside(1, minZ, maxZ) && between(path, piece) < room) return true;
        }
      }
    }
  return false;
}

/** Whether a road crosses one of the spots. Each file is looked at when it comes: a road that is known counts also when another file is late or cannot be read, and what cannot be read has no road. `filesAt` gives the files around a place together, and may give each before to `look`. */
export async function roadUnder(spots: readonly Spot[], filesAt: (x: number, z: number, look: (file: RoadLinesFile) => void) => Promise<readonly RoadLinesFile[]>): Promise<boolean> {
  const asked = new Map<string, Point>();
  const ask = (x: number, z: number): unknown => asked.set(`${Math.floor(x / STEP)} ${Math.floor(z / STEP)}`, [x, z]);
  for (const { path } of spots)
    path.forEach(([x, z], i) => {
      ask(x, z);
      const next = path[i + 1];
      if (!next) return;
      const steps = Math.ceil(Math.hypot(next[0] - x, next[1] - z) / STEP);
      for (let k = 1; k < steps; k++) ask(x + ((next[0] - x) * k) / steps, z + ((next[1] - z) * k) / steps);
    });
  return new Promise((done) => {
    const seen = new Set<RoadLinesFile>();
    const look = (file: RoadLinesFile): void => {
      if (!seen.has(file) && onRoad(spots, [file])) done(true);
      seen.add(file);
    };
    void Promise.allSettled([...asked.values()].map(async ([x, z]) => (await filesAt(x, z, look)).forEach(look))).then(() => done(false));
  });
}
