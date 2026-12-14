/**
 * Objects the player removed from the world in the race designers (pure
 * model and its store; no DOM, no three.js): buildings and trees for now,
 * other kinds later.
 *
 * - A record names the object (its kind, the id the tile data gives it if
 *   any, and always its position in LV95 east / north, plus the plan of a
 *   building or the species and planting rank of a tree), its scope (`map`:
 *   gone everywhere; `race`: a tree gone only while that race is edited,
 *   test-driven or raced) and a label for people (an address for buildings).
 * - Undelete does not erase a record: it sets `restoredAt`. "Remove again"
 *   (redo) clears it. `deletedAt` is the first deletion and never changes;
 *   `history` lists every delete, restore and redo with its time.
 * - Records are matched to the objects of the loaded tiles by id first, then
 *   by position within a tolerance per kind (`matchObjects`), so they survive
 *   a rebuild of the package as well as possible.
 * - Storage: one JSON document per kind in the user store's `removals`
 *   collection (`removals/buildings.json`, `removals/trees.json`), written
 *   whole after each change (`RemovalBook`).
 */
import { isIso, isNum, isObj, isSlug, Problems } from './race-model.ts';
import type { Species } from './trees.ts';
import type { UserStore } from './user-store.ts';

export const REMOVALS_FORMAT = 'village-twin-removals';
export const REMOVALS_VERSION = 1;

/** What was removed. Open: a new kind needs an entry in `KIND_LABELS`, a tolerance in `MATCH_TOLERANCE` and the code that hides it. */
export type RemovalKind = 'building' | 'tree' | (string & {});
export const KIND_LABELS: Readonly<Record<string, string>> = { building: 'Building', tree: 'Tree' };
/** Kinds this viewer can remove and hide. */
export const KNOWN_KINDS = ['building', 'tree'] as const;

/** `map`: removed everywhere, always; `race`: only while race `race` is edited, test-driven or raced. */
export type RemovalScope = 'map' | 'race';
export type RemovalAction = 'delete' | 'restore' | 'redo';

export interface RemovalEvent {
  action: RemovalAction;
  at: string;
}

/** A building's plan: its extent along east and north, and its outline (convex, LV95 [east, north]). */
export interface BuildingShape {
  w: number;
  d: number;
  ring?: [number, number][];
}

/** A tree as planted: species, size, rank and the planting grid cell it stands in. */
export interface TreeShape {
  species: Species;
  scale: number;
  rank: number;
  grid: [number, number];
}

export interface RemovalRecord {
  id: string;
  kind: RemovalKind;
  scope: RemovalScope;
  /** The race of a `race` scope. */
  race?: string;
  /** The object's centre (a tree: its trunk), LV95, m. */
  e: number;
  n: number;
  /** The object's id in the tile data (buildings: the building's id), when it has one. */
  ref?: string;
  building?: BuildingShape;
  tree?: TreeShape;
  label: string;
  /** The first deletion (never changed by restore or redo). */
  deletedAt: string;
  /** Set by an undelete, cleared by "remove again". */
  restoredAt?: string;
  history: RemovalEvent[];
}

export interface RemovalsDoc {
  format: typeof REMOVALS_FORMAT;
  version: number;
  /** The document's id: the kind's (`docId`). */
  id: string;
  kind: RemovalKind;
  records: RemovalRecord[];
}

export const LIMITS = {
  records: 5000,
  label: 160,
  history: 200,
  ring: 64,
  /** LV95 coordinates are 7 digits; any east / north within this range passes. */
  coordinate: { min: 0, max: 10_000_000 },
} as const;

/** Objects are the same when their positions are this close, m (a building's centre moves when its plan is redrawn; trees stand 1.3 m apart at the least). */
export const MATCH_TOLERANCE: Readonly<Record<string, number>> = { building: 3, tree: 0.75 };
export const matchTolerance = (kind: RemovalKind): number => MATCH_TOLERANCE[kind] ?? 1;

/** The store id of a kind's document: buildings, trees. */
export const docId = (kind: RemovalKind): string => `${kind}s`;

