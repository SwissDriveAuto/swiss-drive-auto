/**
 * The browser's copy of published files (`PublishedSource`): Cache Storage keyed by the content hash, never by the
 * URL a file came from (a signed URL changes and expires; the hash does not), and a small IndexedDB record of the
 * block indexes seen, so a block plays again from the cache when the catalog cannot be read. Both are optional: where
 * the browser has no Cache Storage (a page not served over https or from localhost) every file is downloaded.
 */

/** Files by their SHA-256 (lowercase hex). */
export interface ContentCache {
  /** The bytes of a file, or undefined when the cache does not have them (or cannot be read). */
  get(sha256: string): Promise<ArrayBuffer | undefined>;
  has(sha256: string): Promise<boolean>;
  /** Stores a file; the bytes are copied before it returns a promise, so the caller may hand them on at once. */
  put(sha256: string, bytes: ArrayBuffer, type: string): Promise<void>;
  /** Removes a file (saved maps removed by the player); a cache without it keeps its files. */
  delete?(sha256: string): Promise<void>;
}

/** Name of the Cache Storage cache; a new version starts an empty cache. */
export const CONTENT_CACHE_NAME = 'yourmap-files-v1';

/** The synthetic same-origin key of a file in Cache Storage. */
export const contentKey = (sha256: string): string => `${globalThis.location?.origin ?? 'http://localhost'}/_yourmap/files/${sha256}`;

/** The browser's Cache Storage, or undefined where it is not available. */
export async function openContentCache(name: string = CONTENT_CACHE_NAME): Promise<ContentCache | undefined> {
  if (typeof caches === 'undefined') return undefined;
  let cache: Cache;
  try {
    cache = await caches.open(name);
  } catch {
    return undefined; // e.g. storage blocked for this site
  }
  return {
    async get(sha256) {
      try {
        const res = await cache.match(contentKey(sha256));
        return res ? await res.arrayBuffer() : undefined;
      } catch {
        return undefined;
      }
    },
    async has(sha256) {
      try {
        return !!(await cache.match(contentKey(sha256)));
      } catch {
        return false;
      }
    },
    put(sha256, bytes, type) {
      // the Response copies the bytes now
      const res = new Response(bytes, { headers: { 'content-type': type, 'content-length': String(bytes.byteLength) } });
      return cache.put(contentKey(sha256), res);
    },
    async delete(sha256) {
      await cache.delete(contentKey(sha256));
    },
  };
}

/** A cache in memory (tests; a host that wants no persistent copy). */
export function memoryContentCache(): ContentCache & { readonly size: number; delete(sha256: string): Promise<void> } {
  const files = new Map<string, ArrayBuffer>();
  return {
    get size() {
      return files.size;
    },
    delete: async (sha256) => void files.delete(sha256),
    get: async (sha256) => files.get(sha256)?.slice(0),
    has: async (sha256) => files.has(sha256),
    put(sha256, bytes) {
      files.set(sha256, bytes.slice(0));
      return Promise.resolve();
    },
  };
}

/** A block index seen: which revision, and the SHA-256 of its index file (its key in the content cache). */
export interface IndexRecord {
  block: string;
  revision: string;
  sha256: string;
  /** When it was last opened (ISO time). */
  at: string;
}

/** The block indexes seen, by a key of the store and the block (`<store>/<block>`). */
export interface IndexRecords {
  get(key: string): Promise<IndexRecord | undefined>;
  put(key: string, record: IndexRecord): Promise<void>;
}

const DB_NAME = 'yourmap-published';
const DB_STORE = 'indexes';

/** One object store of an IndexedDB database (keys given by the caller), opened on first use. */
export function idbStore(dbName: string, storeName: string): <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest) => Promise<T> {
  let db: Promise<IDBDatabase> | undefined;
  const open = (): Promise<IDBDatabase> =>
    (db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(storeName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  return async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const tx = (await open()).transaction(storeName, mode);
    return new Promise<T>((resolve, reject) => {
      const req = fn(tx.objectStore(storeName));
      // a write counts once its transaction has committed (a request can succeed in a transaction that aborts)
      if (mode === 'readonly') req.onsuccess = () => resolve(req.result as T);
      else tx.oncomplete = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  };
}

/** IndexedDB, or undefined where it is not available. Failures read as "nothing recorded". */
export function indexedDbRecords(name: string = DB_NAME): IndexRecords | undefined {
  if (typeof indexedDB === 'undefined') return undefined;
  const run = idbStore(name, DB_STORE);
  return {
    async get(key) {
      try {
        return (await run<IndexRecord | undefined>('readonly', (s) => s.get(key))) ?? undefined;
      } catch {
        return undefined;
      }
    },
    async put(key, record) {
      try {
        await run('readwrite', (s) => s.put(record, key));
      } catch {
        // not recorded: the next start without the catalog cannot fall back to it
      }
    },
  };
}

/** Records in memory (tests). */
export function memoryRecords(): IndexRecords {
  const m = new Map<string, IndexRecord>();
  return { get: async (k) => m.get(k), put: async (k, r) => void m.set(k, { ...r }) };
}
