/**
 * The workshop objects of the local app (tools/workshop): downloads them into `<USER_DIR>/workshop/`, keeps the list that
 * the player chose beside them (`list.json`), and gives them to the page. See viewer/README.md, "Workshop objects".
 *
 *   GET    /api/workshop/state                 → what is there, what runs, what went wrong
 *   PUT    /api/workshop/list                  ← a list file (application/json): keeps it and starts an update
 *   DELETE /api/workshop/list                  → removes the objects and the list
 *   POST   /api/workshop/update                → starts an update with the list that is there
 *   POST   /api/workshop/stop                  → stops it
 *   GET    /api/workshop/objects?minE=…&minN=… → the entries for the engine in this square of 4 km
 *   GET    /api/workshop/credits               → author, licence and sources of all of them
 *   GET    /api/workshop/models/<sha256>       → a model; `texts/<sha256>`: the text of a licence
 *
 * The address of the workshop is `WORKSHOP_URL` of the server. The page cannot name one and is not told it. Requests that
 * a browser sends from another site are refused. A file is served only when the objects that are there name its hash.
 * One update at a time; it goes on when the page is closed.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readFile, rm, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { parseEnv } from 'node:util';
import type { Connect } from 'vite';
import { writeAtomic } from '../tools/lib/lock.ts';
import { WorkshopError } from '../tools/workshop/errors.ts';
import { LIST_LIMITS, parseList, readObjects, removeObjects, updateObjects, type Choice, type LocalFile, type Source, type WorkshopObject } from '../tools/workshop/index.ts';
import { OBJECT_AREA, OBJECTS_IN_AREA, type ExtraObject } from './src/extra-objects.ts';
import { NOTE_KINDS, WORKSHOP_API, type HiddenReason, type NoteGroup, type WorkshopArea, type WorkshopCredit, type WorkshopProblem, type WorkshopState } from './src/workshop-objects.ts';
import { HttpError, readBody, sameOrigin, send } from './user-storage.ts';

const PREFIX = `/${WORKSHOP_API}`;
const LIST_FILE = 'list.json';
/** Ids named of a group of notes. */
const NAMED = 8;

