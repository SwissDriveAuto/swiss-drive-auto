/**
 * Saved maps of a published world: complete block revisions kept in the browser for later (Download Map), and what is
 * saved (Manage Maps). Built on the cache streaming already uses (content-cache.ts): a saved file is the same Cache
 * Storage entry, keyed by its SHA-256, so a block played before is mostly saved already and a new revision downloads
 * only the files that changed.
 *
 * - **Records:** one IndexedDB record per saved block revision (`yourmap-saved`, store `revisions`, key
 *   `<store>/<block>/<revision>`) with the revision's whole index, so what a revision references is known even when
 *   the browser has dropped files. A record is written before its download starts (its files count as referenced from
 *   then on) and is `complete` only after every file was read back and checked against its SHA-256.
 * - **Downloads** go through the world's download queue in the background lane (published-source.ts): at most the
 *   queue's concurrency minus two at once, after the game's own reads, so the visible tiles are never kept waiting.
 *   Pausing aborts the download; downloading again resumes, skipping nothing it has not checked.
 * - **Updates:** a newer active revision downloads next to the saved one, which stays usable until the new one is
 *   complete; then the old record goes, and with it the files no other saved revision references.
 * - **Eviction:** the browser may drop the cache under storage pressure (unless storage is persistent). `blocks({
 *   check: true })` counts each saved revision's files; a complete one with missing files becomes partial, and
 *   downloading it again repairs the gaps.
 * - **Removal** deletes only files no remaining saved revision references (files only streamed are not tracked; they
 *   go with the saved ones they share, and the game downloads them again when needed).
 */
import { blockPlaces } from './block-names.ts';
import type { BlockIndex } from '../../tools/blocks/publish-format.ts';
import { idbStore, type ContentCache } from './content-cache.ts';
import { t } from './locale.ts';
import { PublishedError, type PublishedSource } from './published-source.ts';
import type { PublishedWorld } from './published-world.ts';

/** A saved block revision. */
export interface SavedRevision {
  /** The store it came from (`PublishedWorld.storeId`). */
  store: string;
  block: string;
  revision: string;
  indexSha256: string;
  index: BlockIndex;
  /** complete: every file was checked after the download; partial: still downloading, paused, failed or evicted. */
  state: 'complete' | 'partial';
  /** When the download was first started (ISO time). */
  savedAt: string;
  completedAt?: string;
  /** When files of a complete revision were found missing (the browser evicted them). */
  evictedAt?: string;
}

/** Where the saved revisions are recorded. */
export interface SavedRecords {
  all(): Promise<SavedRevision[]>;
  get(store: string, block: string, revision: string): Promise<SavedRevision | undefined>;
  put(r: SavedRevision): Promise<void>;
  delete(store: string, block: string, revision: string): Promise<void>;
}

const savedKey = (store: string, block: string, revision: string) => `${store}/${block}/${revision}`;

/** IndexedDB (`yourmap-saved`), or undefined where it is not available. */
export function indexedDbSaved(name = 'yourmap-saved'): SavedRecords | undefined {
  if (typeof indexedDB === 'undefined') return undefined;
  const run = idbStore(name, 'revisions');
  return {
    all: () => run<SavedRevision[]>('readonly', (s) => s.getAll()),
    get: async (store, block, revision) => (await run<SavedRevision | undefined>('readonly', (s) => s.get(savedKey(store, block, revision)))) ?? undefined,
    put: (r) => run('readwrite', (s) => s.put(r, savedKey(r.store, r.block, r.revision))),
    delete: (store, block, revision) => run('readwrite', (s) => s.delete(savedKey(store, block, revision))),
  };
}

/** Records in memory (tests). */
export function memorySaved(): SavedRecords {
  const m = new Map<string, SavedRevision>();
  return {
    all: async () => [...m.values()].map((r) => structuredClone(r)),
    get: async (store, block, revision) => structuredClone(m.get(savedKey(store, block, revision))),
    put: async (r) => void m.set(savedKey(r.store, r.block, r.revision), structuredClone(r)),
    delete: async (store, block, revision) => void m.delete(savedKey(store, block, revision)),
  };
}

