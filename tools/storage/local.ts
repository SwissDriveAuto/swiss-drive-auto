/** Objects as files in a folder: offline development, tests, and self-hosting from a folder. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { checkExpires, checkKey, contentTypeFor, type ObjectStore } from './types.ts';

export interface LocalConfig {
  dir: string;
  /** HMAC key for the signed URLs. */
  secret: string;
  /** Prepended to the key in presigned URLs, e.g. `/objects/`. */
  urlPrefix: string;
}

export interface LocalStore extends ObjectStore {
  readonly dir: string;
  readonly secret: string;
  readonly urlPrefix: string;
  /** For tests: a clock. */
  now: () => number;
}

const CACHE_CONTROL = 'private, max-age=31536000, immutable';

function sign(secret: string, key: string, exp: number): string {
  return createHmac('sha256', secret).update(`${key}\n${exp}`).digest('hex');
}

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
    async head(key) {
      const s = await stat(file(key)).catch(() => undefined);
      if (!s?.isFile()) return undefined;
      return { size: s.size, contentType: typeOf(key) };
    },
    async put(key, body) {
      // The content type is derived from the extension, so a caller's type must agree with it.
      typeOf(key);
      const target = file(key);
      mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      writeFileSync(tmp, body);
      renameSync(tmp, target);
    },
    async getBytes(key) {
      const bytes = await readFile(file(key)).catch(() => undefined);
      return bytes && new Uint8Array(bytes);
    },
  };
  return store;
}

function typeOf(key: string): string {
  return contentTypeFor(key);
}

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

/** Serves a presigned object request (`<urlPrefix><key>?exp=&sig=`). 403 for a bad or expired signature, 404 when missing. */
export async function serveLocalObject(req: Request, store: LocalStore): Promise<Response> {
  const url = new URL(req.url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'method not allowed');
  let key: string;
  try {
    const rel = decodeURIComponent(url.pathname);
    const prefix = store.urlPrefix.startsWith('/') ? store.urlPrefix : new URL(store.urlPrefix, url).pathname;
    if (!rel.startsWith(prefix)) return text(404, 'not found');
    key = checkKey(rel.slice(prefix.length));
  } catch {
    return text(404, 'not found');
  }
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') ?? '';
  const expected = Buffer.from(sign(store.secret, key, exp), 'hex');
  const given = /^[0-9a-f]{64}$/.test(sig) ? Buffer.from(sig, 'hex') : Buffer.alloc(0);
  if (!Number.isInteger(exp) || given.length !== expected.length || !timingSafeEqual(given, expected) || exp * 1000 < store.now()) return text(403, 'forbidden');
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
  return new Response(req.method === 'HEAD' ? null : new Uint8Array(bytes), {
    status: 200,
    headers: { 'Content-Type': typeOf(key), 'Content-Length': String(bytes.length), 'Cache-Control': CACHE_CONTROL },
  });
}
