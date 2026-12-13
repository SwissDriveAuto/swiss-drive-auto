/**
 * Worker thread of the world build: runs one job at a time (jobs.ts) and
 * answers with its result or its error.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { releaseWorker, runJob, type JobContext, type JobDef } from './jobs.ts';

export interface JobMessage {
  id: string;
  def: JobDef;
}

export type JobReply = { id: string; ok: true; result: Awaited<ReturnType<typeof runJob>>; ms: number } | { id: string; ok: false; error: string; ms: number };

const ctx = workerData as JobContext;

parentPort!.on('message', (msg: JobMessage | 'release') => {
  if (msg === 'release') {
    void releaseWorker().then(() => parentPort!.postMessage('released'));
    return;
  }
  const t0 = performance.now();
  runJob(msg.def, ctx).then(
    (result) => parentPort!.postMessage({ id: msg.id, ok: true, result, ms: performance.now() - t0 } satisfies JobReply),
    (err: unknown) => parentPort!.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? (err.stack ?? err.message) : String(err), ms: performance.now() - t0 } satisfies JobReply),
  );
});
