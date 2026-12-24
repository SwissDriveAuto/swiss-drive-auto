/**
 * The shape of a running track (pure, browser-safe): the build finds it in the mapped outline (tracks.ts), the viewer
 * draws its lanes from it (viewer/src/object-track.ts). See tools/map/README.md, "Running tracks".
 *
 * Sources: World Athletics Technical Rules, rule 14 (lanes of 1.22 m, lines of 5 cm, 400 m along a line 30 cm from the
 * inner edge), and the standard track of its Track and Field Facilities Manual, 2.1 (two straights of 84.39 m and two half
 * circles whose inner edge has a radius of 36.5 m).
 */

/** The width of a lane, m. */
export const LANE = 1.22;
/** The inner edge of a standard track, and how long the standard race is, m. */
export const STANDARD_TRACK = { straight: 84.39, radius: 36.5, race: 400, beside: 0.3 } as const;

/** How many lanes have room on a width, m. */
export const lanesOn = (width: number): number => Math.max(1, Math.floor((width + 0.35) / LANE));

/** The edge of two half circles of radius `r` whose middles lie `straight` m apart along z, closed (the last point is the first). `n`: the pieces of a half circle. */
export function ovalRing(straight: number, r: number, n = Math.max(8, Math.ceil(3.6 * Math.sqrt(r)))): [x: number, z: number][] {
  const half = (end: 1 | -1): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [end * r * Math.cos((Math.PI * i) / n), end * ((straight / 2) + r * Math.sin((Math.PI * i) / n))]);
  const ring = [...half(1), ...half(-1)];
  return [...ring, ring[0]!];
}