export const isActive = (r: RemovalRecord): boolean => r.restoredAt === undefined;

/** Whether the record removes its object now: active, and from the map or the race in play (`race`: the race edited, test-driven or raced). */
export const appliesTo = (r: RemovalRecord, race: string | undefined): boolean => isActive(r) && (r.scope === 'map' || (race !== undefined && r.race === race));

// ---------------------------------------------------------------- validation

function checkRecord(v: unknown, path: string, p: Problems): void {
  if (!isObj(v)) return p.add(path, 'not an object');
  if (typeof v.id !== 'string' || !isSlug(v.id)) p.add(`${path}.id`, 'not a slug');
  if (typeof v.kind !== 'string' || !isSlug(v.kind)) p.add(`${path}.kind`, 'not a kind');
  if (v.scope !== 'map' && v.scope !== 'race') p.add(`${path}.scope`, 'not map or race');
  if (v.scope === 'race' && (typeof v.race !== 'string' || !isSlug(v.race))) p.add(`${path}.race`, 'not a race id');
  const c = LIMITS.coordinate;
  if (!isNum(v.e, c.min, c.max)) p.add(`${path}.e`, 'not an LV95 east');
  if (!isNum(v.n, c.min, c.max)) p.add(`${path}.n`, 'not an LV95 north');
  if (v.ref !== undefined && (typeof v.ref !== 'string' || v.ref.length > 80)) p.add(`${path}.ref`, 'not an id');
  if (v.building !== undefined) {
    const b = v.building;
    if (!isObj(b) || !isNum(b.w, 0, 2000) || !isNum(b.d, 0, 2000)) p.add(`${path}.building`, 'not { w, d }');
    else if (b.ring !== undefined && (!Array.isArray(b.ring) || b.ring.length > LIMITS.ring || !b.ring.every((q) => Array.isArray(q) && q.length === 2 && isNum(q[0], c.min, c.max) && isNum(q[1], c.min, c.max)))) p.add(`${path}.building.ring`, `not at most ${LIMITS.ring} [east, north] points`);
  }
  if (v.tree !== undefined) {
    const t = v.tree;
    if (!isObj(t) || (t.species !== 'broadleaf' && t.species !== 'conifer') || !isNum(t.scale, 0, 10) || !isNum(t.rank, 0, 1) || !Array.isArray(t.grid) || t.grid.length !== 2 || !t.grid.every((g) => Number.isInteger(g))) p.add(`${path}.tree`, 'not { species, scale, rank, grid }');
  }
  if (typeof v.label !== 'string' || v.label.length > LIMITS.label) p.add(`${path}.label`, `not a text of at most ${LIMITS.label} characters`);
  if (!isIso(v.deletedAt)) p.add(`${path}.deletedAt`, 'not a date');
  if (v.restoredAt !== undefined && !isIso(v.restoredAt)) p.add(`${path}.restoredAt`, 'not a date');
  if (!Array.isArray(v.history) || v.history.length < 1 || v.history.length > LIMITS.history) p.add(`${path}.history`, `not a list of 1–${LIMITS.history} events`);
  else
    v.history.forEach((h, i) => {
      if (!isObj(h) || (h.action !== 'delete' && h.action !== 'restore' && h.action !== 'redo') || !isIso(h.at)) p.add(`${path}.history[${i}]`, 'not { action: delete | restore | redo, at }');
    });
}

