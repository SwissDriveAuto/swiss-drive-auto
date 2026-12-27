/** The names of the map blocks of Switzerland for players: "Lugano, Porlezza · TI, Italy" in place of `2720-1088`. The names come from `block-names-data.ts`. */
import { BLOCK_NAMES } from './block-names-data.ts';
import { messages as english } from './i18n/en/index.ts';
import { t, type EngineKey } from './locale.ts';

interface BlockNameParts {
  /** The most important first, as the map writes them. */
  places: string[];
  /** Cantons (`TI`) and countries (`it`). */
  regions: string[];
}

let names: Map<string, BlockNameParts> | undefined;

function partsOf(id: string): BlockNameParts | undefined {
  names ??= new Map(
    BLOCK_NAMES.split('\n').map((row) => {
      const [block, regions, ...places] = row.split('|');
      return [block!, { places, regions: regions!.split(' ') }];
    }),
  );
  return names.get(id);
}

/** The places of a block, for a sentence: "Lugano, Porlezza"; a block without a name keeps its id. */
export const blockPlaces = (id: string): string => partsOf(id)?.places.join(', ') ?? id;

const isKey = (key: string): key is EngineKey => Object.hasOwn(english, key);
const isCanton = (code: string): boolean => code === code.toUpperCase();
/** A canton (two capital letters) or a country (small letters) in the game's language. */
export const regionName = (code: string): string => {
  const key = `world.${isCanton(code) ? 'canton' : 'country'}.${code}`;
  return isKey(key) ? t(key) : code;
};
const named = (id: string, region: (code: string) => string): string => {
  const parts = partsOf(id);
  return parts ? `${blockPlaces(id)} · ${parts.regions.map(region).join(', ')}` : id;
};

/** Whether a word is the letters of a canton, in small letters too. */
export const isCantonLetters = (word: string): boolean => isKey(`world.canton.${word.toUpperCase()}`);

/** The two letters of the cantons that a block has land of. */
export const blockCantons = (id: string): string[] => partsOf(id)?.regions.filter(isCanton) ?? [];

/** The places of a block with the letters of its cantons ("TI"), the same in every language, and its countries as words in the game's language: the letters of a country could be taken for a canton. A block without a name keeps its id. */
export const blockName = (id: string): string => named(id, (code) => (isCanton(code) ? code : regionName(code)));

/** As `blockName`, with the cantons as words too ("Ticino"), for a tooltip and a search. */
export const blockFullName = (id: string): string => named(id, regionName);
