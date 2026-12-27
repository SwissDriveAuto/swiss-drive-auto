/**
 * What the direction of a placed object counts from (pure): the street or the wall beside it, else north. A new object
 * stands parallel to it, and the handle and the buttons of the tool turn in steps of 45° from it. World frame, as
 * object-plot.ts: x east, z south, headings in degrees clockwise from north.
 *
 * **Near** is measured from the circle around the object, with half of its longer side: so turning an object never
 * changes what is beside it. A street begins at its edge (half its width from its line), and tunnels do not count.
 */
import type { RoadLinesFile } from '../../tools/map/types.ts';
import type { Size } from './object-doc.ts';
import { nearestOn, startHeading, type Point } from './object-line.ts';
import { cleanHeading, tidy } from './object-plot.ts';

/** A straight piece of a street or of the outline of a building. */
export interface Edge {
  kind: 'street' | 'building';
  a: Point;
  b: Point;
  /** Half the width of the street, m; 0 for a wall. */
  half: number;
}

/** What is farther from an object than this is not beside it, m. */
const NEAR = 4;
/** The outlines of the map are drawn to 0.1 m: a shorter wall says nothing about the direction of its building, m. */
const LEAST_WALL = 1;
/** Shorter pieces of a street have no direction (their points are saved to the centimetre), m. */
const LEAST_ROAD = 0.05;
/** Edges that are as near as this to each other are equally near, m: at a corner the longer one counts. */
const SAME = 0.01;

const lengthOf = ({ a, b }: Edge): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const from = ({ a, b, half }: Edge, x: number, z: number): number => Math.max(0, nearestOn([a, b], x, z).distance - half);
const radius = (size: Size): number => Math.max(...size) / 2;

/** The pieces of the streets of these files and of these walls that are at most `reach` from (x, z). */
export function edgesAround(files: readonly RoadLinesFile[], walls: readonly (readonly [ax: number, az: number, bx: number, bz: number])[], x: number, z: number, reach: number): Edge[] {
  const out: Edge[] = [];
  const add = (edge: Edge, least: number): void => {
    if (lengthOf(edge) >= least && from(edge, x, z) <= reach) out.push(edge);
  };
  for (const { lines } of files)
    for (const { points: p, width, tunnel } of lines) {
      if (tunnel) continue;
      for (let i = 3; i < p.length; i += 3) add({ kind: 'street', a: [p[i - 3]!, p[i - 1]!], b: [p[i]!, p[i + 2]!], half: width / 2 }, LEAST_ROAD);
    }
  for (const [ax, az, bx, bz] of walls) add({ kind: 'building', a: [ax, az], b: [bx, bz], half: 0 }, LEAST_WALL);
  return out;
}

/** The edge that is beside an object of this size at (x, z): the nearest one, if any is near. */
export function edgeBeside(edges: readonly Edge[], x: number, z: number, size: Size): Edge | undefined {
  let [best, least]: [Edge | undefined, number] = [undefined, radius(size) + NEAR];
  for (const edge of edges) {
    const distance = from(edge, x, z);
    if (distance < least - SAME || (distance <= least + SAME && (!best || lengthOf(edge) > lengthOf(best)))) [best, least] = [edge, Math.min(least, distance)];
  }
  return best;
}

/** The direction of an edge, one of its two, in tenths of a degree as headings are saved: all steps from it are exact. */
export const headingOf = ({ a, b }: Edge): number => cleanHeading(startHeading([a, b]));

/**
 * The heading in which a new object stands parallel to an edge. `turn`: how it stands along a line (object-catalog.ts
 * `row`), here one that has the street on its right, or the wall on its left: so a bench looks at the street and away
 * from the wall. Without it both ways along the edge are equal, and the one nearer to the heading `now` counts.
 */
export function parallelTo(edge: Edge, x: number, z: number, turn: number | undefined, now: number): number {
  const along = headingOf(edge);
  const { a, b } = edge;
  if (turn === undefined) return Math.cos(((along - now) * Math.PI) / 180) < 0 ? cleanHeading(along + 180) : along;
  const right = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) > 0;
  return cleanHeading(along + turn + (right === (edge.kind === 'building') ? 0 : 180));
}

/** A heading turned by whole degrees. It keeps every digit that a saved one can have, so eight times 45° lead back to it. */
export const turnedBy = (heading: number, by: number): number => tidy((((heading + by) % 360) + 360) % 360, 9) % 360;

/** The edges are read once for a square of this side, m. */
const CELL = 32;
/** Objects up to this big share what was read, m (half of the longer side). */
const SMALL = 8;
const LARGE = 60;

/** The edges around the places of the map, read once for each square: a pointer that moves only looks through the few of its square. */
export class Surroundings {
  private readonly cells = new Map<string, readonly Edge[] | Promise<void>>();
  private readonly read: (x: number, z: number, reach: number) => Promise<readonly Edge[]>;
  private readonly arrived: () => void;

  /** `arrived`: called when edges are there that `at` did not have. */
  constructor(read: (x: number, z: number, reach: number) => Promise<readonly Edge[]>, arrived: () => void) {
    this.read = read;
    this.arrived = arrived;
  }

  /** The edges around an object of this size, or the promise of them; then ask again. */
  at(x: number, z: number, size: Size): readonly Edge[] | Promise<void> {
    const [i, j] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const wide = radius(size) <= SMALL ? SMALL : Math.ceil(radius(size) / LARGE) * LARGE;
    const key = `${i} ${j} ${wide}`;
    const known = this.cells.get(key);
    if (known) return known;
    const loading = this.read((i + 0.5) * CELL, (j + 0.5) * CELL, CELL * Math.SQRT1_2 + wide + NEAR)
      // (what cannot be read is not there; the tool reads again when it is opened the next time)
      .catch((): Edge[] => [])
      .then((edges) => {
        if (this.cells.get(key) !== loading) return;
        this.cells.set(key, edges);
        this.arrived();
      });
    this.cells.set(key, loading);
    return loading;
  }

  clear(): void {
    this.cells.clear();
  }
}
