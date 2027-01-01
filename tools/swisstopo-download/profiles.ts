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

/**
 * A national file published outside the STAC API, at a fixed address (the
 * DHM25 height model). Its size and date come from the server; it has no
 * published checksum, so the archive's own CRC-32s are verified instead.
 */
export interface DirectSource {
  url: string;
  /** Folder name under swisstopo/, and the manifest's collection (the geo.admin.ch layer id). */
  collection: string;
  item: string;
  verify: 'zip';
}

export interface DatasetSpec {
  name: string;
  /** Instead of STAC sources: one file at a fixed address. */
  direct?: DirectSource;
  /**
   * The file is republished under the same name (e.g. daily): it is stored in a
   * folder named after its dataset date, so a newer release is added next to
   * the older one instead of replacing it.
   */
  dated?: boolean;
  /**
   * In order: a source only gives the tiles that no source before it has. With more than one the tiles are map sheets, and
   * the next source also gives those at the edge of the earlier one, which can have only a part of them.
   */
  sources: Source[];
}

export type AreaKind = 'canton' | 'site';

export interface Profile {
  name: string;
  description: string;
  area: AreaKind;
  datasets: DatasetSpec[];
}

/** The heights (swissALTI3D), the buildings, the roads and names (swissTLM3D), and the borders. */
export const TERRAIN_COLLECTION = 'ch.swisstopo.swissalti3d';
export const BUILDINGS_COLLECTION = 'ch.swisstopo.swissbuildings3d_3_0';
/** The older buildings, as DXF: for the sheets that swissBUILDINGS3D 3.0 does not have as CityGML. */
export const BUILDINGS_2_COLLECTION = 'ch.swisstopo.swissbuildings3d_2';
export const ROADS_COLLECTION = 'ch.swisstopo.swisstlm3d';
export const BOUNDARIES_COLLECTION = 'ch.swisstopo.swissboundaries3d';

/** The official directory of building addresses (Amtliches Verzeichnis der Gebäudeadressen). */
export const ADDRESSES_COLLECTION = 'ch.swisstopo.amtliches-gebaeudeadressverzeichnis';

/** The aerial imagery (SWISSIMAGE). */
export const IMAGERY_COLLECTION = 'ch.swisstopo.swissimage-dop10';

/**
 * The coarse national height model DHM25 (25 m matrix model, ESRI ASCII grid
 * in LV03, Switzerland and Liechtenstein), swisstopo open government data;
 * for the national base of a world package.
 */
export const DHM25_COLLECTION = 'ch.swisstopo.digitales-hoehenmodell_25';
export const NATIONAL_HEIGHTS: DatasetSpec = {
  name: 'heights-national',
  sources: [],
  direct: { url: 'https://cms.geo.admin.ch/ogd/topography/DHM25_MM_ASCII_GRID.zip', collection: DHM25_COLLECTION, item: 'dhm25_mm_ascii_grid', verify: 'zip' },
};

/** Default canton for the canton profile; override with --canton. */
export const DEFAULT_CANTON = 'TI';

const TERRAIN = 'ch.swisstopo.swissalti3d';

/** The heights and imagery datasets by quality (`--heights`, `--imagery`). */
export const HEIGHTS: Readonly<Record<string, DatasetSpec>> = {
  '2m': { name: 'terrain-2m', sources: [{ collection: TERRAIN, asset: { suffix: '.tif', gsd: 2 } }] },
  '0.5m': { name: 'terrain-0.5m', sources: [{ collection: TERRAIN, asset: { suffix: '.tif', gsd: 0.5 } }] },
};
export const IMAGERY_QUALITIES: Readonly<Record<string, DatasetSpec | undefined>> = {
  low: { name: 'imagery-2m', sources: [{ collection: IMAGERY_COLLECTION, asset: { suffix: '.tif', gsd: 2 } }] },
  high: { name: 'imagery-0.1m', sources: [{ collection: IMAGERY_COLLECTION, asset: { suffix: '.tif', gsd: 0.1 } }] },
  none: undefined,
};

/**
 * The datasets of a profile with its heights and imagery swapped for the
 * chosen qualities (undefined keeps the profile's own).
 */
export function profileDatasets(profile: Profile, quality: { heights?: string; imagery?: string }): DatasetSpec[] {
  return profile.datasets.flatMap((d) => {
    if (quality.heights !== undefined && d.sources[0]?.collection === TERRAIN) return [HEIGHTS[quality.heights]!];
    if (quality.imagery !== undefined && d.sources[0]?.collection === IMAGERY_COLLECTION) return IMAGERY_QUALITIES[quality.imagery] ? [IMAGERY_QUALITIES[quality.imagery]!] : [];
    return [d];
  });
}

export const PROFILES: Record<string, Profile> = {
  canton: {
    name: 'canton',
    description: 'Whole canton at low resolution: terrain 2 m, imagery 2 m, buildings, road network, boundaries, building addresses, national heights 25 m',
    area: 'canton',
    datasets: [
      HEIGHTS['2m']!,
      IMAGERY_QUALITIES.low!,
      {
        name: 'buildings',
        sources: [
          { collection: BUILDINGS_COLLECTION, asset: { suffix: '.citygml.zip', variant: 'tiled' } },
          { collection: BUILDINGS_2_COLLECTION, asset: { suffix: '.dxf.zip' } },
        ],
      },
      { name: 'roads', sources: [{ collection: 'ch.swisstopo.swisstlm3d', asset: { suffix: '.gpkg.zip' } }] },
      { name: 'boundaries', sources: [{ collection: 'ch.swisstopo.swissboundaries3d', asset: { suffix: '.gpkg.zip' } }] },
      // the official directory of building addresses, one national CSV (updated daily; Liechtenstein is a separate item)
      { name: 'addresses', dated: true, sources: [{ collection: ADDRESSES_COLLECTION, asset: { suffix: '_ch_2056.csv.zip' } }] },
      // the coarse heights of the whole country, for the national base around the canton
      NATIONAL_HEIGHTS,
    ],
  },
  site: {
    name: 'site',
    description: 'Site area (site.json, or --area) at full resolution: terrain 0.5 m, imagery 0.1 m',
    area: 'site',
    datasets: [HEIGHTS['0.5m']!, IMAGERY_QUALITIES.high!],
  },
};
