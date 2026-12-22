/**
 * The server side of the block picker (`blocks.html`): what is downloaded
 * and built per map block, one background job at a time (`npm run blocks --
 * download|build`), and the owner's saved selection.
 *
 *   GET  /api/blocks/status     per block: 1 km tiles downloaded by kind, bytes, dates; block.json of built blocks; the job
 *   GET  /api/blocks/job        the job with its last output lines
 *   POST /api/blocks/job        { command: "download" | "build", blocks: [ids], imagery?: "low" | "high" | "none", aerial?: boolean }
 *   GET  /api/blocks/selection  the saved selection (block ids), from <data>/personal/blocks-selection.json
 *   PUT  /api/blocks/selection  { blocks: [ids] }
 *
 * Only requests from pages of this server are taken (same origin). The
 * selection is personal (it may show where the owner lives): it stays in the
 * git-ignored personal folder.
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Connect } from 'vite';
import { blockOf, parseBlockId } from '../tools/lib/blocks.ts';
import type { BlockState } from '../tools/blocks/build.ts';
import type { ManifestEntry } from '../tools/swisstopo-download/manifest.ts';
import { parseTileName } from '../tools/map/sources.ts';
import { HttpError, readBody, sameOrigin, send } from './user-storage.ts';

export const BLOCKS_API = '/api/blocks/';

/** Kinds of 1 km tiles counted per block. */
export type TileKind = 'terrain' | 'imagery' | 'imageryHigh' | 'terrainFine';

export interface BlockDownloads {
  /** 1 km tiles on disk by kind. */
  tiles: Record<TileKind, number>;
  /** Bytes on disk by kind. */
  bytes: Record<TileKind, number>;
  /** Years of the imagery and terrain tiles. */
  years: string[];
}

export interface BlocksStatus {
  downloads: Record<string, BlockDownloads>;
  built: Record<string, BlockState>;
  job?: JobInfo;
}

const KIND: Record<string, TileKind> = { 'terrain-2m': 'terrain', 'terrain-0.5m': 'terrainFine', 'imagery-2m': 'imagery', 'imagery-0.1m': 'imageryHigh' };

/** Counts the downloaded 1 km tiles per block from the download manifest's entries. */
export function downloadsByBlock(entries: readonly ManifestEntry[]): Record<string, BlockDownloads> {
  const out: Record<string, BlockDownloads> = {};
  const zero = (): Record<TileKind, number> => ({ terrain: 0, imagery: 0, imageryHigh: 0, terrainFine: 0 });
  for (const e of entries) {
    const kind = KIND[e.dataset];
    if (!kind) continue;
    const t = parseTileName(e.asset);
    if (!t) continue;
    const id = blockOf(t.rect.minE, t.rect.minN).id;
    const b = (out[id] ??= { tiles: zero(), bytes: zero(), years: [] });
    b.tiles[kind]++;
    b.bytes[kind] += e.size;
    const year = e.itemDate.slice(0, 4);
    if (!b.years.includes(year)) b.years.push(year);
  }
  for (const b of Object.values(out)) b.years.sort();
  return out;
}

/** The block.json of every block folder in the map folder (also one linked from another map folder). */
export function builtBlocks(mapDir: string): Record<string, BlockState> {
  const out: Record<string, BlockState> = {};
  if (!existsSync(mapDir)) return out;
  for (const d of readdirSync(mapDir, { withFileTypes: true })) {
    if (!d.isDirectory() && !(d.isSymbolicLink() && statSync(path.join(mapDir, d.name), { throwIfNoEntry: false })?.isDirectory())) continue;
    try {
      const s = JSON.parse(readFileSync(path.join(mapDir, d.name, 'block.json'), 'utf8')) as BlockState;
      if (s.id === d.name) out[s.id] = s;
    } catch {
      // not a block folder, or not built yet
    }
  }
  return out;
}

export interface JobRequest {
  command: 'download' | 'build';
  blocks: string[];
  imagery?: 'low' | 'high' | 'none';
  aerial?: boolean;
}

/** Checks a job request and gives the arguments of `tools/blocks/main.ts`. */
export function jobArgs(body: unknown): string[] {
  const r = body as Partial<JobRequest> | undefined;
  if (!r || (r.command !== 'download' && r.command !== 'build')) throw new HttpError(400, 'command is download or build');
  if (!Array.isArray(r.blocks) || r.blocks.length === 0 || r.blocks.length > 300) throw new HttpError(400, 'blocks: 1 to 300 block ids');
  const ids = r.blocks.map((id) => {
    try {
      return parseBlockId(String(id)).id;
    } catch (err) {
      throw new HttpError(400, err instanceof Error ? err.message : String(err));
    }
  });
  const args = [r.command, '--blocks', ids.join(','), '--yes'];
  if (r.command === 'download') {
    const imagery = r.imagery ?? 'low';
    if (!['low', 'high', 'none'].includes(imagery)) throw new HttpError(400, 'imagery is low, high or none');
    args.push('--imagery', imagery);
  } else if (r.aerial) args.push('--aerial');
  return args;
}

