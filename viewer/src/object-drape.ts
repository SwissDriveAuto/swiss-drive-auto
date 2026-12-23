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
  const side = ring.map(([x, z]) => a * x + b * z - c);
  if (side.every((s) => s <= 0)) return ring;
  const out: Point[] = [];
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const [p, q, sp, sq] = [ring[i]!, ring[j]!, side[i]!, side[j]!];
    if (sp <= 0) out.push(p);
    if (sp < 0 !== sq < 0 && sp !== 0 && sq !== 0) {
      const t = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

const area2 = (ring: readonly Point[]): number => ring.reduce((sum, [x, z], i) => sum + x * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * z, 0);

/** Pieces smaller than this are left out, m² (twice the area). */
const SLIVER = 1e-6;

/** The upward normal of the ground at a post's distance around a point, so that it is as smooth as the light on the terrain. */
function normalAt(t: GroundTile, x: number, z: number): [number, number, number] {
  const y = t.at(x, z) ?? 0;
  const slope = (ax: number, az: number, d: number): number => {
    const [a, b] = [t.at(x - ax, z - az), t.at(x + ax, z + az)];
    return ((b ?? y) - (a ?? y)) / (d * ((a === undefined ? 0 : 1) + (b === undefined ? 0 : 1) || 1));
  };
  const [sx, sz] = [slope(t.dx, 0, t.dx), slope(0, t.dz, t.dz)];
  const long = Math.hypot(sx, 1, sz);
  return [-sx / long, 1 / long, -sz / long];
}

/** The areas on the ground, in their order. `lift`: how far above it the areas and the lines lie, m. */
export function drape(areas: readonly Laid[], tiles: readonly GroundTile[], cx: number, cz: number, lift: { area: number; line: number }): Draped {
  const position: number[] = [];
  const normal: number[] = [];
  const colour: number[] = [];
  const lines: number[] = [];
  for (const area of areas) {
    // one way round, so that every triangle looks up
    const ring = area2(area.ring) > 0 ? [...area.ring].reverse() : area.ring;
    const up = area.line ? lift.line : lift.area;
    for (const t of tiles) {
      const [xEnd, zEnd] = [t.x0 + t.n * t.dx, t.z0 + t.n * t.dz];
      const onTile = [[-1, 0, -t.x0], [1, 0, xEnd], [0, -1, -t.z0], [0, 1, zEnd]].reduce<readonly Point[]>((r, [a, b, c]) => cutRing(r, a!, b!, c!), ring);
      if (onTile.length < 3) continue;
      const put = (piece: readonly Point[]): void => {
        if (piece.length < 3 || -area2(piece) < SLIVER) return;
        const corners = piece.map(([px, pz]) => {
          const [x, z] = [Math.min(xEnd, Math.max(t.x0, px)), Math.min(zEnd, Math.max(t.z0, pz))];
          return { x, y: (t.at(x, z) ?? 0) + up, z, n: normalAt(t, x, z) };
        });
        for (let i = 2; i < corners.length; i++)
          for (const c of [corners[0]!, corners[i - 1]!, corners[i]!]) {
            position.push(c.x - cx, c.y, c.z - cz);
            normal.push(...c.n);
            colour.push(...area.colour);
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
          put(cutRing(cell, a, b, c));
          put(cutRing(cell, -a, -b, -c));
        }
      }
    }
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), colour: new Float32Array(colour), lines: new Float32Array(lines) };
}
