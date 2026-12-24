/** What can go wrong with workshop objects. `code` stays the same, so a page can say it in its own language. Browser-safe. */
import { FatalError } from '../lib/http.ts';

export type WorkshopErrorCode =
  /** The list file is not valid. */
  | 'list'
  /** The configured address is not one that may be used. */
  | 'address'
  /** The release, or the list of the releases, is wrong or missing. */
  | 'release'
  /** One file of the release is wrong (inside an update this is a note, and the update goes on). */
  | 'file'
  /** No answer, or the download broke off: try again later. */
  | 'connection'
  /** The choice is larger than the limits of the caller. */
  | 'limit'
  /** The folder has something in it that this code did not write. */
  | 'folder'
  /** Another update of the same folder runs. */
  | 'busy'
  /** The caller stopped it. */
  | 'stopped';

/** (A `FatalError`: never tried again by `withRetry`.) */
export class WorkshopError extends FatalError {
  readonly code: WorkshopErrorCode;
  constructor(code: WorkshopErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export function throwIfStopped(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new WorkshopError('stopped', 'the download was stopped');
}
