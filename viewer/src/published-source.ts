/**
 * Playing a block published by the publisher (tools/blocks/README.md, "Publishing") from any storage: a
 * `TileSource` that reads the block's index and fetches each file by its content hash.
 *
 * - **Where a file is:** a resolver turns object keys into URLs, in batches. `baseUrlResolver(base)` is a static web
 *   server or a public bucket (`base + key`); a hosted service passes one that asks its signing API and renews
 *   expired URLs when asked (`renew`).
 * - **Index:** the catalog names the active revision of the block and the SHA-256 of its index; the index is checked
 *   against it, and its paths map the package's files to objects. A path the index does not list reads as missing.
 * - **Cache:** Cache Storage keyed by the SHA-256 (content-cache.ts), so a file is downloaded once, whatever URL it
 *   came from, and a revision shares the files it has in common with the last one. A small IndexedDB record of the
 *   index opened lets the block play from the cache when the catalog cannot be read (offline).
 * - **Misses:** concurrent reads of one file share one download; misses are gathered for a few milliseconds and
 *   resolved in one batch; downloads run a few at a time, in the order they were asked for (the streamer asks for the
 *   most urgent tiles first and has a few loads in flight, so its order is the priority). Preloads run in a background
 *   lane that never takes the last slots. Every file is checked against its SHA-256 before it is used or cached. A
 *   refused URL (401, 403, 410: expired or wrong signature) and a file that does not match its hash are tried once
 *   more with a renewed URL; then the read fails. A busy server (429, 503) pauses all downloads (load-failure.ts
 *   `BusyGate`). A failure keeps its reason (`LoadError`). A read stops when every caller's signal is aborted.
 * - **Memory:** nothing keeps the bytes after a read: the cache is on disk, the streamer keeps what it has decoded.
 */
import { CATALOG_KEY, checkBlockIndex, checkCatalog, fileKey, indexKey, type BlockIndex, type Catalog, type Credits, type IndexedFile } from '../../tools/blocks/publish-format.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { areaFiles, DEFAULT_PRELOAD_KINDS, type PreloadArea, type PreloadKind } from './area-files.ts';
import { indexedDbRecords, openContentCache, type ContentCache, type IndexRecords } from './content-cache.ts';
import { BusyGate, failureOfResponse, LoadError } from './load-failure.ts';
import { sha256Hex } from './sha256.ts';
import { checkWorld, type FetchOptions, type TileSource } from './world-package.ts';

/**
 * An object the resolver is asked for: its key in the store, its SHA-256 (empty when not known) and size, and the
 * block revision whose index lists it. A resolver that signs per revision (a hosted service that checks each object
 * belongs to the revision asked for) needs `block` and `revision`: a world of several blocks shares one resolver, and
 * a file's key does not say which block it is of.
 */
export interface PublishedObject {
  key: string;
  sha256: string;
  size: number;
  /** The block whose index lists the object (the object is that block's index itself for an index key). */
  block?: string;
  /** The revision of `block` that was asked for. */
  revision?: string;
}

export interface ResolveOptions {
  /** URLs given before were refused (expired, wrong signature): give new ones, not cached ones. */
  renew?: boolean;
}

/** Turns object keys into URLs to GET, in batches; a key missing from the result fails that read. */
export type Resolver = (objects: readonly PublishedObject[], signal?: AbortSignal, opts?: ResolveOptions) => Promise<Map<string, string>>;