/** What `navigator.storage` offers (a fake in tests). */
export interface StorageLike {
  estimate?(): Promise<{ usage?: number; quota?: number }>;
  persist?(): Promise<boolean>;
  persisted?(): Promise<boolean>;
}

/** The objects a revision needs, SHA-256 → size: its index, its manifest and its files. */
export function revisionObjects(index: BlockIndex, indexSha256: string): Map<string, number> {
  const out = new Map<string, number>([[indexSha256, 0]]);
  out.set(index.manifest.sha256, index.manifest.size);
  for (const f of Object.values(index.files)) out.set(f.sha256, f.size);
  return out;
}

/** The objects of `removed` that none of `kept` references: what removing them may delete. */
export function unreferenced(removed: readonly SavedRevision[], kept: readonly SavedRevision[]): string[] {
  const keep = new Set<string>();
  for (const r of kept) for (const sha of revisionObjects(r.index, r.indexSha256).keys()) keep.add(sha);
  const out = new Set<string>();
  for (const r of removed) for (const sha of revisionObjects(r.index, r.indexSha256).keys()) if (!keep.has(sha)) out.add(sha);
  return [...out];
}

/** Bytes of a revision (each object once). */
export const revisionBytes = (index: BlockIndex, indexSha256: string): number => [...revisionObjects(index, indexSha256).values()].reduce((a, b) => a + b, 0);

/** A saved revision as Manage Maps shows it. */
export interface SavedRevisionStatus {
  revision: string;
  state: 'complete' | 'partial';
  files: number;
  bytes: number;
  /** Counted by `blocks({ check: true })`: files and bytes in the cache now. */
  savedFiles?: number;
  savedBytes?: number;
  /** A complete revision lost files to the browser; downloading again repairs it. */
  evicted: boolean;
}

/** A download under way (or the last one, until the next starts). */
export interface SaveProgress {
  revision: string;
  files: number;
  done: number;
  bytes: number;
  bytesDone: number;
  /** Bytes of the files not yet checked or downloaded. */
  remaining: number;
  state: 'downloading' | 'paused' | 'complete' | 'failed' | 'removing';
  /** Why it failed (quota, files that could not be downloaded), for players in the active language. */
  error?: string;
}

/** A block of the published map as Manage Maps shows it. */
export interface SavedBlock {
  block: string;
  /** The catalog's active revision (undefined offline or when none is active). */
  active?: string;
  /** 1 km cells built in the block (from the newest index known). */
  cells?: number;
  /** Bytes of the active revision, when its index is known. */
  bytes?: number;
  /** Saved revisions, oldest first. */
  saved: SavedRevisionStatus[];
  /** A newer active revision than the newest complete saved one. */
  updateAvailable: boolean;
  progress?: SaveProgress;
}

export interface SaveResult {
  complete: boolean;
  revision: string;
  files: number;
  /** Files that were already in the cache and checked. */
  cached: number;
  downloaded: number;
  /** Bytes downloaded. */
  bytes: number;
  failed: string[];
  /** Whether the browser keeps the storage under pressure (undefined: it cannot say). */
  persisted?: boolean;
}

/** Saving refused or failed (`quota`: not enough room); its message is for players, in the active language. */
export class SavedMapsError extends PublishedError {
  readonly reason: 'quota' | 'offline' | 'unknown block' | 'no cache';
  constructor(message: string, reason: SavedMapsError['reason']) {
    super(message);
    this.reason = reason;
  }
}

export interface SavedMapsOptions {
  /** Default IndexedDB; null keeps the records in memory. */
  records?: SavedRecords | null;
  /** Default `navigator.storage`; null: no estimate, no persistence request. */
  storage?: StorageLike | null;
  log?: (message: string) => void;
}

