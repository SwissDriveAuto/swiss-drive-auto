/**
 * The objects that the player places on the map, as one document (pure: no DOM, no three.js, shared with the viewer's
 * server): collection `objects` of the user store, `objects/<map>.json`.
 *
 * - An item has an id and a `kind`. This engine draws the kind `object`: one object of a type of the catalogue
 *   (object-catalog.ts) at a place. Rows, areas and groups (#36) are to be other kinds beside it, and an object can say
 *   in a field of its own that it belongs to one, so they need no new version.
 * - What this engine does not know is kept as it is and not drawn: other kinds, types of objects that a newer or another
 *   catalogue has, fields and options it has never heard of, and an `object` whose values make no sense. Only a document
 *   that is broken as a whole (no list, an item without an id) is refused.
 * - Places are in the map's coordinates (LV95, or those of the map's own projection) without a height, so an object
 *   stays where it is from every start block and stands on the ground of the map it is drawn on.
 * - `revision` is new with each save and `replaces` names the one the save was made from. A store refuses a save made
 *   from another one than it has (`checkRevision` in user-store.ts), so two tabs cannot overwrite each other.
 */
import { formatId, isFormat } from '../../tools/lib/format-id.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { isNum, isObj, isSlug, Problems } from './race-model.ts';

export const OBJECTS_FORMAT = formatId('objects');
export const OBJECTS_VERSION = 1;
const MAX_ITEMS = 20_000;
const MAX_NAME = 80;

/** Width (across) and length (along the direction the object looks), m. */
export type Size = readonly [width: number, length: number];
export type OptionValue = boolean | number | string;

/** An entry of the document, of any kind. */
export interface ObjectItem {
  id: string;
  kind: string;
}

/** One object of the catalogue at a place. */
export interface PlacedObject extends ObjectItem {
  kind: 'object';
  /** The id of its type in the catalogue. */
  type: string;
  /** Its middle: east and north, m. */
  at: readonly [east: number, north: number];
  /** Where it looks: degrees clockwise from grid north. */
  heading: number;
  size: Size;
  /** What the player chose; an option that is absent has the type's default. */
  options?: Readonly<Record<string, OptionValue>>;
  /** The player's own name for it. */
  name?: string;
}

export interface ObjectsDoc {
  format: typeof OBJECTS_FORMAT;
  version: number;
  /** The map's coordinates (`objectsId`). */
  id: string;
  revision: string;
  /** The revision this one was made from; absent in the first. */
  replaces?: string;
  items: ObjectItem[];
}

/** The id of a map's document: `lv95` for all Swiss maps (a place has the same coordinates in each), else one for each projection. */
export function objectsId(projection?: Pick<LocalFrame, 'lat0' | 'lon0'>): string {
  if (!projection) return 'lv95';
  const part = (v: number, plus: string, minus: string): string => (v < 0 ? minus : plus) + Math.abs(v).toFixed(5).replace('.', '-');
  return `local-${part(projection.lat0, 'n', 's')}-${part(projection.lon0, 'e', 'w')}`;
}

/** A new id for an item (`o`) or a revision (`r`). */
export const newObjectId = (letter: 'o' | 'r'): string => `${letter}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;

/** A document read from a store or about to be written; throws with every problem found. What is only unknown is no problem. */
export function checkObjects(json: unknown): ObjectsDoc {
  if (!isObj(json)) throw new Error('invalid objects: not an object');
  const p = new Problems();
  if (!isFormat(json.format, OBJECTS_FORMAT)) p.add('format', `not "${OBJECTS_FORMAT}"`);
  if (json.version !== OBJECTS_VERSION) p.add('version', `not ${OBJECTS_VERSION} (this viewer reads version ${OBJECTS_VERSION})`);
  const slug = (v: unknown): v is string => typeof v === 'string' && isSlug(v);
  if (!slug(json.id)) p.add('id', 'not a slug');
  if (!slug(json.revision)) p.add('revision', 'not a slug');
  if (json.replaces !== undefined && !slug(json.replaces)) p.add('replaces', 'not a slug');
  if (!Array.isArray(json.items) || json.items.length > MAX_ITEMS) p.add('items', `not a list of at most ${MAX_ITEMS}`);
  else {
    const ids = new Set<string>();
    json.items.forEach((item: unknown, i) => {
      if (!isObj(item) || !slug(item.id) || !slug(item.kind)) return p.add(`items[${i}]`, 'without an id or a kind');
      if (ids.has(item.id)) p.add(`items[${i}].id`, 'twice');
      ids.add(item.id);
    });
  }
  p.throwIfAny('objects');
  return { ...json, format: OBJECTS_FORMAT } as unknown as ObjectsDoc;
}

const COORDINATE = 10_000_000;
const isSize = (v: unknown): boolean => isNum(v, 0.05, 1000);
const isPair = (v: unknown, ok: (n: unknown) => boolean): boolean => Array.isArray(v) && v.length === 2 && v.every(ok);

/** The item as an object that can be drawn, if it is one and its values make sense (its type may still be unknown). */
export function asPlaced(item: ObjectItem): PlacedObject | undefined {
  const o = item as Partial<PlacedObject>;
  const good =
    o.kind === 'object' &&
    typeof o.type === 'string' &&
    isPair(o.at, (n) => isNum(n, -COORDINATE, COORDINATE)) &&
    isNum(o.heading) &&
    isPair(o.size, isSize) &&
    (o.options === undefined || isObj(o.options)) &&
    (o.name === undefined || typeof o.name === 'string');
  return good ? (o as PlacedObject) : undefined;
}

/** What the player typed as a name: undefined for none. */
export const cleanName = (text: string): string | undefined => text.trim().slice(0, MAX_NAME) || undefined;
