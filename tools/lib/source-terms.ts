import { BOUNDARIES_COLLECTION, BUILDINGS_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION } from '../map/sources.ts';
import { ADDRESSES_COLLECTION, DHM25_COLLECTION } from '../swisstopo-download/profiles.ts';

/**
 * The terms of use of the map's source data: the credit each source asks for,
 * its terms pages and, for a share-alike source, the licence of the layers
 * that hold it. The import writes the credits (tools/osm-import), the
 * publisher checks them and names the terms (tools/blocks/publish.ts).
 *
 * The pages were read on 2026-12-23. Not legal advice (LICENSE-DATA.md).
 */

export interface SourceTerms {
  name: string;
  /** What a map with this source must say, for a person to read. */
  credit: string;
  /** Whether an attribution says it, for data of these years (`dates` of the dataset). */
  credited: (attribution: string, years: readonly string[]) => boolean;
  /** Pages with the terms of use, for people. */
  terms: readonly string[];
  /** Set when a layer that holds this source falls under its licence as a whole. */
  shareAlike?: { licence: string; url: string };
}

/** https://www.openstreetmap.org/copyright: credit OpenStreetMap and say that the data is under the ODbL. */
export const OSM_CREDIT = '© OpenStreetMap contributors (ODbL)';

/** The licence's notice for adapted data (article 6b), word for word, with the sentence on liability it asks for (6c). */
export const COPERNICUS_DEM_CREDIT =
  'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. ' +
  'The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30';

/** The product's own attribution text for the 2021 map, with its licence. */
export const WORLDCOVER_CREDIT = '© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC BY 4.0)';

/** The legal notice's text for adapted Sentinel data, with the years of the scenes used. */
export const sentinelCredit = (years: readonly string[]): string => `Contains modified Copernicus Sentinel data ${years.join(', ')}`;

const SWISSTOPO: SourceTerms = {
  name: 'swisstopo',
  credit: '© swisstopo',
  // (the terms name both forms)
  credited: (a) => a.includes('© swisstopo') || a.includes('Federal Office of Topography swisstopo'),
  terms: ['https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices'],
};
const OPENSTREETMAP: SourceTerms = {
  name: 'OpenStreetMap',
  credit: OSM_CREDIT,
  credited: (a) => a.includes(OSM_CREDIT),
  terms: ['https://www.openstreetmap.org/copyright'],
  shareAlike: { licence: 'ODbL-1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
};
const COPERNICUS_DEM: SourceTerms = {
  name: 'Copernicus DEM GLO-30',
  credit: COPERNICUS_DEM_CREDIT,
  credited: (a) => a.includes(COPERNICUS_DEM_CREDIT),
  terms: ['https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf'],
};
const SENTINEL_2: SourceTerms = {
  name: 'Sentinel-2',
  credit: sentinelCredit(['<year>']),
  // every year of the images; more are fine, as one import covers several blocks (WorldCover's credit has its year in brackets)
  credited: (a, years) => {
    const named = [...a.matchAll(/Contains modified Copernicus Sentinel data (\d{4}(?:, \d{4})*)/g)].flatMap((m) => m[1]!.split(', '));
    return named.length > 0 && years.every((y) => named.includes(y));
  },
  terms: ['https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice'],
};
const WORLDCOVER: SourceTerms = {
  name: 'ESA WorldCover',
  credit: WORLDCOVER_CREDIT,
  credited: (a) => a.includes(WORLDCOVER_CREDIT),
  terms: ['https://esa-worldcover.org/en/data-access', 'https://creativecommons.org/licenses/by/4.0/'],
};

/** The swisstopo collections our builds use, all under its terms for free geodata. Not every `ch.swisstopo.` collection is (swissALTIRegio and swissEO are not). */
const SWISSTOPO_COLLECTIONS: readonly string[] = [TERRAIN_COLLECTION, IMAGERY_COLLECTION, BUILDINGS_COLLECTION, ROADS_COLLECTION, BOUNDARIES_COLLECTION, ADDRESSES_COLLECTION, DHM25_COLLECTION];

/** The collection of all open data that is not swisstopo's, in a package's `sources`. */
export const OPEN_DATA_COLLECTION = 'open-data';

/** The dataset of the roads, land cover and names beyond the border: what the map, the places, the roads and the ground are made from. */
const OPEN_ROADS = 'OpenStreetMap and ESA WorldCover';

/**
 * The datasets of `OPEN_DATA_COLLECTION` by name, with what each is made of.
 * The names are in every package built and in the stamps of races made on them
 * (`stampDiffers` compares by name): add names, never change one.
 */
const OPEN_DATASETS: Readonly<Record<string, readonly SourceTerms[]>> = {
  // the import clears the heights of the roofs with the buildings of OpenStreetMap
  'Copernicus DEM GLO-30': [COPERNICUS_DEM, OPENSTREETMAP],
  'Sentinel-2': [SENTINEL_2],
  'OpenStreetMap buildings': [OPENSTREETMAP],
  [OPEN_ROADS]: [OPENSTREETMAP, WORLDCOVER],
  'OpenStreetMap addresses': [OPENSTREETMAP],
};

/** The sources a dataset of a package is made of; undefined when its terms are not known. */
export function termsOf(d: { dataset: string; collection: string }): readonly SourceTerms[] | undefined {
  if (SWISSTOPO_COLLECTIONS.includes(d.collection)) return [SWISSTOPO];
  return d.collection === OPEN_DATA_COLLECTION && Object.hasOwn(OPEN_DATASETS, d.dataset) ? OPEN_DATASETS[d.dataset] : undefined;
}

/**
 * Whether a package holds open data but does not name the roads and names of OpenStreetMap among its sources. Builds
 * before 2026-12-23 left them out when the package had neither roads nor ground, also when its map was made from them.
 */
export function lacksOpenRoads(m: { attribution?: string; sources?: readonly { dataset: string; collection: string }[] }): boolean {
  const sources = m.sources ?? [];
  const open = sources.some((s) => s.collection === OPEN_DATA_COLLECTION) || !!m.attribution?.includes('OpenStreetMap');
  return open && !sources.some((s) => s.collection === OPEN_DATA_COLLECTION && s.dataset === OPEN_ROADS);
}

/** Credits that earlier imports wrote, shorter than the terms ask for, and what they are now. */
const OLD_CREDITS: readonly (readonly [string, string])[] = [
  ['Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved', COPERNICUS_DEM_CREDIT],
  ['ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0)', WORLDCOVER_CREDIT],
];

/** The attribution of a package with the credits of earlier imports in their full form of today. */
export const currentCredits = (attribution: string): string => OLD_CREDITS.reduce((a, [old, now]) => a.replace(old, now), attribution);
