/**
 * The content of the page "Credits": who made what the game is built from. A section for each source of the map, with
 * our own sentences in the player's language and the notice that the source asks for word for word, then the works by
 * others, the host's own sections and the software. The game shows it as a page of its menu; a host can put the same
 * content on a page of its own, without the game (`./credits`). It has no title: the panel or the page around it does.
 */
import { termsOf } from '../../tools/lib/source-terms.ts';
import { ADDRESSES_COLLECTION, BOUNDARIES_COLLECTION, BUILDINGS_2_COLLECTION, BUILDINGS_COLLECTION, DHM25_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION } from '../../tools/swisstopo-download/profiles.ts';
import { creditedSources, joinCredits, webAddress, webLink, type CreditDataset, type CreditedSource, type MapCredits } from './credits.ts';
import { activeLocale, t, type EngineKey } from './locale.ts';
import { creditsList, type GoToWork, type WorkCredit, type WorkKind } from './works-credits.ts';

/** A section of the host's own. The host brings `content` in the player's language; it is moved into the page. */
export interface CreditsSection {
  title: string;
  content: HTMLElement;
}

export interface CreditsPageOptions {
  /** The sources of the map, or of several: a section for each source, once. The `credits` of a block index are such sources. */
  sources?: MapCredits | readonly MapCredits[];
  /** The works by others (`worksCredits()` has those of the engine). */
  works?: readonly WorkCredit[];
  /** In the game: the button that takes the player to a work that stands in the map. */
  goTo?: GoToWork;
  /** The host's own sections, after the map. */
  sections?: readonly CreditsSection[];
  /** Something of the host above the introduction, for example its logo: a picture at most 120 px high (80 px on a narrow screen), in the middle unless its own style says otherwise (`margin: 0`: at the left edge of the text). */
  top?: Element;
}

/** What the page says about a source, beside its notice. */
interface SourceText {
  /** Its name; the names of the sources are never translated. */
  name?: string;
  /** Its title in the player's language, where it is no name. */
  title?: EngineKey;
  intro: EngineKey;
  /** What the game takes from each dataset, by collection, or by name for open data. A dataset without a sentence is listed by its name. */
  datasets?: Readonly<Record<string, EngineKey>>;
  /** A sentence about the licence. */
  licenceNote?: EngineKey;
  licence?: { name: string; url: string };
  site?: string;
}

