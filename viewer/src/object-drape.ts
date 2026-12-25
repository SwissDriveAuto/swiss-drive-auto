/**
 * Lays flat areas on the terrain (pure): each area is cut along the triangles of the ground, so the result lies exactly
 * on them on every slope and dent, neither floating over it nor sinking into it, and the terrain stays as it is.
 *
 * The ground is given as the tiles that are drawn, which are coarser far away: what is laid on the finest heights would
 * partly lie under them there. So the caller lays the areas again when other tiles are drawn.
 */
import type { Rgb } from './object-catalog.ts';

type Point = readonly [x: number, z: number];

/** The heights of a terrain tile: a grid of posts whose cells are cut from (i + 1, j) to (i, j + 1). `HeightField` is one. */
export interface GroundTile {
  readonly x0: number;
  readonly z0: number;
  readonly dx: number;
  readonly dz: number;
  readonly n: number;
  at(x: number, z: number): number | undefined;
  /** The height of the post in column i and row j, 0 … n. */
  post(i: number, j: number): number;
}

/** An area in world coordinates (convex). */
export interface Laid {
  ring: readonly Point[];
  colour: Rgb;
  line?: boolean;
  /** Below all others, its lines too. */
  under?: boolean;
  /** The stripe of a mower at a place: a·x + b·z + c, a whole number where one begins. */
  stripes?: readonly [a: number, b: number, c: number];
  water?: boolean;
}

/** Corners, and triangles as three of them each (`index`); positions are relative to `(cx, 0, cz)`. `paint`: two numbers for each corner, its level (−1 an area under the others, −0.5 a line on that, 0 an area, 1 a painted line) and the stripe of the mower (`NO_STRIPE` without them, `WATER` for water). */
export interface Draped {
  position: Float32Array;
  normal: Float32Array;
  colour: Float32Array;
  paint: Float32Array;
  index: Uint32Array;
}

/** In the middle of a stripe that is not lighter. */
const NO_STRIPE = 0.5;
/** In the place of a stripe: this is water. */
export const WATER = -1000;

/** The part of a convex ring where a·x + b·z ≤ c. */
export function cutRing(ring: readonly Point[], a: number, b: number, c: number): readonly Point[] {
  if (!ring.length) return ring;
  let out: Point[] | undefined;
  let p = ring[0]!;
  let sp = a * p[0] + b * p[1] - c;
  for (let i = 0; i < ring.length; i++) {
    const q = ring[i + 1 === ring.length ? 0 : i + 1]!;
    const sq = a * q[0] + b * q[1] - c;
    // (most rings are not cut: the list is made at the first corner outside)
    if (sp > 0) out ??= ring.slice(0, i);
    else out?.push(p);
    if (sp < 0 ? sq > 0 : sp > 0 && sq < 0) {
      const t = sp / (sp - sq);
      (out ??= ring.slice(0, i + 1)).push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
    p = q;
    sp = sq;
  }
  return out ?? ring;
}

/** Twice the area of a ring, negative the other way round. */
export function area2(ring: readonly Point[]): number {
  let sum = 0;
  let p = ring[ring.length - 1]!;
  for (let i = 0; i < ring.length; i++) {
    const q = ring[i]!;
    sum += p[0] * q[1] - q[0] * p[1];
    p = q;
  }
  return sum;
}

/** Where a convex ring is at the height `z` of the plan: from the first x to the last one; undefined beside it. */
function chord(ring: readonly Point[], z: number): readonly [number, number] | undefined {
  let [from, to] = [Infinity, -Infinity];
  let p = ring.at(-1)!;
  for (const q of ring) {
    if (Math.min(p[1], q[1]) <= z && Math.max(p[1], q[1]) >= z) {
      const xs = p[1] === q[1] ? [p[0], q[0]] : [p[0] + ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1])];
      for (const x of xs) [from, to] = [Math.min(from, x), Math.max(to, x)];
    }
    p = q;
  }
  return from <= to ? [from, to] : undefined;
}

/** Pieces smaller than this are left out, m² (twice the area). */
const SLIVER = 1e-6;

/** The first and the last cell of a tile that a ring touches, along x (0) or z (1). */
function cellsOf(ring: readonly Point[], axis: 0 | 1, from: number, step: number, n: number): readonly [number, number] {
  let [low, high] = [Infinity, -Infinity];
  for (const p of ring) {
    low = Math.min(low, p[axis]);
    high = Math.max(high, p[axis]);
  }
  return [Math.max(0, Math.floor((low - from) / step)), Math.min(n - 1, Math.floor((high - from) / step))];
}

