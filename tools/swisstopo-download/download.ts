import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, truncate } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { checkResponse, FatalError, withRetry, type FetchFn, type RetryOptions } from '../lib/http.ts';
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

async function hashFile(p: string, ...hashes: ReturnType<typeof createHash>[]): Promise<void> {
  for await (const chunk of createReadStream(p)) for (const h of hashes) h.update(chunk as Buffer);
}

/** A retryable download failure (short body, checksum mismatch). */
class IncompleteDownload extends Error {}

/**
 * Downloads one file to `<swisstopoDir>/<relPath>`. Writes to `<file>.part`,
 * resumes a partial file with an HTTP Range request, verifies size and
 * SHA-256 or MD5 (when known; for a file without a published checksum and
 * `verify: 'zip'`, the archive's CRC-32s; the computed SHA-256 is recorded),
 * then renames into place. A checksum mismatch discards the partial file and
 * retries from zero, except for a file that may be fetched once a day (`md5`).
 */
export async function downloadFile(swisstopoDir: string, f: PlannedFile, deps: DownloadDeps): Promise<DownloadOutcome> {
  const dest = path.join(swisstopoDir, f.relPath);
  if ((await fileSize(dest)) === f.size) {
    if (f.md5) {
      // recorded by its checksums, not taken by its size: an earlier run may have stopped before it did so
      const [md5, sha256] = [createHash('md5'), createHash('sha256')];
      await hashFile(dest, md5, sha256);
      if (md5.digest('hex') !== f.md5) throw new FatalError(`${f.relPath} is on disk but damaged (its MD5 is not the published one): move it away and download it again`);
      f.sha256 = sha256.digest('hex');
    }
    return 'skipped';
  }
  await mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  // what a new transfer from the start would cure; not with a file that may be fetched once a day
  const failed = async (message: string): Promise<Error> => {
    await rm(part, { force: true });
    return f.md5 ? new FatalError(message) : new IncompleteDownload(message);
  };

  let asked = false;
  await withRetry(async () => {
    let offset = (await fileSize(part)) ?? 0;
    if (offset > f.size) {
      if (f.md5) throw await failed(`${f.relPath}: the partial file is larger than the published file`);
      await truncate(part, 0);
      offset = 0;
    }
    const hash = createHash('sha256');
    const md5 = createHash('md5');
    // (a part file can be complete already: an earlier run stopped before the rename)
    if (offset < f.size) {
      // no second request from the start, also when the first one failed before any data came
      if (f.md5 && asked && offset === 0) throw new FatalError(`${f.relPath}: the download stopped before any data came, and only one a day is allowed: try again tomorrow`);
      asked = true;
      const headers: Record<string, string> = offset > 0 ? { Range: `bytes=${offset}-` } : {};
      const res = checkResponse(await deps.fetch(f.href, { headers }), f.href);
      if (offset > 0 && res.status !== 206) {
        // server ignored Range: start over
        if (f.md5) {
          await res.body?.cancel();
          throw await failed(`${f.relPath}: the server does not continue an interrupted download`);
        }
        offset = 0;
      }
      if (!res.body) throw new IncompleteDownload(`empty body for ${f.href}`);

      if (offset > 0) await hashFile(part, hash, md5);
      const tap = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          hash.update(chunk);
          md5.update(chunk);
          deps.onBytes?.(chunk.length);
          cb(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
        tap,
        createWriteStream(part, { flags: offset > 0 ? 'a' : 'w' }),
      );
    } else await hashFile(part, hash, md5);

    const size = await fileSize(part);
    if (size !== f.size) {
      const message = `size ${size} != expected ${f.size} for ${f.relPath}`;
      if (size !== undefined && size > f.size) throw await failed(message);
      throw new IncompleteDownload(message);
    }
    const digest = hash.digest('hex');
    if ((f.sha256 && digest !== f.sha256) || (f.md5 && md5.digest('hex') !== f.md5)) throw await failed(`checksum mismatch for ${f.relPath}`);
    if (f.verify === 'zip') {
      try {
        await verifyZip(part);
      } catch (err) {
        throw await failed(`zip check failed for ${f.relPath}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // no published SHA-256: record the verified file's own, so builds fingerprint it
    if (f.verify === 'zip' || f.md5) f.sha256 = digest;
  }, deps.retry);

  await rename(part, dest);
  return 'downloaded';
}