/** A removals document read from storage or about to be written; throws with every problem found. */
export function checkRemovals(json: unknown): RemovalsDoc {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid removals: not an object');
  if (json.format !== REMOVALS_FORMAT) p.add('format', `not "${REMOVALS_FORMAT}"`);
  if (!isNum(json.version, 1, 1)) p.add('version', 'not 1 (this viewer reads version 1)');
  if (typeof json.id !== 'string' || !isSlug(json.id)) p.add('id', 'not a slug');
  if (typeof json.kind !== 'string' || !isSlug(json.kind)) p.add('kind', 'not a kind');
  else if (json.id !== docId(json.kind)) p.add('id', `not ${docId(json.kind)} (the kind's document)`);
  if (!Array.isArray(json.records) || json.records.length > LIMITS.records) p.add('records', `not a list of at most ${LIMITS.records}`);
  else {
    json.records.forEach((r, i) => {
      checkRecord(r, `records[${i}]`, p);
      if (isObj(r) && r.kind !== json.kind) p.add(`records[${i}].kind`, 'not the document\'s kind');
    });
    const ids = new Set<unknown>();
    for (const r of json.records) {
      const id = isObj(r) ? r.id : undefined;
      if (ids.has(id)) p.add('records', `id ${String(id)} twice`);
      ids.add(id);
    }
  }
  p.throwIfAny('removals');
  return json as unknown as RemovalsDoc;
}

export const emptyDoc = (kind: RemovalKind): RemovalsDoc => ({ format: REMOVALS_FORMAT, version: REMOVALS_VERSION, id: docId(kind), kind, records: [] });

// ---------------------------------------------------------------- records

/** What identifies a new removal (the rest is filled in). */
export type RemovalInput = Pick<RemovalRecord, 'kind' | 'scope' | 'e' | 'n' | 'label'> & Partial<Pick<RemovalRecord, 'race' | 'ref' | 'building' | 'tree'>>;

/** A record id: the kind's letter, the time and a random tail. */
export function newRemovalId(kind: RemovalKind, now: Date, rand: () => number = Math.random): string {
  const tail = Math.floor(rand() * 36 ** 5)
    .toString(36)
    .padStart(5, '0');
  return `${kind.replace(/[^a-z0-9]/g, '').slice(0, 1) || 'x'}-${now.getTime().toString(36)}-${tail}`;
}

const round = (v: number, step: number) => Math.round(v / step) * step;

export function newRemoval(input: RemovalInput, now: Date, rand?: () => number): RemovalRecord {
  const at = now.toISOString();
  const r: RemovalRecord = { id: newRemovalId(input.kind, now, rand), kind: input.kind, scope: input.scope, e: round(input.e, 0.01), n: round(input.n, 0.01), label: input.label.slice(0, LIMITS.label), deletedAt: at, history: [{ action: 'delete', at }] };
  if (input.scope === 'race' && input.race) r.race = input.race;
  if (input.ref !== undefined) r.ref = input.ref;
  if (input.building) r.building = input.building;
  if (input.tree) r.tree = input.tree;
  return r;
}

/** Undelete: marks the record restored (it stays, with its first `deletedAt`). Unchanged when it is restored already. */
export function restoreRemoval(r: RemovalRecord, now: Date): RemovalRecord {
  if (!isActive(r)) return r;
  const at = now.toISOString();
  return { ...r, restoredAt: at, history: [...r.history, { action: 'restore' as const, at }].slice(-LIMITS.history) };
}

/** Remove again: clears `restoredAt`, keeps `deletedAt`. Unchanged when it is removed already. */
export function redoRemoval(r: RemovalRecord, now: Date): RemovalRecord {
  if (isActive(r)) return r;
  const { restoredAt: _, ...rest } = r;
  return { ...rest, history: [...r.history, { action: 'redo' as const, at: now.toISOString() }].slice(-LIMITS.history) };
}

/** Planar distance between a record and an LV95 point, m. */
export const distanceTo = (r: Pick<RemovalRecord, 'e' | 'n'>, e: number, n: number): number => Math.hypot(r.e - e, r.n - n);

