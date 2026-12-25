/**
 * A published map of several blocks played as one world in the browser: the browser's side of the stitch the local
 * server does for a folder of blocks (block-stitch.ts holds the shared logic).
 *
 * - **Start block:** its frame is the world's and stays fixed; every other block is placed by the 16 km grid.
 * - **Neighbours:** the catalog names the blocks there are (their active revisions, or a pinned release's). When the
 *   player comes within `reach` of a block's square (`near`, called by the engine as the player moves), its index and
 *   manifest are read ahead in the background lane and the block joins the world; listeners (`watch`) get the grown
 *   manifest and the engine adds its tiles without a restart. A block that is not published, cannot be opened or does
 *   not fit the start block's grid stays out: the engine draws the edge of the world there.
 * - **Files:** terrain, land cover and imagery are placed by the grid and read as they are. Files in a block's own
 *   frame (building and road meshes, road lines, map and address tiles, tunnels) are shifted in a Web Worker
 *   (stitch-jobs.ts), and the road graph and place index are merged there. Raw files are cached by their hash, as with
 *   one block (published-source.ts); shifted and merged results are not stored: a shift costs a few milliseconds, a
 *   merged graph is kept in memory until the next block joins.
 * - **Pinned release:** with `release`, the blocks and revisions are those of the release (a shared race pins the
 *   revisions it was made on), whatever the catalog's active ones are; blocks outside it are not added. A world plays
 *   one release: to play another, the host disposes the game and starts it again with a world opened on that release.
 */
import { blockPlaces } from './block-names.ts';
import { blockOf, blockRect, parseBlockId, blocksAround } from '../../tools/lib/blocks.ts';
import { checkCatalog, type Catalog, type Credits } from '../../tools/blocks/publish-format.ts';
import { PLACE_OVERVIEW_PATH, placesInFrame } from '../../tools/blocks/place-overview.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import { PLACES_FORMAT, type PlacesFile } from '../../tools/map/world/nav-format.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import type { PreloadArea, PreloadKind } from './area-files.ts';
import { mergeCredits } from '../../tools/lib/credits.ts';
import { Stitch } from './block-stitch.ts';
import { failureOf } from './load-failure.ts';
import { t } from './locale.ts';
import { indexedDbRecords } from './content-cache.ts';
import { CatalogUnreachable, PublishedError, PublishedSource, readCatalog, savedRecordKey, type PreloadResult, type PublishedSourceOptions, type PublishedStats } from './published-source.ts';
import { defaultRunner, type StitchRunner } from './stitch-jobs.ts';
import type { FetchOptions, TileSource } from './world-package.ts';

/** Pinned revisions, by block id: what a shared race was made on. */
export type Release = Record<string, { revision: string; indexSha256?: string }>;

export interface PublishedWorldOptions extends Omit<PublishedSourceOptions, 'block' | 'revision' | 'indexSha256' | 'share' | 'offline' | 'background' | 'signal'> {
  /** The block to start in (its frame is the world's); default: the first of the release, else the first active block of the catalog. */
  start?: string;
  /** Play these revisions instead of the catalog's active ones; only these blocks join the world. */
  release?: Release;
  /** Whether neighbouring blocks join the world (default true). */
  neighbours?: boolean;
  /** A block joins when the player is this close to its square, m (default 10 000: the start block's eight neighbours from about its centre). */
  reach?: number;
  /** Where the shifts and merges run; default a Web Worker where there is one, else the calling thread. */
  runner?: StitchRunner;
}

/** A block of the map as the world sees it. */
export interface WorldBlock {
  id: string;
  state: 'open' | 'opening' | 'unavailable' | 'left out';
  revision?: string;
  /** Why it is unavailable or left out. */
  why?: string;
}

const DEFAULT_REACH = 10000;
/** Blocks opened at once. */
const OPENING = 2;
/** First wait before an unavailable block is tried again, ms (doubles up to `RETRY_MAX_MS`). */
const RETRY_MS = 30000;
const RETRY_MAX_MS = 300000;

const abortError = (): Error => new DOMException('The read was aborted', 'AbortError');
const utf8 = new TextEncoder();

