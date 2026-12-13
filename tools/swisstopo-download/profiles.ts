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

/** Default canton for the canton profile; override with --canton. */
export const DEFAULT_CANTON = 'TI';

export const PROFILES: Record<string, Profile> = {
  canton: {
    name: 'canton',
    description: 'Whole canton at low resolution: terrain 2 m, imagery 2 m, buildings, road network, boundaries',
    area: 'canton',
    datasets: [
      { name: 'terrain-2m', sources: [{ collection: 'ch.swisstopo.swissalti3d', asset: { suffix: '.tif', gsd: 2 } }] },
      { name: 'imagery-2m', sources: [{ collection: 'ch.swisstopo.swissimage-dop10', asset: { suffix: '.tif', gsd: 2 } }] },
      {
        name: 'buildings',
        sources: [
          { collection: 'ch.swisstopo.swissbuildings3d_3_0', asset: { suffix: '.citygml.zip', variant: 'tiled' } },
          { collection: 'ch.swisstopo.swissbuildings3d_2', asset: { suffix: '.dxf.zip' } },
        ],
      },
      { name: 'roads', sources: [{ collection: 'ch.swisstopo.swisstlm3d', asset: { suffix: '.gpkg.zip' } }] },
      { name: 'boundaries', sources: [{ collection: 'ch.swisstopo.swissboundaries3d', asset: { suffix: '.gpkg.zip' } }] },
    ],
  },
  site: {
    name: 'site',
    description: 'Site area from site.json at full resolution: terrain 0.5 m, imagery 0.1 m',
    area: 'site',
    datasets: [
      { name: 'terrain-0.5m', sources: [{ collection: 'ch.swisstopo.swissalti3d', asset: { suffix: '.tif', gsd: 0.5 } }] },
      { name: 'imagery-0.1m', sources: [{ collection: 'ch.swisstopo.swissimage-dop10', asset: { suffix: '.tif', gsd: 0.1 } }] },
    ],
  },
};
