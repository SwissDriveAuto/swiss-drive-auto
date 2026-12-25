import { ADDRESSES_COLLECTION, BOUNDARIES_COLLECTION, BUILDINGS_COLLECTION, DHM25_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION } from '../swisstopo-download/profiles.ts';
import type { OsmRecord, SurveyRecord } from '../map/world/types.ts';

/**
 * The terms of use of the map's source data: the credit each source asks for,
 * its terms pages and, for a share-alike source, the licence of the layers
 * that hold it. The import writes the credits (tools/osm-import), the
 * publisher checks them and names the terms (tools/blocks/publish.ts), and the
 * game's credits page has a section for each source (viewer/src/credits.ts), so
 * nothing here may need Node.
 *
 * The pages were read on 2026-12-23 and 24, for GE and TI also the general conditions they link, and again on 2026-12-25 (but not that of ZH). Not legal advice (LICENSE-DATA.md).
 */

/** A source of map data; `survey` is the cadastral survey of a canton (`SourceTerms.canton`). */
export type SourceId = 'swisstopo' | 'openstreetmap' | 'survey' | 'copernicus-dem' | 'sentinel-2' | 'worldcover';

export interface SourceTerms {
  id: SourceId;
  /** The code of the canton, for the cadastral survey. */
  canton?: string;
  name: string;
  /** What a map with this source must say, for a person to read. */
  credit: string;
  /** The credit for data of these years or days: one for each day of a survey. */
  creditsFor: (dates: readonly string[]) => readonly string[];
  /** Whether an attribution says it, for data of these years (`dates` of the dataset). */
  credited: (attribution: string, years: readonly string[]) => boolean;
  /**
   * The shortest credit for a picture made with the data, which has no link to the credits page. Empty: its terms ask
   * for none there. Undefined: the notice as it is.
   */
  picture?: string;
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
  id: 'swisstopo',
  name: 'swisstopo',
  credit: '© swisstopo',
  creditsFor: () => ['© swisstopo'],
  picture: '© swisstopo',
  // (the terms name both forms)
  credited: (a) => a.includes('© swisstopo') || a.includes('Federal Office of Topography swisstopo'),
  terms: ['https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices'],
};
const OPENSTREETMAP: SourceTerms = {
  id: 'openstreetmap',
  name: 'OpenStreetMap',
  credit: OSM_CREDIT,
  creditsFor: () => [OSM_CREDIT],
  // where no link is possible, the address is written out (https://osmfoundation.org/wiki/Licence/Attribution_Guidelines, "Static images" and "Books, magazines, and printed maps"); it leads to the licence
  picture: '© OpenStreetMap (openstreetmap.org/copyright)',
  credited: (a) => a.includes(OSM_CREDIT),
  terms: ['https://www.openstreetmap.org/copyright'],
  shareAlike: { licence: 'ODbL-1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
};
const COPERNICUS_DEM: SourceTerms = {
  id: 'copernicus-dem',
  name: 'Copernicus DEM GLO-30',
  credit: COPERNICUS_DEM_CREDIT,
  creditsFor: () => [COPERNICUS_DEM_CREDIT],
  // article 6 is about passing on the heights, changed or not: nobody gets them from a picture of a landscape
  picture: '',
  credited: (a) => a.includes(COPERNICUS_DEM_CREDIT),
  terms: ['https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf'],
};
const SENTINEL_2: SourceTerms = {
  id: 'sentinel-2',
  name: 'Sentinel-2',
  credit: sentinelCredit(['<year>']),
  creditsFor: (years) => [sentinelCredit(years)],
  // every year of the images; more are fine, as one import covers several blocks (WorldCover's credit has its year in brackets)
  credited: (a, years) => {
    const named = [...a.matchAll(/Contains modified Copernicus Sentinel data (\d{4}(?:, \d{4})*)/g)].flatMap((m) => m[1]!.split(', '));
    return named.length > 0 && years.every((y) => named.includes(y));
  },
  terms: ['https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice'],
};
const WORLDCOVER: SourceTerms = {
  id: 'worldcover',
  name: 'ESA WorldCover',
  credit: WORLDCOVER_CREDIT,
  creditsFor: () => [WORLDCOVER_CREDIT],
  // CC BY 4.0, 3(a)(2): in any reasonable manner for the medium
  picture: '© ESA WorldCover project 2021 (CC BY 4.0)',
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

/** The cadastral survey of the cantons (tools/survey): the canton's code follows, as `ch.geodienste.av.TI`. */
export const SURVEY_COLLECTION = 'ch.geodienste.av';

const survey = (canton: string, terms: readonly string[], credit: (date: string) => string, picture?: string): SourceTerms => ({
  id: 'survey',
  canton,
  name: `cadastral survey ${canton}`,
  credit: credit('<date of the extract>'),
  creditsFor: (dates) => dates.map(credit),
  credited: (a, dates) => dates.length > 0 && dates.every((d) => a.includes(credit(d))),
  ...(picture === undefined ? {} : { picture }),
  terms,
});

/** How the credit of a canton is written, with the full date of the extract. */
const SURVEY_CREDITS: Readonly<Record<string, (date: string) => string>> = {
  // general conditions, 5.3.1: this form at least, with the date; 5.3.2: say that the data was changed
  GE: (date) => `Source : Portail des données SITG (État de Genève), extrait en date du ${date}, données modifiées`,
  // the page and the general conditions, 3: at least the text up to "Canton Ticino"
  TI: (date) => `Fonte: Amministrazione cantonale - Canton Ticino (misurazione ufficiale, ${date}, dati modificati)`,
  // terms of use, 2: this text (the canton recommends it, geodienste.ch asks for a credit)
  UR: (date) => `Quelle: Lisag AG (amtliche Vermessung Kanton Uri, ${date}, bearbeitet)`,
  // terms of use: this text
  ZG: (date) => `Quelle: GIS Kanton Zug (amtliche Vermessung, ${date}, bearbeitet)`,
  // a credit is recommended, without a form
  ZH: (date) => `Amtliche Vermessung, Kanton Zürich (${date}, bearbeitet)`,
};

/** The page of the dataset. geodienste.ch says "Freie Nutzung. Quellenangabe ist Pflicht." for some cantons, which asks for a link to it (https://opendata.swiss/de/terms-of-use). */
const SURVEY_DATASET = 'https://www.geodienste.ch/services/av';

/**
 * The cantons whose terms were read and allow a published map with a credit. Others stop the publish: AG, BE, GL, GR, SZ
 * and VS are not clear, LU, NW, OW and SG ask for a permission. The reasons are in tools/blocks/README.md, "Data sources and credits".
 */
const SURVEY_TERMS: Readonly<Record<string, SourceTerms>> = {
  GE: survey('GE', ['https://sitg.ge.ch/ressources/conditions-utilisation-donnees'], SURVEY_CREDITS.GE!),
  TI: survey('TI', ['https://www4.ti.ch/dt/sg/sai/ugeo/temi/geoportale-ticino/geoportale/condizioni-utilizzo/'], SURVEY_CREDITS.TI!, 'Fonte: Amministrazione cantonale - Canton Ticino'),
  UR: survey('UR', ['https://www.lisag.ch/nutzungsbestimmungen-gis-uri', SURVEY_DATASET], SURVEY_CREDITS.UR!, 'Quelle: Lisag AG'),
  ZG: survey('ZG', ['https://zg.ch/de/planen-bauen/geoinformation/geoinformationen-nutzen/nutzungsbedingungen', SURVEY_DATASET], SURVEY_CREDITS.ZG!, 'Quelle: GIS Kanton Zug'),
  ZH: survey('ZH', ['https://geo.zh.ch/terms-of-use'], SURVEY_CREDITS.ZH!),
};

/** The cadastral survey in a package as datasets, one per canton with the days of its extracts: as `sources`, but not in them, so that a new extract does not mark races as made on other data. */
export function surveyDatasets(record: SurveyRecord | undefined): { dataset: string; collection: string; dates: string[] }[] {
  const days = new Map<string, Set<string>>();
  for (const { canton, date } of Object.values(record ?? {}).flat()) days.set(canton, (days.get(canton) ?? new Set()).add(date));
  return [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([canton, dates]) => ({ dataset: `Cadastral survey ${canton}`, collection: `${SURVEY_COLLECTION}.${canton}`, dates: [...dates].sort() }));
}

/** The credit of a canton whose terms were not read yet. */
const plainSurveyCredit = (canton: string, date: string): string => `Amtliche Vermessung, Kanton ${canton} (${date})`;

/** An attribution with the credit of every canton whose survey is in the package, also of one that may not be published. A credit from before the terms of the canton were read gives way to the one they ask for. */
export function withSurveyCredits(attribution: string, record: SurveyRecord | undefined): string {
  let out = attribution;
  for (const { collection, dates } of surveyDatasets(record)) {
    const canton = collection.slice(SURVEY_COLLECTION.length + 1);
    for (const date of dates) {
      const plain = plainSurveyCredit(canton, date);
      const credit = SURVEY_CREDITS[canton]?.(date) ?? plain;
      if (out.includes(credit)) continue;
      out = out.includes(plain) ? out.replace(plain, () => credit) : `${out}; ${credit}`;
    }
  }
  return out;
}

/** OpenStreetMap data added to a package of other sources (tools/osm-additions). */
export const OSM_COLLECTION = 'org.openstreetmap';

/** The OpenStreetMap data added to a package as a dataset, with the days of its extracts: as `sources`, but not in them, for the same reason as the survey. */
export function osmDatasets(record: OsmRecord | undefined): { dataset: string; collection: string; dates: string[] }[] {
  const days = [...new Set(Object.values(record ?? {}).flat())].sort();
  return days.length ? [{ dataset: 'OpenStreetMap', collection: OSM_COLLECTION, dates: days }] : [];
}

/** An attribution with the credit of OpenStreetMap when the package has data added from there. */
export const withOsmCredit = (attribution: string, record: OsmRecord | undefined): string => (osmDatasets(record).length && !attribution.includes(OSM_CREDIT) ? `${attribution}; ${OSM_CREDIT}` : attribution);

/** Every source whose terms are known. */
export const SOURCE_TERMS: readonly SourceTerms[] = [SWISSTOPO, OPENSTREETMAP, COPERNICUS_DEM, SENTINEL_2, WORLDCOVER, ...Object.values(SURVEY_TERMS)];

/** The datasets our builds use and a package can name, except the surveys: the collection, or for open data the name. */
export const KNOWN_DATASETS: readonly { dataset: string; collection: string }[] = [
  ...SWISSTOPO_COLLECTIONS.map((collection) => ({ dataset: collection, collection })),
  { dataset: 'OpenStreetMap', collection: OSM_COLLECTION },
  ...Object.keys(OPEN_DATASETS).map((dataset) => ({ dataset, collection: OPEN_DATA_COLLECTION })),
];

/** The source that a single credit names, also in the shorter forms of earlier builds; undefined for one that is not known here. A canton may be one whose terms were not read. */
export function sourceOfCredit(credit: string): { id: SourceId; canton?: string } | undefined {
  const canton = /^Amtliche Vermessung, Kanton ([A-Z]{2}) \(/.exec(credit)?.[1] ?? Object.keys(SURVEY_CREDITS).find((c) => credit.startsWith(SURVEY_CREDITS[c]!('\n').split('\n')[0]!));
  if (canton) return { id: 'survey', canton };
  // WorldCover's credit names Sentinel too
  if (credit.includes('WorldCover')) return { id: 'worldcover' };
  if (/Copernicus (World)?DEM/.test(credit)) return { id: 'copernicus-dem' };
  if (credit.includes('Copernicus Sentinel data')) return { id: 'sentinel-2' };
  if (credit.includes('OpenStreetMap')) return { id: 'openstreetmap' };
  return credit.includes('swisstopo') ? { id: 'swisstopo' } : undefined;
}

/** The sources a dataset of a package is made of; undefined when its terms are not known. */
export function termsOf(d: { dataset: string; collection: string }): readonly SourceTerms[] | undefined {
  if (SWISSTOPO_COLLECTIONS.includes(d.collection)) return [SWISSTOPO];
  if (d.collection.startsWith(`${SURVEY_COLLECTION}.`)) {
    const canton = d.collection.slice(SURVEY_COLLECTION.length + 1);
    return Object.hasOwn(SURVEY_TERMS, canton) ? [SURVEY_TERMS[canton]!] : undefined;
  }
  if (d.collection === OSM_COLLECTION) return [OPENSTREETMAP];
  return d.collection === OPEN_DATA_COLLECTION && Object.hasOwn(OPEN_DATASETS, d.dataset) ? OPEN_DATASETS[d.dataset] : undefined;
}

/**
 * Whether a package holds open data but does not name the roads and names of OpenStreetMap among its sources. Builds
 * before 2026-12-23 left them out when the package had neither roads nor ground, also when its map was made from them.
 * (With `osm` the credit is that of data added to other layers.)
 */
export function lacksOpenRoads(m: { attribution?: string; osm?: OsmRecord; sources?: readonly { dataset: string; collection: string }[] }): boolean {
  const sources = m.sources ?? [];
  const open = sources.some((s) => s.collection === OPEN_DATA_COLLECTION) || (!m.osm && !!m.attribution?.includes('OpenStreetMap'));
  return open && !sources.some((s) => s.collection === OPEN_DATA_COLLECTION && s.dataset === OPEN_ROADS);
}

/** Credits that earlier imports wrote, shorter than the terms ask for, and what they are now. */
const OLD_CREDITS: readonly (readonly [string, string])[] = [
  ['Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved', COPERNICUS_DEM_CREDIT],
  ['ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0)', WORLDCOVER_CREDIT],
];

/** The attribution of a package with the credits of earlier imports in their full form of today. */
export const currentCredits = (attribution: string): string => OLD_CREDITS.reduce((a, [old, now]) => a.replace(old, now), attribution);
