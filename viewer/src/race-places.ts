/**
 * Where races are, for the search and the filters of the races list (race-map.ts): a host gives the places of a race
 * (`TabRace.places`), and the player finds it by its towns and its canton. A town has one spelling, the official one;
 * accents, capital letters and the canton behind it ("Wil (SG)") do not count in a search.
 */

export interface PlaceName {
  /** The municipality; abroad the nearest town. */
  town?: string;
  /** Two letters, in Switzerland. */
  canton?: string;
  /** ISO code. */
  country?: string;
}
/** The start or the finish. */
export interface EndPlace extends PlaceName {
  /** The settlement there, when it has another name than the town. */
  village?: string;
}
/** The places of a race. A host leaves out what it does not know: a missing town is better than a wrong one. */
export interface RacePlaces {
  start: EndPlace;
  /** Of a sprint. */
  finish?: EndPlace;
  /** Of a circuit: the place farthest from the start, when it is another town. */
  farthest?: PlaceName;
  /** Every place that the race touches once, in its order, also those of the start and the finish. */
  gates: PlaceName[];
}

/** What a race does in a town. A race can start and end in the same one; `through` is only neither. */
export type PlaceRole = 'start' | 'finish' | 'through';
export const PLACE_ROLES: readonly PlaceRole[] = ['start', 'finish', 'through'];

/** Small letters without accents. */
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en');
/** The words of a text, without signs. */
const wordsOf = (text: string): string[] => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The same for two spellings of a town: "Wil (SG)" is "wil". */
const townKey = (name: string): string => wordsOf(name.replace(/ \([A-Z]{2}\)$/, '')).join(' ');

const namesOf = ({ town, village }: EndPlace): string[] => [town, village].filter((n) => n !== undefined);
const allNames = ({ start, finish, farthest, gates }: RacePlaces): string[] => [start, ...(finish ? [finish] : []), ...(farthest ? [farthest] : []), ...gates].flatMap(namesOf);

/** Whether every word of the search is in the name of the race, or begins a word of one of its towns. */
export function findsRace({ name, places }: { name: string; places?: RacePlaces }, query: string): boolean {
  const title = plain(name);
  const words = places ? allNames(places).flatMap(wordsOf) : [];
  return plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => title.includes(w) || wordsOf(w).some((part) => words.some((town) => town.startsWith(part))));
}

/** The town that the whole search names, as a key for `rolesIn`; undefined when it is not a town of these races. */
export function townOf(races: readonly { places?: RacePlaces }[], query: string): string | undefined {
  const key = townKey(query.trim());
  return key && races.some(({ places }) => places && allNames(places).some((n) => townKey(n) === key)) ? key : undefined;
}

/** What the race does in the town `key`; empty: it is not there. */
export function rolesIn(places: RacePlaces | undefined, key: string): PlaceRole[] {
  if (!places) return [];
  const at = (p: EndPlace | undefined): boolean => !!p && namesOf(p).some((n) => townKey(n) === key);
  const ends: PlaceRole[] = [...(at(places.start) ? (['start'] as const) : []), ...(at(places.finish) ? (['finish'] as const) : [])];
  return ends.length ? ends : at(places.farthest) || places.gates.some(at) ? ['through'] : [];
}

/** The cantons that the race touches, and abroad the countries, in small letters ("it"). */
export function regionsOf(places: RacePlaces | undefined): string[] {
  if (!places) return [];
  const { start, finish, farthest, gates } = places;
  const all = [start, finish, farthest, ...gates].flatMap((p) => (p?.canton ? [p.canton] : p?.country && p.country !== 'CH' ? [p.country.toLowerCase()] : []));
  return [...new Set(all)];
}

/** How many of the races touch each region. */
export function countRegions(races: readonly { places?: RacePlaces }[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const { places } of races) for (const region of regionsOf(places)) count.set(region, (count.get(region) ?? 0) + 1);
  return count;
}

/** The races that start in the town first, then those that end there, those that pass through, and the others (found by their name). */
export function sortByRole<T extends { places?: RacePlaces }>(races: readonly T[], key: string): T[] {
  const rank = (r: T): number => {
    const [first] = rolesIn(r.places, key);
    return first ? PLACE_ROLES.indexOf(first) : PLACE_ROLES.length;
  };
  return [...races].sort((a, b) => rank(a) - rank(b));
}
