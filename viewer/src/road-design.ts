/**
 * Road styles: the choice of surfaces and markings, the stretch between points on the map (`selection`), and the layer
 * of the player's changes (`DesignLayer`): read from and saved to the user store or a host's storage (road-changes.ts
 * has the format), and laid on the road graph of today.
 */
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import { t } from './locale.ts';
import { changesOfV1, checkRoads, isCrossingChange, isStyleChange, newChangeId, newRevision, partOfStyle, roadsId, ROADS_FORMAT, ROADS_VERSION, type RoadChange, type RoadsDoc, type Style, type StyleChange, type StylePart } from './road-changes.ts';
import { findStretch, stretchLength, stretchOf, type Found, type Origin, type Stretch } from './road-place.ts';
import { designPath, type NavGraph, type RoutePiece, type Snap } from './route.ts';
import { sha256Plain } from './sha256.ts';
import { assertReplaces, type UserStore } from './user-store.ts';

/** The surfaces, markings and layouts by index (the saved changes keep the index: add new ones at the end); names for the player: `edit.road.surface.<id>` and so on. */
export const surfaces = ['freshAsphalt', 'wornAsphalt', 'dirt', 'gravel', 'cobbles', 'setts', 'fanSetts', 'slabs'] as const;
export const markings = ['none', 'dashedCentre', 'centreEdges', 'solidCentreEdges', 'edges', 'twoLanes', 'threeLanes'] as const;
/** A layout: its id, surface and marking. */
export const layouts = [
  ['cantonal', 0, 2],
  ['village', 0, 0],
  ['wornRural', 1, 0],
  ['country', 1, 1],
  ['motorway2', 0, 5],
  ['motorway3', 0, 6],
] as const;
/** A piece of an edge of the loaded road graph with a style on it. */
export interface Span extends Style {
  edge: number;
  lo: number;
  hi: number;
  /** Pattern distance at graph distance zero, and direction along the selected route. */
  offset: number;
  sign: number;
}

export function selection(g: NavGraph, points: Snap[], style: Style): Span[] | undefined {
  const paths: Span[] = [];
  let length = 0;
  const previous: RoutePiece[] = [];
  for (let i = 1; i < points.length; i++) {
    const parts = designPath(g, points[i - 1]!, points[i]!, previous);
    if (!parts?.length) return undefined;
    previous.push(...parts);
    for (const { edge, d0, d1, forward } of parts) {
      const sign = forward ? 1 : -1;
      const lo = Math.min(d0, d1),
        hi = Math.max(d0, d1);
      if (paths.some((p) => p.edge === edge && p.lo < hi && p.hi > lo)) return undefined;
      paths.push({ ...style, edge, lo, hi, offset: length - sign * d0, sign });
      length += hi - lo;
    }
  }
  return paths;
}

/** The spans with a path on top: what it covers is cut out of them, retaining the phase on both remaining pieces. */
export function edit(previous: readonly Span[], path: readonly Span[]): Span[] {
  const byEdge = new Map<number, Span[]>();
  for (const p of path) byEdge.set(p.edge, [...(byEdge.get(p.edge) ?? []), p]);
  return previous
    .flatMap((s) => {
      let pieces = [s];
      for (const p of byEdge.get(s.edge) ?? [])
        pieces = pieces.flatMap((q) => (p.lo >= q.hi || p.hi <= q.lo ? [q] : [...(p.lo > q.lo ? [{ ...q, hi: p.lo }] : []), ...(p.hi < q.hi ? [{ ...q, lo: p.hi }] : [])]));
      return pieces;
    })
    .concat(path);
}

/** Pieces of a stretch shorter than this are dropped when a change is cut, m. */
const SLIVER = 0.05;
/** … and those up to this long that have no road any more (the road got a little shorter): nobody could select them, m. */
const REMAINDER = 5;

const places = new WeakMap<NavGraph, WeakMap<Stretch, Found[]>>();
/** Where a saved stretch lies on the graph; asked again for the same two (each click on the map), the same answer. */
export function placeOf(g: NavGraph, o: Origin, part: Stretch): Found[] {
  let known = places.get(g);
  if (!known) places.set(g, (known = new WeakMap()));
  let found = known.get(part);
  if (!found) known.set(part, (found = findStretch(g, o, part)));
  return found;
}

