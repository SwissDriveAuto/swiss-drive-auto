/** The browser stitch's worker (protocol in stitch-jobs.ts). */
import { runStitchJob, type StitchReply, type StitchRequest } from './stitch-jobs.ts';

const scope = self as unknown as { onmessage: ((e: MessageEvent<StitchRequest>) => void) | null; postMessage(m: StitchReply, transfer?: Transferable[]): void };

scope.onmessage = (e) => {
  const { id, job } = e.data;
  try {
    const bytes = runStitchJob(job);
    scope.postMessage({ id, bytes }, [bytes]);
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
