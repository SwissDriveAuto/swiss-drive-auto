/**
 * The player's changes to the roads of a map as one document (pure: no DOM, shared with the viewer's server): collection
 * `roads` of the user store, `roads/<map>.json`, and the same text in the storage of a host (`GameOptions.roadStyles`).
 *
 * - A change has an id and a `kind`. This engine draws `style` (a surface and markings on stretches of roads). Changes
 *   of a kind it does not know (written by a newer engine) are kept as they are and not drawn, so a new kind needs no
 *   new version. A place on a road is always a `Stretch` (road-place.ts), for a crossing a short one: it does not depend
 *   on the start block or on an edge number.
 * - Changes are in the order they were made: where two lie on the same road, the later one shows.
 * - `revision` is new with each save and `replaces` names the one the save was made from. A store refuses a save that
 *   was made from another revision than the one it has (`assertReplaces` in user-store.ts), so two tabs cannot
 *   overwrite each other.
 * - Version 1 (`{ version: 1, spans }`) was kept in the browser only, one text per map and start block, with edge
 *   numbers. `changesOfV1` reads it without the road graph: each span holds the points of its edge.
 */
import { formatId, isFormat } from '../../tools/lib/format-id.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { NAV_CLASSES } from '../../tools/map/world/nav-format.ts';
import { isNum, isObj, isSlug, Problems } from './race-model.ts';
import { partOf, stretchLength, type Origin, type Stretch } from './road-place.ts';

export const ROADS_FORMAT = formatId('roads');
export const ROADS_VERSION = 2;

/** Indices into `layouts`, `surfaces` and `markings` (road-design.ts). */
export interface Style {
  layout: number;
  surface: number;
  paint: number;
}

/** A stretch of a style; `phase`: the distance along the pattern (dashes, stones) where its line starts, m. */
export interface StylePart extends Stretch {
  phase: number;
}

export interface StyleChange extends Style {
  id: string;
  kind: 'style';
  parts: StylePart[];
}

/** A change of any kind (`StyleChange` when its kind is `style`). */
export interface RoadChange {
  id: string;
  kind: string;
}

export interface RoadsDoc {
  format: typeof ROADS_FORMAT;
  version: number;
  /** The document's id: the map's coordinates (`roadsId`). */
  id: string;
  revision: string;
  /** The revision this one was made from; absent in the first. */
  replaces?: string;
  /** The version 1 texts copied into this document (start block and hash), so that each is copied once. */
  copied: string[];
  changes: RoadChange[];
}

const LIMITS = { changes: 20_000, parts: 5_000, points: 10_000, copied: 1_000, index: 1_000, coordinate: 10_000_000 } as const;

/** The document of a map: `lv95` for every Swiss map (a place has the same coordinates in each), else one per projection. */
export const roadsId = (projection: LocalFrame | undefined): string =>
  projection ? `local-${[projection.lat0, projection.lon0].map((v, i) => `${(v < 0 ? 'sw' : 'ne')[i]}${Math.abs(v).toFixed(5).replace('.', '-')}`).join('-')}` : 'lv95';

const newId = (letter: string): string =>
  `${letter}-${Date.now().toString(36)}-${Math.floor(Math.random() * 36 ** 6)
    .toString(36)
    .padStart(6, '0')}`;
export const newChangeId = (): string => newId('c');
export const newRevision = (): string => newId('r');

export const isStyleChange = (c: RoadChange): c is StyleChange => c.kind === 'style';

const isIndex = (v: unknown): v is number => Number.isInteger(v) && isNum(v, 0, LIMITS.index);
const isPoint = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every((c) => isNum(c, -LIMITS.coordinate, LIMITS.coordinate));

function checkStyle(c: Record<string, unknown>, path: string, p: Problems): void {
  for (const k of ['layout', 'surface', 'paint'] as const) if (!isIndex(c[k])) p.add(`${path}.${k}`, 'not an index');
  if (!Array.isArray(c.parts) || !c.parts.length || c.parts.length > LIMITS.parts) return p.add(`${path}.parts`, `not a list of 1–${LIMITS.parts}`);
  c.parts.forEach((s: unknown, i) => {
    const at = `${path}.parts[${i}]`;
    if (!isObj(s)) return p.add(at, 'not an object');
    if (!Array.isArray(s.line) || s.line.length < 2 || s.line.length > LIMITS.points || !s.line.every(isPoint)) p.add(`${at}.line`, `not 2–${LIMITS.points} [east, north, height] points`);
    if (typeof s.cls !== 'string' || s.cls.length > 40) p.add(`${at}.cls`, 'not a road class');
    if (!isIndex(s.flags)) p.add(`${at}.flags`, 'not flags');
    if (!isNum(s.phase, -LIMITS.coordinate, LIMITS.coordinate)) p.add(`${at}.phase`, 'not a distance');
  });
}