/** The Web Lock that orders record changes and removals across tabs. */
const SAVED_LOCK = 'yourmap-saved-maps';
const MB = 1e6;
export const formatBytes = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 10 * MB ? `${Math.round(n / MB)} MB` : `${(n / MB).toFixed(1)} MB`);

interface Job {
  abort: AbortController;
  promise: Promise<SaveResult>;
  /** The revision being saved, once it is known. */
  revision?: string;
}

export class SavedMaps {
  private readonly records: SavedRecords;
  private readonly cache: ContentCache | undefined;
  private readonly storage: StorageLike | undefined;
  private readonly log: (m: string) => void;
  private readonly jobs = new Map<string, Job>();
  private readonly progress = new Map<string, SaveProgress>();
  private readonly listeners = new Set<() => void>();
  /** Removals and record changes run one after another (a removal must see every record written before it). */
  private serial: Promise<unknown> = Promise.resolve();

  readonly world: PublishedWorld;

  constructor(world: PublishedWorld, o: SavedMapsOptions = {}) {
    this.world = world;
    this.records = o.records ?? (o.records === null ? undefined : indexedDbSaved()) ?? memorySaved();
    // the world's cache: the one its downloads write to (a cache that cannot delete cannot drop a damaged copy or a removed map)
    const cache = world.first.fetcher.cache;
    this.cache = cache?.delete ? cache : undefined;
    this.storage = o.storage === null ? undefined : (o.storage ?? (globalThis.navigator as Navigator | undefined)?.storage);
    this.log = o.log ?? ((m) => console.warn(`[saved maps] ${m}`));
  }

  /** Hears every change (progress, a download ending, a removal); returns the way to stop. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch (err) {
        console.error('[saved maps] a listener failed', err);
      }
    }
  }

  /** The saved revisions of this world's store. */
  async saved(): Promise<SavedRevision[]> {
    const store = this.world.storeId;
    return (await this.records.all()).filter((r) => r.store === store).sort((a, b) => (a.block === b.block ? a.savedAt.localeCompare(b.savedAt) : a.block < b.block ? -1 : 1));
  }

  /** The browser's storage: used and allowed bytes, and whether it is persistent (each undefined when it cannot say). */
  async estimate(): Promise<{ usage?: number; quota?: number; persisted?: boolean }> {
    const out: { usage?: number; quota?: number; persisted?: boolean } = {};
    try {
      const e = await this.storage?.estimate?.();
      if (e?.usage !== undefined) out.usage = e.usage;
      if (e?.quota !== undefined) out.quota = e.quota;
      const p = await this.storage?.persisted?.();
      if (p !== undefined) out.persisted = p;
    } catch {
      // not available here
    }
    return out;
  }

  /**
   * The published blocks (the catalog's active ones; offline: the saved ones) with what is saved of them. `check`
   * counts the cached files of every saved revision; a complete one with missing files is marked partial (evicted).
   */
  async blocks(opts: { check?: boolean } = {}): Promise<SavedBlock[]> {
    const catalog = this.world.catalog;
    const saved = await this.saved();
    const ids = new Set<string>(saved.map((r) => r.block));
    if (catalog) for (const [id, b] of Object.entries(catalog.blocks)) if (b.active) ids.add(id);
    const out: SavedBlock[] = [];
    for (const id of [...ids].sort()) {
      const active = catalog?.blocks[id]?.active;
      const mine = saved.filter((r) => r.block === id);
      const statuses: SavedRevisionStatus[] = [];
      for (const r of mine) statuses.push(await this.status(r, !!opts.check));
      const newest = mine.at(-1);
      const open = this.world.opened(id);
      const activeIndex = mine.find((r) => r.revision === active) ?? (open && open.revision === active ? { index: open.index, indexSha256: open.indexSha256 } : undefined);
      const complete = statuses.filter((s) => s.state === 'complete').at(-1);
      const b: SavedBlock = { block: id, saved: statuses, updateAvailable: !!active && !!complete && complete.revision !== active && !mine.some((r) => r.revision === active && r.state === 'complete') };
      if (active) b.active = active;
      const index = activeIndex?.index ?? newest?.index ?? open?.index;
      if (index) b.cells = index.coverage.length;
      if (activeIndex) b.bytes = revisionBytes(activeIndex.index, activeIndex.indexSha256);
      const p = this.progress.get(id);
      if (p) b.progress = { ...p };
      out.push(b);
    }
    return out;
  }