/** What is left of a styled stretch without the path; the stretch itself when they do not meet. */
function cut(g: NavGraph, o: Origin, part: StylePart, path: readonly Span[]): StylePart[] {
  const placed = placeOf(g, o, part);
  const out: [number, number][] = [];
  for (const f of placed)
    for (const p of path) {
      if (p.edge !== f.edge) continue;
      const [lo, hi] = [Math.max(p.lo, f.lo), Math.min(p.hi, f.hi)];
      if (hi <= lo) continue;
      const along = (d: number): number => f.from + ((f.forward ? d - f.lo : f.hi - d) * (f.to - f.from)) / (f.hi - f.lo);
      out.push([Math.min(along(lo), along(hi)), Math.max(along(lo), along(hi))]);
    }
  if (!out.length) return [part];
  const rest: StylePart[] = [];
  let from = 0;
  for (const [a, b] of [...out.sort((x, y) => x[0] - y[0]), [stretchLength(part), Infinity] as const]) {
    const onRoad = placed.some((f) => Math.min(a, f.to) - Math.max(from, f.from) > SLIVER);
    if (a - from > (onRoad ? SLIVER : REMAINDER)) rest.push(partOfStyle(part, from, a));
    from = Math.max(from, b);
  }
  return rest;
}

const withParts = (c: StyleChange, parts: StylePart[]): StyleChange[] => (parts.length ? [{ ...c, parts }] : []);

/** The changes with a path cut out of them (`reset`), or with it as a new change on top. Changes it does not touch stay as they are. */
export function changePath(g: NavGraph, o: Origin, changes: readonly RoadChange[], path: readonly Span[], reset = false): RoadChange[] {
  const rest = changes.flatMap((c) => {
    if (!isStyleChange(c)) return [c];
    const parts = c.parts.flatMap((s) => cut(g, o, s, path));
    return parts.length === c.parts.length && parts.every((s, i) => s === c.parts[i]) ? [c] : withParts(c, parts);
  });
  const first = path[0];
  if (reset || !first) return rest;
  const { layout, surface, paint } = first;
  const parts = path.map((p) => ({ ...stretchOf(g, o, p.edge, p.lo, p.hi, p.sign > 0), phase: p.offset + p.sign * (p.sign > 0 ? p.lo : p.hi) }));
  const added: StyleChange = { id: newChangeId(), kind: 'style', layout, surface, paint, parts };
  return [...rest, added];
}

/** Whether this engine can draw the style (a newer one may have saved a surface or marking it does not have). */
export const drawable = (c: RoadChange): c is StyleChange => isStyleChange(c) && !!layouts[c.layout] && !!surfaces[c.surface] && !!markings[c.paint];

/** Where a change lies on the graph, the pieces of all its stretches in order. */
export const changePlaces = (g: NavGraph, o: Origin, c: StyleChange): Found[] => c.parts.flatMap((part) => placeOf(g, o, part));

/** The change that shows at a point of a road: the latest one there. */
export function changeAt(g: NavGraph, o: Origin, changes: readonly RoadChange[], at: Pick<Snap, 'edge' | 'along'>): StyleChange | undefined {
  return changes.findLast((c): c is StyleChange => drawable(c) && changePlaces(g, o, c).some((f) => f.edge === at.edge && f.lo <= at.along && f.hi >= at.along));
}

/** The changes with another style for one of them; its stretches and its place in the order stay. */
export const restyle = (changes: readonly RoadChange[], id: string, { layout, surface, paint }: Style): RoadChange[] => changes.map((c) => (c.id === id && isStyleChange(c) ? { ...c, layout, surface, paint } : c));

/** The changes on the roads of today. */
export interface Laid {
  spans: Span[];
  /** Stretches (of styles and of crossings) whose road is gone: the map covers the place, and no road is there. */
  gone: ReadonlySet<Stretch>;
}

/** Lays the changes on a road graph, the later ones on top. `covers`: whether the graph has the roads of this point (a stretch outside is not gone). */
export function layChanges(g: NavGraph, o: Origin, changes: readonly RoadChange[], covers: (x: number, z: number) => boolean): Laid {
  const spans = new Map<number, Span[]>();
  const gone = new Set<Stretch>();
  /** Where a stretch lies, noted when its road is gone. */
  const find = (part: Stretch): Found[] => {
    const found = placeOf(g, o, part);
    if (!found.length && [part.line[0]!, part.line.at(-1)!].every(([e, n]) => covers(e - o.e0, o.n0 - n))) gone.add(part);
    return found;
  };
  for (const c of changes) {
    if (isCrossingChange(c)) find(c.at);
    if (!drawable(c)) continue;
    const { layout, surface, paint } = c;
    const own = new Map<number, Span[]>();
    for (const part of c.parts) {
      for (const f of find(part)) {
        const sign = f.forward ? 1 : -1;
        own.set(f.edge, [...(own.get(f.edge) ?? []), { layout, surface, paint, edge: f.edge, lo: f.lo, hi: f.hi, offset: part.phase + f.from - sign * (f.forward ? f.lo : f.hi), sign }]);
      }
    }
    for (const [edge, path] of own) spans.set(edge, edit(spans.get(edge) ?? [], path));
  }
  return { spans: [...spans.values()].flat(), gone };
}

