/**
 * User-made data (races, drafts, best times, ghosts, removed objects, road styles, placed objects, local players, the place of the house, benchmark reports and routes) behind one interface,
 * `UserStore`, so a database can replace the files later. Today's backend
 * is `HttpUserStore`: the viewer's own server keeps JSON files in a private
 * folder (viewer/user-storage.ts, `USER_DIR`, default `data/user`).
 * `MemoryUserStore` is for tests.
 *
 * Every object is a JSON document of one collection with a slug id; each
 * collection has a validator (shared with the server) and a size limit.
 */
import { checkBenchmark } from './benchmark-format.ts';
import { checkGhost } from './ghost.ts';
import { checkHousePlace } from './house-place.ts';
import { assertReplaces } from './map-doc.ts';
import { checkObjects } from './object-doc.ts';
import { checkPlayers } from './players.ts';
import { checkRace, checkResult, isSlug, type RaceDoc } from './race-model.ts';
import { boxText, checkDigest, inQuery, raceDigest, type RaceDigest, type RaceQuery } from './race-summary.ts';
import { checkRemovals } from './removals.ts';
import { checkRoads } from './road-changes.ts';

export const COLLECTIONS = {
  /** Saved races. */
  races: { check: checkRace, maxBytes: 512 * 1024 },
  /** Autosaved drafts of races being edited (same format, saved without asking). */
  drafts: { check: checkRace, maxBytes: 512 * 1024 },
  /** Best time, splits and the last runs of a race per local player (id: the race's id). */
  results: { check: checkResult, maxBytes: 8 * 1024 * 1024 },
  /** The ghost of a race's best run with a vehicle (id: the race's id for the car, see ghost.ts `ghostId`). */
  ghosts: { check: checkGhost, maxBytes: 1024 * 1024 },
  /** Objects removed from the world, one document per kind (id: buildings, trees; removals.ts). */
  removals: { check: checkRemovals, maxBytes: 4 * 1024 * 1024 },
  /** Road styles, one document per map (id: lv95 for the Swiss maps, see map-doc.ts `mapDocId`). Its saves name the revision they replace (`assertReplaces`). */
  roads: { check: checkRoads, maxBytes: 8 * 1024 * 1024 },
  /** Objects placed on the map, one document per map (id: lv95 for the Swiss maps, like `roads`). Its saves name the revision they replace too. */
  objects: { check: checkObjects, maxBytes: 8 * 1024 * 1024 },
  /** The local players and the current driver, one document (id: local; players.ts). Stays on this computer. */
  players: { check: checkPlayers, maxBytes: 64 * 1024 },
  /** Frame reports of the benchmark and of recordings while playing (benchmark-report.ts; id: the kind and the time). */
  benchmarks: { check: checkBenchmark, maxBytes: 4 * 1024 * 1024 },
  /** Routes recorded while playing, in the ghost format, to run again in the benchmark (id: the recording's). */
  routes: { check: checkGhost, maxBytes: 1024 * 1024 },
  /** Where the player put a house by hand (id: the house package's, house-place.ts `houseId`). Private: a real position. */
  houses: { check: checkHousePlace, maxBytes: 4 * 1024 },
} as const;

export type Collection = keyof typeof COLLECTIONS;
export const isCollection = (s: string): s is Collection => Object.hasOwn(COLLECTIONS, s);

/** What a list returns per object: its id, size and last change (ms since 1970). */
export interface StoredEntry {
  id: string;
  bytes: number;
  modified: number;
}

export interface UserStore {
  list(collection: Collection): Promise<StoredEntry[]>;
  /** The document, or undefined when there is none. Validated. */
  get<T = unknown>(collection: Collection, id: string): Promise<T | undefined>;
  /** Writes the document (validated first); the previous version is kept by the backend. */
  put(collection: Collection, id: string, doc: unknown): Promise<void>;
  /** Removes the document from the collection (the file backend moves it to its trash). */
  remove(collection: Collection, id: string): Promise<void>;
  /** Optional: true when `remove` keeps nothing (no trash), so that the game does not promise it to the player. */
  readonly deletesForGood?: boolean;
  /**
   * Optional: the digests of the stored races (race-summary.ts `raceDigest`), all of them or those that start inside a
   * box, so that the game reads whole races only when it needs them. Undefined when the backend cannot answer; then, and
   * without the method, the game reads every race.
   */
  raceSummaries?(query?: RaceQuery): Promise<RaceDigest[] | undefined>;
}

/** `get`, asking only for a document that the list names (a store without `list` is just asked): asking for one that is not there is a failed request in the browser's console. */
export async function getListed<T = unknown>(store: Pick<UserStore, 'get'> & Partial<Pick<UserStore, 'list'>>, collection: Collection, id: string): Promise<T | undefined> {
  if (store.list && !(await store.list(collection)).some((e) => e.id === id)) return undefined;
  return store.get<T>(collection, id);
}

