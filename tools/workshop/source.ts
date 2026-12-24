/** Where a release is read from: the address that the caller configured, and no other. What comes back is not trusted. */
import { createHash } from 'node:crypto';
import { defaultSleep, RetryableHttpError, withRetry, type FetchFn, type RetryOptions } from '../lib/http.ts';
import { bytesText, cleanText } from '../object/report.ts';
import { throwIfStopped, WorkshopError } from './errors.ts';
import { isSha256, parseIndex, parsePlaces, parseReleases, parseWithdrawn, placesKey, releaseKey, RELEASE_LIMITS, RELEASES_KEY, WITHDRAWN_KEY, type PlaceRecord, type ReleasedObject, type ReleaseFile, type ReleaseList, type WithdrawnFile } from './release-format.ts';

export interface ReadOptions {
  signal?: AbortSignal | undefined;
  /** The bytes that came, a piece at a time; negative when a try failed and they are fetched again. */
  onBytes?: ((bytes: number) => void) | undefined;
}
export interface Source {
  /** For messages. */
  name: string;
  /** The file, of at most `limit` bytes. Undefined: there is no such file. Throws a `WorkshopError` `file` when the file is wrong, `connection` when it did not come. */
  read(key: string, limit: number, options?: ReadOptions): Promise<Uint8Array | undefined>;
}

export interface WebOptions {
  /** Replaceable in tests. */
  fetcher?: FetchFn;
  retry?: Pick<RetryOptions, 'retries' | 'baseDelayMs'>;
  /** Without a byte for so long, a try is over. */
  idleMs?: number;
  /** The longest time for one file. */
  fileMs?: number;
}

const THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

/** The files under an address. No key, no cookie and no redirect. */
export function webSource(address: string, { fetcher = fetch, retry = {}, idleMs = 30_000, fileMs = 10 * 60_000 }: WebOptions = {}): Source {
  const base = URL.parse(address);
  if (!base || !(base.protocol === 'https:' || (base.protocol === 'http:' && THIS_COMPUTER.includes(base.hostname)))) throw new WorkshopError('address', 'the address of the workshop objects must start with https:// (http:// only for this computer)');
  if (base.username || base.password || base.search || base.hash) throw new WorkshopError('address', 'write the address of the workshop objects without a user name, "?" and "#"');
  if (!base.pathname.endsWith('/')) base.pathname += '/';

  /** One try. */
  async function get(url: string, key: string, limit: number, { signal, onBytes }: ReadOptions): Promise<Uint8Array | undefined> {
    throwIfStopped(signal);
    const idle = new AbortController();
    const timer = setTimeout(() => idle.abort(new Error('the server stopped sending')), idleMs);
    let total = 0;
    let done = false;
    let body: ReadableStream<Uint8Array> | null = null;
    try {
      const response = await fetcher(url, { redirect: 'manual', credentials: 'omit', headers: { 'user-agent': 'your-map-your-rules' }, signal: AbortSignal.any([idle.signal, AbortSignal.timeout(fileMs), ...(signal ? [signal] : [])]) });
      body = response.body;
      const { status } = response;
      if (status === 404 || status === 410) return undefined;
      if (status >= 300 && status < 400) throw new WorkshopError('file', `${key} leads to another address, and redirects are not followed`);
      if (status === 408 || status === 429 || status >= 500) throw new RetryableHttpError(status, url);
      if (status !== 200 || !body) throw new WorkshopError('file', `${key}: the server answered ${status}`);
      const chunks: Uint8Array[] = [];
      for await (const chunk of body) {
        timer.refresh();
        // (the length that the server names is not trusted)
        if (total + chunk.byteLength > limit) throw new WorkshopError('file', `${key} is larger than ${bytesText(limit)}`);
        total += chunk.byteLength;
        onBytes?.(chunk.byteLength);
        chunks.push(chunk);
      }
      done = true;
      return Buffer.concat(chunks);
    } catch (err) {
      throwIfStopped(signal);
      throw err;
    } finally {
      clearTimeout(timer);
      if (!done) {
        if (total) onBytes?.(-total);
        await body?.cancel().catch(() => {});
      }
    }
  }

  return {
    name: base.href,
    async read(key, limit, options = {}) {
      const url = new URL(key, base).href;
      const { signal } = options;
      try {
        // (a stop also ends the wait before the next try)
        const sleep = (ms: number): Promise<void> => Promise.race([defaultSleep(ms), new Promise<void>((end) => signal?.addEventListener('abort', () => end(), { once: true }))]);
        return await withRetry(() => get(url, key, limit, options), { retries: 2, baseDelayMs: 500, ...retry, sleep });
      } catch (err) {
        if (err instanceof WorkshopError) throw err;
        const { message, cause } = err as Error;
        throw new WorkshopError('connection', cleanText(`${url} did not come: ${cause instanceof Error && cause.message ? cause.message : message}`), { cause: err });
      }
    },
  };
}

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Reads a file of a release and compares its size and hash. */
export async function verified(source: Source, key: string, { sha256: hash, size }: ReleaseFile, what: string, options?: ReadOptions): Promise<Uint8Array> {
  const bytes = await source.read(key, size, options);
  if (!bytes) throw new WorkshopError('file', `${what} is missing in the release`);
  if (bytes.byteLength !== size) throw new WorkshopError('file', `${what} has the wrong size`);
  if (sha256(bytes) !== hash) throw new WorkshopError('file', `${what} is not the file that the release names: wrong hash`);
  return bytes;
}

