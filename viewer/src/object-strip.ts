/**
 * Stands a stretch of a continuous piece (object-line.ts: a fence, a hedge) on the terrain (pure). Its cross-section is
 * moved along the line and kept upright, its foot on the ground under the middle of the line: at every edge of the
 * terrain's triangles that the line crosses, so it follows each dent, or at its posts, between which its bars are straight
 * as on a real fence. Parts that go on below the ground hide what a slope across the line would show.
 *
 * As object-drape.ts it takes the terrain tiles that are drawn, so it is made again when others are.
 */
import type { Rgb, StripParts } from './object-catalog.ts';
import { area2, type GroundTile } from './object-drape.ts';
import type { Station, Stretch } from './object-line.ts';

/** Triangles with their corners; positions are relative to `(cx, 0, cz)`. */
export interface Solid {
  position: Float32Array;
  normal: Float32Array;
  colour: Float32Array;
}

/** A cross-section is left out where the ground is this near to a straight line between its neighbours, m. */
const FLAT = 0.02;

type Standing = Station & { y: number };

/** Where the way from p to q crosses the edges of the triangles of a tile, as parts of the way. */
function crossings(t: GroundTile, p: Station, q: Station): number[] {
  const [u0, v0, u1, v1] = [(p.x - t.x0) / t.dx, (p.z - t.z0) / t.dz, (q.x - t.x0) / t.dx, (q.z - t.z0) / t.dz];
  const out: number[] = [];
  // the columns, the rows, and the diagonals from (i + 1, j) to (i, j + 1)
  for (const [a, b, last] of [[u0, u1, t.n], [v0, v1, t.n], [u0 + v0, u1 + v1, 2 * t.n]] as const) {
    if (Math.abs(b - a) < 1e-9) continue;
    const [low, high] = [Math.max(0, Math.ceil(Math.min(a, b))), Math.min(last, Math.floor(Math.max(a, b)))];
    for (let k = low; k <= high; k++) out.push((k - a) / (b - a));
  }
  return out;
}

/** The places from p to q where the ground bends, both ends included; undefined where there is no ground. */
function followGround(p: Station, q: Station, tiles: readonly GroundTile[], heightAt: (x: number, z: number) => number | undefined): (Standing | undefined)[] {
  const length = Math.hypot(q.x - p.x, q.z - p.z);
  const straight = { rx: -(q.z - p.z) / length, rz: (q.x - p.x) / length, keep: 0 };
  const between = tiles
    .flatMap((t) => crossings(t, p, q))
    .filter((t) => t * length > p.keep + 1e-3 && (1 - t) * length > q.keep + 1e-3)
    .sort((a, b) => a - b)
    // (columns, rows and diagonals meet at the posts of the terrain)
    .filter((t, i, all) => !i || (t - all[i - 1]!) * length > 1e-3)
    .map((t): Station => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, ...straight }));
  const all = [p, ...between, q].map((s): Standing | undefined => {
    const y = heightAt(s.x, s.z);
    return y === undefined ? undefined : { ...s, y };
  });
  // leave out what lies on a straight line: from each place kept go on for as long as all between stay near it
  const out = [all[0]];
  for (let from = 0, to = 1; from < all.length - 1; from = to) {
    to = from + 1;
    const a = all[from];
    let [low, high] = [-Infinity, Infinity];
    for (let k = to; a && all[k] && low <= high; k++) {
      const b = all[k]!;
      const far = Math.hypot(b.x - a.x, b.z - a.z);
      const slope = (b.y - a.y) / far;
      if (slope >= low && slope <= high) to = k;
      [low, high] = [Math.max(low, slope - FLAT / far), Math.min(high, slope + FLAT / far)];
    }
    out.push(all[to]);
  }
  return out;
}