/** Resolves with `p` unless `signal` is aborted first. */
function abortable<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => (signal.removeEventListener('abort', onAbort), resolve(v)),
      (e: unknown) => (signal.removeEventListener('abort', onAbort), reject(e)),
    );
  });
}

/** Plan distance from (e, n) to a block's square, m (0 inside). */
function distanceToBlock(id: string, e: number, n: number): number {
  const r = blockRect(parseBlockId(id));
  return Math.hypot(Math.max(r.minE - e, 0, e - r.maxE), Math.max(r.minN - n, 0, n - r.maxN));
}

export class PublishedWorld implements TileSource {
  /** The start block's source; its download queue, cache and counters are shared by all blocks. */
  readonly first: PublishedSource;
  readonly stitch: Stitch;
  private readonly sources = new Map<string, PublishedSource>();
  private readonly states = new Map<string, WorldBlock & { retryAt?: number; failures?: number; share?: number }>();
  private readonly listeners = new Set<(manifest: WorldManifest) => void>();
  private readonly openOptions: PublishedSourceOptions;
  private readonly catalog_: Catalog | undefined;
  private readonly release: Release | undefined;
  private readonly reach: number;
  private readonly neighbours: boolean;
  private readonly runner: StitchRunner;
  private readonly abort = new AbortController();
  private readonly log: (m: string) => void;
  private queue: string[] = [];
  private opening = 0;
  /** Counts the blocks that joined (the merged graph and places are made again after one). */
  private version = 0;
  private readonly nav = new Map<'graph' | 'places', { version: number; promise: Promise<ArrayBuffer> }>();
  /** The catalog's place overview in the world frame, read once. */
  private overview: Promise<PlacesFile | undefined> | undefined;

  private constructor(o: PublishedWorldOptions, openOptions: PublishedSourceOptions, catalog: Catalog | undefined, first: PublishedSource, manifest: WorldManifest) {
    this.openOptions = openOptions;
    this.catalog_ = catalog;
    this.release = o.release;
    this.reach = o.reach ?? DEFAULT_REACH;
    this.neighbours = o.neighbours ?? true;
    this.runner = o.runner ?? defaultRunner();
    this.log = o.log ?? ((m) => console.warn(`[published] ${m}`));
    this.first = first;
    this.sources.set(first.block, first);
    this.states.set(first.block, { id: first.block, state: 'open', revision: first.revision });
    this.stitch = new Stitch([{ id: first.block, manifest }], first.block, { has: (block, file) => this.sources.get(block)?.entry(file) !== undefined });
  }

  /** The credits of every open block (the start block's alone while no other is open). */
  get credits(): Credits {
    return mergeCredits(this.stitch.blocks.map((p) => this.sources.get(p.id)!.credits));
  }

  /**
   * Reads the catalog, opens the start block and reads its manifest. Without the catalog (offline) the start block and
   * later its neighbours open from the records of the last visit, if their files are still cached.
   */
  static async open(o: PublishedWorldOptions): Promise<PublishedWorld> {
    let catalog: Catalog | undefined;
    let offline: unknown;
    if (typeof o.catalog === 'string') {
      try {
        catalog = await readCatalog(o.catalog, o.fetch ?? globalThis.fetch.bind(globalThis));
      } catch (err) {
        if (!(err instanceof CatalogUnreachable)) throw err;
        offline = err;
      }
    } else catalog = checkCatalog(o.catalog);
    const firstActive = catalog && Object.keys(catalog.blocks).sort().find((id) => catalog.blocks[id]!.active);
    const start = o.start ?? (o.release ? Object.keys(o.release).sort()[0] : firstActive);
    // these reach the loading screen: in the player's language, the catalog's own error for the console
    if (!start && !catalog) console.warn(`[published] no start block named, and the catalog cannot be read (${offline instanceof Error ? offline.message : String(offline)})`);
    if (!start) throw new PublishedError(catalog ? t('world.published.noActiveBlock') : t('world.published.offline'));
    if (o.release && !Object.hasOwn(o.release, start)) throw new PublishedError(t('world.published.notInRelease', { block: blockPlaces(start) }));
    const storeId = o.storeId ?? (typeof o.catalog === 'string' ? new URL(o.catalog, globalThis.location?.href).href : 'default');
    const records = o.records === undefined ? indexedDbRecords() : o.records;
    const base: PublishedSourceOptions = { ...o, block: start, catalog: catalog ?? o.catalog, storeId, records: records ?? null, ...(offline !== undefined ? { offline } : {}) };
    delete (base as Partial<PublishedWorldOptions>).release;
    delete (base as Partial<PublishedWorldOptions>).runner;
    const first = await PublishedSource.open({ ...base, ...PublishedWorld.pin(o.release, start) });
    const manifest = await first.worldManifest();
    const world = new PublishedWorld(o, base, catalog, first, manifest);
    // the place overview is read now, in the background lane, while URLs a host handed out with the catalog are fresh
    world.overviewPlaces().catch((err: unknown) => {
      if (!world.abort.signal.aborted) world.log(`the place overview could not be read (${err instanceof Error ? err.message : String(err)}); the search covers the open blocks`);
    });
    return world;
  }

