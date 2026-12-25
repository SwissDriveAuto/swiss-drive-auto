/**
 * The credits of the map data: which sources a map has, with the notices their terms ask for, and the short line that
 * names swisstopo and OpenStreetMap on the map (M), over the 3D view of a world without a map, and on a host's own
 * screens. The line leads to the credits page (credits-page.ts), which has every notice word for word. Nothing here
 * loads the game: a host's page can use it alone (`./credits`, credits-entry.ts).
 */
import { creditsIn, mergeCredits } from '../../tools/lib/credits.ts';
import { osmDatasets, SOURCE_TERMS, sourceOfCredit, SURVEY_COLLECTION, surveyDatasets, termsOf, type SourceId, type SourceTerms } from '../../tools/lib/source-terms.ts';
import { ADDRESSES_COLLECTION, IMAGERY_COLLECTION } from '../../tools/swisstopo-download/profiles.ts';
import type { SourceDataset } from '../../tools/map/types.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import type { GameFeatures } from './game.ts';
import { t } from './locale.ts';
import type { SourceCredits } from './world-package.ts';

/** A dataset of a map, with its years, or the days of its extracts. */
export interface CreditDataset {
  dataset: string;
  collection: string;
  dates: readonly string[];
}

/** What a map is made of. The `credits` of a published block's index have this form (tools/blocks/publish-format.ts). */
export interface MapCredits {
  /** The notices of the sources, joined with "; ". */
  attribution?: string;
  datasets?: readonly CreditDataset[];
  /** Pages with the terms of use; those of the known sources are added. */
  terms?: readonly string[];
}

/** One source of a map, for its section on the credits page. `other`: what no known source covers. */
export interface CreditedSource {
  id: SourceId | 'other';
  /** The code of the canton, for the cadastral survey. */
  canton?: string;
  /** Word for word: what the map says, and what the source's terms ask for where the map says less. */
  notices: string[];
  datasets: CreditDataset[];
  terms: string[];
}

type LayerSwitches = Partial<Pick<GameFeatures, 'imagery' | 'addresses'>>;

/**
 * Whether the game loads the layer a dataset is for. Only a dataset known to be of one optional layer can be left out;
 * every other, also an unknown one, is named. (A version 1 package has its imagery inside the terrain tiles.) SWISSIMAGE
 * always stays: the colours of the roofs come from it too.
 */
function isLoaded(s: SourceDataset, m: WorldManifest, features: LayerSwitches): boolean {
  const open = s.collection === 'open-data';
  if (open && s.dataset === 'Sentinel-2') return showsImagery(m, features);
  if (s.collection === ADDRESSES_COLLECTION || (open && s.dataset === 'OpenStreetMap addresses')) return !!m.address && features.addresses !== false;
  return s.collection !== IMAGERY_COLLECTION || showsImagery(m, features) || !!m.buildings;
}

const showsImagery = (m: WorldManifest, features: LayerSwitches): boolean => m.version === 1 || (!!m.imagery && features.imagery !== false);

/**
 * The credits of a world as it is now (joined blocks included), with those of its source. The datasets are those of the
 * layers the game loads (`features`); the notices are all there, whatever is loaded.
 */
export function mapCredits(m: WorldManifest, source?: SourceCredits, features: LayerSwitches = {}): MapCredits {
  return joinCredits([
    { attribution: m.attribution, datasets: [...m.sources.filter((s) => isLoaded(s, m, features)), ...surveyDatasets(m.survey), ...osmDatasets(m.osm)] },
    { attribution: source?.attribution, terms: source?.terms },
  ]);
}

/** The credits of several maps as one: every notice, dataset and page once. */
export const joinCredits = (list: readonly { [K in keyof MapCredits]: MapCredits[K] | undefined }[]): Required<MapCredits> =>
  mergeCredits([...list, {}].map((c) => ({ attribution: c.attribution ?? '', datasets: (c.datasets ?? []).map((d) => ({ dataset: d.dataset, collection: d.collection, dates: [...d.dates] })), terms: [...(c.terms ?? [])] })));

const ORDER: readonly CreditedSource['id'][] = ['swisstopo', 'openstreetmap', 'survey', 'copernicus-dem', 'sentinel-2', 'worldcover', 'other'];

/**
 * The sources of a map, each once (the survey once for each canton), with every notice, dataset and terms page of the
 * map: what no known source covers is in `other`.
 */
