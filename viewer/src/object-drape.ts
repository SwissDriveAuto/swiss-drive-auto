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
}

/** Triangles with their corners; positions are relative to `(cx, 0, cz)`. `paint`: two numbers for each corner, its level (−1 an area under the others, −0.5 a line on that, 0 an area, 1 a painted line) and the stripe of the mower (`NO_STRIPE` without them). */
export interface Draped {
  position: Float32Array;
  normal: Float32Array;
  colour: Float32Array;
  paint: Float32Array;
}

/** In the middle of a stripe that is not lighter. */
const NO_STRIPE = 0.5;

/** The part of a convex ring where a·x + b·z ≤ c. */
export function cutRing(ring: readonly Point[], a: number, b: number, c: number): readonly Point[] {
  if (!ring.length) return ring;
  let out: Point[] | undefined;
  let [p, sp] = [ring[0]!, a * ring[0]![0] + b * ring[0]![1] - c];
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
    [p, sp] = [q, sq];
  }
  return out ?? ring;
}

/** Twice the area of a ring, negative the other way round. */
export function area2(ring: readonly Point[]): number {
  let sum = 0;
  let p = ring.at(-1)!;
  for (const q of ring) {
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

/** The corners of the two triangles of a cell, looking up. */
const WHOLE = [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]] as const;

/** The slope of the ground at (x, z) between the posts around it, as the x and z of an upward normal with y = 1. */
function slopeAt(t: GroundTile, x: number, z: number): readonly [number, number] {
  const y = t.at(x, z) ?? 0;
  const slope = (ax: number, az: number, d: number): number => {
    const [a, b] = [t.at(x - ax, z - az), t.at(x + ax, z + az)];
    return ((b ?? y) - (a ?? y)) / (d * ((a === undefined ? 0 : 1) + (b === undefined ? 0 : 1) || 1));
  };
  return [-slope(t.dx, 0, t.dx), -slope(0, t.dz, t.dz)];
}

/** The areas on the ground, in their order. `lift`: how far above it the areas and the lines lie, m. */
export function drape(...args: Parameters<typeof drapeSteps>): Draped {
  const steps = drapeSteps(...args);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** As `drape`, but it pauses after each row of cells, so that the caller can go on in the next frame. */
export function* drapeSteps(areas: readonly Laid[], tiles: readonly GroundTile[], cx: number, cz: number, lift: { under?: number; underLine?: number; area: number; line: number }): Generator<undefined, Draped> {
  // (typed lists that double when they are full: a large object has some ten thousand corners)
  let [position, normal, colour, paint] = [3, 3, 3, 2].map((n) => new Float32Array(n * 1024)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  let count = 0;
  const longer = (list: Float32Array): Float32Array => {
    const next = new Float32Array(2 * list.length);
    next.set(list);
    return next;
  };
  const add = (area: Laid, x: number, y: number, z: number, nx: number, ny: number, nz: number): void => {
    if (2 * count === paint.length) [position, normal, colour, paint] = [longer(position), longer(normal), longer(colour), longer(paint)];
    const [i, k, c] = [3 * count, 2 * count++, area.colour];
    position[i] = x - cx;
    position[i + 1] = y;
    position[i + 2] = z - cz;
    normal[i] = nx;
    normal[i + 1] = ny;
    normal[i + 2] = nz;
    colour[i] = c[0];
    colour[i + 1] = c[1];
    colour[i + 2] = c[2];
    paint[k] = area.under ? (area.line ? -0.5 : -1) : area.line ? 1 : 0;
    paint[k + 1] = area.stripes ? area.stripes[0] * x + area.stripes[1] * z + area.stripes[2] : NO_STRIPE;
  };
  /** The slopes at the posts of each tile, which many pieces share. */
  const posts = tiles.map(() => new Map<number, readonly [number, number]>());
  for (const area of areas) {
    // one way round, so that every triangle looks up
    const ring = area2(area.ring) > 0 ? [...area.ring].reverse() : area.ring;
    const up = area.under ? ((area.line ? lift.underLine : lift.under) ?? 0) : area.line ? lift.line : lift.area;
    for (const [index, t] of tiles.entries()) {
      const slopes = posts[index]!;
      const post = (i: number, j: number): readonly [number, number] => {
        const key = j * (t.n + 1) + i;
        let v = slopes.get(key);
        if (!v) slopes.set(key, (v = slopeAt(t, t.x0 + i * t.dx, t.z0 + j * t.dz)));
        return v;
      };
      const [xEnd, zEnd] = [t.x0 + t.n * t.dx, t.z0 + t.n * t.dz];
      const onTile = [[-1, 0, -t.x0], [1, 0, xEnd], [0, -1, -t.z0], [0, 1, zEnd]].reduce<readonly Point[]>((r, [a, b, c]) => cutRing(r, a!, b!, c!), ring);
      if (onTile.length < 3) continue;
      /** Adds a piece that lies in one triangle of the cell (i, j), with the slopes between the posts of the cell, as smooth as the light on the terrain. */
      const put = (piece: readonly Point[], i: number, j: number): void => {
        if (piece.length < 3 || -area2(piece) < SLIVER) return;
        const [a, b, c, d] = [post(i, j), post(i + 1, j), post(i, j + 1), post(i + 1, j + 1)];
        const corners = piece.map(([px, pz]) => {
          const [x, z] = [Math.min(xEnd, Math.max(t.x0, px)), Math.min(zEnd, Math.max(t.z0, pz))];
          const [u, v] = [(x - t.x0) / t.dx - i, (z - t.z0) / t.dz - j];
          const [ka, kb, kc, kd] = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
          const [nx, nz] = [ka * a[0] + kb * b[0] + kc * c[0] + kd * d[0], ka * a[1] + kb * b[1] + kc * c[1] + kd * d[1]];
          const long = Math.hypot(nx, 1, nz);
          return [x, (t.at(x, z) ?? 0) + up, z, nx / long, 1 / long, nz / long] as const;
        });
        for (let k = 2; k < corners.length; k++)
          for (const e of [corners[0]!, corners[k - 1]!, corners[k]!]) add(area, ...e);
      };
      /** The light and the height at the posts, for the cells that lie wholly in the area: most of them. */
      const corner = (i: number, j: number): void => {
        const [sx, sz] = post(i, j);
        const long = Math.hypot(sx, 1, sz);
        const [x, z] = [t.x0 + i * t.dx, t.z0 + j * t.dz];
        add(area, x, (t.at(x, z) ?? 0) + up, z, sx / long, 1 / long, sz / long);
      };
      const range = (values: number[], from: number, step: number): [number, number] => [Math.max(0, Math.floor((Math.min(...values) - from) / step)), Math.min(t.n - 1, Math.floor((Math.max(...values) - from) / step))];
      const [j0, j1] = range(onTile.map((p) => p[1]), t.z0, t.dz);
      for (let j = j0; j <= j1; j++) {
        const z = t.z0 + j * t.dz;
        const row = cutRing(cutRing(onTile, 0, -1, -z), 0, 1, z + t.dz);
        if (row.length < 3) continue;
        const [top, bottom] = [chord(onTile, z), chord(onTile, z + t.dz)];
        const [full0, full1] = top && bottom ? [Math.max(top[0], bottom[0]), Math.min(top[1], bottom[1])] : [Infinity, -Infinity];
        const [i0, i1] = range(row.map((p) => p[0]), t.x0, t.dx);
        for (let i = i0; i <= i1; i++) {
          const x = t.x0 + i * t.dx;
          if (x >= full0 && x + t.dx <= full1) {
            for (const [a, b] of WHOLE) corner(i + a, j + b);
            continue;
          }
          const cell = cutRing(cutRing(row, -1, 0, -x), 1, 0, x + t.dx);
          if (cell.length < 3) continue;
          // the two triangles of the cell: u + v up to 1, and beyond
          const [a, b, c] = [1 / t.dx, 1 / t.dz, x / t.dx + z / t.dz + 1];
          put(cutRing(cell, a, b, c), i, j);
          put(cutRing(cell, -a, -b, -c), i, j);
        }
        yield;
      }
    }
  }
  return { position: position.slice(0, 3 * count), normal: normal.slice(0, 3 * count), colour: colour.slice(0, 3 * count), paint: paint.slice(0, 2 * count) };
}
