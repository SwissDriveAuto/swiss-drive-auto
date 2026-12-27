/**
 * What the direction of a placed object counts from (pure): the street or the wall beside it, else north. A new object
 * stands parallel to it, and the handle and the buttons of the tool turn in steps of 45° from it. World frame, as
 * object-plot.ts: x east, z south, headings in degrees clockwise from north.
 *
 * **Near** is measured from the circle around the object, with half of its longer side: so turning an object never
 * changes what is beside it. A street begins at its edge (half its width and its shoulder from its line), and tunnels do not count.
 */
import { ROAD_SHOULDERS, type RoadLinesFile } from '../../tools/map/types.ts';
import type { Size } from './object-doc.ts';
import { nearestOn, startHeading, type Point } from './object-line.ts';
import { clamp, cleanHeading, tidy } from './object-plot.ts';

/** A straight piece of a street or of the outline of a building. */
export interface Edge {
  kind: 'street' | 'building';
  a: Point;
  b: Point;
  /** Half the width of the street with its shoulder, m; 0 for a wall. */
  half: number;
  /** Where the street is wider or narrower than that: the `taper` of its line (types.ts), and how far along it `a` lies, m. */
  taper?: { knots: readonly number[]; from: number };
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
/** How much farther than its half width a street reaches, `s` m along its line (linear between the knots, held beyond them). */
function wider(knots: readonly number[], s: number): number {
  let i = 2;
  while (i + 2 < knots.length && knots[i]! < s) i += 2;
  const [s0, by0, s1, by1] = [knots[i - 2]!, knots[i - 1]!, knots[i]!, knots[i + 1]!];
  return by0 + (by1 - by0) * (s1 > s0 ? clamp((s - s0) / (s1 - s0), [0, 1]) : 1);
}
/** How far (x, z) is from the side of an edge, m. */
function from(edge: Edge, x: number, z: number): number {
  const { a, b, half, taper } = edge;
  const { distance } = nearestOn([a, b], x, z);
  if (!taper) return Math.max(0, distance - half);
  const long = lengthOf(edge) || 1;
  const along = clamp(((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / long, [0, long]);
  return Math.max(0, distance - half - wider(taper.knots, taper.from + along));
}
const radius = (size: Size): number => Math.max(...size) / 2;

/** The pieces of the streets of these files and of these walls that are at most `reach` from (x, z). */
export function edgesAround(files: readonly RoadLinesFile[], walls: readonly (readonly [ax: number, az: number, bx: number, bz: number])[], x: number, z: number, reach: number): Edge[] {
  const out: Edge[] = [];
  const add = (edge: Edge, least: number): void => {
    if (lengthOf(edge) >= least && from(edge, x, z) <= reach) out.push(edge);
  };
  for (const { lines } of files)
    for (const { points: p, width, shoulder, surface, tunnel, taper } of lines) {
      if (tunnel) continue;
      let s = 0;
      for (let i = 3; i < p.length; i += 3) {
        const edge: Edge = { kind: 'street', a: [p[i - 3]!, p[i - 1]!], b: [p[i]!, p[i + 2]!], half: width / 2 + (shoulder ?? ROAD_SHOULDERS[surface]), ...(taper && taper.length > 3 ? { taper: { knots: taper, from: s } } : {}) };
        add(edge, LEAST_ROAD);
        s += lengthOf(edge);
      }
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
/** So many squares are kept: those that were asked for last. */
const KEPT = 100;
/** The square under the mouse is read when the mouse has stayed in it for this time, ms: not each one that it sweeps over. */
const REST = 60;
/** So many squares are read at the same time for the mouse. */
const AT_ONCE = 2;
/** One that takes longer than this, ms, does not count for that any more. */
const SLOW = 1000;

/** The edges around the places of the map, read once for each square: a pointer that moves only looks through the few of its square. */
export class Surroundings {
  private readonly cells = new Map<string, readonly Edge[]>();
  private readonly loading = new Map<string, { done: Promise<void>; since: number }>();
  /** The square that the mouse is in and that is not read yet. */
  private wished = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly load: (x: number, z: number, reach: number) => Promise<readonly Edge[]>;
  private readonly arrived: () => void;

  /** `arrived`: called when edges are there that `known` did not have. */
  constructor(load: (x: number, z: number, reach: number) => Promise<readonly Edge[]>, arrived: () => void) {
    this.load = load;
    this.arrived = arrived;
  }

  private static cell(x: number, z: number, size: Size): { key: string; x: number; z: number; reach: number } {
    const [i, j] = [Math.floor(x / CELL), Math.floor(z / CELL)];
    const wide = radius(size) <= SMALL ? SMALL : Math.ceil(radius(size) / LARGE) * LARGE;
    return { key: `${i} ${j} ${wide}`, x: (i + 0.5) * CELL, z: (j + 0.5) * CELL, reach: CELL * Math.SQRT1_2 + wide + NEAR };
  }

  /** The edges around an object of this size, when they are read. */
  known(x: number, z: number, size: Size): readonly Edge[] | undefined {
    const { key } = Surroundings.cell(x, z, size);
    const edges = this.cells.get(key);
    if (!edges) return undefined;
    // (the last one asked for goes last)
    this.cells.delete(key);
    this.cells.set(key, edges);
    return edges;
  }

  /** Reads them now. Afterwards ask `known` again: when the map has grown meanwhile, they are still not there. */
  read(x: number, z: number, size: Size): Promise<void> {
    const cell = Surroundings.cell(x, z, size);
    const { key } = cell;
    const now = this.loading.get(key);
    if (now) return now.done;
    const done = this.load(cell.x, cell.z, cell.reach)
      // (what cannot be read is not there; the tool reads again when it is opened the next time)
      .catch((): Edge[] => [])
      .then((edges) => {
        if (this.loading.get(key)?.done !== done) return;
        this.loading.delete(key);
        this.cells.set(key, edges);
        if (this.cells.size > KEPT) this.cells.delete(this.cells.keys().next().value!);
        this.arrived();
      });
    this.loading.set(key, { done, since: performance.now() });
    return done;
  }

  /** Reads them when nothing else is wished for a moment. */
  wish(x: number, z: number, size: Size): void {
    const { key } = Surroundings.cell(x, z, size);
    if (key === this.wished || this.loading.has(key)) return;
    this.wished = key;
    clearTimeout(this.timer);
    const go = (): void => {
      const busy = [...this.loading.values()].filter(({ since }) => performance.now() - since < SLOW);
      if (busy.length >= AT_ONCE) return void (this.timer = setTimeout(go, REST));
      this.wished = '';
      void this.read(x, z, size);
    };
    this.timer = setTimeout(go, REST);
  }

  /** The map has changed, or the tool or the map closes: what was read is not used any more, nor what is still on its way. */
  clear(): void {
    clearTimeout(this.timer);
    this.wished = '';
    this.cells.clear();
    this.loading.clear();
  }
}