/** The record of the same object in the same scope (the same id in the tile data, else within the kind's tolerance), if any. */
export function findSame(records: readonly RemovalRecord[], probe: Pick<RemovalRecord, 'kind' | 'scope' | 'e' | 'n'> & { race?: string; ref?: string }): RemovalRecord | undefined {
  const same = records.filter((r) => r.kind === probe.kind && r.scope === probe.scope && (probe.scope === 'map' || r.race === probe.race));
  if (probe.ref !== undefined) {
    const byRef = same.find((r) => r.ref === probe.ref);
    if (byRef) return byRef;
  }
  let best: RemovalRecord | undefined;
  let bestD = matchTolerance(probe.kind);
  for (const r of same) {
    // two different ids are two different objects, however close
    if (probe.ref !== undefined && r.ref !== undefined && r.ref !== probe.ref) continue;
    const d = distanceTo(r, probe.e, probe.n);
    if (d <= bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

/** Something to match: an id if known, and a position (any frame, the same for both sides). */
export interface Matchable {
  ref?: string;
  x: number;
  z: number;
}

/**
 * Pairs wanted objects (records) with candidates (the objects of a loaded
 * tile): by id first, then each remaining wanted one with the nearest free
 * candidate within `tolerance` (a candidate whose id another record names is
 * not taken by position). Returns, per wanted index, the candidate index or -1.
 */
export function matchObjects(wanted: readonly Matchable[], candidates: readonly Matchable[], tolerance: number): number[] {
  const out = wanted.map(() => -1);
  const taken = new Set<number>();
  const byRef = new Map<string, number>();
  candidates.forEach((c, i) => c.ref !== undefined && byRef.set(c.ref, i));
  const named = new Set(wanted.flatMap((w) => (w.ref !== undefined && byRef.has(w.ref) ? [byRef.get(w.ref)!] : [])));
  wanted.forEach((w, i) => {
    const c = w.ref !== undefined ? byRef.get(w.ref) : undefined;
    if (c !== undefined && !taken.has(c)) {
      out[i] = c;
      taken.add(c);
    }
  });
  wanted.forEach((w, i) => {
    if (out[i] !== -1) return;
    let best = -1;
    let bestD = tolerance;
    candidates.forEach((c, j) => {
      if (taken.has(j) || named.has(j)) return;
      const d = Math.hypot(c.x - w.x, c.z - w.z);
      if (d <= bestD) {
        bestD = d;
        best = j;
      }
    });
    if (best >= 0) {
      out[i] = best;
      taken.add(best);
    }
  });
  return out;
}

// ---------------------------------------------------------------- the book

/** How to take back a change right after it: the record as it was before (none: it was new). */
export interface RemovalUndo {
  id: string;
  kind: RemovalKind;
  before: RemovalRecord | undefined;
}

/**
 * The removal records of every kind, loaded from and saved to the user store
 * (one document per kind, saved whole after each change, one save at a time
 * per kind). Listeners hear every change.
 */
export class RemovalBook {
  private readonly store: UserStore;
  private readonly now: () => Date;
  private docs = new Map<string, RemovalsDoc>();
  private readonly listeners = new Set<() => void>();
  private readonly saving = new Map<string, Promise<void>>();
  private loaded: Promise<void> | undefined;
  /** The last save error ('' none). */
  error = '';

  constructor(store: UserStore, now: () => Date = () => new Date()) {
    this.store = store;
    this.now = now;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** Loads every kind's document (once; again with `force`). A document that does not validate is left alone (and not overwritten). */
  load(force = false): Promise<void> {
    if (this.loaded && !force) return this.loaded;
    this.loaded = (async () => {
      const ids = new Set((await this.store.list('removals')).map((e) => e.id));
      const docs = new Map<string, RemovalsDoc>();
      for (const id of ids) {
        try {
          const d = await this.store.get<RemovalsDoc>('removals', id);
          if (d) docs.set(d.kind, checkRemovals(d));
        } catch (err) {
          console.warn(`[removals] ${id}:`, err);
          this.error = `removals/${id} could not be read: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      this.docs = docs;
      this.emit();
    })();
    return this.loaded;
  }

  /** Every record, newest deletion first. */
  records(): RemovalRecord[] {
    return [...this.docs.values()].flatMap((d) => d.records).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /** The records of one kind (in file order). */
  of(kind: RemovalKind): readonly RemovalRecord[] {
    return this.docs.get(kind)?.records ?? [];
  }

  get(id: string): RemovalRecord | undefined {
    for (const d of this.docs.values()) {
      const r = d.records.find((x) => x.id === id);
      if (r) return r;
    }
    return undefined;
  }

  /** Replaces (or adds, or with `undefined` drops) one record and saves its kind. */
  private async put(kind: RemovalKind, id: string, next: RemovalRecord | undefined): Promise<void> {
    const doc = this.docs.get(kind) ?? emptyDoc(kind);
    const records = doc.records.filter((r) => r.id !== id);
    if (next) {
      const i = doc.records.findIndex((r) => r.id === id);
      records.splice(i < 0 ? records.length : i, 0, next);
    }
    const nextDoc: RemovalsDoc = { ...doc, records };
    this.docs.set(kind, nextDoc);
    this.emit();
    await this.save(kind);
  }

  /** Saves a kind's document as it is when its turn comes (saves of one kind run one after another). */
  private save(kind: RemovalKind): Promise<void> {
    const prev = this.saving.get(kind) ?? Promise.resolve();
    const run = prev.then(async () => {
      const doc = this.docs.get(kind);
      if (!doc) return;
      try {
        await this.store.put('removals', doc.id, doc);
        this.error = '';
      } catch (err) {
        this.error = `Removed objects could not be saved: ${err instanceof Error ? err.message : String(err)}`;
        console.error('[removals]', err);
        this.emit();
        throw err;
      }
    });
    this.saving.set(
      kind,
      run.catch(() => undefined),
    );
    return run;
  }

  /**
   * Removes an object: a new record, or "remove again" of the restored
   * record of the same object and scope (keeping its first `deletedAt`).
   * Returns the record and how to undo it; undefined when it is removed already.
   */
  async remove(input: RemovalInput): Promise<{ record: RemovalRecord; undo: RemovalUndo } | undefined> {
    const same = findSame(this.of(input.kind), input);
    if (same && isActive(same)) return undefined;
    const record = same ? redoRemoval(same, this.now()) : newRemoval(input, this.now());
    if (same && input.ref !== undefined && same.ref === undefined) record.ref = input.ref;
    await this.put(record.kind, record.id, record);
    return { record, undo: { id: record.id, kind: record.kind, before: same } };
  }

  /** Undelete. */
  async restore(id: string): Promise<RemovalUndo | undefined> {
    const r = this.get(id);
    if (!r || !isActive(r)) return undefined;
    await this.put(r.kind, id, restoreRemoval(r, this.now()));
    return { id, kind: r.kind, before: r };
  }

  /** Remove again (redo). */
  async redo(id: string): Promise<RemovalUndo | undefined> {
    const r = this.get(id);
    if (!r || isActive(r)) return undefined;
    await this.put(r.kind, id, redoRemoval(r, this.now()));
    return { id, kind: r.kind, before: r };
  }

  /** Takes back a change made just before: the record as it was (a new one is dropped). */
  async undo(u: RemovalUndo): Promise<void> {
    await this.put(u.kind, u.id, u.before);
  }

  /** Fills in the tile data's id of a record found by its position (it then matches by id after a rebuild too). */
  async resolve(id: string, ref: string): Promise<void> {
    const r = this.get(id);
    if (!r || r.ref !== undefined) return;
    await this.put(r.kind, id, { ...r, ref });
  }

  /** A duplicated race gets the race-only removals of the race it was copied from (as new records). */
  async copyRace(from: string, to: string): Promise<number> {
    let n = 0;
    for (const kind of [...this.docs.keys()]) {
      const copies = this.of(kind)
        .filter((r) => r.scope === 'race' && r.race === from && isActive(r))
        .map((r) => {
          const { id: _, deletedAt: _d, history: _h, restoredAt: _r, ...rest } = r;
          return newRemoval({ ...rest, race: to }, this.now());
        });
      if (!copies.length) continue;
      const doc = this.docs.get(kind)!;
      this.docs.set(kind, { ...doc, records: [...doc.records, ...copies] });
      n += copies.length;
      await this.save(kind);
    }
    if (n) this.emit();
    return n;
  }
}