/** The stretch on the ground. It pauses after each straight part, so that the caller can go on in the next frame. */
export function* stripSteps({ runs, x: cx, z: cz }: Stretch, { bars, posts }: StripParts, tiles: readonly GroundTile[]): Generator<undefined, Solid> {
  const position: number[] = [];
  const normal: number[] = [];
  const colour: number[] = [];
  const heightAt = (x: number, z: number): number | undefined => {
    for (const t of tiles) {
      const y = t.at(x, z);
      if (y !== undefined) return y;
    }
    return undefined;
  };
  type Corner = readonly [number, number, number];
  const triangle = (a: Corner, b: Corner, c: Corner, rgb: Rgb): void => {
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    const long = Math.hypot(...n);
    if (long < 1e-9) return;
    for (const p of [a, b, c]) {
      position.push(p[0], p[1], p[2]);
      normal.push(n[0] / long, n[1] / long, n[2] / long);
      colour.push(rgb[0], rgb[1], rgb[2]);
    }
  };
  const corner = (s: Standing, [across, up]: readonly [number, number]): Corner => [s.x + s.rx * across - cx, s.y + up, s.z + s.rz * across - cz];
  // all outlines one way round, so that every side looks out
  const outlines = bars.map((b) => ({ colour: b.colour, outline: area2(b.outline) > 0 ? b.outline : [...b.outline].reverse() }));
  const cap = (s: Standing, back: boolean): void => {
    for (const { outline, colour: rgb } of outlines) {
      const ring = outline.map((p) => corner(s, p));
      for (let k = 2; k < ring.length; k++) triangle(ring[0]!, ring[back ? k : k - 1]!, ring[back ? k - 1 : k]!, rgb);
    }
  };

  for (const { stations, startCap, endCap } of runs) {
    let last: Standing | undefined;
    for (let i = 0; i + 1 < stations.length; i++) {
      const [p, q] = [stations[i]!, stations[i + 1]!];
      const way = posts ? [p, q].map((s) => ({ ...s, y: heightAt(s.x, s.z) })).map((s) => (s.y === undefined ? undefined : (s as Standing))) : followGround(p, q, tiles, heightAt);
      if (i === 0 && startCap && way[0]) cap(way[0], false);
      for (let k = 1; k < way.length; k++) {
        const [a, b] = [way[k - 1], way[k]];
        if (!a || !b) continue;
        for (const { outline, colour: rgb } of outlines)
          outline.forEach((e, j) => {
            const f = outline[(j + 1) % outline.length]!;
            const [a0, a1, b0, b1] = [corner(a, e), corner(a, f), corner(b, e), corner(b, f)];
            triangle(a0, b0, b1, rgb);
            triangle(a0, b1, a1, rgb);
          });
      }
      last = way.at(-1);
      yield;
    }
    if (endCap && last) cap(last, true);
    if (!posts) continue;
    // (where a run goes on from another stretch, the post between them is that one's)
    for (const s of stations.slice(startCap ? 0 : 1)) {
      const y = heightAt(s.x, s.z);
      if (y === undefined) continue;
      // square to the line, also in a mitre
      const long = Math.hypot(s.rx, s.rz);
      const [rx, rz] = [s.rx / long, s.rz / long];
      const at = (r: number, d: number, up: number): Corner => [s.x + (rx * r + rz * d) * posts.half - cx, y + up, s.z + (rz * r - rx * d) * posts.half - cz];
      const foot = [at(-1, -1, posts.from), at(1, -1, posts.from), at(1, 1, posts.from), at(-1, 1, posts.from)] as const;
      const top = [at(-1, -1, posts.to), at(1, -1, posts.to), at(1, 1, posts.to), at(-1, 1, posts.to)] as const;
      for (let k = 0; k < 4; k++) {
        const n = (k + 1) % 4;
        triangle(foot[k]!, foot[n]!, top[n]!, posts.colour);
        triangle(foot[k]!, top[n]!, top[k]!, posts.colour);
      }
      triangle(top[0], top[1], top[2], posts.colour);
      triangle(top[0], top[2], top[3], posts.colour);
    }
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), colour: new Float32Array(colour) };
}
