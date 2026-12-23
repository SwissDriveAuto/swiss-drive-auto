/**
 * The work of a browser stitch that is too heavy for the frame loop (published-world.ts): shifting a block's
 * frame-dependent file into the start block's frame, and merging the blocks' road graphs and place indexes. It runs in
 * a Web Worker (stitch-worker.ts) where the browser has one, else on the calling thread (tests, old browsers).
 *
 * Worker protocol (structured clone, the bytes transferred both ways):
 * - request `{ id, job }` with `job` one of
 *   - `{ op: 'file', shift: 'glb' | 'road-lines' | 'objects' | 'corner' | 'tunnels', bytes: ArrayBuffer, dx, dz }`,
 *   - `{ op: 'merge', kind: 'graph' | 'places', parts: { bytes?: ArrayBuffer, dx, dz }[] }` (by block id);
 * - reply `{ id, bytes: ArrayBuffer }` or `{ id, error: string }`.
 * Jobs are answered one at a time, in order. Nothing is kept in the worker between jobs.
 */
import { mergeNavFiles, transformFile, type Shift } from './block-stitch.ts';

export type StitchJob =
  | { op: 'file'; shift: Shift; bytes: ArrayBuffer; dx: number; dz: number }
  | { op: 'merge'; kind: 'graph' | 'places'; parts: { bytes?: ArrayBuffer; dx: number; dz: number }[] };

export interface StitchRequest {
  id: number;
  job: StitchJob;
}

export type StitchReply = { id: number; bytes: ArrayBuffer } | { id: number; error: string };

/** Does one job (also what the worker runs). */
export function runStitchJob(job: StitchJob): ArrayBuffer {
  const out =
    job.op === 'file'
      ? transformFile(job.shift, new Uint8Array(job.bytes), job.dx, job.dz)
      : mergeNavFiles(job.kind, job.parts.map((p) => ({ bytes: p.bytes && new Uint8Array(p.bytes), dx: p.dx, dz: p.dz })));
  // a whole buffer (transferable), not a view into a larger one
  return out.byteOffset === 0 && out.byteLength === out.buffer.byteLength ? (out.buffer as ArrayBuffer) : (out.slice().buffer as ArrayBuffer);
}

/** Runs stitch jobs: in a worker, or inline. */
export interface StitchRunner {
  run(job: StitchJob): Promise<ArrayBuffer>;
  /** Stops the worker; later jobs run inline. */
  dispose(): void;
}

/** Runs the jobs on the calling thread. */
export function inlineRunner(): StitchRunner {
  return {
    run: async (job) => runStitchJob(job),
    dispose: () => undefined,
  };
}

/** The part of a Worker the runner uses (tests pass a fake). */
export interface WorkerLike {
  postMessage(message: StitchRequest, transfer: Transferable[]): void;
  addEventListener(type: 'message', fn: (e: MessageEvent<StitchReply>) => void): void;
  addEventListener(type: 'error', fn: (e: ErrorEvent) => void): void;
  terminate(): void;
}

/** Runs the jobs in a worker (its input bytes are handed over to it); if the worker fails, the jobs waiting and all later ones run inline. */
export function workerRunner(make: () => WorkerLike, log: (m: string) => void = (m) => console.warn(`[stitch] ${m}`)): StitchRunner {
  let worker: WorkerLike | undefined;
  let broken = false;
  let next = 1;
  const waiting = new Map<number, { job: StitchJob; resolve: (b: ArrayBuffer) => void; reject: (e: unknown) => void }>();
  const fallBack = (why: string) => {
    if (broken) return;
    broken = true;
    log(`the stitch worker stopped (${why}); stitching on the main thread`);
    worker?.terminate();
    worker = undefined;
    // the waiting jobs' bytes went to the worker: they cannot be done again here
    for (const w of waiting.values()) w.reject(new Error(`the stitch worker stopped (${why})`));
    waiting.clear();
  };
  const start = (): WorkerLike | undefined => {
    if (worker || broken) return worker;
    try {
      worker = make();
    } catch (err) {
      fallBack(err instanceof Error ? err.message : String(err));
      return undefined;
    }
    worker.addEventListener('message', (e: MessageEvent<StitchReply>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if ('error' in e.data) w.reject(new Error(e.data.error));
      else w.resolve(e.data.bytes);
    });
    worker.addEventListener('error', (e: ErrorEvent) => fallBack(e.message || 'error'));
    return worker;
  };
  return {
    run(job) {
      const w = start();
      if (!w) return Promise.resolve().then(() => runStitchJob(job));
      const id = next++;
      const transfer: ArrayBuffer[] = job.op === 'file' ? [job.bytes] : job.parts.flatMap((p) => (p.bytes ? [p.bytes] : []));
      return new Promise<ArrayBuffer>((resolve, reject) => {
        waiting.set(id, { job, resolve, reject });
        w.postMessage({ id, job }, [...new Set(transfer)]);
      });
    },
    dispose() {
      worker?.terminate();
      worker = undefined;
      broken = true;
      for (const w of waiting.values()) w.reject(new DOMException('The stitch worker was stopped', 'AbortError'));
      waiting.clear();
    },
  };
}

/** A worker runner where the browser can start module workers, else inline. */
export function defaultRunner(): StitchRunner {
  if (typeof Worker === 'undefined') return inlineRunner();
  // the literal `new Worker(new URL(...))` is what the bundler (Vite) recognises and bundles
  return workerRunner(() => new Worker(new URL('./stitch-worker.ts', import.meta.url), { type: 'module', name: 'yourmap-stitch' }));
}
