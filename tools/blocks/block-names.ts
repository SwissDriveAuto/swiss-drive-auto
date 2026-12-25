/**
 * The names of the blocks (`npm run blocks -- names`): up to three places, the most important first, and the cantons and
 * countries. Important is the number of inhabitants; a well-known peak or pass counts like a town, so a block in the
 * mountains is called after it. Places that are about as important are spread over the block.
 */
import { BLOCK_SIZE, blockOf, blocksInRect, GRID_EXTENT, parseBlockId } from '../lib/blocks.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { readSettlements } from '../map/world/navmap.ts';
import { CANTONS } from '../map/world/region.ts';
import type { KnownPlaces } from './known-places.ts';
import { readMunicipalities } from './overview.ts';

export interface NamedPlace {
  name: string;
  e: number;
  n: number;
  /** What it counts: inhabitants, or as many as a peak or pass is worth. */
  weight: number;
  /** Its canton (`TI`), or its country in small letters (`it`). */
  region: string;
  nature?: boolean;
}
export interface GridBlockLand {
  id: string;
  /** Its square kilometres in each canton. */
  cantons: Readonly<Record<string, number>>;
}
export type BlockNames = Record<string, { places: string[]; regions: string[] }>;

const MOST = 3;
/** Places closer than this count less for the second and third name, m. */
const SPREAD = 6000;
/** A place abroad counts less than one in Switzerland: that is where most of the map is. */
export const ABROAD = 0.3;
/** With so many inhabitants a place is worth a name next to a much larger one. */
const SMALL = 150;
/** A canton without a named place is there from this share of the block. */
const SHARE = 0.25;

/** The countries around, in small letters: `FR` is Fribourg and `fr` is France. */
export const ABROAD_CODES: ReadonlySet<string> = new Set(['it', 'fr', 'de', 'at', 'li']);

/** Peaks and passes: what one with so many articles counts. */
export const fame = (articles: number): number => articles ** 2;

const score = (p: NamedPlace, chosen: readonly NamedPlace[]): number => p.weight * Math.min(1, ...chosen.map((c) => Math.hypot(p.e - c.e, p.n - c.n) / SPREAD)) ** 1.5;

function placesOf(all: readonly NamedPlace[], count: number): NamedPlace[] {
  const chosen: NamedPlace[] = [];
  while (chosen.length < count) {
    const next = all
      .filter((p) => !chosen.some((c) => c.name === p.name) && (chosen.length === 0 || p.weight >= SMALL) && !(p.nature && chosen.filter((c) => c.nature).length >= 2))
      .map((p) => ({ p, s: score(p, chosen) }))
      .sort((a, b) => b.s - a.s || (a.p.name < b.p.name ? -1 : 1))[0]?.p;
    if (!next) break;
    chosen.push(next);
  }
  return chosen.sort((a, b) => b.weight - a.weight);
}