  private async status(r: SavedRevision, check: boolean): Promise<SavedRevisionStatus> {
    const objects = revisionObjects(r.index, r.indexSha256);
    const s: SavedRevisionStatus = { revision: r.revision, state: r.state, files: objects.size, bytes: [...objects.values()].reduce((a, b) => a + b, 0), evicted: !!r.evictedAt };
    if (!check || !this.cache) return s;
    let files = 0;
    let bytes = 0;
    for (const [sha, size] of objects) {
      if (await this.cache.has(sha)) {
        files++;
        bytes += size;
      }
    }
    s.savedFiles = files;
    s.savedBytes = bytes;
    if (r.state === 'complete' && files < objects.size && !this.jobs.has(r.block)) {
      // the browser dropped files of a complete revision: partial until it is downloaded again
      this.log(`block ${r.block} revision ${r.revision}: ${objects.size - files} saved files are missing (evicted); download it again to repair`);
      // only if the record is still the one counted (not removed, repaired or replaced meanwhile)
      const marked = await this.write(async () => {
        const now = await this.records.get(r.store, r.block, r.revision);
        if (!now || now.state !== 'complete' || now.completedAt !== r.completedAt || this.jobs.has(r.block)) return false;
        await this.records.put({ ...now, state: 'partial', evictedAt: new Date().toISOString() });
        return true;
      });
      if (marked) {
        s.state = 'partial';
        s.evicted = true;
      }
    }
    return s;
  }

  /** The download of a block running now, if any. */
  downloading(block: string): boolean {
    return this.jobs.has(block);
  }

  /**
   * Saves a block: its active revision (offline: the newest saved one, to repair it from what the cache has), or
   * `revision`. Resolves when the download ends (complete, or with failed files); a pause rejects with an AbortError.
   * Refused with a `SavedMapsError` ("quota") when the files missing from the cache do not fit the browser's quota.
   */
  download(block: string, revision?: string): Promise<SaveResult> {
    const running = this.jobs.get(block);
    if (running) return running.promise;
    const abort = new AbortController();
    const job: Job = { abort, promise: undefined as unknown as Promise<SaveResult>, ...(revision ? { revision } : {}) };
    const promise = this.run(block, revision, abort.signal, job).finally(() => {
      if (this.jobs.get(block) === job) this.jobs.delete(block);
      this.changed();
    });
    job.promise = promise;
    this.jobs.set(block, job);
    // the caller may not wait for it (a button): a rejection is shown through the progress
    promise.catch(() => undefined);
    return promise;
  }

  /** Stops a block's download; downloading again resumes it. */
  pause(block: string): void {
    this.jobs.get(block)?.abort.abort();
  }

