import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { creditsIn } from '../../tools/lib/credits.ts';
import { COPERNICUS_DEM_CREDIT, KNOWN_DATASETS, OPEN_DATA_COLLECTION, OSM_CREDIT, sentinelCredit, SOURCE_TERMS, SURVEY_COLLECTION, termsOf, WORLDCOVER_CREDIT, withSurveyCredits } from '../../tools/lib/source-terms.ts';
import { ADDRESSES_COLLECTION, BUILDINGS_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION } from '../../tools/swisstopo-download/profiles.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { creditedSources, creditLine, mapCredits, type MapCredits } from './credits.ts';
import { creditsPage, datasetText, type CreditsPageOptions } from './credits-page.ts';
import { LOCALES } from './i18n.ts';
import { useLocale } from './locale.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();
Object.assign(document, { documentElement: {} });
const page = (options: CreditsPageOptions) => creditsPage(options) as unknown as FakeNode;
const of = (node: FakeNode, className: string) => node.all().filter((n) => n.className.split(' ').includes(className));
const texts = (nodes: FakeNode[]) => nodes.map((n) => n.textContent);
const notices = (node: FakeNode) => texts(node.all().filter((n) => n.tag === 'blockquote'));
const headings = (node: FakeNode, tag: string) => node.all().filter((n) => n.tag === tag).map((n) => n.children[0]!.textContent);
const links = (node: FakeNode) => node.all().filter((n) => n.tag === 'a').map((n) => (n as unknown as HTMLAnchorElement).href);

const swiss: [string, string, string][] = [
  ['swissALTI3D', TERRAIN_COLLECTION, '2022'],
  ['SWISSIMAGE', IMAGERY_COLLECTION, '2024'],
  ['swissBUILDINGS3D 3.0 Beta', BUILDINGS_COLLECTION, '2024'],
  ['swissTLM3D', ROADS_COLLECTION, '2026'],
  ['Building addresses', ADDRESSES_COLLECTION, '2026'],
];
const manifest = (attribution: string, sources: [string, string, string][], more: Partial<WorldManifest> = {}) =>
  ({ version: 2, attribution, map: {}, buildings: {}, address: {}, imagery: {}, sources: sources.map(([dataset, collection, date]) => ({ dataset, collection, dates: [date], tiles: 1 })), ...more }) as unknown as WorldManifest;

/** Manifests as the build writes them, with the notices of today and of earlier builds. */
const survey = { roads: [{ canton: 'TI', date: '2026-12-22' }, { canton: 'ZH', date: '2026-12-19' }], walls: [{ canton: 'UR', date: '2026-12-22' }] };
const abroad: [string, string, string][] = [
  ['Copernicus DEM GLO-30', OPEN_DATA_COLLECTION, '2021'],
  ['Sentinel-2', OPEN_DATA_COLLECTION, '2026'],
  ['OpenStreetMap buildings', OPEN_DATA_COLLECTION, '2026'],
  ['OpenStreetMap and ESA WorldCover', OPEN_DATA_COLLECTION, '2026'],
  ['OpenStreetMap addresses', OPEN_DATA_COLLECTION, '2026'],
];
const MAPS = {
  swiss: manifest('© swisstopo', swiss),
  border: manifest(`© swisstopo; ${OSM_CREDIT}; ${COPERNICUS_DEM_CREDIT}; ${WORLDCOVER_CREDIT}; ${sentinelCredit(['2026'])}`, [...swiss, ...abroad]),
  // written before the terms of one canton were read
  survey: manifest(`${withSurveyCredits('© swisstopo', { roads: survey.roads })}; Amtliche Vermessung, Kanton UR (2026-12-22); ${OSM_CREDIT}`, swiss, { survey, osm: { objects: ['2026-12-13'] } }),
  earlier: manifest(`© swisstopo; ${OSM_CREDIT}; Copernicus DEM © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved; ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0); Contains modified Copernicus Sentinel data 2026`, [...swiss, ...abroad]),
};

for (const [name, m] of Object.entries(MAPS))
  test(`a map (${name}): every notice of the manifest, and each that the terms of its sources ask for, is on the page word for word, in every language`, async () => {
    const credits = mapCredits(m);
    const asked = credits.datasets!.flatMap((d) => termsOf(d)!.flatMap((s) => s.creditsFor(d.dates)));
    try {
      for (const locale of LOCALES) {
        assert.equal(await useLocale(locale), locale);
        const node = page({ sources: credits });
        const shown = notices(node);
        for (const notice of [...creditsIn(m.attribution), ...asked]) assert.ok(shown.includes(notice), `${locale}: ${notice}`);
        const urls = links(node);
        for (const s of credits.datasets!.flatMap((d) => termsOf(d)!)) for (const url of s.terms) assert.ok(urls.includes(url), url);
      }
    } finally {
      await useLocale('en');
    }
  });

