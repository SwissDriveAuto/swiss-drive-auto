/**
 * In which country a place lies, by the borders in the engine alone: that of Switzerland and Liechtenstein right to
 * about 20 m (in-switzerland.ts), the others to about 2 km (country-borders.ts).
 */
import type { Wgs84 } from '../../tools/lib/lv95.ts';
import { decodeLine } from '../../tools/blocks/overview-format.ts';
import { COUNTRY_BORDERS, COUNTRY_BORDERS_UNIT } from './country-borders.ts';
import { wgs84InSwitzerland } from './in-switzerland.ts';
import type { Country } from './race-name.ts';

/** So near to a border the coarse outlines cannot tell: the place counts for both sides, m. */
const NEAR = 3000;
/** A place in no country (a pier, an enclave that the outlines leave out) belongs to the nearest one up to here, m. */
const REACH = 15_000;
const DEGREE = 111_195;

/** A ring as flat lon, lat degrees, and the box around it. */
interface Ring {
  line: number[];
  west: number;
  east: number;
  south: number;
  north: number;
}

/** The rings of each country; decoded at the first question. */
let outlines: [Country, Ring[]][] | undefined;
const decoded = (): [Country, Ring[]][] =>
  Object.entries(COUNTRY_BORDERS).map(([country, rings]) => [country as Country, rings.split('\n').map((ring) => ringOf(decodeLine(ring.split(' ').map(Number)).map((v) => v * COUNTRY_BORDERS_UNIT)))]);

function ringOf(line: number[]): Ring {
  const r: Ring = { line, west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };
  for (let i = 0; i < line.length; i += 2) {
    [r.west, r.east] = [Math.min(r.west, line[i]!), Math.max(r.east, line[i]!)];
    [r.south, r.north] = [Math.min(r.south, line[i + 1]!), Math.max(r.north, line[i + 1]!)];
  }
  return r;
}

/** The distance to the outline, m; 0 inside, Infinity when it is more than `REACH`. */
function distance(rings: readonly Ring[], { lon, lat }: Wgs84): number {
  const kx = DEGREE * Math.cos((lat * Math.PI) / 180);
  let inside = false;
  let nearest = Infinity;
  for (const { line: r, west, east, south, north } of rings) {
    // (quick: most rings are far away)
    if (Math.max(west - lon, lon - east) * kx > REACH || Math.max(south - lat, lat - north) * DEGREE > REACH) continue;
    for (let i = 0; i + 3 < r.length; i += 2) {
      const [x0, y0, x1, y1] = [(r[i]! - lon) * kx, (r[i + 1]! - lat) * DEGREE, (r[i + 2]! - lon) * kx, (r[i + 3]! - lat) * DEGREE];
      if (y0 > 0 !== y1 > 0 && 0 < x0 - (y0 * (x1 - x0)) / (y1 - y0)) inside = !inside;
      const [dx, dy] = [x1 - x0, y1 - y0];
      const f = Math.min(1, Math.max(0, -(x0 * dx + y0 * dy) / (dx * dx + dy * dy || 1)));
      nearest = Math.min(nearest, Math.hypot(x0 + f * dx, y0 + f * dy));
    }
  }
  return inside ? 0 : nearest;
}

/** The countries of a place, of those that the engine has: usually one, both where a coarse border is near, none elsewhere. */
export function countriesAt(place: Wgs84): Country[] {
  // (Liechtenstein has the same letters, and the outline is that of both)
  if (wgs84InSwitzerland(place)) return ['CH'];
  const all = (outlines ??= decoded()).map(([country, rings]) => ({ country, d: distance(rings, place) })).filter(({ d }) => d <= REACH).sort((a, b) => a.d - b.d);
  const near = all.filter(({ d }) => d <= NEAR);
  return (near.length ? near : all.slice(0, 1)).map(({ country }) => country);
}