/** After about this many cells of the ground `drapeSteps` pauses. */
const CELLS_PER_STEP = 32;

/** A list with room for `need` numbers: twice as long when it is full. */
function roomFor<T extends Float32Array | Uint32Array>(list: T, need: number): T {
  if (need <= list.length) return list;
  const next = new (list.constructor as new (n: number) => T)(Math.max(need, 2 * list.length));
  next.set(list);
  return next;
}

/** How the ground rises at a post along its row and its column, for each metre: between the posts beside it. */
function riseX(t: GroundTile, i: number, j: number): number {
  const [from, to] = [Math.max(0, i - 1), Math.min(t.n, i + 1)];
  return (t.post(to, j) - t.post(from, j)) / (t.dx * (to - from));
}
function riseZ(t: GroundTile, i: number, j: number): number {
  const [from, to] = [Math.max(0, j - 1), Math.min(t.n, j + 1)];
  return (t.post(i, to) - t.post(i, from)) / (t.dz * (to - from));
}

/** The areas on the ground, in their order. `lift`: how far above it the areas and the lines lie, m. */
export function drape(...args: Parameters<typeof drapeSteps>): Draped {
  const steps = drapeSteps(...args);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * As `drape`, but it pauses after a little work, so that the caller can go on in the next frame. `before`: what was laid
 * on the same tiles around the same place; the areas are added to it.
 */
export function* drapeSteps(areas: readonly Laid[], tiles: readonly GroundTile[], cx: number, cz: number, lift: { under?: number; underLine?: number; area: number; line: number }, before?: Draped): Generator<undefined, Draped> {
  // (typed lists that grow: a large object has some thousand corners)
  let position = before?.position.slice() ?? new Float32Array(3 * 1024);
  let normal = before?.normal.slice() ?? new Float32Array(3 * 1024);
  let colour = before?.colour.slice() ?? new Float32Array(3 * 1024);
  let paint = before?.paint.slice() ?? new Float32Array(2 * 1024);
  let index = before?.index.slice() ?? new Uint32Array(6 * 1024);
  let count = before ? before.paint.length / 2 : 0;
  let used = before?.index.length ?? 0;
  /** Adds a corner, where the ground rises by `rx` and `rz` for each metre; the answer is its number. */
  const add = (area: Laid, x: number, y: number, z: number, rx: number, rz: number): number => {
    if (2 * count === paint.length) {
      position = roomFor(position, 3 * count + 3);
      normal = roomFor(normal, 3 * count + 3);
      colour = roomFor(colour, 3 * count + 3);
      paint = roomFor(paint, 2 * count + 2);
    }
    // (this runs some hundred thousand times when many objects appear: no lists are made here)
    const i = 3 * count;
    const k = 2 * count;
    const c = area.colour;
    const long = Math.sqrt(rx * rx + 1 + rz * rz);
    position[i] = x - cx;
    position[i + 1] = y;
    position[i + 2] = z - cz;
    normal[i] = -rx / long;
    normal[i + 1] = 1 / long;
    normal[i + 2] = -rz / long;
    colour[i] = c[0];
    colour[i + 1] = c[1];
    colour[i + 2] = c[2];
    paint[k] = area.under ? (area.line ? -0.5 : -1) : area.line ? 1 : 0;
    paint[k + 1] = area.stripes ? area.stripes[0] * x + area.stripes[1] * z + area.stripes[2] : area.water ? WATER : NO_STRIPE;
    return count++;
  };
  const triangle = (a: number, b: number, c: number): void => {
    if (used + 3 > index.length) index = roomFor(index, used + 3);
    index[used++] = a;
    index[used++] = b;
    index[used++] = c;
  };
  let cells = 0;
  for (const area of areas) {
    // one way round, so that every triangle looks up
    const ring = area2(area.ring) > 0 ? [...area.ring].reverse() : area.ring;
    const up = area.under ? ((area.line ? lift.underLine : lift.under) ?? 0) : area.line ? lift.line : lift.area;
    for (const t of tiles) {
      const [xEnd, zEnd] = [t.x0 + t.n * t.dx, t.z0 + t.n * t.dz];
      const onTile = [[-1, 0, -t.x0], [1, 0, xEnd], [0, -1, -t.z0], [0, 1, zEnd]].reduce<readonly Point[]>((r, [a, b, c]) => cutRing(r, a!, b!, c!), ring);
      if (onTile.length < 3) continue;
      /** Adds a piece that lies in one triangle of the cell (i, j), with the slopes between the posts of the cell, as smooth as the light on the terrain. */
      const put = (piece: readonly Point[], i: number, j: number): void => {
        if (piece.length < 3 || -area2(piece) < SLIVER) return;
        const xa = riseX(t, i, j);
        const xb = riseX(t, i + 1, j);
        const xc = riseX(t, i, j + 1);
        const xd = riseX(t, i + 1, j + 1);
        const za = riseZ(t, i, j);
        const zb = riseZ(t, i + 1, j);
        const zc = riseZ(t, i, j + 1);
        const zd = riseZ(t, i + 1, j + 1);
        const first = count;
        for (let k = 0; k < piece.length; k++) {
          const x = Math.min(xEnd, Math.max(t.x0, piece[k]![0]));
          const z = Math.min(zEnd, Math.max(t.z0, piece[k]![1]));
          const u = (x - t.x0) / t.dx - i;
          const v = (z - t.z0) / t.dz - j;
          const ka = (1 - u) * (1 - v);
          const kb = u * (1 - v);
          const kc = (1 - u) * v;
          const kd = u * v;
          add(area, x, (t.at(x, z) ?? 0) + up, z, ka * xa + kb * xb + kc * xc + kd * xd, ka * za + kb * zb + kc * zc + kd * zd);
        }
        for (let k = 2; k < piece.length; k++) triangle(first, first + k - 1, first + k);
      };
      const [i0, i1] = cellsOf(onTile, 0, t.x0, t.dx, t.n);
      const [j0, j1] = cellsOf(onTile, 1, t.z0, t.dz, t.n);
      /** The numbers of the corners at the posts of the rows above and below the cells, for the cells that lie wholly in the area: most of them, and they share their corners. −1: not made. */
      let [above, below] = [new Int32Array(i1 - i0 + 2).fill(-1), new Int32Array(i1 - i0 + 2).fill(-1)];
      const corner = (row: Int32Array, i: number, j: number): number => {
        if (row[i - i0]! >= 0) return row[i - i0]!;
        return (row[i - i0] = add(area, t.x0 + i * t.dx, t.post(i, j) + up, t.z0 + j * t.dz, riseX(t, i, j), riseZ(t, i, j)));
      };
      for (let j = j0; j <= j1; j++) {
        const z = t.z0 + j * t.dz;
        const row = cutRing(cutRing(onTile, 0, -1, -z), 0, 1, z + t.dz);
        if (row.length >= 3) {
          const [top, bottom] = [chord(onTile, z), chord(onTile, z + t.dz)];
          const [full0, full1] = top && bottom ? [Math.max(top[0], bottom[0]), Math.min(top[1], bottom[1])] : [Infinity, -Infinity];
          const [from, to] = cellsOf(row, 0, t.x0, t.dx, t.n);
          for (let i = from; i <= to; i++) {
            const x = t.x0 + i * t.dx;
            if (x >= full0 && x + t.dx <= full1) {
              const b = corner(above, i + 1, j);
              const c = corner(below, i, j + 1);
              triangle(corner(above, i, j), c, b);
              triangle(b, c, corner(below, i + 1, j + 1));
              continue;
            }
            const cell = cutRing(cutRing(row, -1, 0, -x), 1, 0, x + t.dx);
            if (cell.length < 3) continue;
            // the two triangles of the cell: u + v up to 1, and beyond
            const a = 1 / t.dx;
            const b = 1 / t.dz;
            const c = x / t.dx + z / t.dz + 1;
            put(cutRing(cell, a, b, c), i, j);
            put(cutRing(cell, -a, -b, -c), i, j);
          }
          cells += to - from + 1;
        }
        [above, below] = [below, above.fill(-1)];
        if (cells >= CELLS_PER_STEP) {
          cells = 0;
          yield;
        }
      }
    }
  }
  return { position: position.slice(0, 3 * count), normal: normal.slice(0, 3 * count), colour: colour.slice(0, 3 * count), paint: paint.slice(0, 2 * count), index: index.slice(0, used) };
}
