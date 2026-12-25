/** Objects as files in a folder: offline development, tests, and self-hosting from a folder. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { checkExpires, checkKey, checkUpload, contentTypeFor, tooLong, type ObjectStore, type ObjectUploads, type UploadFile } from './types.ts';

export interface LocalConfig {
  dir: string;
  /** HMAC key for the signed URLs. */
  secret: string;
  /** Prepended to the key in presigned URLs, e.g. `/objects/`. */
  urlPrefix: string;
}

export interface LocalStore extends ObjectStore, ObjectUploads {
  readonly dir: string;
  readonly secret: string;
  readonly urlPrefix: string;
  /** For tests: a clock. */
  now: () => number;
}

/** Served when an object was stored without a Cache-Control (or has no metadata): revalidate every time. */
const DEFAULT_CACHE_CONTROL = 'private, no-cache';
/** Per-object metadata lives under `<dir>/.meta/<key>.json`; keys cannot start with `.`, so it never collides with an object. */
const META_DIR = '.meta';

interface Meta {
  contentType: string;
  cacheControl?: string;
}

function sign(secret: string, key: string, exp: number): string {
  return createHmac('sha256', secret).update(`${key}\n${exp}`).digest('hex');
}

/** An upload's own signature: its first line cannot be a key, so no signature for reading fits. */
function signUpload(secret: string, key: string, exp: number, file: UploadFile): string {
  return createHmac('sha256', secret).update(`PUT\n${key}\n${exp}\n${file.size}\n${file.sha256}\n${file.contentType}`).digest('hex');
}

const sameHex = (given: string, expected: string): boolean => /^[0-9a-f]{64}$/.test(given) && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));

export function createLocalStore(cfg: LocalConfig): LocalStore {
  const dir = path.resolve(cfg.dir);
  const file = (key: string): string => path.join(dir, ...checkKey(key).split('/'));
  const store: LocalStore = {
    dir,
    secret: cfg.secret,
    urlPrefix: cfg.urlPrefix,
    now: () => Date.now(),
    async presignGet(key, expiresSeconds) {
      checkKey(key);
      const exp = Math.floor(store.now() / 1000) + checkExpires(expiresSeconds);
      return `${cfg.urlPrefix}${key}?exp=${exp}&sig=${sign(cfg.secret, key, exp)}`;
    },
    async presignPut(key, file, expiresSeconds) {
      checkKey(key);
      const { size, sha256, contentType } = checkUpload(file);
      const exp = Math.floor(store.now() / 1000) + checkExpires(expiresSeconds);
      const query = new URLSearchParams({ exp: String(exp), size: String(size), sha256, sig: signUpload(cfg.secret, key, exp, file) });
      return { url: `${cfg.urlPrefix}${key}?${query}`, headers: { 'Content-Type': contentType } };
    },
    async head(key) {
      const s = await stat(file(key)).catch(notFound);
      if (!s?.isFile()) return undefined;
      return { size: s.size, contentType: readMeta(dir, key).contentType };
    },
    async put(key, body, opts) {
      if (!opts?.contentType) throw new Error('put needs a content type');
      const meta: Meta = { contentType: opts.contentType, ...(opts.cacheControl ? { cacheControl: opts.cacheControl } : {}) };
      // Metadata first, so an object that exists always has its metadata.
      writeAtomic(metaFile(dir, key), new TextEncoder().encode(JSON.stringify(meta)));
      writeAtomic(file(key), body);
    },
    async getBytes(key, maxBytes) {
      if (maxBytes !== undefined && ((await stat(file(key)).catch(notFound))?.size ?? 0) > maxBytes) throw tooLong(key, maxBytes);
      const bytes = await readFile(file(key)).catch(notFound);
      return bytes && new Uint8Array(bytes);
    },
  };
  return store;
}

/** A missing object is undefined; any other error (permissions, I/O) is thrown, never taken for a missing object. */
function notFound(err: unknown): undefined {
  if ((err as NodeJS.ErrnoException)?.code === 'ENOENT' || (err as NodeJS.ErrnoException)?.code === 'ENOTDIR') return undefined;
  throw err;
}

