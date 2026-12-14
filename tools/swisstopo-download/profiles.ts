/** Which asset of an item to download. */
export interface AssetRule {
  /** File name ending, e.g. ".tif" or ".gpkg.zip". */
  suffix: string;
  /** Ground sample distance in metres, for rasters published at several resolutions. */
  gsd?: number;
  /** `geoadmin:variant`, e.g. "tiled" vs "fullcoverage". */
  variant?: string;
}

export interface Source {
  collection: string;
  asset: AssetRule;
}

export interface DatasetSpec {
  name: string;
  /**
   * The file is republished under the same name (e.g. daily): it is stored in a
   * folder named after its dataset date, so a newer release is added next to
   * the older one instead of replacing it.
   */
  dated?: boolean;
  /** Tried in order; the first source with matching items in the area is used. */
  sources: Source[];
}

export type AreaKind = 'canton' | 'site';

export interface Profile {
  name: string;
  description: string;
  area: AreaKind;
  datasets: DatasetSpec[];
}

/** The official directory of building addresses (Amtliches Verzeichnis der Gebäudeadressen). */
export const ADDRESSES_COLLECTION = 'ch.swisstopo.amtliches-gebaeudeadressverzeichnis';

/** Default canton for the canton profile; override with --canton. */
export const DEFAULT_CANTON = 'TI';

const TERRAIN = 'ch.swisstopo.swissalti3d';
const IMAGERY = 'ch.swisstopo.swissimage-dop10';

/** The heights and imagery datasets by quality (`--heights`, `--imagery`). */
export const HEIGHTS: Readonly<Record<string, DatasetSpec>> = {
  '2m': { name: 'terrain-2m', sources: [{ collection: TERRAIN, asset: { suffix: '.tif', gsd: 2 } }] },
  '0.5m': { name: 'terrain-0.5m', sources: [{ collection: TERRAIN, asset: { suffix: '.tif', gsd: 0.5 } }] },
};
export const IMAGERY_QUALITIES: Readonly<Record<string, DatasetSpec | undefined>> = {
  low: { name: 'imagery-2m', sources: [{ collection: IMAGERY, asset: { suffix: '.tif', gsd: 2 } }] },
  high: { name: 'imagery-0.1m', sources: [{ collection: IMAGERY, asset: { suffix: '.tif', gsd: 0.1 } }] },
  none: undefined,
};

/**
 * The datasets of a profile with its heights and imagery swapped for the
 * chosen qualities (undefined keeps the profile's own).
 */
export function profileDatasets(profile: Profile, quality: { heights?: string; imagery?: string }): DatasetSpec[] {
  return profile.datasets.flatMap((d) => {
    if (quality.heights !== undefined && d.sources[0]?.collection === TERRAIN) return [HEIGHTS[quality.heights]!];
    if (quality.imagery !== undefined && d.sources[0]?.collection === IMAGERY) return IMAGERY_QUALITIES[quality.imagery] ? [IMAGERY_QUALITIES[quality.imagery]!] : [];
    return [d];
  });
}

export const PROFILES: Record<string, Profile> = {
  canton: {
    name: 'canton',
    description: 'Whole canton at low resolution: terrain 2 m, imagery 2 m, buildings, road network, boundaries, building addresses',
    area: 'canton',
    datasets: [
      HEIGHTS['2m']!,
      IMAGERY_QUALITIES.low!,
      {
        name: 'buildings',
        sources: [
          { collection: 'ch.swisstopo.swissbuildings3d_3_0', asset: { suffix: '.citygml.zip', variant: 'tiled' } },
          { collection: 'ch.swisstopo.swissbuildings3d_2', asset: { suffix: '.dxf.zip' } },
        ],
      },
      { name: 'roads', sources: [{ collection: 'ch.swisstopo.swisstlm3d', asset: { suffix: '.gpkg.zip' } }] },
      { name: 'boundaries', sources: [{ collection: 'ch.swisstopo.swissboundaries3d', asset: { suffix: '.gpkg.zip' } }] },
      // the official directory of building addresses, one national CSV (updated daily; Liechtenstein is a separate item)
      { name: 'addresses', dated: true, sources: [{ collection: ADDRESSES_COLLECTION, asset: { suffix: '_ch_2056.csv.zip' } }] },
    ],
  },
  site: {
    name: 'site',
    description: 'Site area (site.json, or --area) at full resolution: terrain 0.5 m, imagery 0.1 m',
    area: 'site',
    datasets: [HEIGHTS['0.5m']!, IMAGERY_QUALITIES.high!],
  },
};