test('every source with terms has its section and its notice, and every dataset we use a sentence', () => {
  for (const s of SOURCE_TERMS) {
    const dates = s.id === 'survey' ? ['2026-01-02'] : ['2026'];
    const attribution = s.creditsFor(dates).join('; ');
    const [found, ...more] = creditedSources({ attribution });
    assert.deepEqual([found!.id, found!.canton, more.length], [s.id, s.canton, 0], s.name);
    assert.deepEqual(notices(page({ sources: { attribution } })), s.creditsFor(dates));
  }
  for (const d of KNOWN_DATASETS)
    for (const s of termsOf(d)!) {
      // a source with one dataset speaks of it in its first sentence
      const alone = KNOWN_DATASETS.filter((o) => termsOf(o)!.includes(s)).length === 1;
      assert.ok(alone || datasetText(s.id, d), `${s.name}: no sentence for ${d.dataset}`);
    }
});

test('the page names the cantons of the map and no other, with the days of their data', () => {
  assert.deepEqual(headings(page({ sources: mapCredits(MAPS.survey) }), 'h5'), ['Ticino', 'Uri', 'Zürich']);
  assert.match(texts(of(page({ sources: mapCredits(MAPS.survey) }), 'credits-canton'))[0]!, /Data from 22 December 2026/);
  assert.deepEqual(headings(page({ sources: mapCredits(MAPS.border) }), 'h5'), []);
  // one whose terms nobody read yet
  const local = page({ sources: { attribution: 'Amtliche Vermessung, Kanton BE (2026-01-02)', datasets: [{ dataset: 'Cadastral survey BE', collection: `${SURVEY_COLLECTION}.BE`, dates: ['2026-01-02'] }] } });
  assert.deepEqual(headings(local, 'h5'), ['Bern / Berne']);
  assert.deepEqual(notices(local), ['Amtliche Vermessung, Kanton BE (2026-01-02)']);
});

test('a date stands only where it is that of the source', () => {
  const [, osm, dem, , cover] = of(page({ sources: mapCredits(MAPS.border) }), 'credits-source').map((n) => texts(of(n, 'credits-date')));
  assert.deepEqual(dem, ['Data from 2021']);
  assert.deepEqual(cover, []); // the year is in its notice
  // the outlines in the height model stand last, without the year of the heights
  assert.match(texts(of(page({ sources: mapCredits(MAPS.border) }), 'credits-data')[1]!.children).at(-1)!, /height model\. $/);
  assert.deepEqual(texts(of(page({ sources: mapCredits(MAPS.swiss) }), 'credits-date')).slice(3), ['Edition 2026', 'Data from 2026']);
  assert.deepEqual(new Set(osm), new Set(['Data from 2026']));
});

test('nothing of an unknown source is lost: its notice, dataset and terms page; only web addresses are links', () => {
  const node = page({ sources: { attribution: '© swisstopo; © Somebody 2026', datasets: [{ dataset: 'Their heights', collection: 'x.y', dates: ['2026'] }], terms: ['https://a.test/terms', 'javascript:alert(1)', 'https://'] } });
  assert.deepEqual(notices(node), ['© swisstopo', '© Somebody 2026']);
  assert.match(node.textContent, /Their heights Data from 2026/);
  assert.ok(links(node).includes('https://a.test/terms'));
  assert.ok(!links(node).some((l) => l.startsWith('javascript') || l === 'https://'));
});