  private async run(block: string, revision: string | undefined, signal: AbortSignal, job: Job): Promise<SaveResult> {
    const stop = () => {
      if (signal.aborted) throw new DOMException('paused', 'AbortError');
    };
    const setProgress = (p: SaveProgress) => {
      this.progress.set(block, p);
      this.changed();
    };
    let progress: SaveProgress = { revision: revision ?? '', files: 0, done: 0, bytes: 0, bytesDone: 0, remaining: 0, state: 'downloading' };
    setProgress(progress);
    try {
      if (!this.cache) throw new SavedMapsError(t('world.savedMaps.error.noCache'), 'no cache');
      const catalog = this.world.catalog;
      const mine = (await this.saved()).filter((r) => r.block === block);
      let sha: string | undefined;
      if (revision) sha = mine.find((r) => r.revision === revision)?.indexSha256 ?? (catalog?.blocks[block]?.active === revision ? catalog.blocks[block]!.indexSha256 : undefined);
      else if (catalog) {
        const entry = catalog.blocks[block];
        if (!entry?.active) throw new SavedMapsError(t('world.savedMaps.error.unknownBlock', { block: blockPlaces(block) }), 'unknown block');
        revision = entry.active;
        sha = entry.indexSha256;
      } else {
        const last = mine.at(-1);
        if (!last) throw new SavedMapsError(t('world.savedMaps.error.offline', { block: blockPlaces(block) }), 'offline');
        revision = last.revision;
        sha = last.indexSha256;
      }
      job.revision = revision;
      progress = { ...progress, revision };
      setProgress(progress);
      stop();
      const src = await this.world.sourceFor(block, revision, sha, signal);
      const paths = ['manifest.json', ...Object.keys(src.index.files)];
      const total = paths.reduce((a, p) => a + src.entry(p)!.size, 0);

      // room: what the cache does not have yet, against the browser's quota
      let missing = 0;
      for (const [s, size] of revisionObjects(src.index, src.indexSha256)) {
        stop();
        if (!(await this.cache.has(s))) missing += size;
      }
      const { usage, quota } = await this.estimate();
      stop();
      if (quota !== undefined && missing > quota - (usage ?? 0)) {
        throw new SavedMapsError(t('world.savedMaps.error.quota', { block: blockPlaces(block), needed: formatBytes(missing), free: formatBytes(Math.max(0, quota - (usage ?? 0))) }), 'quota');
      }
      const persisted = await this.persist();
      stop();

      // the record first: from now on its files count as referenced
      const had = mine.find((r) => r.revision === src.revision);
      const record: SavedRevision = { store: this.world.storeId, block, revision: src.revision, indexSha256: src.indexSha256, index: src.index, state: 'partial', savedAt: had?.savedAt ?? new Date().toISOString() };
      await this.write(async () => {
        stop();
        await this.records.put(record);
      });

      progress = { ...progress, files: paths.length, bytes: total, remaining: total };
      setProgress(progress);
      let last = 0;
      const result = await src.fill(
        paths,
        (done, _n, p) => {
          if (!p) return;
          const size = src.entry(p)?.size ?? 0;
          progress = { ...progress, done, bytesDone: progress.bytesDone + size, remaining: Math.max(0, progress.remaining - size) };
          this.progress.set(block, progress);
          // listeners hear progress at most every 200 ms (a block has thousands of files)
          const now = Date.now();
          if (now - last > 200 || done === paths.length) {
            last = now;
            this.changed();
          }
        },
        { signal, verify: true },
      );
      const indexKept = await src.keepIndex(signal);
      const out: SaveResult = { complete: false, revision: src.revision, files: paths.length, cached: result.cached, downloaded: result.downloaded, bytes: result.bytes, failed: result.failed, ...(persisted !== undefined ? { persisted } : {}) };
      if (result.failed.length || !indexKept) {
        const files = `${result.failed.slice(0, 3).join(', ')}${result.failed.length > 3 ? ', …' : ''}`;
        setProgress({ ...progress, state: 'failed', error: result.failed.length ? t('world.savedMaps.error.files', { count: result.failed.length, files }) : t('world.savedMaps.error.index') });
        return out;
      }
      if (signal.aborted) throw new DOMException('paused', 'AbortError');
      await this.write(async () => {
        await this.records.put({ ...record, state: 'complete', completedAt: new Date().toISOString() });
        await this.world.remember(block, src.revision, src.indexSha256);
      });
      // an update: the older revisions of the block go once the new one is complete
      // (a repair of an older revision keeps a newer one being saved)
      const older = mine.filter((r) => r.revision !== src.revision && r.savedAt <= record.savedAt);
      if (older.length) await this.removeRevisions(older);
      out.complete = true;
      setProgress({ ...progress, state: 'complete', remaining: 0 });
      return out;
    } catch (err) {
      const paused = err instanceof DOMException && err.name === 'AbortError';
      // a refusal says why to the player; any other failure (the network, the server) keeps its detail for the console
      if (!paused && !(err instanceof SavedMapsError)) this.log(`block ${block}: the download failed: ${err instanceof Error ? err.message : String(err)}`);
      setProgress({ ...progress, state: paused ? 'paused' : 'failed', ...(paused ? {} : { error: err instanceof SavedMapsError ? err.message : t('world.savedMaps.error.download') }) });
      throw err;
    }
  }

