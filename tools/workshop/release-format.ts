/**
 * The files of an object release of the workshop (README.md, "The release"), and their strict readers: nothing in a
 * release is trusted. The fields of an object itself are checked by the object standard, together with its model; here is
 * what the release adds. Browser-safe.
 *
 *   releases.json                      the releases, oldest first; it changes
 *   withdrawn.json                     the models that were taken out of all releases; it changes too, and only gets longer
 *   releases/<sha256>.json             the index of a release, named by its own hash
 *   files/<aa>/<sha256>.<ext>          models, licence texts, places and credits, by their hash
 */
import { fileKey, type IndexedFile } from '../blocks/publish-format.ts';
import { isNamedMeasure, realityToShow, LICENCES, LICENCE_TXT, MODEL_GLB, OBJECT_FIELDS, PACKAGE_LIMITS, type ObjectFile, type ObjectPlace, type ObjectReality, type ObjectSource } from '../object/standard.ts';
import { isObj } from '../object/report.ts';
import { WorkshopError } from './errors.ts';
import { isCountry, isId } from './list.ts';

const MB = 1024 * 1024;
export const RELEASE_LIMITS = {
  objects: 10_000,
  releases: 1000,
  /** Of releases.json, of withdrawn.json, of an index, of the places and of the credits. */
  bytes: 32 * MB,
  licenceText: 64 * 1024,
  /** Entries of withdrawn.json. */
  withdrawn: 10_000,
  /** Signs of the reason of an entry. */
  reason: 200,
} as const;

export type ReleaseFile = Pick<IndexedFile, 'sha256' | 'size'>;

/** The files of an object that a release has. The names in an index are only these, so they are never a path. */
export const OBJECT_FILES = [MODEL_GLB, LICENCE_TXT] as const;
export type ObjectFiles = { [MODEL_GLB]: ReleaseFile; [LICENCE_TXT]?: ReleaseFile };

/** The fields of its object.json, without the place, and its files. */
export interface ReleasedObject extends Omit<ObjectFile, 'format' | 'version' | 'place'> {
  files: ObjectFiles;
}
/** Where an object stands: map data under another licence than the model, so it is in a file of its own. */
export interface PlaceRecord {
  id: string;
  country?: string;
  place: ObjectPlace;
}

export const INDEX_FORMAT = 'ymyr-object-release';
export interface ReleaseIndex {
  format: typeof INDEX_FORMAT;
  version: 1;
  /** Text to show to players. */
  credits: ReleaseFile;
  /** Only when an object has a place. */
  places?: ReleaseFile;
  /** Sorted by id. */
  objects: ReleasedObject[];
}

export const PLACES_FORMAT = 'ymyr-object-places';
export const PLACES_LICENCE = 'ODbL-1.0';
/** The words that LICENSE-DATA.md asks for. */
export const PLACES_CREDIT = 'Contains community map data from Your Map, Your Rules, ODbL';
export interface PlacesFile {
  format: typeof PLACES_FORMAT;
  version: 1;
  licence: typeof PLACES_LICENCE;
  credit: string;
  places: PlaceRecord[];
}

/** Ids of objects. */
export interface Changes {
  new: string[];
  changed: string[];
  removed: string[];
}
export const RELEASES_FORMAT = 'ymyr-object-releases';
export const RELEASES_KEY = 'releases.json';
export interface ReleaseList {
  format: typeof RELEASES_FORMAT;
  version: 1;
  /** Oldest first: the last one is the newest. `id`: the SHA-256 of its index. `changes`: since the one before. */
  releases: { id: string; changes: Changes }[];
}

export const WITHDRAWN_FORMAT = 'ymyr-object-withdrawn';
export const WITHDRAWN_KEY = 'withdrawn.json';
/** A `model.glb` that nobody may use any more, whatever release names it. */
export interface WithdrawnFile {
  sha256: string;
  /** Ids of the objects that had it. */
  objects: string[];
  /** YYYY-MM-DD */
  date: string;
  /** One line. The workshop has a few fixed texts, and a newer one can have more. */
  reason: string;
}

export const releaseKey = (id: string): string => `releases/${id}.json`;
export const placesKey = (sha256: string): string => fileKey(sha256, 'places.json');
export const creditsKey = (sha256: string): string => fileKey(sha256, 'credits.txt');

export const isSha256 = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** The fields that an index takes over from an object.json, always in this order. */
export const INDEX_FIELDS: readonly string[] = OBJECT_FIELDS.filter((field) => !['format', 'version', 'place'].includes(field));

type Fields = Record<string, unknown>;
type Fail = (why: string) => never;