/**
 * Checks a document before it is written or after it is read: id, collection,
 * size and schema. Returns the JSON text of the checked document, which
 * carries the current format id even when `doc` had an old one.
 */
export function validateDoc(collection: Collection, id: string, doc: unknown): string {
  if (!isSlug(id)) throw new Error(`not a valid id: ${JSON.stringify(id).slice(0, 80)}`);
  const c = COLLECTIONS[collection];
  const checked = c.check(doc) as { id?: unknown };
  if (checked.id !== id) throw new Error(`the document's id ${JSON.stringify(checked.id)} is not ${id}`);
  const text = JSON.stringify(checked);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > c.maxBytes) throw new Error(`${collection}/${id} is ${bytes} bytes, more than ${c.maxBytes}`);
  return text;
}

export { assertReplaces };

/** In memory, for tests (and a page without the server's storage). */
export class MemoryUserStore implements UserStore {
  /** (a subclass that keeps what is removed says false) */
  readonly deletesForGood: boolean = true;
  private readonly data = new Map<string, { text: string; modified: number }>();

  async list(collection: Collection): Promise<StoredEntry[]> {
    const out: StoredEntry[] = [];
    for (const [key, v] of this.data) {
      const [c, id] = key.split('/') as [string, string];
      if (c === collection) out.push({ id, bytes: v.text.length, modified: v.modified });
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  async get<T>(collection: Collection, id: string): Promise<T | undefined> {
    const v = this.data.get(`${collection}/${id}`);
    return v ? (JSON.parse(v.text) as T) : undefined;
  }

  async put(collection: Collection, id: string, doc: unknown): Promise<void> {
    const text = validateDoc(collection, id, doc);
    const stored = this.data.get(`${collection}/${id}`);
    if (stored) assertReplaces(JSON.parse(stored.text), doc);
    this.data.set(`${collection}/${id}`, { text, modified: Date.now() });
  }

  async remove(collection: Collection, id: string): Promise<void> {
    this.data.delete(`${collection}/${id}`);
  }

  async raceSummaries(query: RaceQuery = {}): Promise<RaceDigest[]> {
    const races = await Promise.all((await this.list('races')).map((e) => this.get<RaceDoc>('races', e.id)));
    return races.map((r) => raceDigest(r!)).filter((d) => inQuery(d, query));
  }
}

/** The viewer server's storage API under `base` (default `./api/user/`). */
export class HttpUserStore implements UserStore {
  private readonly base: string;

  constructor(base = './api/user/') {
    this.base = base;
  }

  private url(collection: Collection, id?: string): string {
    if (id !== undefined && !isSlug(id)) throw new Error(`not a valid id: ${id}`);
    return `${this.base}${collection}${id !== undefined ? `/${id}` : ''}`;
  }

  private static async fail(res: Response, what: string): Promise<never> {
    let msg = `HTTP ${res.status}`;
    try {
      // the local server answers { error: "text" }; other hosts often { error: { code, message } }
      const body = (await res.json()) as { error?: string | { message?: unknown } };
      const err = body.error;
      if (typeof err === 'string' && err) msg = err;
      else if (err && typeof err === 'object' && typeof err.message === 'string' && err.message) msg = err.message;
    } catch {
      // not JSON
    }
    throw new Error(`${what}: ${msg}`);
  }

  async list(collection: Collection): Promise<StoredEntry[]> {
    const res = await fetch(this.url(collection), { cache: 'no-store' });
    if (!res.ok) return HttpUserStore.fail(res, `list ${collection}`);
    return ((await res.json()) as { entries: StoredEntry[] }).entries;
  }

  async get<T>(collection: Collection, id: string): Promise<T | undefined> {
    const res = await fetch(this.url(collection, id), { cache: 'no-store' });
    if (res.status === 404) return undefined;
    if (!res.ok) return HttpUserStore.fail(res, `read ${collection}/${id}`);
    const doc = (await res.json()) as unknown;
    return COLLECTIONS[collection].check(doc) as T;
  }

  async put(collection: Collection, id: string, doc: unknown): Promise<void> {
    const body = validateDoc(collection, id, doc);
    const res = await fetch(this.url(collection, id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    if (!res.ok) return HttpUserStore.fail(res, `save ${collection}/${id}`);
  }

  async remove(collection: Collection, id: string): Promise<void> {
    const res = await fetch(this.url(collection, id), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) return HttpUserStore.fail(res, `delete ${collection}/${id}`);
  }

  /** Undefined from a server that does not know the question: it answers with the list alone. */
  async raceSummaries({ box }: RaceQuery = {}): Promise<RaceDigest[] | undefined> {
    const res = await fetch(`${this.url('races')}?summaries=1${box ? `&box=${boxText(box)}` : ''}`, { cache: 'no-store' });
    if (!res.ok) return HttpUserStore.fail(res, 'list the summaries of races');
    const { summaries } = (await res.json()) as { summaries?: unknown };
    return Array.isArray(summaries) ? summaries.map(checkDigest) : undefined;
  }
}
