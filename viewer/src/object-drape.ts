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
}

/** Triangles with their corners; positions are relative to `(cx, 0, cz)`. `lines`: 1 for the corners of painted lines, else 0. */
export interface Draped {
  position: Float32Array;
  normal: Float32Array;
  colour: Float32Array;
  lines: Float32Array;
}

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

/** Pieces smaller than this are left out, m² (twice the area). */
const SLIVER = 1e-6;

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

/** As `drape`, but it pauses after each row of cells and between the lists of the result, so that the caller can go on in the next frame. */
export function* drapeSteps(areas: readonly Laid[], tiles: readonly GroundTile[], cx: number, cz: number, lift: { area: number; line: number }): Generator<undefined, Draped> {
  const position: number[] = [];
  const normal: number[] = [];
  const colour: number[] = [];
  const lines: number[] = [];
  /** The slopes at the posts of each tile, which many pieces share. */
  const posts = tiles.map(() => new Map<number, readonly [number, number]>());
  for (const area of areas) {
    // one way round, so that every triangle looks up
    const ring = area2(area.ring) > 0 ? [...area.ring].reverse() : area.ring;
    const up = area.line ? lift.line : lift.area;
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
          return [x - cx, (t.at(x, z) ?? 0) + up, z - cz, nx / long, 1 / long, nz / long] as const;
        });
        for (let k = 2; k < corners.length; k++)
          for (const e of [corners[0]!, corners[k - 1]!, corners[k]!]) {
            position.push(e[0], e[1], e[2]);
            normal.push(e[3], e[4], e[5]);
            colour.push(area.colour[0], area.colour[1], area.colour[2]);
            lines.push(area.line ? 1 : 0);
          }
      };
      const range = (values: number[], from: number, step: number): [number, number] => [Math.max(0, Math.floor((Math.min(...values) - from) / step)), Math.min(t.n - 1, Math.floor((Math.max(...values) - from) / step))];
      const [j0, j1] = range(onTile.map((p) => p[1]), t.z0, t.dz);
      for (let j = j0; j <= j1; j++) {
        const z = t.z0 + j * t.dz;
        const row = cutRing(cutRing(onTile, 0, -1, -z), 0, 1, z + t.dz);
        if (row.length < 3) continue;
        const [i0, i1] = range(row.map((p) => p[0]), t.x0, t.dx);
        for (let i = i0; i <= i1; i++) {
          const x = t.x0 + i * t.dx;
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
  // (each takes a moment for a large object)
  const out = { position: new Float32Array(position), normal: new Float32Array(), colour: new Float32Array(), lines: new Float32Array() };
  yield;
  out.normal = new Float32Array(normal);
  yield;
  out.colour = new Float32Array(colour);
  yield;
  out.lines = new Float32Array(lines);
  return out;
}