  /** Asks the browser to keep this site's storage under pressure (once granted it stays). */
  private async persist(): Promise<boolean | undefined> {
    try {
      if (await this.storage?.persisted?.()) return true;
      return await this.storage?.persist?.();
    } catch {
      return undefined;
    }
  }

  /** Removes a block's saved revisions (all, or `revision`) and the files no other saved revision references; stops its download first. */
  async remove(block: string, revision?: string): Promise<void> {
    const job = this.jobs.get(block);
    if (job && (!revision || !job.revision || job.revision === revision)) {
      job.abort.abort();
      await job.promise.catch(() => undefined);
    }
    const gone = (await this.saved()).filter((r) => r.block === block && (!revision || r.revision === revision));
    const was = this.progress.get(block);
    this.progress.set(block, { revision: revision ?? gone.at(-1)?.revision ?? '', files: 0, done: 0, bytes: 0, bytesDone: 0, remaining: 0, state: 'removing' });
    this.changed();
    try {
      await this.removeRevisions(gone);
    } finally {
      if (revision && was && was.revision !== revision) this.progress.set(block, was);
      else this.progress.delete(block);
      this.changed();
    }
  }

  /** Removes every saved map of this store (for example at sign-out on a shared device). */
  async clear(): Promise<void> {
    for (const job of this.jobs.values()) job.abort.abort();
    await Promise.all([...this.jobs.values()].map((j) => j.promise.catch(() => undefined)));
    await this.removeRevisions(await this.saved());
    this.progress.clear();
    this.changed();
  }

  private removeRevisions(gone: readonly SavedRevision[]): Promise<void> {
    if (!gone.length) return Promise.resolve();
    return this.write(async () => {
      for (const r of gone) await this.records.delete(r.store, r.block, r.revision);
      // every store's records count: two maps on one site may share files
      const kept = await this.records.all();
      const shas = unreferenced(gone, kept);
      const cache = this.cache;
      if (cache?.delete) {
        // a few at a time: thousands of files, one by one, take long
        let next = 0;
        let failed = 0;
        const worker = async () => {
          while (next < shas.length) await cache.delete!(shas[next++]!).catch(() => void failed++);
        };
        await Promise.all(Array.from({ length: Math.min(16, shas.length) }, worker));
        if (failed) this.log(`${failed} files of removed maps could not be deleted; the browser keeps them until it clears the site's storage`);
      }
      if (!this.cache?.delete && shas.length) this.log('this cache cannot delete files: the removed maps stay in the browser until it clears them');
    });
  }

  /**
   * Runs record changes and removals one after another, also across the site's tabs (Web Locks, where the browser has
   * them): a removal computes what no record references and deletes it before another tab can record a revision that
   * uses those files.
   */
  private write<T>(fn: () => Promise<T>): Promise<T> {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    const locked = locks ? () => locks.request(SAVED_LOCK, () => fn()) as Promise<T> : fn;
    const p = this.serial.then(locked);
    this.serial = p.catch(() => undefined);
    return p;
  }
}