  private static pin(release: Release | undefined, id: string): Pick<PublishedSourceOptions, 'revision' | 'indexSha256'> {
    const p = release?.[id];
    return p ? { revision: p.revision, ...(p.indexSha256 ? { indexSha256: p.indexSha256 } : {}) } : {};
  }

  /** The block the world started in (its frame is the world's). */
  get start(): string {
    return this.stitch.start;
  }

  /** The world's manifest now (it grows as blocks join). */
  get manifest(): WorldManifest {
    return this.stitch.manifest;
  }

  /** Counters of all blocks' reads since `open`. */
  get stats(): Readonly<PublishedStats> {
    return this.first.stats;
  }

  /** The revisions played, by block: what a race made now is made on. */
  get revisions(): Release {
    return Object.fromEntries([...this.sources].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, s]) => [id, { revision: s.revision, indexSha256: s.indexSha256 }]));
  }

  /** The catalog read at the start (undefined when it could not be read: offline). */
  get catalog(): Catalog | undefined {
    return this.catalog_;
  }

  /** Names the store in the browser's records (the catalog URL, or the host's `storeId`). */
  get storeId(): string {
    return this.openOptions.storeId ?? 'default';
  }

  /**
   * A revision of a block on this world's download queue and cache (default its active one), without joining the
   * world: what a saved map is downloaded through. The block's own source when the world has that revision open.
   */
  async sourceFor(block: string, revision?: string, indexSha256?: string, signal?: AbortSignal): Promise<PublishedSource> {
    const open = this.sources.get(block);
    if (open && (revision === undefined || open.revision === revision)) return open;
    // no record is written here: the record (what plays offline) moves to a revision once it is saved (`remember`)
    const offline = this.catalog_ ? {} : { offline: new CatalogUnreachable('the catalog could not be read at the start') };
    return PublishedSource.open({ ...this.openOptions, ...offline, block, share: this.first, background: true, records: null, ...(signal ? { signal } : {}), ...(revision ? { revision } : {}), ...(indexSha256 ? { indexSha256 } : {}) });
  }

  /** The source of a block open in the world, if it is. */
  opened(block: string): PublishedSource | undefined {
    return this.sources.get(block);
  }

  /** Records `revision` as the one of `block` that plays when the catalog cannot be read (a saved map). */
  async remember(block: string, revision: string, indexSha256: string): Promise<void> {
    await this.openOptions.records?.put(savedRecordKey(`${this.storeId}/${block}`), { block, revision, sha256: indexSha256, at: new Date().toISOString() });
  }

  /** The blocks tried so far: open, being opened, unavailable or left out (another grid). */
  get blocks(): WorldBlock[] {
    return [...this.states.values()].map(({ id, state, revision, why }) => ({ id, state, ...(revision ? { revision } : {}), ...(why ? { why } : {}) }));
  }

  /** The player asks again (`TileSource.retry`): also for the blocks that could not be opened. */
  retry(): void {
    for (const s of this.states.values()) if (s.state === 'unavailable') s.retryAt = 0;
    this.first.retry();
  }

  /** The nearest block within `within` m of (e, n) that is being opened or waits for its turn. */
  joining(e: number, n: number, within: number): string | undefined {
    let best: { id: string; d: number } | undefined;
    for (const id of [...this.queue, ...[...this.states.values()].filter((s) => s.state === 'opening').map((s) => s.id)]) {
      const d = distanceToBlock(id, e, n);
      if (d <= within && d < (best?.d ?? Infinity)) best = { id, d };
    }
    return best?.id;
  }

  /** How far the block at (e, n) is opened, 0…1: asked for, its index read, its manifest read, joined. */
  openShare(e: number, n: number): number {
    try {
      const { id } = blockOf(e, n);
      return this.sources.has(id) ? 1 : (this.states.get(id)?.share ?? 0);
    } catch {
      return 0;
    }
  }

  /** The open blocks' rectangles, LV95. */
  loadedAreas(): { minE: number; minN: number; maxE: number; maxN: number }[] {
    return [...this.sources.keys()].map((id) => blockRect(parseBlockId(id)));
  }

  /**
   * Whether the world has or can grow to (e, n) (LV95): a block open there, or one the world may open (an active block
   * of the catalog, or of the pinned release) that was not left out and is not waiting to be tried again.
   */
  reaches(e: number, n: number): boolean {
    let id: string;
    try {
      id = blockOf(e, n).id;
    } catch {
      return false;
    }
    if (this.sources.has(id)) return true;
    if (!this.neighbours || this.abort.signal.aborted) return false;
    const s = this.states.get(id);
    if (s?.state === 'left out' || (s?.state === 'unavailable' && (s.retryAt ?? Infinity) > Date.now())) return false;
    return this.release ? Object.hasOwn(this.release, id) : !!this.catalog_?.blocks[id]?.active;
  }

  /**
   * The catalog's place overview (`Catalog.places`: the settlements, stations, piers and cable cars of every published
   * block) in the world's frame, only the places of blocks the world can open (`reaches`); undefined when the catalog
   * names none or could not be read (offline), or when neighbours do not join. Read once, in the background lane.
   */
  overviewPlaces(signal?: AbortSignal): Promise<PlacesFile | undefined> {
    const entry = this.catalog_?.places;
    if (!entry || !this.neighbours) return Promise.resolve(undefined);
    this.overview ??= (async () => {
      const bytes = await this.first.catalogFile(PLACE_OVERVIEW_PATH, entry, this.abort.signal);
      const file = JSON.parse(new TextDecoder().decode(bytes)) as PlacesFile;
      if (!isFormat(file.format, PLACES_FORMAT) || !Array.isArray(file.places) || !file.origin) throw new PublishedError('the place overview is not a places file with an origin');
      return placesInFrame(file, this.first.index.origin);
    })();
    // a failed read is tried again by the next caller
    const p = this.overview;
    p.catch(() => this.overview === p && (this.overview = undefined));
    return abortable(p, signal).then((f) => {
      if (!f) return f;
      const o = this.first.index.origin;
      return { ...f, places: f.places.filter((pl) => this.reaches(o.e0 + pl[2], o.n0 - pl[3])) };
    });
  }

  /** Hears the grown manifest each time a block joins; returns the way to stop. */
  watch(listener: (manifest: WorldManifest) => void): () => void {
    this.listeners.add(listener);
    // blocks that joined before the listener came (while the game was loading) are heard at once; a listener adds
    // only what it does not have yet
    if (this.version > 0) queueMicrotask(() => {
      if (this.listeners.has(listener) && !this.abort.signal.aborted) listener(this.stitch.manifest);
    });
    return () => this.listeners.delete(listener);
  }

  /** The player is at LV95 (e, n): opens the blocks within reach (at most two at a time, in order of distance); `within`: only those this near for now, m. */
  near(e: number, n: number, within = Infinity): void {
    if (!this.neighbours || this.abort.signal.aborted || !Number.isFinite(e) || !Number.isFinite(n)) return;
    const ids = this.candidates(e, n);
    const now = Date.now();
    const wanted: [string, number][] = [];
    for (const id of ids) {
      const s = this.states.get(id);
      if (s && !(s.state === 'unavailable' && (s.retryAt ?? Infinity) <= now)) continue;
      let d: number;
      try {
        d = distanceToBlock(id, e, n);
      } catch {
        this.states.set(id, { id, state: 'left out', why: 'not a block id' });
        continue;
      }
      if (d <= Math.min(this.reach, within) && !this.queue.includes(id)) wanted.push([id, d]);
    }
    if (!wanted.length) return;
    this.queue.push(...wanted.sort((a, b) => a[1] - b[1]).map(([id]) => id));
    this.pump();
  }

  /** The blocks that may join: the release's, else the catalog's active ones, else (offline) the grid's blocks around (e, n). */
  private candidates(e: number, n: number, reach = this.reach): string[] {
    if (this.release) return Object.keys(this.release);
    if (this.catalog_) return Object.keys(this.catalog_.blocks).filter((id) => this.catalog_!.blocks[id]!.active);
    try {
      return blocksAround(e, n, reach).map((b) => b.id);
    } catch {
      return [];
    }
  }

  /** Opens the blocks whose squares meet `areas` (LV95 circles) and waits for them (a race course reaching into a neighbour). */
  async openAround(areas: readonly PreloadArea[], signal?: AbortSignal): Promise<void> {
    if (!this.neighbours) return;
    for (const a of areas) this.near(a.e, a.n);
    const ids = areas.flatMap((a) => this.candidates(a.e, a.n, a.radius)).filter((id, i, all) => all.indexOf(id) === i && !this.stitch.blocks.some((p) => p.id === id)).filter((id) => {
      try {
        return areas.some((a) => distanceToBlock(id, a.e, a.n) <= a.radius);
      } catch {
        return false;
      }
    });
    for (const id of ids) if (!this.states.has(id) && !this.queue.includes(id)) this.queue.push(id);
    this.pump();
    while (ids.some((id) => this.queue.includes(id) || this.states.get(id)?.state === 'opening')) {
      if (signal?.aborted || this.abort.signal.aborted) throw abortError();
      await new Promise((r) => setTimeout(r, 50));
    }
    // disposed meanwhile: the blocks were not opened
    if (this.abort.signal.aborted) throw abortError();
  }

  private pump(): void {
    while (this.opening < OPENING && this.queue.length && !this.abort.signal.aborted) {
      const id = this.queue.shift()!;
      this.opening++;
      void this.openBlock(id).finally(() => {
        this.opening--;
        this.pump();
      });
    }
  }

  private async openBlock(id: string): Promise<void> {
    const before = this.states.get(id);
    const opening = { id, state: 'opening' as const, share: 0.2, ...(before?.failures ? { failures: before.failures } : {}) };
    this.states.set(id, opening);
    // this opening's own signal, linked to the world's while it runs (no listeners left on the world's signal)
    const open = new AbortController();
    const link = () => open.abort();
    this.abort.signal.addEventListener('abort', link, { once: true });
    try {
      const src = await PublishedSource.open({ ...this.openOptions, block: id, share: this.first, background: true, signal: open.signal, ...PublishedWorld.pin(this.release, id) });
      opening.share = 0.7;
      const manifest = await src.worldManifest(open.signal, true);
      opening.share = 0.9;
      if (this.abort.signal.aborted) return void this.states.delete(id);
      if (!this.stitch.add({ id, manifest })) {
        const why = this.stitch.skippedWhy.get(id) ?? 'left out';
        this.states.set(id, { id, state: 'left out', revision: src.revision, why });
        this.log(`block ${id} is left out: ${why}`);
        return;
      }
      this.sources.set(id, src);
      this.states.set(id, { id, state: 'open', revision: src.revision });
      this.version++;
      const m = this.stitch.manifest;
      for (const fn of [...this.listeners]) {
        try {
          fn(m);
        } catch (err) {
          console.error('[published] a world listener failed', err);
        }
      }
    } catch (err) {
      if (this.abort.signal.aborted) return void this.states.delete(id);
      const failures = (before?.failures ?? 0) + 1;
      const why = err instanceof Error ? err.message : String(err);
      this.states.set(id, { id, state: 'unavailable', why, failures, retryAt: Date.now() + Math.max(failureOf(err).retryAfterMs ?? 0, Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (failures - 1))) });
      if (failures === 1) this.log(`block ${id} could not be opened: ${why}`);
    } finally {
      this.abort.signal.removeEventListener('abort', link);
    }
  }

  async fetch(file: string, signal?: AbortSignal, _opts?: FetchOptions): Promise<ArrayBuffer | undefined> {
    const rel = file.replace(/^\.\//, '');
    if (rel === 'manifest.json') return utf8.encode(JSON.stringify(this.stitch.manifest)).buffer as ArrayBuffer;
    const r = this.stitch.route(rel);
    if (!r) return undefined;
    if (r.kind !== 'file') return (await abortable(this.merged(r.kind), signal)).slice(0);
    const bytes = await this.sources.get(r.block)!.fetch(r.file, signal);
    if (!bytes || !r.shift || (r.dx === 0 && r.dz === 0)) return bytes;
    return abortable(this.runner.run({ op: 'file', shift: r.shift, bytes, dx: r.dx, dz: r.dz }), signal);
  }

  /** The merged road graph or place index of the blocks open now (made once per set of blocks, shared by its readers). */
  private merged(kind: 'graph' | 'places'): Promise<ArrayBuffer> {
    const had = this.nav.get(kind);
    if (had && had.version === this.version) return had.promise;
    const parts = this.stitch.navParts(kind);
    const entry = {
      version: this.version,
      promise: (async () => {
        const bytes = await Promise.all(parts.map((p) => this.sources.get(p.block)!.fetch(p.file, this.abort.signal)));
        return this.runner.run({ op: 'merge', kind, parts: parts.map((p, i) => ({ ...(bytes[i] ? { bytes: bytes[i] } : {}), dx: p.dx, dz: p.dz })) });
      })(),
    };
    this.nav.set(kind, entry);
    entry.promise.catch(() => this.nav.get(kind) === entry && this.nav.delete(kind));
    return entry.promise;
  }

  /**
   * Loads the files covering `areas` (LV95 circles) into the cache, in the background lane, opening the blocks they
   * reach into first: a race course's corridor before a timed run. As `PublishedSource.preload`, over all blocks.
   */
  async preload(areas: readonly PreloadArea[], onProgress?: (done: number, total: number) => void, opts: { signal?: AbortSignal; kinds?: readonly PreloadKind[] } = {}): Promise<PreloadResult> {
    await this.openAround(areas, opts.signal);
    const result: PreloadResult = { files: 0, cached: 0, downloaded: 0, bytes: 0, failed: [] };
    // a block the areas reach into that could not be opened: listed as failed as a whole
    for (const b of this.blocks) {
      if (b.state === 'open' || b.state === 'opening') continue;
      try {
        if (areas.some((a) => distanceToBlock(b.id, a.e, a.n) <= a.radius)) result.failed.push(`blocks/${b.id}/ (${b.state}${b.why ? `: ${b.why}` : ''})`);
      } catch {
        // not a block id
      }
    }
    const srcs = [...this.sources.values()].filter((s) => areas.some((a) => distanceToBlock(s.block, a.e, a.n) <= a.radius));
    let doneBefore = 0;
    for (const s of srcs) {
      const r = await s.preload(areas, onProgress && ((done, total) => onProgress(doneBefore + done, doneBefore + total)), opts);
      doneBefore += r.files;
      result.files += r.files;
      result.cached += r.cached;
      result.downloaded += r.downloaded;
      result.bytes += r.bytes;
      result.failed.push(...r.failed.map((p) => `blocks/${s.block}/${p}`));
    }
    return result;
  }

  /** Stops opening blocks and the stitch worker (the game using the world is disposed first). */
  dispose(): void {
    this.abort.abort();
    this.queue = [];
    this.listeners.clear();
    this.runner.dispose();
  }
}
