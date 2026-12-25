/** The names of the map blocks of Switzerland for players: "Lugano, Porlezza · Ticino, Italy" in place of `2720-1088`. The names come from `block-names-data.ts`. */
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
const regionName = (code: string): string => {
  const key = `world.${code === code.toUpperCase() ? 'canton' : 'country'}.${code}`;
  return isKey(key) ? t(key) : code;
};

/** The places of a block with its cantons and countries, these in the game's language; a block without a name keeps its id. */
export function blockName(id: string): string {
  const parts = partsOf(id);
  return parts ? `${blockPlaces(id)} · ${parts.regions.map(regionName).join(', ')}` : id;
}