function metaFile(dir: string, key: string): string {
  return `${path.join(dir, META_DIR, ...checkKey(key).split('/'))}.json`;
}

function writeAtomic(target: string, body: Uint8Array): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, body);
  renameSync(tmp, target);
}

/** The stored metadata; for a file placed in the folder by hand, the type from its extension (or octet-stream). */
function readMeta(dir: string, key: string): Meta {
  try {
    const m = JSON.parse(readFileSync(metaFile(dir, key), 'utf8')) as Partial<Meta>;
    if (typeof m.contentType === 'string') return { contentType: m.contentType, ...(typeof m.cacheControl === 'string' ? { cacheControl: m.cacheControl } : {}) };
  } catch {
    // no metadata
  }
  try {
    return { contentType: contentTypeFor(key) };
  } catch {
    return { contentType: 'application/octet-stream' };
  }
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

/** The key in the address of a request; undefined when it is none of this store. */
function keyOf(url: URL, store: LocalStore): string | undefined {
  try {
    const rel = decodeURIComponent(url.pathname);
    const prefix = store.urlPrefix.startsWith('/') ? store.urlPrefix : new URL(store.urlPrefix, url).pathname;
    return rel.startsWith(prefix) ? checkKey(rel.slice(prefix.length)) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Takes the file of a `presignPut` address, for a server that keeps its objects in a folder. 403 for a bad or expired
 * signature, 400 when the size or the hash is another one; nothing is written then.
 */
export async function receiveLocalObject(req: Request, store: LocalStore): Promise<Response> {
  if (req.method !== 'PUT') return text(405, 'method not allowed');
  const url = new URL(req.url);
  const key = keyOf(url, store);
  if (!key) return text(404, 'not found');
  const exp = Number(url.searchParams.get('exp'));
  const file: UploadFile = { size: Number(url.searchParams.get('size')), sha256: url.searchParams.get('sha256') ?? '', contentType: req.headers.get('content-type') ?? '' };
  if (!sameHex(url.searchParams.get('sig') ?? '', signUpload(store.secret, key, exp, file)) || exp * 1000 < store.now()) return text(403, 'forbidden');
  const parts: Uint8Array[] = [];
  let length = 0;
  const hash = createHash('sha256');
  for await (const part of req.body ?? []) {
    length += part.length;
    if (length > file.size) return text(400, 'another size');
    hash.update(part);
    parts.push(part);
  }
  if (length !== file.size) return text(400, 'another size');
  if (hash.digest('hex') !== file.sha256) return text(400, 'another file');
  await store.put(key, new Uint8Array(Buffer.concat(parts)), { contentType: file.contentType });
  return new Response(null, { status: 200 });
}

/** Serves a presigned object request (`<urlPrefix><key>?exp=&sig=`). 403 for a bad or expired signature, 404 when missing. */
export async function serveLocalObject(req: Request, store: LocalStore): Promise<Response> {
  const url = new URL(req.url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'method not allowed');
  const key = keyOf(url, store);
  if (!key) return text(404, 'not found');
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') ?? '';
  if (!Number.isInteger(exp) || !sameHex(sig, sign(store.secret, key, exp)) || exp * 1000 < store.now()) return text(403, 'forbidden');
  let target: string;
  try {
    const real = realpathSync(path.join(store.dir, ...key.split('/')));
    const root = realpathSync(store.dir);
    if (real !== root && !real.startsWith(root + path.sep)) return text(404, 'not found');
    target = real;
  } catch {
    return text(404, 'not found');
  }
  const bytes = await readFile(target).catch(() => undefined);
  if (!bytes) return text(404, 'not found');
  const meta = readMeta(store.dir, key);
  return new Response(req.method === 'HEAD' ? null : new Uint8Array(bytes), {
    status: 200,
    headers: { 'Content-Type': meta.contentType, 'Content-Length': String(bytes.length), 'Cache-Control': meta.cacheControl ?? DEFAULT_CACHE_CONTROL },
  });
}