/** A roads document read from storage or about to be written; throws with every problem found. */
export function checkRoads(json: unknown): RoadsDoc {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid roads: not an object');
  if (!isFormat(json.format, ROADS_FORMAT)) p.add('format', `not "${ROADS_FORMAT}"`);
  if (json.version !== ROADS_VERSION) p.add('version', `not ${ROADS_VERSION} (this viewer reads version ${ROADS_VERSION})`);
  for (const k of ['id', 'revision'] as const) if (typeof json[k] !== 'string' || !isSlug(json[k])) p.add(k, 'not a slug');
  if (json.replaces !== undefined && (typeof json.replaces !== 'string' || !isSlug(json.replaces))) p.add('replaces', 'not a slug');
  if (!Array.isArray(json.copied) || json.copied.length > LIMITS.copied || !json.copied.every((k) => typeof k === 'string' && k.length <= 200)) p.add('copied', `not a list of at most ${LIMITS.copied} names`);
  if (!Array.isArray(json.changes) || json.changes.length > LIMITS.changes) p.add('changes', `not a list of at most ${LIMITS.changes}`);
  else {
    const ids = new Set<unknown>();
    json.changes.forEach((c: unknown, i) => {
      const path = `changes[${i}]`;
      if (!isObj(c)) return p.add(path, 'not an object');
      if (typeof c.id !== 'string' || !isSlug(c.id)) p.add(`${path}.id`, 'not a slug');
      if (ids.has(c.id)) p.add(`${path}.id`, 'twice');
      ids.add(c.id);
      if (typeof c.kind !== 'string' || !isSlug(c.kind)) p.add(`${path}.kind`, 'not a kind');
      if (c.kind === 'style') checkStyle(c, path, p);
    });
  }
  p.throwIfAny('roads');
  return { ...json, format: ROADS_FORMAT } as unknown as RoadsDoc;
}

/** The part of a styled stretch between `from` and `to` along its line; the pattern goes on where it was. */
export const partOfStyle = (s: StylePart, from: number, to: number): StylePart => ({ ...partOf(s, from, to), phase: s.phase + from });

/** The changes of a version 1 text of the browser, saved in a world with this origin; throws when it cannot be read. */
export function changesOfV1(text: string, o: Origin): StyleChange[] {
  const doc = JSON.parse(text) as { version?: unknown; spans?: unknown };
  if (doc?.version !== 1 || !Array.isArray(doc.spans)) throw new Error('not a version 1 road styles layer');
  const out: StyleChange[] = [];
  let end = 0;
  for (const s of doc.spans as Record<string, unknown>[]) {
    // the edge as it was: flags, class, length, then x, z and height of each point
    const [flags, cls, , ...points] = typeof s?.signature === 'string' ? s.signature.split(',').map(Number) : [];
    const { layout, surface, paint, lo, hi, offset, sign } = s as unknown as Style & { lo: number; hi: number; offset: number; sign: number };
    if (![layout, surface, paint, flags].every(isIndex) || !NAV_CLASSES[cls!] || points.length < 6 || points.length % 3 || !points.every(Number.isFinite) || ![lo, hi, offset].every(Number.isFinite) || lo < 0 || hi <= lo || Math.abs(sign) !== 1)
      throw new Error('not a road styles span');
    const line: Stretch['line'] = [];
    for (let i = 0; i < points.length; i += 3) line.push([o.e0 + points[i]!, o.n0 - points[i + 1]!, points[i + 2]!]);
    const stretch = partOf({ line, cls: NAV_CLASSES[cls!]!, flags: flags! }, lo, hi);
    if (sign < 0) stretch.line.reverse();
    const part: StylePart = { ...stretch, phase: offset + sign * (sign > 0 ? lo : hi) };
    // one selection made the spans whose pattern goes on; the next one starts at 0 again
    const last = out.at(-1);
    if (last && last.layout === layout && last.surface === surface && last.paint === paint && part.phase > end - 0.1) last.parts.push(part);
    else out.push({ id: newChangeId(), kind: 'style', layout, surface, paint, parts: [part] });
    end = part.phase + stretchLength(part);
  }
  return out;
}