/** A static web server or a public bucket: the object at `baseUrl + key` (a relative base is relative to the page). */
export function baseUrlResolver(baseUrl: string): Resolver {
  const base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`, globalThis.location?.href);
  return async (objects) => new Map(objects.map((o) => [o.key, new URL(o.key, base).href]));
}

export interface PublishedSourceOptions {
  /** The catalog, or the URL of `catalog.json` (read without the HTTP cache: it changes). */
  catalog: Catalog | string;
  /** The block id, e.g. "2592-1200". */
  block: string;
  /** A revision of the block other than the active one (a race made on it). */
  revision?: string;
  /** SHA-256 of that revision's index (the catalog has only the active one's); without it a pinned index is checked by its block and revision only. */
  indexSha256?: string;
  resolve: Resolver;
  /** Where files are kept; default the browser's Cache Storage; null: none (every read downloads). */
  cache?: ContentCache | null;
  /** The record of indexes seen; default IndexedDB; null: none. */
  records?: IndexRecords | null;
  /** Names the store in the records (default the catalog URL, else "default"). */
  storeId?: string;
  /** How long misses are gathered before one resolver call, ms (default 8). */
  batchWindowMs?: number;
  /** Most objects in one resolver call (default 64). */
  batchSize?: number;
  /** Downloads at once (default 6); preloads use at most this minus 2. */
  concurrency?: number;
  /** The fetch to use (tests). */
  fetch?: typeof fetch;
  log?: (message: string) => void;
  /** Another source of the same store whose downloads, cache and counters this one shares (the blocks of one map: one download queue, one set of counters); its fetch, resolver and limits are used. */
  share?: PublishedSource;
  /** The caller could not reach the catalog (this error): the block opens from the record of the last visit, as when `catalog` is a URL that cannot be read. */
  offline?: unknown;
  /** Reads the index in the background lane (a neighbour's metadata read ahead: the game's own reads go first). */
  background?: boolean;
  /** Stops the index's download (the source is no longer wanted). */
  signal?: AbortSignal;
}

/** Counters of a source (measurements, tests). */
export interface PublishedStats {
  /** Reads answered from the cache. */
  cacheHits: number;
  /** Reads that had to download. */
  downloads: number;
  /** Bytes downloaded (checked files only). */
  bytes: number;
  /** HTTP requests made for files and the index, renewed ones included. */
  requests: number;
  resolverCalls: number;
  /** URLs renewed after a refusal. */
  renewals: number;
  /** Downloads whose bytes did not match their hash. */
  integrityFailures: number;
  /** Answers 429 or 503: each pauses the downloads. */
  busy: number;
  /** Reads that failed (not aborted ones). */
  failures: number;
  /** Reads that joined a download already running. */
  shared: number;
}

export interface PreloadResult {
  /** Files of the areas. */
  files: number;
  /** Of them, already in the cache. */
  cached: number;
  /** Downloaded now. */
  downloaded: number;
  bytes: number;
  /** Paths that failed. */
  failed: string[];
}

export class PublishedError extends LoadError {}

/** The catalog could not be reached (no connection, a server error, not JSON): the offline fallback may play the cache. A refusal or a wrong catalog may not. */
export class CatalogUnreachable extends PublishedError {}

const abortError = (): Error => new DOMException('The read was aborted', 'AbortError');
const REFUSED = new Set([401, 403, 410]);
/** Block and revision ids are plain tokens (they become part of object keys). */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const BACKGROUND = 1;
const FOREGROUND = 0;
/** Files a preload has asked for at once (URL resolved, waiting for or in a download). */
const PRELOAD_AHEAD = 16;

/** One file's read, shared by everyone who reads it meanwhile; in the foreground while a game read waits for it. */
interface Job {
  sha256: string;
  /** Readers waiting, and of them the game's (foreground) ones. */
  waiters: number;
  foreground: number;
  readonly abort: AbortController;
  readonly promise: Promise<ArrayBuffer>;
}

/** A miss waiting for its URL. */
interface UrlRequest {
  object: PublishedObject;
  renew: boolean;
  signal: AbortSignal;
  resolve: (url: string) => void;
  reject: (err: unknown) => void;
}

/** A download waiting for a slot; `go` is called with the slot already taken. */
interface SlotWait {
  lane: () => number;
  signal: AbortSignal;
  go: (background: boolean) => void;
  fail: (err: unknown) => void;
}

/** What the downloads need of the options: also the house package's reader (house-package.ts) uses them. */
type FetcherOptions = Pick<PublishedSourceOptions, 'resolve' | 'fetch' | 'log' | 'batchWindowMs' | 'batchSize' | 'concurrency'>;

/** The bytes of an answer; stops as soon as there are more than `max`, whatever its headers say. */
async function readAtMost(res: Response, max: number, what: string): Promise<ArrayBuffer> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (const reader = res.body?.getReader(); reader; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      throw new PublishedError(`${what}: larger than the ${max} bytes it may have`, { reason: 'broken' });
    }
    parts.push(value);
  }
  return new Blob(parts).arrayBuffer();
}

/** Downloads objects: URLs from the resolver in batches, a few downloads at once, each checked by its hash and cached. */
export class ObjectFetcher {
  readonly stats: PublishedStats = { cacheHits: 0, downloads: 0, bytes: 0, requests: 0, resolverCalls: 0, renewals: 0, integrityFailures: 0, busy: 0, failures: 0, shared: 0 };
  readonly cache: ContentCache | undefined;
  readonly log: (message: string) => void;
  private readonly resolver: Resolver;
  private readonly fetchImpl: typeof fetch;
  private readonly batchWindowMs: number;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private urlQueue: UrlRequest[] = [];
  private urlTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly gate = new BusyGate((message, failure) => new PublishedError(message, failure));
  private running = 0;
  private runningBackground = 0;
  private waiting: SlotWait[] = [];
  private cacheWarned = false;
  /** Cache writes under way, by hash. */
  private readonly puts = new Map<string, Promise<void>>();
  /** Reads under way, by hash: shared by every source on this fetcher (the blocks of one map share objects). */
  readonly jobs = new Map<string, Job>();

  constructor(o: FetcherOptions, cache: ContentCache | undefined) {
    this.cache = cache;
    this.resolver = o.resolve;
    this.fetchImpl = o.fetch ?? globalThis.fetch.bind(globalThis);
    this.log = o.log ?? ((m) => console.warn(`[published] ${m}`));
    this.batchWindowMs = o.batchWindowMs ?? 8;
    this.batchSize = Math.max(1, o.batchSize ?? 64);
    this.concurrency = Math.max(1, o.concurrency ?? 6);
  }

  /** Downloads and checks an object (one more try with a renewed URL after a refusal or a hash mismatch, a few after a busy answer), and caches it. An empty `sha256` is not checked or cached. With `maxBytes` a larger file is refused while it downloads. */
  async download(object: PublishedObject, type: string, what: string, signal: AbortSignal, lane: () => number, maxBytes?: number): Promise<ArrayBuffer> {
    this.stats.downloads++;
    for (let attempt = 0; ; attempt++) {
      const renew = attempt > 0;
      if (renew) this.stats.renewals++;
      const outcome = await this.gate.run(what, signal, () => lane() === BACKGROUND, async (sent) => {
        const url = await this.urlFor(object, renew, signal);
        return this.withSlot(lane, signal, async () => {
          // a pause that began while this one waited for its URL or a slot
          if (!sent()) return BusyGate.AGAIN;
          this.stats.requests++;
          const res = await this.fetchImpl(url, { signal, cache: 'no-store', credentials: 'omit' });
          if (REFUSED.has(res.status)) return { refused: res.status } as const;
          if (!res.ok) {
            const failure = failureOfResponse(res);
            if (failure.reason === 'busy') this.stats.busy++;
            throw new PublishedError(`${what}: HTTP ${res.status}`, failure);
          }
          return { bytes: maxBytes === undefined ? await res.arrayBuffer() : await readAtMost(res, maxBytes, what) } as const;
        });
      });
      if ('refused' in outcome) {
        if (attempt === 0) continue;
        throw new PublishedError(`${what}: HTTP ${outcome.refused} (refused again with a renewed URL)`, { status: outcome.refused });
      }
      const bytes = outcome.bytes;
      if (object.sha256 && (await sha256Hex(bytes)) !== object.sha256) {
        this.stats.integrityFailures++;
        if (attempt === 0) continue;
        throw new PublishedError(`${what}: the downloaded bytes do not match their SHA-256 (twice)`, { reason: 'broken' });
      }
      this.stats.bytes += bytes.byteLength;
      if (this.cache && object.sha256) {
        // the put copies the bytes at once; a read does not wait for its end (`stored` does)
        const sha = object.sha256;
        const put = this.cache.put(sha, bytes, type).catch((err: unknown) => {
          if (this.cacheWarned) return;
          this.cacheWarned = true;
          this.log(`files are not being cached (${err instanceof Error ? err.message : String(err)}); they will be downloaded again`);
        });
        this.puts.set(sha, put);
        void put.then(() => this.puts.get(sha) === put && this.puts.delete(sha));
      }
      return bytes;
    }
  }

  /** Ends a pause of a busy server for one request. */
  retry(): void {
    this.gate.retry();
  }

  /** Whether the object is in the cache, once its write (if under way) has ended. */
  async stored(sha256: string): Promise<boolean> {
    await this.puts.get(sha256);
    return !!(await this.cache?.has(sha256));
  }

  /** The cached copy of an object, once its write (if under way) has ended: a read right after a download finds it. */
  async cached(sha256: string): Promise<ArrayBuffer | undefined> {
    await this.puts.get(sha256);
    return this.cache?.get(sha256);
  }

  // ---------------------------------------------------------------- batched URLs

  private urlFor(object: PublishedObject, renew: boolean, signal: AbortSignal): Promise<string> {
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      this.urlQueue.push({ object, renew, signal, resolve, reject });
      if (this.urlQueue.length >= this.batchSize) this.flushUrls();
      else this.urlTimer ??= setTimeout(() => this.flushUrls(), this.batchWindowMs);
    });
  }

  private flushUrls(): void {
    if (this.urlTimer !== undefined) clearTimeout(this.urlTimer);
    this.urlTimer = undefined;
    const queue = this.urlQueue.filter((r) => {
      if (r.signal.aborted) r.reject(abortError());
      return !r.signal.aborted;
    });
    this.urlQueue = [];
    // a block's objects and the catalog's (no block: the place overview) apart, so a resolver that refuses the one does not fail the other
    for (const renew of [false, true])
      for (const ofBlock of [true, false]) {
        const group = queue.filter((r) => r.renew === renew && !!r.object.block === ofBlock);
        for (let i = 0; i < group.length; i += this.batchSize) void this.resolveBatch(group.slice(i, i + this.batchSize), renew);
      }
  }

  private async resolveBatch(batch: UrlRequest[], renew: boolean): Promise<void> {
    if (!batch.length) return;
    // the call is cancelled only when every read in it is
    const abort = new AbortController();
    let open = batch.length;
    for (const r of batch) r.signal.addEventListener('abort', () => --open === 0 && abort.abort(), { once: true });
    const objects = [...new Map(batch.map((r) => [r.object.key, r.object])).values()];
    this.stats.resolverCalls++;
    try {
      const urls = await this.resolver(objects, abort.signal, renew ? { renew } : undefined);
      for (const r of batch) {
        const url = urls.get(r.object.key);
        if (r.signal.aborted) r.reject(abortError());
        else if (url) r.resolve(url);
        else r.reject(new PublishedError(`${r.object.key}: no URL from the resolver`, { reason: 'missing' }));
      }
    } catch (err) {
      for (const r of batch) r.reject(r.signal.aborted ? abortError() : err);
    }
  }

  // ---------------------------------------------------------------- download slots

  /** Runs `fn` in a download slot: the foreground first, each lane in order; the background leaves two slots free. */
  private async withSlot<T>(lane: () => number, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
    let background: boolean;
    if (!this.waiting.length && this.canRun(lane())) background = this.take(lane());
    else
      background = await new Promise<boolean>((go, fail) => {
        this.waiting.push({ lane, signal, go, fail });
        signal.addEventListener('abort', () => this.pump(), { once: true });
        this.pump();
      });
    try {
      return await fn();
    } finally {
      this.running--;
      if (background) this.runningBackground--;
      this.pump();
    }
  }

  private canRun(lane: number): boolean {
    if (this.running >= this.concurrency) return false;
    return lane !== BACKGROUND || this.runningBackground < Math.max(1, this.concurrency - 2);
  }

  /** Takes a slot; returns whether it is a background one. */
  private take(lane: number): boolean {
    this.running++;
    if (lane === BACKGROUND) this.runningBackground++;
    return lane === BACKGROUND;
  }

  /** Starts waiting downloads while slots are free (also when a waiting one has moved to the foreground): aborted ones are dropped, the foreground goes first. */
  pump(): void {
    this.waiting = this.waiting.filter((w) => {
      if (w.signal.aborted) w.fail(abortError());
      return !w.signal.aborted;
    });
    for (;;) {
      let i = this.canRun(FOREGROUND) ? this.waiting.findIndex((w) => w.lane() === FOREGROUND) : -1;
      if (i < 0 && this.canRun(BACKGROUND)) i = this.waiting.findIndex((w) => w.lane() === BACKGROUND);
      if (i < 0) return;
      const [w] = this.waiting.splice(i, 1);
      w!.go(this.take(w!.lane()));
    }
  }
}

export class PublishedSource implements TileSource {
  readonly block: string;
  readonly revision: string;
  /** SHA-256 of the index (what a pinned revision is named with). */
  readonly indexSha256: string;
  readonly index: BlockIndex;
  /** The credits the map must be shown with. */
  readonly credits: Credits;
  /** @internal shared with the sources opened with `share: this` */
  readonly fetcher: ObjectFetcher;
  private manifest: WorldManifest | undefined;

  private constructor(index: BlockIndex, indexSha256: string, fetcher: ObjectFetcher) {
    this.block = index.block;
    this.revision = index.revision;
    this.indexSha256 = indexSha256;
    this.index = index;
    this.credits = index.credits;
    this.fetcher = fetcher;
  }

  /** The player asks again (`TileSource.retry`). */
  retry(): void {
    this.fetcher.retry();
  }

  /** Counters since `open` (the catalog and index reads included). */
  get stats(): Readonly<PublishedStats> {
    return this.fetcher.stats;
  }

  /**
   * A file the catalog names rather than a block's index (`Catalog.places`): read through the shared queue in the
   * background lane, checked by its hash and cached like a block's files. The resolver gets it without `block` and
   * `revision` (it belongs to no block).
   */
  async catalogFile(path: string, entry: IndexedFile, signal?: AbortSignal): Promise<ArrayBuffer> {
    const cached = await this.fetcher.cached(entry.sha256);
    if (cached && cached.byteLength === entry.size && (await sha256Hex(cached)) === entry.sha256) {
      this.fetcher.stats.cacheHits++;
      return cached;
    }
    return this.fetcher.download({ key: fileKey(entry.sha256, path), sha256: entry.sha256, size: entry.size }, entry.type, path, signal ?? new AbortController().signal, () => BACKGROUND);
  }

  /**
   * Reads the catalog and the block's index (checked against the catalog's hash). Without the catalog (offline) the
   * index recorded the last time is used if it is still in the cache; otherwise this throws.
   */
  static async open(o: PublishedSourceOptions): Promise<PublishedSource> {
    const fetcher = o.share?.fetcher ?? new ObjectFetcher(o, o.cache === undefined ? await openContentCache() : (o.cache ?? undefined));
    const cache = fetcher.cache;
    const records = o.records === undefined ? indexedDbRecords() : (o.records ?? undefined);
    const storeId = o.storeId ?? (typeof o.catalog === 'string' ? new URL(o.catalog, globalThis.location?.href).href : 'default');
    const recordKey = `${storeId}/${o.block}`;
    if (!ID.test(o.block)) throw new PublishedError(`not a block id: ${o.block}`);

    let catalog: Catalog | undefined;
    let catalogError: unknown;
    try {
      if (o.offline !== undefined) throw o.offline instanceof CatalogUnreachable ? o.offline : new CatalogUnreachable(String(o.offline instanceof Error ? o.offline.message : o.offline));
      catalog = typeof o.catalog === 'string' ? await readCatalog(o.catalog, o.fetch ?? globalThis.fetch.bind(globalThis)) : checkCatalog(o.catalog);
    } catch (err) {
      // only an unreachable catalog falls back to the cache; a refused or wrong one is an answer
      if (!(err instanceof CatalogUnreachable)) throw err;
      catalogError = err;
    }
    let revision = o.revision;
    let sha = o.indexSha256;
    let active = false;
    if (catalog) {
      const entry = Object.hasOwn(catalog.blocks, o.block) ? catalog.blocks[o.block] : undefined;
      if (!entry) throw new PublishedError(`block ${o.block} is not in the catalog`);
      revision ??= entry.active;
      if (!revision) throw new PublishedError(`block ${o.block} has no active revision`);
      if (!entry.revisions.includes(revision)) throw new PublishedError(`block ${o.block} has no revision ${revision}`);
      active = revision === entry.active;
      if (active) sha ??= entry.indexSha256;
      if (active && !sha) throw new PublishedError(`block ${o.block}: the catalog has no index SHA-256 for the active revision`);
    } else {
      // a pinned revision with its hash plays from the cache as it is; else the one recorded, if it fits what was asked
      // a pinned revision with its hash; else the revision saved complete (Saved maps), then the one opened last
      const fits = async (r: { revision: string; sha256: string } | undefined) => !!r && (!revision || r.revision === revision) && (!sha || r.sha256 === sha) && !!(await cache?.has(r.sha256));
      const saved = revision && sha ? undefined : await records?.get(savedRecordKey(recordKey));
      const rec = revision && sha ? { revision, sha256: sha } : (await fits(saved)) ? saved : await records?.get(recordKey);
      const usable = await fits(rec);
      if (!usable || !rec) throw catalogError;
      fetcher.log(`the catalog could not be read (${catalogError instanceof Error ? catalogError.message : String(catalogError)}); playing revision ${rec.revision} from the cache`);
      revision = rec.revision;
      sha = rec.sha256;
    }

    // the index: from the cache when its hash is known, else downloaded (and checked against the hash when known)
    if (!ID.test(revision)) throw new PublishedError(`not a revision id: ${revision}`);
    const key = indexKey(o.block, revision);
    let bytes = sha ? await cache?.get(sha) : undefined;
    if (bytes && (await sha256Hex(bytes)) !== sha) bytes = undefined;
    if (bytes) fetcher.stats.cacheHits++;
    else bytes = await fetcher.download({ key, sha256: sha ?? '', size: 0, block: o.block, revision }, 'application/json', key, o.signal ?? new AbortController().signal, () => (o.background ? BACKGROUND : FOREGROUND));
    const index = checkBlockIndex(JSON.parse(new TextDecoder().decode(bytes)));
    if (index.block !== o.block || index.revision !== revision) throw new PublishedError(`${key}: the index is of ${index.block} ${index.revision}`);
    const indexSha = sha ?? (await sha256Hex(bytes));
    // a pinned index without a known hash is cached under its own (it is the key the record keeps)
    if (!sha) await cache?.put(indexSha, bytes, 'application/json').catch(() => undefined);
    if (active || !catalog) await records?.put(recordKey, { block: o.block, revision, sha256: indexSha, at: new Date().toISOString() });
    return new PublishedSource(index, indexSha, fetcher);
  }

  /** The file entry of a package-relative path, or undefined when the block does not have it. */
  entry(file: string): IndexedFile | undefined {
    const path = file.replace(/^\.\//, '');
    if (path === 'manifest.json') return this.index.manifest;
    return Object.hasOwn(this.index.files, path) ? this.index.files[path] : undefined;
  }

  fetch(file: string, signal?: AbortSignal, _opts?: FetchOptions): Promise<ArrayBuffer | undefined> {
    // `fresh` needs nothing: a revision's files never change
    const entry = this.entry(file);
    if (!entry) return Promise.resolve(undefined);
    return this.read(file, entry, signal, FOREGROUND);
  }

  /**
   * Loads the files covering `areas` (LV95 circles) into the cache, in the background lane: for a race course's
   * corridor before a timed run. `onProgress(done, total)` hears each file settle. Resolves when all have settled;
   * failed files are listed (a later read tries them again). Nothing is kept in memory.
   */
  async preload(areas: readonly PreloadArea[], onProgress?: (done: number, total: number) => void, opts: { signal?: AbortSignal; kinds?: readonly PreloadKind[] } = {}): Promise<PreloadResult> {
    const manifest = await this.worldManifest(opts.signal);
    const paths = areaFiles(manifest, areas, opts.kinds ?? DEFAULT_PRELOAD_KINDS).filter((p) => this.entry(p));
    return this.fill(paths, onProgress, opts.signal ? { signal: opts.signal } : {});
  }

  /**
   * Loads files of the block (package-relative paths it has) into the cache, in the background lane, a batch at a
   * time. Without `verify` a file the cache has counts as cached unread; with it every cached copy is read and checked
   * against its SHA-256 (a missing or damaged one is downloaded again): a saved map is complete only when this passes.
   * `onProgress(done, total, path, ok)` hears each file settle; failed files are listed, an abort throws.
   */
  async fill(paths: readonly string[], onProgress?: (done: number, total: number, path: string, ok: boolean) => void, opts: { signal?: AbortSignal; verify?: boolean } = {}): Promise<PreloadResult> {
    const result: PreloadResult = { files: paths.length, cached: 0, downloaded: 0, bytes: 0, failed: [] };
    const cache = this.fetcher.cache;
    let done = 0;
    let next = 0;
    onProgress?.(0, paths.length, '', true);
    const one = async (p: string) => {
      const entry = this.entry(p);
      let ok = true;
      try {
        if (!entry) throw new PublishedError(`${p}: not in the block`);
        if (await this.cachedOk(entry, !!opts.verify, opts.signal)) result.cached++;
        else {
          // downloaded (and checked against its hash); done when the file is kept, not when it has arrived
          await this.read(p, entry, opts.signal, BACKGROUND);
          if (cache && !(await this.fetcher.stored(entry.sha256))) throw new PublishedError(`${p}: not kept in the cache`);
          result.downloaded++;
          result.bytes += entry.size;
        }
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        ok = false;
        result.failed.push(p);
      }
      onProgress?.(++done, paths.length, p, ok);
    };
    // a batch of files at a time, so the URLs (signed ones expire) are asked for shortly before their download
    // on an abort no file is started any more, and the fill settles once every file under way has (no progress after it)
    const worker = async () => {
      while (next < paths.length && !opts.signal?.aborted) await one(paths[next++]!);
    };
    const ends = await Promise.allSettled(Array.from({ length: Math.min(paths.length, PRELOAD_AHEAD) }, worker));
    if (opts.signal?.aborted) throw abortError();
    const failed = ends.find((e) => e.status === 'rejected');
    if (failed) throw failed.reason;
    if (!cache && paths.length) this.fetcher.log('preload without a cache: the files were downloaded but not kept');
    return result;
  }

  /**
   * Keeps the index file in the cache (what the block opens from without the catalog): a cached copy is checked
   * against its SHA-256, a missing or damaged one downloaded again. Returns false where there is no cache.
   */
  async keepIndex(signal?: AbortSignal): Promise<boolean> {
    const cache = this.fetcher.cache;
    if (!cache) return false;
    if (await this.cachedOk({ sha256: this.indexSha256, size: -1, type: 'application/json' }, true, signal)) return true;
    const key = indexKey(this.block, this.revision);
    await this.fetcher.download({ key, sha256: this.indexSha256, size: 0, block: this.block, revision: this.revision }, 'application/json', key, signal ?? new AbortController().signal, () => BACKGROUND);
    return this.fetcher.stored(this.indexSha256);
  }

  /** Whether the cache has the file (`verify`: and its copy matches the SHA-256; a damaged copy is removed). */
  private async cachedOk(entry: IndexedFile, verify: boolean, signal: AbortSignal | undefined): Promise<boolean> {
    const cache = this.fetcher.cache;
    if (!cache) return false;
    if (!verify) return cache.has(entry.sha256);
    const bytes = await this.fetcher.cached(entry.sha256);
    if (signal?.aborted) throw abortError();
    if (!bytes) return false;
    if ((entry.size < 0 || bytes.byteLength === entry.size) && (await sha256Hex(bytes)) === entry.sha256) return true;
    await cache.delete?.(entry.sha256).catch(() => undefined);
    return false;
  }

  /** The block's world manifest, read once through the cache (`background`: in the background lane, as a neighbour's metadata read ahead). */
  async worldManifest(signal?: AbortSignal, background = false): Promise<WorldManifest> {
    if (!this.manifest) {
      const bytes = await this.read('manifest.json', this.index.manifest, signal, background ? BACKGROUND : FOREGROUND);
      this.manifest ??= checkWorld(JSON.parse(new TextDecoder().decode(bytes)));
    }
    return this.manifest;
  }

  /** A file from the cache, or downloaded once however many read it meanwhile; stops when every reader's signal is aborted. */
  private read(path: string, entry: IndexedFile, signal: AbortSignal | undefined, lane: number): Promise<ArrayBuffer> {
    if (signal?.aborted) return Promise.reject(abortError());
    let job = this.fetcher.jobs.get(entry.sha256);
    if (job) this.fetcher.stats.shared++;
    else {
      const abort = new AbortController();
      const created: Job = { sha256: entry.sha256, waiters: 0, foreground: 0, abort, promise: this.load(path, entry, abort.signal, () => (created.foreground > 0 ? FOREGROUND : BACKGROUND)) };
      job = created;
      this.fetcher.jobs.set(entry.sha256, created);
      const forget = () => void (this.fetcher.jobs.get(created.sha256) === created && this.fetcher.jobs.delete(created.sha256));
      created.promise.then(forget, forget);
    }
    const j = job;
    const fg = lane === FOREGROUND;
    j.waiters++;
    // a game read moves a waiting preload download to the foreground (and back when it leaves)
    if (fg && ++j.foreground === 1) this.fetcher.pump();
    const leave = () => {
      if (fg) j.foreground--;
      return --j.waiters;
    };
    return new Promise<ArrayBuffer>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        if (leave() === 0) {
          // nobody wants it any more: stop it, and let a later read start afresh
          j.abort.abort();
          if (this.fetcher.jobs.get(j.sha256) === j) this.fetcher.jobs.delete(j.sha256);
        }
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      j.promise.then(
        (buf) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          // every reader but the last gets its own copy: the streamer may hand its buffer to a decoder that takes it over
          resolve(leave() > 0 ? buf.slice(0) : buf);
        },
        (err: unknown) => {
          if (settled) return;
          settled = true;
          leave();
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }

  private async load(path: string, entry: IndexedFile, signal: AbortSignal, lane: () => number): Promise<ArrayBuffer> {
    const stats = this.fetcher.stats;
    try {
      const cached = await this.fetcher.cached(entry.sha256);
      if (signal.aborted) throw abortError();
      // a cached copy is checked like a download (a damaged one is downloaded again and replaced)
      if (cached && cached.byteLength === entry.size && (await sha256Hex(cached)) === entry.sha256) {
        stats.cacheHits++;
        return cached;
      }
      return await this.fetcher.download({ key: fileKey(entry.sha256, path), sha256: entry.sha256, size: entry.size, block: this.block, revision: this.revision }, entry.type, path, signal, lane);
    } catch (err) {
      if (!signal.aborted) stats.failures++;
      throw err;
    }
  }
}

/** The record key of the revision of a block saved complete (Saved maps): preferred to the last opened one offline. */
export const savedRecordKey = (recordKey: string): string => `${recordKey}#saved`;

/** Reads and checks a catalog without the HTTP cache; `CatalogUnreachable` when it cannot be reached (offline, a server error, not JSON). */
export async function readCatalog(url: string, fetchImpl: typeof fetch): Promise<Catalog> {
  let res: Response;
  let doc: unknown;
  try {
    res = await fetchImpl(url, { cache: 'no-cache', credentials: 'omit' });
  } catch (err) {
    throw new CatalogUnreachable(`${CATALOG_KEY}: ${err instanceof Error ? err.message : String(err)}`);
  }
  // a server error or a timeout is "not reachable now"; a refusal (401, 403) or a missing catalog (404) is an answer
  if (res.status >= 500 || res.status === 408 || res.status === 429) throw new CatalogUnreachable(`${CATALOG_KEY}: HTTP ${res.status}`);
  if (!res.ok) throw new PublishedError(`${CATALOG_KEY}: HTTP ${res.status}`);
  try {
    doc = await res.json();
  } catch (err) {
    // not JSON: a captive portal's page, a cut-off answer
    throw new CatalogUnreachable(`${CATALOG_KEY}: ${err instanceof Error ? err.message : String(err)}`);
  }
  return checkCatalog(doc);
}
