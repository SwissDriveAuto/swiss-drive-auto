/**
 * The list file: which objects of a release somebody wants (README.md, "The list file"). Browser-safe. The file can come
 * from a stranger: it has limits, an unknown field is an error, and it never holds an address. Where the objects come
 * from is decided by the program that reads the list.
 */
import { isSlug } from '../lib/slug.ts';
import { isObj } from '../object/report.ts';
import { WorkshopError } from './errors.ts';

export const LIST_FORMAT = 'ymyr-object-list';
export const LIST_VERSION = 1;
export const LIST_LIMITS = { bytes: 1024 * 1024, entries: 10_000 } as const;

/** An object is chosen when one of the three names it. */
export interface Choice {
  objects: 'all' | readonly string[];
  /** Two small letters, for example `ch`. Only an object with a place has a country. */
  countries: readonly string[];
  kinds: readonly string[];
}
export const ALL: Choice = { objects: 'all', countries: [], kinds: [] };

export const isCountry = (value: unknown): value is string => typeof value === 'string' && /^[a-z]{2}$/.test(value);
export const isId = (value: unknown): value is string => typeof value === 'string' && isSlug(value);

const FIELDS: readonly string[] = ['format', 'version', 'objects', 'countries', 'kinds'];

function entries(value: unknown, field: string, good: (v: unknown) => v is string, what: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > LIST_LIMITS.entries) throw new Error(`"${field}" is not a list of at most ${LIST_LIMITS.entries}`);
  const wrong = value.findIndex((v) => !good(v));
  if (wrong >= 0) throw new Error(`"${field}": entry ${wrong + 1} is not ${what}`);
  return value as string[];
}

/** The choice of these fields; throws with the reason when they are not one. */
export function checkChoice(fields: { objects?: unknown; countries?: unknown; kinds?: unknown }): Choice {
  const all = fields.objects === 'all';
  const choice: Choice = {
    objects: all ? 'all' : entries(fields.objects, 'objects', isId, 'the id of an object'),
    countries: entries(fields.countries, 'countries', isCountry, 'a country of two small letters, for example "ch"'),
    kinds: entries(fields.kinds, 'kinds', isId, 'a kind, for example "bench"'),
  };
  if (all && choice.countries.length + choice.kinds.length) throw new Error('"all" already has every country and kind: leave them out');
  if (!all && !choice.objects.length && !choice.countries.length && !choice.kinds.length) throw new Error('it names no object, no country and no kind');
  return choice;
}

/** Reads a list file; throws with the reason. */
export function parseList(bytes: Uint8Array): Choice {
  const fail = (why: string): never => {
    throw new WorkshopError('list', `the list file is not valid: ${why}`);
  };
  if (bytes.byteLength > LIST_LIMITS.bytes) fail('it is larger than 1 MB');
  let text = '';
  let list: unknown;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    list = JSON.parse(text);
  } catch {
    fail('it is not JSON');
  }
  if (!isObj(list)) return fail('it is not a list of fields');
  // (the rules below refuse an address in any case; this only says it more clearly)
  if (/:(\\?\/){2}/.test(text)) fail('it has an address in it. A list only names objects, countries and kinds; where they come from is set in the game.');
  if (list.format !== LIST_FORMAT || list.version !== LIST_VERSION) fail(`"format" must be "${LIST_FORMAT}" and "version" ${LIST_VERSION}`);
  if (Object.keys(list).some((field) => !FIELDS.includes(field))) fail(`it may only have the fields ${FIELDS.join(', ')}`);
  try {
    return checkChoice(list);
  } catch (err) {
    return fail((err as Error).message);
  }
}

/** The test of a choice, for the objects of a release. */
export function chooser({ objects, countries, kinds }: Choice): (object: { id: string; kind: string; country?: string | undefined }) => boolean {
  if (objects === 'all') return () => true;
  const [ids, lands, sorts] = [new Set(objects), new Set(countries), new Set(kinds)];
  return ({ id, kind, country }) => ids.has(id) || sorts.has(kind) || (country !== undefined && lands.has(country));
}