/** Reads JSON of this format; `read` gets its fields and a way to refuse them. */
function parse<T>(bytes: Uint8Array, format: string, what: string, read: (json: Fields, fail: Fail) => T): T {
  const fail: Fail = (why) => {
    throw new WorkshopError('release', `${what} is not valid: ${why}`);
  };
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    fail('it is not JSON');
  }
  const top = fields(json, 'the file', fail);
  if (top.format !== format || top.version !== 1) fail(`it is not "${format}" version 1. A newer version needs a newer program.`);
  return read(top, fail);
}
const fields = (value: unknown, where: string, fail: Fail): Fields => (isObj(value) ? value : fail(`${where} is not a list of fields`));
const list = (value: unknown, max: number, where: string, fail: Fail): unknown[] => (Array.isArray(value) && value.length <= max ? value : fail(`"${where}" is not a list of at most ${max}`));
function file(value: unknown, max: number, where: string, fail: Fail): ReleaseFile {
  const { sha256, size } = fields(value, where, fail);
  if (!isSha256(sha256)) return fail(`${where}: "sha256" is not a SHA-256`);
  if (!Number.isInteger(size) || (size as number) < 0 || (size as number) > max) return fail(`${where}: "size" is not a number of bytes up to ${max}`);
  return { sha256, size: size as number };
}
/** The id of an entry; each only once. */
function newId(value: unknown, seen: Set<string>, where: string, fail: Fail): string {
  if (!isId(value)) return fail(`${where}: "id" is not an id`);
  if (seen.has(value)) fail(`"${value}" is in it twice`);
  seen.add(value);
  return value;
}

export function parseIndex(bytes: Uint8Array): ReleaseIndex {
  return parse(bytes, INDEX_FORMAT, 'the index of the release', (json, fail) => {
    const seen = new Set<string>();
    const objects = list(json.objects, RELEASE_LIMITS.objects, 'objects', fail).map((value, i) => {
      const entry = fields(value, `object ${i + 1}`, fail);
      const id = newId(entry.id, seen, `object ${i + 1}`, fail);
      if ('format' in entry || 'version' in entry || 'place' in entry) fail(`${id}: "format", "version" and "place" do not belong into the index`);
      const files = fields(entry.files, `the files of ${id}`, fail);
      if (Object.keys(files).some((name) => !(OBJECT_FILES as readonly string[]).includes(name))) fail(`${id}: only ${OBJECT_FILES.join(' and ')} can be files of an object`);
      const model = file(files[MODEL_GLB], PACKAGE_LIMITS.bytes, `${id}, ${MODEL_GLB}`, fail);
      const licence = files[LICENCE_TXT] === undefined ? undefined : file(files[LICENCE_TXT], RELEASE_LIMITS.licenceText, `${id}, ${LICENCE_TXT}`, fail);
      // the other fields are checked with the model, before the object is used
      return { ...entry, files: { [MODEL_GLB]: model, ...(licence ? { [LICENCE_TXT]: licence } : {}) } } as unknown as ReleasedObject;
    });
    return {
      format: INDEX_FORMAT,
      version: 1,
      credits: file(json.credits, RELEASE_LIMITS.bytes, 'credits', fail),
      ...(json.places === undefined ? {} : { places: file(json.places, RELEASE_LIMITS.bytes, 'places', fail) }),
      objects,
    };
  });
}

/** The places for the objects with these ids. */
export function parsePlaces(bytes: Uint8Array, ids: ReadonlySet<string>): PlaceRecord[] {
  return parse(bytes, PLACES_FORMAT, 'the file of the places', (json, fail) => {
    const seen = new Set<string>();
    return list(json.places, RELEASE_LIMITS.objects, 'places', fail).map((value, i) => {
      const entry = fields(value, `place ${i + 1}`, fail);
      const id = newId(entry.id, seen, `place ${i + 1}`, fail);
      if (!ids.has(id)) fail(`the release has no object "${id}"`);
      if (entry.country !== undefined && !isCountry(entry.country)) fail(`${id}: "country" is not a country`);
      // (the object standard checks what is in it)
      return { id, ...(entry.country === undefined ? {} : { country: entry.country as string }), place: fields(entry.place, `the place of ${id}`, fail) as unknown as ObjectPlace };
    });
  });
}

export function parseReleases(bytes: Uint8Array): ReleaseList {
  return parse(bytes, RELEASES_FORMAT, RELEASES_KEY, (json, fail) => ({
    format: RELEASES_FORMAT,
    version: 1,
    releases: list(json.releases, RELEASE_LIMITS.releases, 'releases', fail).map((value, i) => {
      const entry = fields(value, `release ${i + 1}`, fail);
      if (!isSha256(entry.id)) return fail(`release ${i + 1}: "id" is not a SHA-256`);
      const changes = fields(entry.changes, `the changes of release ${i + 1}`, fail);
      const ids = (name: keyof Changes): string[] => list(changes[name], RELEASE_LIMITS.objects, name, fail).map((id) => (isId(id) ? id : fail(`release ${i + 1}: "${name}" has something that is not an id`)));
      return { id: entry.id, changes: { new: ids('new'), changed: ids('changed'), removed: ids('removed') } };
    }),
  }));
}