/** The address of the workshop: `WORKSHOP_URL` of the environment, else of the file `.env` of the repository; '' for none. Nothing else of the file is used. */
export function workshopAddress(repo: string, env: NodeJS.ProcessEnv = process.env): string {
  const file = path.join(repo, '.env');
  return (env.WORKSHOP_URL ?? (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')).WORKSHOP_URL : undefined) ?? '').trim();
}

/** Why the game cannot show an object, as far as it is known without the map. */
function hiddenBecause({ object: { id, place } }: WorkshopObject, landmarks: ReadonlySet<string>): HiddenReason | undefined {
  if (!place) return 'noPlace';
  if (place.map !== 'lv95') return 'otherMap';
  // Without its `clears` it would stand inside the buildings that it is there for; and the engine takes nothing away for an extra object
  if (place.clears) return 'clears';
  return landmarks.has(id) ? 'landmark' : undefined;
}

const squareOf = ([e, n]: readonly [number, number]): string => `${Math.floor(e / OBJECT_AREA) * OBJECT_AREA},${Math.floor(n / OBJECT_AREA) * OBJECT_AREA}`;

/** What is on the disk, ready to be served. */
interface Shown {
  objects: number;
  /** By their square, in the order of the release. */
  squares: ReadonlyMap<string, readonly ExtraObject[]>;
  hidden: Partial<Record<HiddenReason, number>>;
  notes: NoteGroup[];
  version: string;
  credits: WorkshopCredit[];
  models: ReadonlyMap<string, LocalFile>;
  texts: ReadonlyMap<string, LocalFile>;
}

function shownOf(there: Awaited<ReturnType<typeof readObjects>>, landmarks: ReadonlySet<string>): Shown {
  const squares = new Map<string, ExtraObject[]>();
  const hidden: Shown['hidden'] = {};
  for (const found of there?.objects ?? []) {
    const { object, model } = found;
    const square = object.place && squareOf(object.place.at);
    const others = square === undefined ? undefined : squares.get(square);
    const reason = hiddenBecause(found, landmarks) ?? (others?.length === OBJECTS_IN_AREA ? 'crowded' : undefined);
    if (reason) {
      hidden[reason] = (hidden[reason] ?? 0) + 1;
      continue;
    }
    const { id, kind, name, size, author, licence, sources, collision, place, reality } = object;
    const entry: ExtraObject = { id, kind, name, size, author, licence, sources, collision, place: place!, model: `${WORKSHOP_API}models/${model.sha256}`, sha256: model.sha256, state: 'normal', ...(reality ? { reality } : {}) };
    if (others) others.push(entry);
    else squares.set(square!, [entry]);
  }
  const notes = NOTE_KINDS.flatMap((kind): NoteGroup[] => {
    const same = (there?.notes ?? []).filter((n) => (n.kept ? 'kept' : n.kind) === kind);
    return same.length ? [{ kind, count: same.length, ids: same.flatMap((n) => n.id ?? []).slice(0, NAMED) }] : [];
  });
  const objects = there?.objects ?? [];
  return {
    objects: objects.length,
    squares,
    hidden,
    notes,
    version: createHash('sha256').update(JSON.stringify([...squares])).digest('hex').slice(0, 16),
    credits: objects.map(({ object: { name, author, licence, sources, reality }, licenceText }) => ({ name, author, licence, sources, ...(reality ? { reality } : {}), ...(licenceText ? { text: licenceText.sha256 } : {}) })),
    models: new Map(objects.map(({ model }) => [model.sha256, model])),
    texts: new Map(objects.flatMap(({ licenceText }) => (licenceText ? [[licenceText.sha256, licenceText] as const] : []))),
  };
}

/** Why a request is refused. */
class Refused extends Error {
  readonly status: number;
  readonly problem: WorkshopProblem;
  constructor(status: number, problem: WorkshopProblem) {
    super(problem);
    this.status = status;
    this.problem = problem;
  }
}

export interface WorkshopOptions {
  /** The user folder. */
  userDir: string;
  source: Source;
  /** The ids of the landmarks that the game has: it shows these, and not an object with the same id. */
  landmarks?: ReadonlySet<string>;
  log?(message: string): void;
}

export class WorkshopServer {
  private readonly dir: string;
  private readonly o: WorkshopOptions;
  private job: { abort: AbortController; progress?: NonNullable<WorkshopState['running']>['progress'] } | undefined;
  private problem: WorkshopProblem | undefined;
  private cache: { of: string; shown: Shown } | undefined;

  constructor(o: WorkshopOptions) {
    this.o = o;
    this.dir = path.join(o.userDir, 'workshop');
  }

  /** The objects that are there; read again only when `objects.json` was written. */
  private async shown(): Promise<Shown> {
    const s = await stat(path.join(this.dir, 'objects.json')).catch(() => undefined);
    const of = s ? `${s.ino} ${s.mtimeMs} ${s.size}` : '';
    if (this.cache?.of !== of) this.cache = { of, shown: shownOf(await readObjects(this.dir), this.o.landmarks ?? new Set()) };
    return this.cache.shown;
  }

  /** The list that the player chose. */
  private async list(): Promise<Choice | undefined> {
    const file = path.join(this.dir, LIST_FILE);
    const s = await stat(file).catch(() => undefined);
    if (!s) return undefined;
    if (s.size > LIST_LIMITS.bytes) throw new WorkshopError('list', 'the list file is larger than 1 MB');
    return parseList(await readFile(file));
  }

  async state(): Promise<WorkshopState> {
    // both from before the files are read: an update that ends meanwhile still counts as running, and the next answer has all of its end
    const { job } = this;
    let { problem } = this;
    const failed = (err: unknown): undefined => void (problem ??= this.problemOf(err));
    const { objects, hidden, notes, version } = (await this.shown().catch(failed)) ?? shownOf(undefined, new Set());
    const choice = await this.list().catch((err: unknown) => (failed(err), 'broken' as const));
    return {
      ...(choice ? { choice: choice !== 'broken' && choice.objects === 'all' ? 'all' : 'list' } : {}),
      objects,
      hidden,
      notes,
      version,
      ...(job ? { running: job.progress ? { progress: job.progress } : {} } : {}),
      ...(problem && !job ? { problem } : {}),
    };
  }

  /** Keeps a list file and starts an update. */
  async choose(text: string): Promise<void> {
    const choice = parseList(new TextEncoder().encode(text));
    this.run(async (signal) => {
      await mkdir(this.dir, { recursive: true });
      await writeAtomic(path.join(this.dir, LIST_FILE), text);
      await this.download(choice, signal);
    });
  }

  async update(): Promise<void> {
    this.run(async (signal) => {
      const choice = await this.list();
      if (!choice) throw new WorkshopError('list', 'there is no list');
      await this.download(choice, signal);
    });
  }

  stop(): void {
    this.job?.abort.abort();
  }

  async remove(): Promise<void> {
    await this.run(async () => {
      await removeObjects(this.dir);
      await rm(path.join(this.dir, LIST_FILE), { force: true });
    });
  }

  private async download(choice: Choice, signal: AbortSignal): Promise<void> {
    const job = this.job!;
    await updateObjects({ dir: this.dir, source: this.o.source, choice, signal, onProgress: (p) => (job.progress = p) });
  }

  /** One thing at a time. How it ended is in the state. */
  private run(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (this.job) throw new Refused(409, 'busy');
    const job = { abort: new AbortController() };
    this.job = job;
    this.problem = undefined;
    return work(job.abort.signal)
      .catch((err: unknown) => {
        this.problem = this.problemOf(err);
      })
      .finally(() => {
        this.job = undefined;
      });
  }

  private problemOf(err: unknown): WorkshopProblem {
    const code = err instanceof WorkshopError ? err.code : undefined;
    // the address and what is wrong in detail are for the window of the server
    if (code !== 'stopped') this.o.log?.(`workshop objects: ${err instanceof Error ? err.message : String(err)}`);
    return code === undefined || code === 'address' || code === 'file' ? 'disk' : code;
  }

  private async answer(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const [part, name, ...more] = url.pathname.slice(PREFIX.length).split('/');
    const method = req.method ?? 'GET';
    const is = (m: string, p: string): boolean => method === m && part === p && name === undefined;
    if (is('GET', 'state')) return send(res, 200, await this.state());
    if (is('GET', 'credits')) return send(res, 200, (await this.shown()).credits);
    if (is('GET', 'objects')) {
      const [e, n] = ['minE', 'minN'].map((k) => Number(url.searchParams.get(k) ?? NaN)) as [number, number];
      if (![e, n].every((v) => Number.isInteger(v) && v % OBJECT_AREA === 0)) throw new HttpError(400, 'not a square');
      const { version, squares } = await this.shown();
      return send(res, 200, { version, objects: [...(squares.get(`${e},${n}`) ?? [])] } satisfies WorkshopArea);
    }
    if (method === 'GET' && (part === 'models' || part === 'texts') && name !== undefined && !more.length) return this.file(res, part, name);
    if (is('PUT', 'list')) {
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'send application/json');
      const text = await readBody(req, LIST_LIMITS.bytes).catch((err: unknown) => {
        throw err instanceof HttpError ? new Refused(err.status, 'list') : err;
      });
      await this.choose(text).catch((err: unknown) => {
        throw err instanceof WorkshopError ? new Refused(422, this.problemOf(err)) : err;
      });
      return send(res, 200, await this.state());
    }
    if (is('DELETE', 'list')) await this.remove();
    else if (is('POST', 'update')) await this.update();
    else if (is('POST', 'stop')) this.stop();
    else throw new HttpError(404, 'not found');
    send(res, 200, await this.state());
  }

  /** A file that the objects name, by its hash. Its name on the disk comes from the record, never from the request. */
  private async file(res: ServerResponse, part: 'models' | 'texts', hash: string): Promise<void> {
    const found = /^[0-9a-f]{64}$/.test(hash) ? (await this.shown())[part].get(hash) : undefined;
    const s = found && (await lstat(found.path).catch(() => undefined));
    if (!found || !s?.isFile() || s.size !== found.size) throw new HttpError(404, 'not found');
    const body = await readFile(found.path);
    res.statusCode = 200;
    res.setHeader('Content-Type', part === 'models' ? 'model/gltf-binary' : 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(body.byteLength));
    // (the engine keeps the models itself, by their hash)
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
  }

  readonly middleware: Connect.NextHandleFunction = (req, res, next) => {
    if (!(req.url ?? '').startsWith(PREFIX)) return next();
    void (async () => {
      try {
        // (a picture or a link on another page sends no Origin, but the browser says where it comes from)
        if (!sameOrigin(req) || ['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site']))) throw new HttpError(403, 'requests from other sites are refused');
        await this.answer(req, res, new URL(req.url!, 'http://localhost'));
      } catch (err) {
        if (res.headersSent) return void res.destroy();
        if (err instanceof HttpError) return send(res, err.status, { error: err.message });
        if (err instanceof Refused) return send(res, err.status, { problem: err.problem });
        send(res, 500, { problem: this.problemOf(err) });
      }
    })();
  };
}
