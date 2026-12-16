/** Made-up test geometry for the road tunnels (tools and viewer tests), at fictional coordinates around E 2'600'000 / N 1'200'000. */
import type { RoadLine } from './roads.ts';

const E = 2600000;
const N = 1200000;

/** A ridge across the road: flat at 500 m beyond 100 m from its crest, rising 0.5 m per metre to 550 m. */
export const tunnelHill = (e: number, _n: number): number => 500 + Math.max(0, 0.5 * (100 - Math.abs(e - E)));

/** A 5 m road along N, points relative to (E, N) with heights (default 500 m). */
export const fixtureRoad = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({
  kind: '4m Strasse',
  surface: 'paved',
  width: 5,
  carried: false,
  markings: 'none',
  axisOffset: 0,
  points: points.map(([de, dn, h]) => [E + de!, N + dn!, h ?? 500]).flat(),
  ...over,
});

/** The road over the plain, through the ridge in a tunnel (its deck rising 2 m to the middle), and on. */
export const tunnelLines = (): RoadLine[] => [
  fixtureRoad([[-250, 0], [-100, 0]]),
  fixtureRoad([[-100, 0, 500], [0, 0, 502], [100, 0, 500]], { tunnel: true, name: 'Fictional Tunnel' }),
  fixtureRoad([[100, 0], [250, 0]]),
];
