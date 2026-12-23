/**
 * The storage API of the viewer's server (dev and preview): user-made data
 * as JSON files in a private folder, `USER_DIR` (relative to the
 * repository root or absolute; default `data/user`, git-ignored like all of
 * `data/`). See viewer/README.md "Races: storage".
 *
 *   GET    /api/user/<collection>        → { entries: [{ id, bytes, modified }] }
 *   GET    /api/user/<collection>/<id>   → the document
 *   PUT    /api/user/<collection>/<id>   ← the document (application/json)
 *   DELETE /api/user/<collection>/<id>   → moved into trash/
 *
 * Collections and their validators are in src/user-store.ts. Safety: only
 * the known collections and slug ids (so no path ever leaves the folder),
 * JSON only, a size limit per collection checked while reading the body,
 * schema-checked before anything is written; road styles and placed objects made from another
 * revision than the stored one are refused (409); writes go to a temporary file
 * that is renamed over the old one, after the old one was copied to
 * `<id>.json.bak`; nothing is ever deleted: DELETE moves the file (and its
 * `.bak`) to `trash/<collection>/<id>.<time>.json`. Requests that a browser
 * sends from another site (an `Origin` that is not this server) are refused.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { Connect } from 'vite';
import { isSlug } from './src/race-model.ts';
import { assertReplaces, COLLECTIONS, isCollection, validateDoc, type Collection, type StoredEntry } from './src/user-store.ts';

export const API_PREFIX = '/api/user/';

/** The user data folder chosen at start-up. */
export function userDir(root: string, env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.USER_DIR?.trim();
  return path.resolve(root, dir || path.join('data', 'user'));
}

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** A request path below the prefix taken apart: a collection, and an id or none. Throws a 404 for anything else. */
export function parseApiPath(rel: string): { collection: Collection; id?: string } {
  const parts = rel.split('?')[0]!.split('/');
  const [c, id, ...rest] = parts;
  if (!c || !isCollection(c) || rest.length || (id !== undefined && id !== '' && !isSlug(id))) throw new HttpError(404, 'no such collection or id');
  return id ? { collection: c, id } : { collection: c };
}

/** The files of the store; every path is built from a known collection and a slug, so it stays inside `dir`. */
export class FileStore {
  readonly dir: string;
  private readonly now: () => Date;

  constructor(dir: string, now: () => Date = () => new Date()) {
    this.dir = path.resolve(dir);
    this.now = now;
  }

  private file(collection: Collection, id: string): string {
    if (!isCollection(collection) || !isSlug(id)) throw new HttpError(404, 'no such collection or id');
    const f = path.join(this.dir, collection, `${id}.json`);
    if (!f.startsWith(this.dir + path.sep)) throw new HttpError(404, 'outside the store');
    return f;
  }

  list(collection: Collection): StoredEntry[] {
    const d = path.join(this.dir, collection);
    if (!existsSync(d)) return [];
    const out: StoredEntry[] = [];
    for (const name of readdirSync(d)) {
      const m = /^(.+)\.json$/.exec(name);
      if (!m || !isSlug(m[1]!)) continue;
      const s = statSync(path.join(d, name));
      if (s.isFile()) out.push({ id: m[1]!, bytes: s.size, modified: s.mtimeMs });
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  read(collection: Collection, id: string): string | undefined {
    const f = this.file(collection, id);
    return existsSync(f) ? readFileSync(f, 'utf8') : undefined;
  }

  /** Validates and writes atomically, keeping the previous version as `<id>.json.bak`. */
  write(collection: Collection, id: string, doc: unknown): void {
    let text: string;
    try {
      text = validateDoc(collection, id, doc);
    } catch (err) {
      throw new HttpError(422, err instanceof Error ? err.message : String(err));
    }
    if (collection === 'roads' || collection === 'objects') {
      // read and written in one go, so no other request comes between; a file that cannot be read is not replaced
      try {
        const stored = this.read(collection, id);
        if (stored !== undefined) assertReplaces(COLLECTIONS[collection].check(JSON.parse(stored)), doc);
      } catch (err) {
        throw new HttpError(409, err instanceof Error ? err.message : String(err));
      }
    }
    const f = this.file(collection, id);
    mkdirSync(path.dirname(f), { recursive: true });
    const tag = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const tmp = `${f}.tmp-${tag}`;
    writeFileSync(tmp, `${text}\n`, { flag: 'wx' });
    if (existsSync(f)) {
      const bakTmp = `${f}.bak.tmp-${tag}`;
      copyFileSync(f, bakTmp);
      renameSync(bakTmp, `${f}.bak`);
    }
    renameSync(tmp, f);
  }

  /** Moves the document (and its previous version) into `trash/<collection>/`; returns whether there was one. */
  remove(collection: Collection, id: string): boolean {
    const f = this.file(collection, id);
    if (!existsSync(f)) return false;
    const trash = path.join(this.dir, 'trash', collection);
    mkdirSync(trash, { recursive: true });
    const stamp = this.now().toISOString().replace(/[:.]/g, '-');
    let target = path.join(trash, `${id}.${stamp}.json`);
    for (let n = 2; existsSync(target); n++) target = path.join(trash, `${id}.${stamp}-${n}.json`);
    renameSync(f, target);
    if (existsSync(`${f}.bak`)) renameSync(`${f}.bak`, `${target}.bak`);
    return true;
  }
}

/** Reads a request body of at most `max` bytes (a longer one is read to its end, not kept, and refused). */
export function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= max) chunks.push(c);
    });
    req.on('end', () => (size > max ? reject(new HttpError(413, `more than ${max} bytes`)) : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

export function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

/** Whether a browser request comes from a page of this server (no Origin header: not a cross-site browser request). */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    // HTTP/2 (the dev server over https) has :authority instead of Host
    const host = req.headers.host ?? (req.headers[':authority'] as string | undefined);
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The API as a connect middleware. */
export function userStorage(store: FileStore): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith(API_PREFIX)) return next();
    void (async () => {
      try {
        if (!sameOrigin(req)) throw new HttpError(403, 'requests from other sites are refused');
        const { collection, id } = parseApiPath(url.slice(API_PREFIX.length));
        const method = req.method ?? 'GET';
        if (!id) {
          if (method !== 'GET') throw new HttpError(405, 'only GET on a collection');
          return send(res, 200, { entries: store.list(collection) });
        }
        if (method === 'GET') {
          const text = store.read(collection, id);
          return text === undefined ? send(res, 404, { error: 'not found' }) : send(res, 200, text);
        }
        if (method === 'PUT') {
          if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'send application/json');
          const body = await readBody(req, COLLECTIONS[collection].maxBytes);
          let doc: unknown;
          try {
            doc = JSON.parse(body);
          } catch {
            throw new HttpError(400, 'not JSON');
          }
          store.write(collection, id, doc);
          return send(res, 200, { ok: true });
        }
        if (method === 'DELETE') {
          const had = store.remove(collection, id);
          return send(res, had ? 200 : 404, had ? { ok: true } : { error: 'not found' });
        }
        throw new HttpError(405, 'GET, PUT or DELETE');
      } catch (err) {
        const status = err instanceof HttpError ? err.status : 500;
        if (status === 500) console.error('[user storage]', err);
        if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  };
}