const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const isReason = (value: unknown): value is string => typeof value === 'string' && !/[\p{Cc}\u2028\u2029]/u.test(value) && [...value].length <= RELEASE_LIMITS.reason;

/** A reason that is not known is no error: an old game must still read a newer list. */
export function parseWithdrawn(bytes: Uint8Array): WithdrawnFile[] {
  return parse(bytes, WITHDRAWN_FORMAT, WITHDRAWN_KEY, (json, fail) => {
    const seen = new Set<string>();
    return list(json.files, RELEASE_LIMITS.withdrawn, 'files', fail).map((value, i) => {
      const where = `file ${i + 1}`;
      const { sha256, objects, date, reason } = fields(value, where, fail);
      if (!isSha256(sha256)) return fail(`${where}: "sha256" is not a SHA-256`);
      if (seen.has(sha256)) fail(`${sha256} is in it twice`);
      seen.add(sha256);
      const own = new Set<string>();
      const ids = list(objects, RELEASE_LIMITS.objects, 'objects', fail).map((id) => newId(id, own, where, fail));
      if (!ids.length) fail(`${where}: "objects" is empty`);
      if (!isDate(date)) return fail(`${where}: "date" is not a date like 2026-01-31`);
      if (!isReason(reason)) return fail(`${where}: "reason" is not one line of at most ${RELEASE_LIMITS.reason} signs`);
      return { sha256, objects: ids, date, reason };
    });
  });
}

/** Words of a stranger, still as text. Without the signs that turn the direction of writing: they could turn the words around them too. */
export const foreign = (words: string): string => words.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

const licenceName = (id: string): string => (Object.hasOwn(LICENCES, id) ? `${LICENCES[id]!.name} (https://spdx.org/licenses/${id}.html)` : id);
const USED: Readonly<Record<ObjectSource['use'], string>> = { model: 'Made from', texture: 'Texture from', measure: 'Measured with' };

/** Of a made-up building nothing is measured but the outline and the height, and those are of the map. */
const usedFor = (use: ObjectSource['use'], shown: ObjectReality | undefined): string => (use === 'measure' && shown?.outside === 'made-up' ? 'Outline and height from' : USED[use]);
const OUTSIDE = { real: undefined, 'made-up': 'Made-up building', former: 'Former building' } as const;
const INSIDE = { real: undefined, 'made-up': 'The inside is made up', former: 'The inside is a former one' } as const;
function realityLines(shown: ObjectReality | undefined): string[] {
  if (!shown) return [];
  const { outside, inside, note } = shown;
  return [OUTSIDE[outside], inside && inside !== outside ? INSIDE[inside] : undefined, note === undefined ? undefined : `Note: ${foreign(note)}`].flatMap((line) => (line ? [`  ${line}`] : []));
}

/**
 * Plain text for the players, of objects that passed the check. The names are words of strangers: each stays on its line
 * (the standard allows no line break in them). `textFile`: how the file with the text of a licence is called there.
 */
export function creditsText(objects: readonly ReleasedObject[], withPlaces: boolean, textFile: (sha256: string) => string = (sha256) => fileKey(sha256, LICENCE_TXT)): string {
  const parts = objects.map(({ id, name, author, licence, sources, files, reality }) => [
    `${foreign(name)} (${id})`,
    ...realityLines(realityToShow({ reality })),
    `  Author: ${foreign(author)}`,
    `  Licence: ${licenceName(licence)}`,
    ...(files[LICENCE_TXT] ? [`  Text of the licence: ${textFile(files[LICENCE_TXT].sha256)}`] : []),
    // (the standard looks at the author and the licence only when a part of that work is in the model, or when it is OpenStreetMap)
    ...sources.map((s) => `  ${usedFor(s.use, reality)}: ${(s.use === 'measure' && !isNamedMeasure(s) ? [s.title] : [s.title, s.author, licenceName(s.licence!), s.url]).filter((v) => v !== undefined).map(foreign).join(', ')}`),
  ]);
  if (withPlaces) parts.push([`Where the objects stand: ${PLACES_CREDIT} 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)`]);
  return `${[['Credits of the 3D objects'], ...parts].map((lines) => lines.join('\n')).join('\n\n')}\n`;
}
