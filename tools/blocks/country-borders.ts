/**
 * The module `viewer/src/country-borders.ts`: the outlines of the countries whose letters a race name may have
 * (`COUNTRY_LETTERS`), from Natural Earth (public domain), so coarse that they stay small. Switzerland and Liechtenstein
 * have an exact border of their own (overview.ts `borderModule`).
 */
import { COUNTRY_LETTERS } from '../../viewer/src/race-name.ts';
import { encodeLine } from './overview-format.ts';
import { simplify } from '../map/world/navmap.ts';

export const COUNTRIES_FILE = 'ne_10m_admin_0_countries.geojson';
export const COUNTRIES_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${COUNTRIES_FILE}`;

/** Coordinates count in this, degrees; the outlines are simplified to `TOLERANCE`, degrees of latitude (about 1 km). */
const UNIT = 0.01;
const TOLERANCE = 0.01;
/** Only Europe: a territory overseas would need letters and maps of its own. */
const EUROPE = { west: -12, east: 45, south: 34, north: 72 };

interface Countries {
  features: { properties: Record<string, unknown>; geometry: { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] } }[];
}

function rings({ features }: Countries, country: string): string[] {
  const found = features.find((f) => f.properties.ISO_A2_EH === country);
  if (!found) throw new Error(`${COUNTRIES_FILE} has no country ${country}`);
  const { geometry } = found;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons
    .filter(([outer]) => outer!.some(([lon, lat]) => lon! > EUROPE.west && lon! < EUROPE.east && lat! > EUROPE.south && lat! < EUROPE.north))
    .flat()
    .flatMap((ring) => {
      // (in the middle of the ring too, else its two equal ends leave no line to simplify against)
      const half = ring.length >> 1;
      const parts = [ring.slice(0, half + 1), ring.slice(half)].map((p) => simplify(p.flat(), 2, TOLERANCE));
      const line = [...parts[0]!, ...parts[1]!.slice(2)].map((v) => Math.round(v / UNIT));
      // a small island or enclave is smaller than what the outlines can say
      return line.length < 8 ? [] : [encodeLine(line).join(' ')];
    });
}

export function countryBordersModule(countries: Countries): string {
  const rows = Object.keys(COUNTRY_LETTERS)
    .filter((c) => c !== 'CH' && c !== 'LI')
    .map((c) => `  ${c}: \`${rings(countries, c).join('\n')}\`,`);
  return `/**
 * The outlines of countries, simplified to about 1 km. Made by \`npm run blocks -- countries\`
 * (tools/blocks/country-borders.ts) from ${COUNTRIES_FILE} of Natural Earth (public domain): do not edit.
 */
/** Coordinates count in this, degrees: longitude, latitude. */
export const COUNTRY_BORDERS_UNIT = ${UNIT};
/** The rings of each country, delta-encoded (\`decodeLine\`), one per row. */
export const COUNTRY_BORDERS = {
${rows.join('\n')}
} as const;
`;
}