/** Every source has its text here: the type asks for it, and a test for the datasets. */
const SOURCE_TEXTS: Readonly<Record<CreditedSource['id'], SourceText>> = {
  swisstopo: {
    name: 'swisstopo',
    intro: 'credits.swisstopo.intro',
    datasets: {
      [TERRAIN_COLLECTION]: 'credits.swisstopo.terrain',
      [DHM25_COLLECTION]: 'credits.swisstopo.dhm25',
      [IMAGERY_COLLECTION]: 'credits.swisstopo.imagery',
      [BUILDINGS_COLLECTION]: 'credits.swisstopo.buildings',
      [BUILDINGS_2_COLLECTION]: 'credits.swisstopo.buildings',
      [ROADS_COLLECTION]: 'credits.swisstopo.roads',
      [ADDRESSES_COLLECTION]: 'credits.swisstopo.addresses',
      [BOUNDARIES_COLLECTION]: 'credits.swisstopo.boundaries',
    },
    site: 'https://www.swisstopo.admin.ch/en',
  },
  openstreetmap: {
    name: 'OpenStreetMap',
    intro: 'credits.osm.intro',
    datasets: {
      'org.openstreetmap': 'credits.osm.additions',
      'OpenStreetMap and ESA WorldCover': 'credits.osm.roads',
      'OpenStreetMap buildings': 'credits.osm.buildings',
      'OpenStreetMap addresses': 'credits.osm.addresses',
      'Copernicus DEM GLO-30': 'credits.osm.heights',
    },
    licenceNote: 'credits.osm.licence',
    licence: { name: 'ODbL 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
    site: 'https://www.openstreetmap.org/',
  },
  survey: { title: 'credits.survey.title', intro: 'credits.survey.intro', site: 'https://www.geodienste.ch/services/av' },
  'copernicus-dem': {
    name: 'Copernicus DEM GLO-30',
    intro: 'credits.dem.intro',
    site: 'https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM',
  },
  'sentinel-2': { name: 'Copernicus Sentinel-2', intro: 'credits.sentinel.intro', site: 'https://dataspace.copernicus.eu/data-collections/copernicus-sentinel-missions/sentinel-2' },
  worldcover: { name: 'ESA WorldCover', intro: 'credits.worldcover.intro', licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' }, site: 'https://esa-worldcover.org/en' },
  other: { title: 'credits.other.title', intro: 'credits.other.intro' },
};

/** The sentence about what the game takes from a dataset for a source; undefined where the source's own text says it. */
export const datasetText = (id: CreditedSource['id'], d: { dataset: string; collection: string }): EngineKey | undefined => SOURCE_TEXTS[id].datasets?.[d.collection] ?? SOURCE_TEXTS[id].datasets?.[d.dataset];

/** The cantons in their own languages, as they write themselves. */
const CANTONS: Readonly<Record<string, string>> = {
  AG: 'Aargau', AI: 'Appenzell Innerrhoden', AR: 'Appenzell Ausserrhoden', BE: 'Bern / Berne', BL: 'Basel-Landschaft', BS: 'Basel-Stadt', FR: 'Fribourg / Freiburg', GE: 'Genève', GL: 'Glarus',
  GR: 'Graubünden / Grischun / Grigioni', JU: 'Jura', LU: 'Luzern', NE: 'Neuchâtel', NW: 'Nidwalden', OW: 'Obwalden', SG: 'St. Gallen', SH: 'Schaffhausen', SO: 'Solothurn', SZ: 'Schwyz', TG: 'Thurgau',
  TI: 'Ticino', UR: 'Uri', VD: 'Vaud', VS: 'Valais / Wallis', ZG: 'Zug', ZH: 'Zürich',
};
/** The language of a canton's notice, for screen readers; the other notices are in English. */
const noticeLanguage = (s: CreditedSource, notice: string): string => (s.id !== 'survey' ? 'en' : notice.startsWith('Fonte') ? 'it' : notice.startsWith('Source') ? 'fr' : 'de');

const WORK_TITLES: readonly (readonly [WorkKind | undefined, EngineKey])[] = [
  ['landmark', 'credits.works.landmarks'],
  ['model', 'credits.works.models'],
  ['sound', 'credits.works.sounds'],
  ['object', 'credits.works.objects'],
  [undefined, 'credits.works.more'],
  ['software', 'credits.works.software'],
];

function el(tag: string, className = '', ...content: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...content);
  return e;
}

/** Years as they are, days in the player's language. */
function dateText(dates: readonly string[]): string {
  const days = new Intl.DateTimeFormat(activeLocale() === 'en' ? 'en-GB' : activeLocale(), { dateStyle: 'long', timeZone: 'UTC' });
  return [...new Set(dates)].map((d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? days.format(new Date(d)) : d)).join(', ');
}
/** Whether the dataset is first of all of this source: one made of several sources has the date of the first one. */
const mainly = (s: CreditedSource, d: CreditDataset): boolean => (termsOf(d)?.[0]?.id ?? s.id) === s.id;
/** Collections that come out as editions: the year names one, and that of January is there in December before. */
const EDITIONS: readonly string[] = [BOUNDARIES_COLLECTION, ROADS_COLLECTION];
/** The dates of the source's data. */
const datesOf = (s: CreditedSource, list: readonly CreditDataset[] = s.datasets): HTMLElement[] => {
  const dates = dateText(list.filter((d) => mainly(s, d)).flatMap((d) => d.dates));
  return dates ? [el('span', 'credits-date', t(list.every((d) => EDITIONS.includes(d.collection)) ? 'credits.edition' : 'credits.date', { dates }))] : [];
};

const siteOf = (url: string): string => new URL(url).hostname.replace(/^www\d*\./, '');
/** Each link says where it goes. */
function linksOf(text: SourceText, terms: readonly string[]): HTMLElement[] {
  const links: [EngineKey, string][] = [
    ...(text.site ? [['credits.link.source', text.site] as [EngineKey, string]] : []),
    ...terms.filter((url) => webAddress(url) && url !== text.licence?.url && url !== text.site).map((url): [EngineKey, string] => ['credits.link.terms', url]),
    ...(text.licence ? [['credits.link.licence', text.licence.url] as [EngineKey, string]] : []),
  ];
  return links.length ? [el('ul', 'credits-links', ...links.map(([key, url]) => el('li', '', webLink(t(key, { site: siteOf(url) }), url))))] : [];
}

/** The notices, word for word in their own language. */
const noticesOf = (s: CreditedSource): HTMLElement[] =>
  s.notices.length
    ? [el('figure', 'credits-notice', el('figcaption', '', t('credits.notice')), ...s.notices.map((n) => Object.assign(el('blockquote', '', n), { lang: noticeLanguage(s, n) })))]
    : [];

/** The heading of a source or a group of works, with the licence as a small label. */
const heading = (title: string, licence?: string): HTMLElement => el('h4', '', title, ...(licence ? [' ', el('span', 'credits-licence', licence)] : []));

function sourceSection(s: CreditedSource): HTMLElement {
  const text = SOURCE_TEXTS[s.id];
  // several datasets: a sentence for each, with its years. One that the text of the source speaks of already: only the years
  const rows = text.datasets || s.id === 'other' ? [...s.datasets].sort((a, b) => Number(mainly(s, b)) - Number(mainly(s, a))) : [];
  const row = (d: CreditDataset) => {
    const key = datasetText(s.id, d);
    return el('li', '', key ? t(key, { dataset: d.dataset }) : d.dataset, ' ', ...datesOf(s, [d]));
  };
  return el(
    'section',
    'credits-source',
    heading(text.title ? t(text.title) : text.name!, text.licence?.name),
    el('p', '', t(text.intro), ...(rows.length ? [] : [' ', ...datesOf(s)])),
    ...(rows.length ? [el('ul', 'credits-data', ...rows.map(row))] : []),
    // nothing is known about another source, also not what was changed
    ...(s.id === 'other' ? [] : [el('p', '', ...(text.licenceNote ? [t(text.licenceNote), ' '] : []), t('credits.changed'))]),
    ...noticesOf(s),
    ...linksOf(text, s.terms),
  );
}

/** The survey is one source for the player, with the notice and the terms of each canton that is in the map. */
function surveySection(cantons: readonly CreditedSource[]): HTMLElement {
  const text = SOURCE_TEXTS.survey;
  return el(
    'section',
    'credits-source',
    heading(t(text.title!)),
    el('p', '', t(text.intro), ' ', t('credits.changed')),
    ...cantons.map((s) => el('div', 'credits-canton', el('h5', '', CANTONS[s.canton ?? ''] ?? s.canton ?? '', ' ', ...datesOf(s)), ...noticesOf(s), ...linksOf(text, s.terms))),
  );
}

/** The content of the credits page. Its look is in credits.css (part of the engine's style.css). */
export function creditsPage({ sources = [], works = [], goTo, sections = [], top }: CreditsPageOptions): HTMLElement {
  const all = creditedSources(joinCredits(Array.isArray(sources) ? sources : [sources as MapCredits]));
  const cantons = all.filter((s) => s.id === 'survey');
  const map = all.flatMap((s) => (s.id !== 'survey' ? [sourceSection(s)] : s === cantons[0] ? [surveySection(cantons)] : []));
  const groups = WORK_TITLES.flatMap(([kind, title]) => {
    const list = works.filter((w) => w.kind === kind);
    return list.length ? [el('section', 'credits-works', heading(t(title)), creditsList(list, goTo))] : [];
  });
  return el(
    'div',
    'credits-page',
    ...(top ? [el('div', 'credits-top', top)] : []),
    el('p', 'credits-thanks', t('credits.intro')),
    ...(map.length ? [el('p', 'credits-thanks-more', t('credits.intro.map'))] : []),
    ...(map.length ? [el('section', '', el('h3', '', t('credits.map.title')), el('p', '', t('credits.map.independent')), ...map)] : []),
    ...sections.map((s) => el('section', 'credits-host', el('h3', '', s.title), s.content)),
    ...(groups.length ? [el('section', '', el('h3', '', t('credits.works.title')), el('p', '', t('credits.works.intro')), ...groups)] : []),
  );
}
