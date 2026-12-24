/**
 * The objects that the player places on the map, as one document (pure: no DOM, no three.js, shared with the viewer's
 * server): collection `objects` of the user store, `objects/<map>.json`.
 *
 * - An item has an id and a `kind`. This engine draws the kinds `object`, one object of a type of the catalogue
 *   (object-catalog.ts) at a place, and `line`, one thing along a line of points. Areas and groups (#36) are to be other
 *   kinds beside them, and an item can say in a field of its own that it belongs to one.
 * - What this engine does not know is kept as it is and not drawn: other kinds, types of objects that a newer or another
 *   catalogue has, fields and options it has never heard of, and an item whose values make no sense or go over the limits.
 *   Only a document that is broken as a whole (no list, an item without an id) is refused.
 * - **Why a line is a new kind and the version stays 1:** an engine from before the lines keeps every item of a kind it
 *   does not know, draws nothing for it and writes it back with each save. A new version would lock that engine out of
 *   all objects, and an `object` with points would be drawn there as one lost piece at a wrong place. So a new kind is
 *   the way for each addition that an older engine cannot show; the version is for a change that would make it wrong.
 * - Places are in the map's coordinates (LV95, or those of the map's own projection) without a height, so an object
 *   stays where it is from every start block and stands on the ground of the map it is drawn on.
 * - map-doc.ts has the id of the document and its revisions, which keep two tabs from overwriting each other.
 */
import { formatId, isFormat } from '../../tools/lib/format-id.ts';
import type { Revisioned } from './map-doc.ts';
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

/**
 * One thing along a line: one continuous piece (a fence) or single objects at a distance (a row of benches), as its type
 * says. What is absent has the type's standard.
 */
export interface PlacedLine extends ObjectItem {
  kind: 'line';
  type: string;
  /** East and north, m, in the order they were drawn: 2 up to `LINE_LIMITS.points`. */
  points: readonly (readonly [east: number, north: number])[];
  /** It goes on from the last point to the first one. */
  closed?: boolean;
  /** Of a continuous piece: how high it stands above the ground, m. */
  height?: number;
  /** Of single objects: from the middle of one to the next along the line, m. */
  every?: number;
  size?: Size;
  /** Of single objects: where each looks, degrees clockwise from grid north, or from the direction of the line there (`along`). */
  heading?: number;
  along?: boolean;
  options?: PlacedObject['options'];
  name?: string;
}

/** The most points, m and single objects of one line. */
export const LINE_LIMITS = { points: 200, length: 5000, objects: 1000 } as const;
export type LineProblem = keyof typeof LINE_LIMITS;

/** The points of a line with its way back to the first one, when it is closed. */
export const pathOf = <P extends readonly [number, number]>(points: readonly P[], closed?: boolean): readonly P[] => (closed && points.length > 2 ? [...points, points[0]!] : points);

export const lengthOf = (path: readonly (readonly [number, number])[]): number => path.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - path[i - 1]![0], p[1] - path[i - 1]![1]) : 0), 0);

/** The limit that a line goes over, if any. */
export function lineProblem({ points, closed, every }: Pick<PlacedLine, 'points' | 'closed' | 'every'>): LineProblem | undefined {
  if (points.length > LINE_LIMITS.points) return 'points';
  const length = lengthOf(pathOf(points, closed));
  if (length > LINE_LIMITS.length) return 'length';
  return every !== undefined && length / every >= LINE_LIMITS.objects ? 'objects' : undefined;
}

export interface ObjectsDoc extends Revisioned {
  format: typeof OBJECTS_FORMAT;
  version: number;
  /** The map's coordinates (`mapDocId`). */
  id: string;
  items: ObjectItem[];
}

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
const isPlace = (v: unknown): boolean => isPair(v, (n) => isNum(n, -COORDINATE, COORDINATE));
/** `v` is absent or passes `ok`. */
const maybe = (v: unknown, ok: (v: unknown) => boolean): boolean => v === undefined || ok(v);
const isText = (v: unknown): boolean => typeof v === 'string';

/** The item as an object that can be drawn, if it is one and its values make sense (its type may still be unknown). */
export function asPlaced(item: ObjectItem): PlacedObject | undefined {
  const o = item as Partial<PlacedObject>;
  const good = o.kind === 'object' && isText(o.type) && isPlace(o.at) && isNum(o.heading) && isPair(o.size, isSize) && maybe(o.options, isObj) && maybe(o.name, isText);
  return good ? (o as PlacedObject) : undefined;
}

/** The same for a line. */
export function asLine(item: ObjectItem): PlacedLine | undefined {
  const l = item as Partial<PlacedLine>;
  const isFlag = (v: unknown): boolean => typeof v === 'boolean';
  const good =
    l.kind === 'line' &&
    isText(l.type) &&
    Array.isArray(l.points) &&
    l.points.length >= 2 &&
    // (before each point is looked at)
    l.points.length <= LINE_LIMITS.points &&
    l.points.every(isPlace) &&
    [l.height, l.every].every((v) => maybe(v, isSize)) &&
    maybe(l.size, (v) => isPair(v, isSize)) &&
    maybe(l.heading, (v) => isNum(v)) &&
    [l.closed, l.along].every((v) => maybe(v, isFlag)) &&
    maybe(l.options, isObj) &&
    maybe(l.name, isText);
  return good && !lineProblem(l as PlacedLine) ? (l as PlacedLine) : undefined;
}

/** What the player typed as a name: undefined for none. */
export const cleanName = (text: string): string | undefined => text.trim().slice(0, MAX_NAME) || undefined;
