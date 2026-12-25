/**
 * What the names of the blocks need beside the swisstopo data: the towns across the border, and how well known a peak
 * or a pass is (the number of Wikipedias and sister projects with an article). From Wikidata (CC0), kept in
 * `known-places.json`; `npm run blocks -- names --refresh` downloads it again.
 */
import { wgs84ToLv95 } from '../lib/lv95.ts';
import { GRID_EXTENT } from '../lib/blocks.ts';

export interface KnownPlaces {
  /** Municipalities abroad: name in the language of the place, country, LV95 metres, inhabitants. */
  towns: [name: string, country: string, e: number, n: number, population: number][];
  /** Peaks and passes in Switzerland or on its border: every name, LV95 metres, articles. */
  known: [names: string[], e: number, n: number, articles: number][];
}

const URL = 'https://query.wikidata.org/sparql';
/** The grid and a little more. */
const BOX = `SERVICE wikibase:box { ?i wdt:P625 ?c . bd:serviceParam wikibase:cornerSouthWest "Point(5.8 45.65)"^^geo:wktLiteral ; wikibase:cornerNorthEast "Point(10.7 47.95)"^^geo:wktLiteral . }`;
/** One question for each country and each kind: Wikidata stops after a minute. */
const TOWNS = [['Q38', 'IT', 'it'], ['Q142', 'FR', 'fr'], ['Q183', 'DE', 'de'], ['Q40', 'AT', 'de']].map(
  ([country, code, language]) => `SELECT DISTINCT ?i ?country ?name ?c ?population WHERE { ${BOX}
  ?i wdt:P17 wd:${country} ; wdt:P1082 ?population ; rdfs:label ?name ; wdt:P31/wdt:P279* wd:Q15284 . FILTER(?population >= 1000 && lang(?name) = "${language}")
  FILTER NOT EXISTS { ?i wdt:P576 ?end } BIND("${code}" AS ?country) }`,
);
const KNOWN = ['Q133056', 'Q8502'].map(
  (type) => `SELECT DISTINCT ?i ?name ?c ?articles WHERE {
  ?i wdt:P17 wd:Q39 ; wdt:P31 wd:${type} ; wdt:P625 ?c ; wikibase:sitelinks ?articles . FILTER(?articles >= 5)
  ?i rdfs:label ?name . FILTER(lang(?name) IN ("de", "fr", "it", "rm")) }`,
);

type Row = Record<string, { value: string }>;

async function ask(queries: readonly string[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (const query of queries) rows.push(...(await askOne(query)));
  return rows;
}

async function askOne(query: string): Promise<Row[]> {
  const res = await fetch(URL, { method: 'POST', headers: { accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'block-names-tool/1.0' }, body: new URLSearchParams({ query }), signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Wikidata answered ${res.status}`);
  return ((await res.json()) as { results: { bindings: Row[] } }).results.bindings;
}

/** The point of a row in whole LV95 metres, or undefined outside of the grid. */
function pointOf(row: Row): [number, number] | undefined {
  const m = /^Point\((\S+) (\S+)\)$/.exec(row.c!.value);
  if (!m) return undefined;
  const { e, n } = wgs84ToLv95({ lon: Number(m[1]), lat: Number(m[2]) });
  const { minE, minN, maxE, maxN } = GRID_EXTENT;
  return e >= minE && e < maxE && n >= minN && n < maxN ? [Math.round(e), Math.round(n)] : undefined;
}

export async function downloadKnownPlaces(): Promise<KnownPlaces> {
  // one row for each item: a town can have several numbers of inhabitants, a peak several names
  const towns = new Map<string, KnownPlaces['towns'][number]>();
  for (const row of await ask(TOWNS)) {
    const at = pointOf(row);
    const population = Number(row.population!.value);
    if (at && population > (towns.get(row.i!.value)?.[4] ?? 0)) towns.set(row.i!.value, [row.name!.value, row.country!.value, ...at, population]);
  }
  const known = new Map<string, KnownPlaces['known'][number]>();
  for (const row of await ask(KNOWN)) {
    const at = pointOf(row);
    if (!at) continue;
    const names = known.get(row.i!.value)?.[0] ?? [];
    known.set(row.i!.value, [[...new Set([...names, row.name!.value])].sort(), ...at, Number(row.articles!.value)]);
  }
  const order = <T extends unknown[]>(rows: Iterable<T>): T[] => [...rows].map((r) => [JSON.stringify(r), r] as const).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, r]) => r);
  return { towns: order(towns.values()), known: order(known.values()) };
}

/** One place in each line, so that a change shows what changed. */
export const knownPlacesJson = ({ towns, known }: KnownPlaces): string => `{\n"towns": [\n${towns.map((t) => JSON.stringify(t)).join(',\n')}\n],\n"known": [\n${known.map((k) => JSON.stringify(k)).join(',\n')}\n]\n}\n`;