/** Road changes kept as a text in a storage of the page or the host, one per `mapId`. Without `setItem` they are only shown. */
export interface RoadStorage {
  mapId: string;
  storage: Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'setItem'>>;
}
/** Road changes kept in a user store (collection `roads`). */
export interface RoadStore {
  store: UserStore;
  /** Where they were kept before (`{ mapId, storage }`, also by version 1 of the format): copied into the store once, and left there. */
  copyFrom?: RoadStorage;
}

/** The world the changes are for: its origin, and its projection when it is not in LV95. */
export interface RoadFrame {
  origin: Origin;
  projection?: LocalFrame;
}

/** Where the document is: read whole, written whole. */
interface Shelf {
  read(): Promise<RoadsDoc | undefined>;
  write?(doc: RoadsDoc): Promise<void>;
}

const KEY = 'yourmap.roads.';

/** The key of the document `id` of a map: a host may use one map id for maps with other projections. */
const keyOf = (mapId: string, id: string): string => KEY + JSON.stringify([mapId, id]);

const hashOf = (text: string): string => Array.from(sha256Plain(new TextEncoder().encode(text)).subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');

function storageShelf({ mapId, storage }: RoadStorage, id: string): Shelf {
  const key = keyOf(mapId, id);
  const read = (): RoadsDoc | undefined => {
    const text = storage.getItem(key);
    return text === null ? undefined : checkRoads(JSON.parse(text));
  };
  return {
    read: async () => read(),
    ...(storage.setItem
      ? {
          write: async (doc) => {
            assertReplaces(read(), doc);
            storage.setItem!(key, JSON.stringify(doc));
          },
        }
      : {}),
  };
}

/** The version 1 texts of a map in a storage, the one of this origin last (it was the one shown): it, and of the other start blocks of a Swiss map where the storage can list its keys. */
function oldTexts({ mapId, storage }: RoadStorage, { origin, projection }: RoadFrame): { name: string; text: string; origin: Origin }[] {
  const here = JSON.stringify([mapId, origin.e0, origin.n0]);
  const origins = new Map<string, Origin>();
  const { length, key } = storage as Partial<Storage>;
  if (!projection && typeof length === 'number' && typeof key === 'function')
    for (let i = 0; i < length; i++) {
      const k = key.call(storage, i);
      if (!k?.startsWith(KEY)) continue;
      try {
        const [id, e0, n0] = JSON.parse(k.slice(KEY.length)) as unknown[];
        // maps outside Switzerland count from 5,500,000 east (tools/lib/tmerc.ts), beyond every LV95 east
        if (id === mapId && typeof e0 === 'number' && typeof n0 === 'number' && e0 < 3_000_000 && k !== KEY + here) origins.set(k.slice(KEY.length), { e0, n0 });
      } catch {
        // not a key of ours
      }
    }
  return [...origins, [here, origin] as const].flatMap(([k, o]) => {
    const text = storage.getItem(KEY + k);
    if (text === null) return [];
    return [{ name: `${o.e0},${o.n0}:${hashOf(text)}`, text, origin: o }];
  });
}

const UNDO_LIMIT = 50;

/** The player's road changes: loaded once (`open`), saved whole after each change, with undo for the visit. */
export class DesignLayer {
  private readonly shelf: Shelf;
  readonly frame: RoadFrame;
  private doc: RoadsDoc;
  /** The revision last read or written here (none: there is no document yet). */
  private revision: string | undefined;
  undo: RoadChange[][] = [];
  redo: RoadChange[][] = [];
  error = '';
  /** What the player should know about the copy of older styles. */
  notice = '';
  /** Another tab or host wrote the changes since they were read: saving would overwrite that. */
  conflict = false;

  private constructor(shelf: Shelf, frame: RoadFrame) {
    this.shelf = shelf;
    this.frame = frame;
    this.doc = { format: ROADS_FORMAT, version: ROADS_VERSION, id: roadsId(frame.projection), revision: newRevision(), copied: [], changes: [] };
  }

  /** Reads the changes, and copies those of version 1 into the document. Never rejects: a problem is in `error`. */
  static async open(options: RoadStorage | RoadStore, frame: RoadFrame): Promise<DesignLayer> {
    const inStore = 'store' in options;
    const id = roadsId(frame.projection);
    const shelf: Shelf = inStore ? { read: () => options.store.get<RoadsDoc>('roads', id), write: (doc) => options.store.put('roads', id, doc) } : storageShelf(options, id);
    const layer = new DesignLayer(shelf, frame);
    try {
      await layer.read();
      // another tab may copy at the same time: read what it wrote and look again
      for (let tries = 0; tries < 3 && !(await layer.copyOld(options)); tries++) await layer.read();
    } catch (err) {
      console.warn('[road styles]', err);
      layer.error = t('edit.road.unreadable');
    }
    return layer;
  }

  private async read(): Promise<void> {
    const doc = await this.shelf.read();
    if (doc && doc.id !== this.doc.id) throw new Error(`the road styles of ${doc.id}, not of ${this.doc.id}`);
    if (doc) this.doc = checkRoads(doc);
    this.revision = doc?.revision;
  }

  /**
   * Adds what a storage of the page has and was not copied yet, under the changes made since: the document of this
   * version when the host moves from the storage to a store, and under it the texts of version 1. False: another tab
   * saved meanwhile.
   */
  private async copyOld(options: RoadStorage | RoadStore): Promise<boolean> {
    const from = 'store' in options ? options.copyFrom : options;
    if (!from) return true;
    const copied = new Set(this.doc.copied);
    let newer: RoadChange[] = [];
    let lost = false;
    const text = 'store' in options ? from.storage.getItem(keyOf(from.mapId, this.doc.id)) : null;
    const name = text === null ? '' : `v${ROADS_VERSION}:${hashOf(text)}`;
    if (text !== null && !copied.has(name)) {
      copied.add(name);
      try {
        const doc = checkRoads(JSON.parse(text));
        const known = new Set(this.changes.map((c) => c.id));
        newer = doc.changes.filter((c) => !known.has(c.id));
        // what it had copied itself (and the player may have reset since)
        for (const k of doc.copied) copied.add(k);
      } catch (err) {
        console.warn('[road styles] the styles in the browser cannot be read, they stay there:', err);
        lost = true;
      }
    }
    const older: RoadChange[] = [];
    for (const old of oldTexts(from, this.frame)) {
      if (copied.has(old.name)) continue;
      copied.add(old.name);
      try {
        const read = changesOfV1(old.text, old.origin);
        older.push(...read.changes);
        lost ||= read.lost > 0;
      } catch (err) {
        console.warn('[road styles] an old layer in the browser cannot be read, it stays there:', err);
        lost = true;
      }
    }
    if (lost) this.notice = t('edit.road.copyIncomplete');
    if (copied.size === this.doc.copied.length) return true;
    const next = { ...this.doc, copied: [...copied], changes: [...older, ...newer, ...this.doc.changes] };
    const saved = this.shelf.write ? await this.write(next) : 'failed';
    if (saved === 'conflict') return false;
    // not written (read-only, or no space): shown all the same, and written with the next change
    if (saved === 'failed') this.doc = next;
    return true;
  }

  /** Writes the document made from the revision read last. */
  private async write(next: RoadsDoc): Promise<'saved' | 'conflict' | 'failed'> {
    const { replaces: _, ...rest } = next;
    const doc: RoadsDoc = { ...rest, revision: newRevision(), ...(this.revision ? { replaces: this.revision } : {}) };
    try {
      // a host's store may not compare the revisions itself
      assertReplaces(await this.shelf.read(), doc);
      await this.shelf.write!(doc);
    } catch (err) {
      const there = await this.shelf.read().catch(() => undefined);
      // written, only the answer was lost
      if (there?.revision !== doc.revision) {
        console.warn('[road styles] not saved:', err);
        return there && there.revision !== this.revision ? 'conflict' : 'failed';
      }
    }
    this.doc = doc;
    this.revision = doc.revision;
    return 'saved';
  }

  get changes(): readonly RoadChange[] {
    return this.doc.changes;
  }
  get writable(): boolean {
    return !!this.shelf.write && !this.error;
  }

  /** Saves the changes; false (and nothing changed here) when that failed or another tab saved meanwhile (`conflict`). */
  async save(next: RoadChange[], action: 'apply' | 'undo' | 'redo' = 'apply'): Promise<boolean> {
    if (!this.writable) return false;
    const before = this.doc.changes;
    const result = await this.write({ ...this.doc, changes: next });
    if (result === 'conflict') this.conflict = true;
    if (result !== 'saved') return false;
    if (action === 'undo') this.undo.pop();
    if (action === 'redo') this.redo.pop();
    if (action === 'apply') this.redo = [];
    const history = action === 'undo' ? this.redo : this.undo;
    history.push(before);
    if (history.length > UNDO_LIMIT) history.shift();
    return true;
  }

  /** The changes without the stretches whose road is gone. */
  without(gone: ReadonlySet<Stretch>): RoadChange[] {
    return this.changes.filter((c) => !isCrossingChange(c) || !gone.has(c.at)).flatMap((c) => (isStyleChange(c) && c.parts.some((s) => gone.has(s)) ? withParts(c, c.parts.filter((s) => !gone.has(s))) : [c]));
  }
}
