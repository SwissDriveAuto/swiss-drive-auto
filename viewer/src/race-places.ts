/**
 * Where races are, for the search and the filters of the races list (race-map.ts): a host gives the places of a race
 * (`TabRace.places`), and the player finds it by its towns and its canton. A town has one spelling, the official one;
 * accents and capital letters do not count in a search, and the canton behind it ("Wil (SG)") only when it is typed.
 */

import { isCantonLetters } from './block-names.ts';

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

/** Letters that have no accent to take away, and what people write for them. */
const PLAIN_LETTERS: Readonly<Record<string, string>> = { ł: 'l', đ: 'd', ø: 'o', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe' };
/** Small letters without accents. */
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').replace(/[łđøıßæœ]/g, (c) => PLAIN_LETTERS[c]!);
/** The words of a text, without signs. */
const wordsOf = (text: string): string[] => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A name and the canton behind it: "Wil (SG)", also in small letters. */
function splitCanton(name: string): { name: string; canton?: string } {
  const [, town, canton] = /^(.*\S)\s*\(([a-z]{2})\)$/i.exec(name.trim()) ?? [];
  return town && canton && isCantonLetters(canton) ? { name: town, canton: canton.toUpperCase() } : { name };
}
/** What a town can be called: "Biel/Bienne" is also "biel" and "bienne". */
function keysOf(name: string): string[] {
  const whole = splitCanton(name).name;
  return [whole, ...(whole.includes('/') ? whole.split('/') : [])].map((n) => wordsOf(n).join(' ')).filter(Boolean);
}

const namesOf = ({ town, village }: EndPlace): string[] => [town, village].filter((n) => n !== undefined);
const placesOf = ({ start, finish, farthest, gates }: RacePlaces): EndPlace[] => [start, ...(finish ? [finish] : []), ...(farthest ? [farthest] : []), ...gates];

/** The town that a search names; with a canton only the one there. */
export interface Town {
  key: string;
  canton?: string;
}
const townIn = (query: string): Town => {
  const { name, canton } = splitCanton(query);
  return { key: wordsOf(name).join(' '), ...(canton ? { canton } : {}) };
};
const isIn = (p: EndPlace, canton: string | undefined): boolean => !canton || (p.canton ?? (p.town && splitCanton(p.town).canton)) === canton;
const isAt = (p: EndPlace | undefined, { key, canton }: Town): boolean => !!p && isIn(p, canton) && namesOf(p).some((n) => keysOf(n).includes(key));

/** Finds a canton behind the words of a search: "Morning Wil (SG)". The last words before it are the town. */
const CANTON = /([^()]+)\(([a-z]{2})\)/gi;

/** Whether every word of the search is in the name of the race, or begins a word of one of its towns. With a canton behind a town ("Buchs (AG)") only the town there counts. */
export function findsRace({ name, places }: { name: string; places?: RacePlaces }, query: string): boolean {
  const title = plain(name);
  const inTitle = (w: string): boolean => title.includes(w);
  const all = plain(query).split(/\s+/).filter(Boolean);
  if (all.every(inTitle)) return true;
  const cantons: { before: string[]; canton: string }[] = [];
  const rest = query.replace(CANTON, (found, before: string, letters: string) => {
    // (letters that are in the name of the race, or no canton, are a word like others)
    if (!places || !isCantonLetters(letters) || title.includes(plain(`(${letters})`))) return found;
    cantons.push({ before: wordsOf(before), canton: letters.toUpperCase() });
    return `${before} `;
  });
  const words = plain(rest).split(/\s+/).filter((w) => wordsOf(w).length);
  // (signs count only when there is nothing else: they can be in a name, a town has none)
  if (!words.length) return false;
  if (!places) return words.every(inTitle);
  const at = placesOf(places);
  const towns = at.flatMap(namesOf).flatMap(wordsOf);
  // a word with hyphens is several: all of them must be there
  if (!words.every((w) => inTitle(w) || wordsOf(w).every((part) => inTitle(part) || towns.some((town) => town.startsWith(part))))) return false;
  return cantons.every(({ before, canton }) => {
    const ends = before.map((_, i) => before.slice(i).join(' '));
    return at.some((p) => isIn(p, canton) && namesOf(p).some((n) => keysOf(n).some((k) => ends.some((end) => ` ${k}`.includes(` ${end}`)))));
  });
}

/** The town that the whole search names; undefined when it is not a town of these races. */
export function townOf(races: readonly { places?: RacePlaces }[], query: string): Town | undefined {
  const town = townIn(query);
  return town.key && races.some(({ places }) => places && placesOf(places).some((p) => isAt(p, town))) ? town : undefined;
}

/** What the race does in the town; empty: it is not there. */
export function rolesIn(places: RacePlaces | undefined, town: Town): PlaceRole[] {
  if (!places) return [];
  const ends: PlaceRole[] = [...(isAt(places.start, town) ? (['start'] as const) : []), ...(isAt(places.finish, town) ? (['finish'] as const) : [])];
  return ends.length ? ends : placesOf(places).some((p) => isAt(p, town)) ? ['through'] : [];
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
export function sortByRole<T extends { places?: RacePlaces }>(races: readonly T[], town: Town): T[] {
  const rank = (r: T): number => {
    const [first] = rolesIn(r.places, town);
    return first ? PLACE_ROLES.indexOf(first) : PLACE_ROLES.length;
  };
  return [...races].sort((a, b) => rank(a) - rank(b));
}
