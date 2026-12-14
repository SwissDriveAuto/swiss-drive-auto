import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, truncate } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { checkResponse, withRetry, type FetchFn, type RetryOptions } from '../lib/http.ts';
import type { PlannedFile } from './plan.ts';
import { verifyZip } from './zip-check.ts';

export type DownloadOutcome = 'skipped' | 'downloaded';

export interface DownloadDeps {
  fetch: FetchFn;
  retry?: RetryOptions;
  /** Called with the number of new bytes written, for progress reporting. */
  onBytes?: (n: number) => void;
}

async function fileSize(p: string): Promise<number | undefined> {
  try {
    return (await stat(p)).size;
  } catch {
    return undefined;
  }
}

/** True when the final file exists with the expected size. Files are only renamed into place after verification. */
export async function isComplete(swisstopoDir: string, f: PlannedFile): Promise<boolean> {
  return (await fileSize(path.join(swisstopoDir, f.relPath))) === f.size;
}

async function hashFile(p: string, hash: ReturnType<typeof createHash>): Promise<void> {
  for await (const chunk of createReadStream(p)) hash.update(chunk as Buffer);
}

/** A retryable download failure (short body, checksum mismatch). */
class IncompleteDownload extends Error {}

/**
 * Downloads one file to `<swisstopoDir>/<relPath>`. Writes to `<file>.part`,
 * resumes a partial file with an HTTP Range request, verifies size and
 * SHA-256 (when known; for a file without a published checksum and `verify:
 * 'zip'`, the archive's CRC-32s, and the computed SHA-256 is recorded), then
 * renames into place. A checksum mismatch discards the partial file and
 * retries from zero.
 */
export async function downloadFile(swisstopoDir: string, f: PlannedFile, deps: DownloadDeps): Promise<DownloadOutcome> {
  const dest = path.join(swisstopoDir, f.relPath);
  if ((await fileSize(dest)) === f.size) return 'skipped';
  await mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;

  await withRetry(async () => {
    let offset = (await fileSize(part)) ?? 0;
    if (offset > f.size) {
      await truncate(part, 0);
      offset = 0;
    }
    const headers: Record<string, string> = offset > 0 ? { Range: `bytes=${offset}-` } : {};
    const res = checkResponse(await deps.fetch(f.href, { headers }), f.href);
    if (offset > 0 && res.status !== 206) offset = 0; // server ignored Range: start over
    if (!res.body) throw new IncompleteDownload(`empty body for ${f.href}`);

    const hash = createHash('sha256');
    if (offset > 0) await hashFile(part, hash);
    const tap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        hash.update(chunk);
        deps.onBytes?.(chunk.length);
        cb(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
      tap,
      createWriteStream(part, { flags: offset > 0 ? 'a' : 'w' }),
    );

    const size = await fileSize(part);
    if (size !== f.size) {
      if (size !== undefined && size > f.size) await rm(part, { force: true });
      throw new IncompleteDownload(`size ${size} != expected ${f.size} for ${f.relPath}`);
    }
    const digest = hash.digest('hex');
    if (f.sha256 && digest !== f.sha256) {
      await rm(part, { force: true });
      throw new IncompleteDownload(`checksum mismatch for ${f.relPath}`);
    }
    if (f.verify === 'zip') {
      try {
        await verifyZip(part);
      } catch (err) {
        await rm(part, { force: true });
        throw new IncompleteDownload(`zip check failed for ${f.relPath}: ${err instanceof Error ? err.message : String(err)}`);
      }
      // no published checksum: record the verified file's own, so builds fingerprint it
      f.sha256 = digest;
    }
  }, deps.retry);

  await rename(part, dest);
  return 'downloaded';
}