/** For what a release cannot do without: a wrong file is an error `release`. */
async function needed<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof WorkshopError && err.code === 'file') throw new WorkshopError('release', err.message, { cause: err });
    throw err;
  }
}

/**
 * The models that the workshop has withdrawn; none only when the source has no such list. Read it before every release,
 * also before one with a fixed id. When it throws, nobody knows what is withdrawn: take nothing new.
 */
export const listWithdrawn = (source: Source, options?: ReadOptions): Promise<WithdrawnFile[]> =>
  needed(async () => {
    const bytes = await source.read(WITHDRAWN_KEY, RELEASE_LIMITS.bytes, options);
    return bytes ? parseWithdrawn(bytes) : [];
  });

/** The releases of a source, oldest first; none when it has no list. */
export async function listReleases(source: Source, options?: ReadOptions): Promise<ReleaseList['releases']> {
  const bytes = await source.read(RELEASES_KEY, RELEASE_LIMITS.bytes, options);
  return bytes ? parseReleases(bytes).releases : [];
}

/** The full id for a release that is named by its whole id, by the start of it, or not at all (the newest). */
async function findRelease(source: Source, wanted: string | undefined, options?: ReadOptions): Promise<string> {
  const fail = (why: string): never => {
    throw new WorkshopError('release', why);
  };
  // (with its whole id a release needs no list: a game that stays on one trusts nothing else)
  if (isSha256(wanted)) return wanted;
  if (wanted !== undefined && !/^[0-9a-f]{8,63}$/.test(wanted)) fail('name a release with its id, or at least the first 8 signs of it');
  const ids = (await listReleases(source, options)).map(({ id }) => id);
  if (!ids.length) fail(`there is no release at ${source.name}`);
  if (wanted === undefined) return ids.at(-1)!;
  const [found, more] = new Set(ids.filter((id) => id.startsWith(wanted)));
  if (more) fail(`more than one release starts with ${wanted}: write more of its id`);
  return found ?? fail(`there is no release ${wanted}`);
}

export interface OpenRelease {
  id: string;
  objects: readonly ReleasedObject[];
  places: readonly PlaceRecord[];
}

/**
 * A release without the files of its objects: the newest one, or the one with this id. Anything wrong in it is an error
 * `release`. It can name models that are withdrawn: see `listWithdrawn`.
 */
export const openRelease = (source: Source, wanted?: string, options?: ReadOptions): Promise<OpenRelease> =>
  needed(async () => {
    const id = await findRelease(source, wanted, options);
    const bytes = await source.read(releaseKey(id), RELEASE_LIMITS.bytes, options);
    if (!bytes) throw new WorkshopError('release', `there is no index of the release ${id}`);
    if (sha256(bytes) !== id) throw new WorkshopError('release', `the index of the release has another hash than its name (${id})`);
    const { objects, places: file } = parseIndex(bytes);
    const places = file ? parsePlaces(await verified(source, placesKey(file.sha256), file, 'the file of the places', options), new Set(objects.map((o) => o.id))) : [];
    return { id, objects, places };
  });