/** The blocks of the grid with Swiss land, and those beside them: a map can go on across the border. */
export function blocksToName(home: readonly GridBlockLand[]): GridBlockLand[] {
  const out = new Map(home.map((b) => [b.id, b]));
  for (const { id } of home) {
    const { e, n } = parseBlockId(id);
    for (const b of blocksInRect({ minE: e - BLOCK_SIZE, minN: n - BLOCK_SIZE, maxE: e + 2 * BLOCK_SIZE, maxN: n + 2 * BLOCK_SIZE })) {
      const inside = b.e >= GRID_EXTENT.minE && b.e < GRID_EXTENT.maxE && b.n >= GRID_EXTENT.minN && b.n < GRID_EXTENT.maxN;
      if (inside && !out.has(b.id)) out.set(b.id, { id: b.id, cantons: {} });
    }
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** A name for every block, but for those abroad without a place. No two are the same: each place is in one block only, and one of the same name brings another place or a canton with it. */
export function nameBlocks(blocks: readonly GridBlockLand[], places: readonly NamedPlace[], abroad: ReadonlySet<string>): BlockNames {
  const inBlock = new Map<string, NamedPlace[]>();
  for (const p of places) {
    const { id } = blockOf(p.e, p.n);
    inBlock.set(id, [...(inBlock.get(id) ?? []), p]);
  }
  const out: BlockNames = {};
  const taken = new Set<string>();
  for (const { id, cantons } of blocks) {
    let all = inBlock.get(id) ?? [];
    // abroad without a place: it keeps its number
    if (!all.length && !Object.keys(cantons).length) continue;
    // a corner without any place: the nearest one
    if (!all.length) {
      const [e, n] = id.split('-').map((km) => Number(km) * 1000 + BLOCK_SIZE / 2) as [number, number];
      all = [...places].sort((a, b) => Math.hypot(a.e - e, a.n - n) - Math.hypot(b.e - e, b.n - n)).slice(0, 1);
    }
    const large = Object.entries(cantons).filter(([, km2]) => km2 >= SHARE * (BLOCK_SIZE / 1000) ** 2).sort((a, b) => b[1] - a[1]).map(([code]) => code);
    for (let count = MOST; ; count++) {
      const chosen = placesOf(all, count);
      const regions = [...new Set([...chosen.map((p) => p.region), ...large])].sort((a, b) => Number(abroad.has(a)) - Number(abroad.has(b)));
      const key = JSON.stringify([chosen.map((p) => p.name), regions]);
      if (!taken.has(key)) {
        taken.add(key);
        out[id] = { places: chosen.map((p) => p.name), regions };
        break;
      }
      if (chosen.length < count) throw new Error(`block ${id} has the name of another one: ${key}`);
    }
  }
  return out;
}

/** Everything that a block can be called after. */
export function namedPlaces(boundariesGpkg: string, tlmGpkg: string, { towns, known }: KnownPlaces): NamedPlace[] {
  const cantons = new Map(Object.entries(CANTONS).map(([code, number]) => [number, code]));
  const home = readMunicipalities(boundariesGpkg, readSettlements(tlmGpkg, GRID_EXTENT)).map(({ name, e, n, population, country, canton }) => ({
    // "Wald (ZH)": the canton stands behind the name anyway
    name: name.replace(/ \([A-Z]{2}\)$/, ''),
    e,
    n,
    weight: population * (country === 'CH' ? 1 : ABROAD),
    region: (canton !== null && country === 'CH' && cantons.get(canton)) || country.toLowerCase(),
  }));
  const abroad = towns.map(([name, country, e, n, population]) => ({ name, region: country.toLowerCase(), e, n, weight: population * ABROAD }));
  return [...home, ...abroad, ...summits(tlmGpkg, known, home)];
}

const plain = (name: string): string => name.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase();

/** The well-known peaks and passes, with the first name of the map: the one of the place. */
function summits(tlmGpkg: string, known: KnownPlaces['known'], towns: readonly NamedPlace[]): NamedPlace[] {
  const out: NamedPlace[] = [];
  for (const row of featuresInRect(tlmGpkg, 'tlm_namen_name_pkt', ['objektart', 'name'], GRID_EXTENT)) {
    if (typeof row.name !== 'string' || !(row.geom instanceof Uint8Array)) continue;
    const [e, n] = parseGpkg(row.geom).points[0]!;
    const names = row.name.split('|').map((name) => name.trim());
    const articles = Math.max(0, ...known.filter(([all, x, y]) => Math.hypot(x - e, y - n) < 2000 && all.some((a) => names.some((b) => plain(a) === plain(b)))).map(([, , , count]) => count));
    if (!articles) continue;
    // the canton of the nearest town: a peak on the border of two is in either
    const near = towns.reduce((best, t) => (Math.hypot(t.e - e, t.n - n) < Math.hypot(best.e - e, best.n - n) ? t : best));
    out.push({ name: names[0]!, e, n, weight: fame(articles), region: near.region, nature: true });
  }
  return out;
}

/** The TypeScript module with the names for the game, one row for each block. */
export function blockNamesModule(names: BlockNames, sources: string): string {
  const rows = Object.entries(names).map(([id, { places, regions }]) => [id, regions.join(' '), ...places].join('|'));
  return `/**
 * The names of the blocks: id, cantons and countries, and the places. Made by \`npm run blocks -- names\`
 * (tools/blocks/block-names.ts) from ${sources}: do not edit.
 * © swisstopo
 */
export const BLOCK_NAMES = ${JSON.stringify(rows.join('\n')).replaceAll('\\n', '\\n\\\n')};
`;
}