test('several maps are one list; the works stand in groups; the host’s sections between map and works', () => {
  const content = Object.assign(new FakeNode('p'), { textContent: 'Get the data here.' }) as unknown as HTMLElement;
  const node = page({
    sources: [mapCredits(MAPS.swiss), mapCredits(MAPS.border)],
    sections: [{ title: 'Our data', content }],
    works: [{ title: 'A car', author: 'Ada', licence: 'CC0', kind: 'model' }, { title: 'A horn', author: 'Bo', licence: 'CC BY 4.0', url: 'https://b.test/', licenceUrl: 'https://c.test/', changes: 'shorter', kind: 'sound' }, { title: 'A tune', author: 'Cy', licence: 'CC0' }],
  });
  assert.deepEqual(headings(node, 'h3'), ['The map', 'Our data', 'Models, sounds and software']);
  assert.deepEqual(headings(node, 'h4'), ['swisstopo', 'OpenStreetMap', 'Copernicus DEM GLO-30', 'Copernicus Sentinel-2', 'ESA WorldCover', 'Vehicles and other models', 'Sounds', 'More works']);
  assert.match(node.textContent, /A horn CC BY 4\.0BoChanges: shorter/);
  assert.ok(links(node).includes('https://b.test/') && links(node).includes('https://c.test/'));
  // the host's own above the introduction, only when there is one
  assert.equal(of(page({}), 'credits-top').length, 0);
  const logo = new FakeNode('svg');
  const first = page({ top: logo as unknown as Element }).children[0]!;
  assert.deepEqual([first.className, first.children[0]], ['credits-top', logo]);
  // without a map (the sample house alone) there is no empty section
  assert.deepEqual(headings(page({}), 'h3'), []);
});

test('a made-up and a former building are named as that, in every language; the note is text', async () => {
  const note = '<img src=x onerror=alert(1)> until 1962';
  const work = { title: 'A tower', author: 'Ada', licence: 'CC0', kind: 'object' } as const;
  const seen = async (reality: NonNullable<CreditsPageOptions['works']>[number]['reality']) => texts(of(page({ works: [{ ...work, ...(reality ? { reality } : {}) }] }), 'small'));
  assert.deepEqual(await seen(undefined), ['Ada']);
  assert.deepEqual(await seen({ outside: 'made-up', inside: 'made-up' }), ['Made-up building', 'Ada']);
  assert.deepEqual(await seen({ outside: 'former', inside: 'made-up', note }), ['Former building', 'The inside is made up', note, 'Ada']);
  assert.deepEqual(await seen({ outside: 'real', inside: 'former', note }), ['The inside is as it once was', note, 'Ada']);
  const words = new Set<string>();
  for (const locale of LOCALES) {
    await useLocale(locale);
    words.add((await seen({ outside: 'made-up' }))[0]!);
  }
  await useLocale('en');
  assert.ok(words.size > 8);
});

test('the short line names the sources that the map has, and both before a map is open', () => {
  const line = (sources?: MapCredits) => creditLine({ ...(sources ? { sources } : {}), credits: () => undefined }).textContent;
  assert.equal(line(), '© swisstopo · © OpenStreetMap contributors · Credits');
  assert.equal(line(mapCredits(MAPS.swiss)), '© swisstopo · Credits');
  assert.equal(line(mapCredits(MAPS.border)), '© swisstopo · © OpenStreetMap contributors · Credits');
  assert.equal(line({ attribution: OSM_CREDIT }), '© OpenStreetMap contributors · Credits');
  assert.equal(creditLine().textContent, '© swisstopo · © OpenStreetMap contributors');
  let opened = 0;
  (creditLine({ credits: () => opened++ }) as unknown as FakeNode).all().find((n) => n.tag === 'button')!.click();
  assert.equal(opened, 1);
  assert.deepEqual(links(creditLine({ credits: '/credits' }) as unknown as FakeNode), ['https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices', 'https://www.openstreetmap.org/copyright', '/credits']);
});

test('the style sheet for a host’s page has only rules for the credits', () => {
  const css = readFileSync(new URL('./credits.css', import.meta.url), 'utf8').replace(/\/\*.*?\*\//gs, '').replace(/@media[^{]*\{/g, '');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim());
  assert.ok(selectors.length > 20);
  for (const s of selectors) assert.match(s, /^(:where\()?\.credits?-/, s);
  // a list outside of the brackets of :is() would start a selector of its own
  for (const s of selectors) for (const part of s.replace(/\([^()]*\)/g, '').split(',')) assert.match(part.trim(), /^(:where)?\.?credits?-|^:where/, s);
});

test('the entry for a host’s page loads no package and nothing of the game', () => {
  const seen = new Set<string>();
  const visit = (url: URL): void => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    for (const m of readFileSync(url, 'utf8').matchAll(/^(?:import|export) (?!type )[^;]*? from '([^']+)'/gm)) {
      assert.match(m[1]!, /^\./, `${url.pathname} imports ${m[1]}`);
      visit(new URL(m[1]!, url));
    }
  };
  visit(new URL('./credits-entry.ts', import.meta.url));
  assert.ok(![...seen].some((f) => /src\/(game|engine|world-package)\.ts$/.test(f)), [...seen].join('\n'));
});
