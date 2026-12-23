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
  /** What a map with this source must say; `credit` for a person to read, `credited` the test of an attribution. */
  credit: string;
  credited: RegExp;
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
  credited: /© swisstopo/,
  terms: ['https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices'],
};
const OPENSTREETMAP: SourceTerms = {
  name: 'OpenStreetMap',
  credit: OSM_CREDIT,
  credited: /© OpenStreetMap contributors \(ODbL\)/,
  terms: ['https://www.openstreetmap.org/copyright'],
  shareAlike: { licence: 'ODbL-1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
};
const COPERNICUS_DEM: SourceTerms = {
  name: 'Copernicus DEM GLO-30',
  credit: COPERNICUS_DEM_CREDIT,
  credited: new RegExp(COPERNICUS_DEM_CREDIT.replaceAll('.', '\\.')),
  terms: ['https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf'],
};
const SENTINEL_2: SourceTerms = {
  name: 'Sentinel-2',
  credit: sentinelCredit(['<year>']),
  // (WorldCover's credit has its year in brackets)
  credited: /Contains modified Copernicus Sentinel data \d{4}/,
  terms: ['https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice'],
};
const WORLDCOVER: SourceTerms = {
  name: 'ESA WorldCover',
  credit: WORLDCOVER_CREDIT,
  credited: /© ESA WorldCover project 2021 \/ Contains modified Copernicus Sentinel data \(2021\) processed by ESA WorldCover consortium \(CC BY 4\.0\)/,
  terms: ['https://esa-worldcover.org/en/data-access', 'https://creativecommons.org/licenses/by/4.0/'],
};

/** The collection of all open data that is not swisstopo's, in a package's `sources`. */
export const OPEN_DATA_COLLECTION = 'open-data';

/**
 * The datasets of `OPEN_DATA_COLLECTION` by name, with what each is made of.
 * The names are in every package built and in the stamps of races made on them
 * (`stampDiffers` compares by name): add names, never change one.
 */
const OPEN_DATASETS: Readonly<Record<string, readonly SourceTerms[]>> = {
  'Copernicus DEM GLO-30': [COPERNICUS_DEM],
  'Sentinel-2': [SENTINEL_2],
  'OpenStreetMap buildings': [OPENSTREETMAP],
  'OpenStreetMap and ESA WorldCover': [OPENSTREETMAP, WORLDCOVER],
  'OpenStreetMap addresses': [OPENSTREETMAP],
};

/** The sources a dataset of a package is made of; undefined when its terms are not known. */
export function termsOf(d: { dataset: string; collection: string }): readonly SourceTerms[] | undefined {
  if (d.collection.startsWith('ch.swisstopo.')) return [SWISSTOPO];
  return d.collection === OPEN_DATA_COLLECTION && Object.hasOwn(OPEN_DATASETS, d.dataset) ? OPEN_DATASETS[d.dataset] : undefined;
}

/** Credits that earlier imports wrote, shorter than the terms ask for, and what they are now. */
const OLD_CREDITS: readonly (readonly [string, string])[] = [
  ['Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved', COPERNICUS_DEM_CREDIT],
  ['ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0)', WORLDCOVER_CREDIT],
];

/** The attribution of a package with the credits of earlier imports in their full form of today. */
export const currentCredits = (attribution: string): string => OLD_CREDITS.reduce((a, [old, now]) => a.replace(old, now), attribution);