export function creditedSources(credits: MapCredits): CreditedSource[] {
  const found = new Map<string, CreditedSource & { asks?: SourceTerms }>();
  const source = (id: CreditedSource['id'], canton?: string) => {
    const key = `${id} ${canton ?? ''}`;
    let s = found.get(key);
    if (!s) {
      const asks = SOURCE_TERMS.find((x) => x.id === id && x.canton === canton);
      s = { id, ...(canton ? { canton } : {}), notices: [], datasets: [], terms: [...(asks?.terms ?? [])], ...(asks ? { asks } : {}) };
      found.set(key, s);
    }
    return s;
  };
  for (const notice of creditsIn(credits.attribution ?? '')) {
    const of = sourceOfCredit(notice);
    source(of?.id ?? 'other', of?.canton).notices.push(notice);
  }
  for (const d of credits.datasets ?? []) {
    // a canton whose terms were not read has its section too
    const canton = d.collection.startsWith(`${SURVEY_COLLECTION}.`) ? d.collection.slice(SURVEY_COLLECTION.length + 1) : undefined;
    if (canton) source('survey', canton).datasets.push(d);
    else for (const s of termsOf(d) ?? [{ id: 'other' as const }]) source(s.id).datasets.push(d);
  }
  for (const s of found.values())
    for (const d of s.datasets)
      if (s.asks && !s.asks.credited(s.notices.join('; '), d.dates)) s.notices.push(...s.asks.creditsFor(d.dates).filter((c) => !s.notices.includes(c)));
  const known = new Set([...found.values()].flatMap((s) => s.terms));
  const more = (credits.terms ?? []).filter((url) => !known.has(url) && webAddress(url));
  if (more.length) source('other').terms.push(...new Set(more));
  return [...found.values()]
    .map(({ asks: _asks, ...s }) => s)
    .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id) || (a.canton ?? '').localeCompare(b.canton ?? ''));
}

/** Whether a text is an http(s) address, the only ones that become links. */
export const webAddress = (url: string | undefined): url is string => !!url && /^https?:\/\//i.test(url) && URL.canParse(url);

/** A link that opens in a new tab; its text alone when the address is none for the web. */
export function webLink(text: string, url: string | undefined): HTMLElement | string {
  return webAddress(url) ? Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: text }) : text;
}

export interface CreditLineOptions {
  /** The sources of the map that is open: the line names only those of swisstopo and OpenStreetMap that it has. Undefined, before a map is open: both. */
  sources?: MapCredits;
  /** What "Credits" at the end of the line does: a function, or the address of a page. Undefined: no "Credits". */
  credits?: string | (() => void);
}

/** The sources that the short line names, and their pages: those of swisstopo and OpenStreetMap that the map has; before a map is open both. (The names are never translated.) */
function namedSources(sources: MapCredits | undefined): [name: string, url: string][] {
  const has = sources && new Set(creditedSources(sources).map((s) => s.id));
  return [
    ...(!has || has.has('swisstopo') ? [['© swisstopo', 'https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices'] as [string, string]] : []),
    ...(!has || has.has('openstreetmap') ? [['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'] as [string, string]] : []),
  ];
}

/**
 * The credits in a picture, one for each source: in the shortest form that its terms allow (`SourceTerms.picture`), or
 * its notices word for word. More than the short line has, because a picture has no link to the page with the others.
 */
export const pictureCredits = (sources: MapCredits): string[] =>
  creditedSources(sources).flatMap((s) => {
    // the notices are those of the whole map; the datasets only of what the game loads (`mapCredits`)
    if (s.id === 'sentinel-2' && !s.datasets.length) return [];
    const short = SOURCE_TERMS.find((x) => x.id === s.id && x.canton === s.canton)?.picture;
    return short === undefined ? s.notices : short ? [short] : [];
  });

/** The short line of credits: "© swisstopo · © OpenStreetMap contributors · Credits". The names lead to their terms. */
export function creditLine({ sources, credits }: CreditLineOptions = {}): HTMLElement {
  const parts: (HTMLElement | string)[] = namedSources(sources).map(([name, url]) => webLink(name, url));
  if (typeof credits === 'string') parts.push(Object.assign(document.createElement('a'), { href: credits, title: t('credits.open'), textContent: t('credits.title') }));
  else if (credits) {
    const button = Object.assign(document.createElement('button'), { type: 'button', title: t('credits.open'), textContent: t('credits.title') });
    button.addEventListener('click', credits);
    parts.push(button);
  }
  const line = document.createElement('div');
  line.className = 'credit-line';
  line.append(...parts.flatMap((p, i) => (i ? [' · ', p] : [p])));
  return line;
}