export interface JobInfo {
  args: string[];
  started: string;
  finished?: string;
  code?: number | null;
  running: boolean;
  lines?: string[];
}

/** Runs one `npm run blocks` job at a time in the background and keeps its last output lines. */
export class BlockJobs {
  private job: (JobInfo & { lines: string[] }) | undefined;
  private readonly repo: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly keep: number;
  constructor(repo: string, env: NodeJS.ProcessEnv, keep = 400) {
    this.repo = repo;
    this.env = env;
    this.keep = keep;
  }

  info(withLines = false): JobInfo | undefined {
    if (!this.job) return undefined;
    const { lines, ...rest } = this.job;
    return withLines ? { ...rest, lines: [...lines] } : rest;
  }

  start(args: string[]): JobInfo {
    if (this.job?.running) throw new HttpError(409, 'a job is running; wait for it to finish');
    const job: JobInfo & { lines: string[] } = { args, started: new Date().toISOString(), running: true, lines: [] };
    this.job = job;
    const child = spawn(process.execPath, [path.join(this.repo, 'tools', 'blocks', 'main.ts'), ...args], { cwd: this.repo, env: this.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let rest = '';
    const take = (chunk: Buffer) => {
      const text = rest + chunk.toString('utf8');
      const parts = text.split(/\r?\n/);
      rest = parts.pop() ?? '';
      job.lines.push(...parts);
      if (job.lines.length > this.keep) job.lines.splice(0, job.lines.length - this.keep);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => {
      if (rest) job.lines.push(rest);
      job.running = false;
      job.code = code;
      job.finished = new Date().toISOString();
    });
    child.on('error', (err) => {
      job.lines.push(`could not start: ${err.message}`);
      job.running = false;
      job.code = -1;
      job.finished = new Date().toISOString();
    });
    return this.info()!;
  }
}

/** The blocks API as a connect middleware. */
export function blocksApi(o: { dataDir: string; mapDir: string; repo: string }): Connect.NextHandleFunction {
  const jobs = new BlockJobs(o.repo, { ...process.env, DATA_DIR: o.dataDir });
  const selectionFile = path.join(o.dataDir, 'personal', 'blocks-selection.json');
  return (req, res, next) => {
    const url = (req.url ?? '').split('?')[0]!;
    if (!url.startsWith(BLOCKS_API)) return next();
    void (async () => {
      try {
        if (!sameOrigin(req)) throw new HttpError(403, 'requests from other sites are refused');
        const route = url.slice(BLOCKS_API.length);
        const method = req.method ?? 'GET';
        if (route === 'status' && method === 'GET') {
          let entries: ManifestEntry[] = [];
          try {
            entries = (JSON.parse(readFileSync(path.join(o.dataDir, 'swisstopo', 'manifest.json'), 'utf8')) as { entries: ManifestEntry[] }).entries;
          } catch {
            // nothing downloaded yet
          }
          const job = jobs.info();
          const status: BlocksStatus = { downloads: downloadsByBlock(entries), built: builtBlocks(o.mapDir), ...(job ? { job } : {}) };
          return send(res, 200, status);
        }
        if (route === 'job') {
          if (method === 'GET') return send(res, 200, { job: jobs.info(true) ?? null });
          if (method === 'POST') {
            const body = await readJson(req);
            return send(res, 200, { job: jobs.start(jobArgs(body)) });
          }
          throw new HttpError(405, 'GET or POST');
        }
        if (route === 'selection') {
          if (method === 'GET') return send(res, 200, existsSync(selectionFile) ? readFileSync(selectionFile, 'utf8') : { blocks: [] });
          if (method === 'PUT') {
            const body = (await readJson(req)) as { blocks?: unknown };
            if (!Array.isArray(body?.blocks)) throw new HttpError(400, 'blocks: a list of block ids');
            const blocks = body.blocks.map((id) => parseBlockId(String(id)).id);
            await mkdir(path.dirname(selectionFile), { recursive: true });
            await writeFile(selectionFile, JSON.stringify({ blocks }, null, 1) + '\n');
            return send(res, 200, { ok: true });
          }
          throw new HttpError(405, 'GET or PUT');
        }
        throw new HttpError(404, 'not found');
      } catch (err) {
        const status = err instanceof HttpError ? err.status : err instanceof Error && /block/.test(err.message) ? 400 : 500;
        if (status === 500) console.error('[blocks]', err);
        if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  };
}

async function readJson(req: Parameters<Connect.NextHandleFunction>[0]): Promise<unknown> {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'send application/json');
  try {
    return JSON.parse(await readBody(req, 64 * 1024));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'not JSON');
  }
}
