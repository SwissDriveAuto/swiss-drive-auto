/**
 * Why a map file could not be loaded, and the pause a busy server asks for.
 *
 * The reason of a failure decides what the player reads (data-wait.ts): a lost connection is named only after network
 * errors, never after a refusal the source or the host handles. A source of a host's own throws a `LoadError`, or any
 * error with a `reason` of the list below or a `status`; other errors count as `other`.
 */

/**
 * - `network`: no answer (offline, the name or the server not reached, the download cut off);
 * - `refused`: 401, 403, 410 (signed out, no access, an expired URL);
 * - `busy`: 429, 503 (asked to come back later);
 * - `missing`: 404;
 * - `broken`: the bytes are not the file's;
 * - `server`: another server error (5xx);
 * - `other`: anything else.
 */
export type LoadFailureReason = 'network' | 'refused' | 'busy' | 'missing' | 'broken' | 'server' | 'other';
const REASONS: readonly string[] = ['network', 'refused', 'busy', 'missing', 'broken', 'server', 'other'] satisfies LoadFailureReason[];

export interface LoadFailure {
  reason: LoadFailureReason;
  /** The HTTP status, when there was an answer. */
  status?: number;
  /** How long to leave the server alone, ms (its `Retry-After`). */
  retryAfterMs?: number;
}

export class LoadError extends Error {
  readonly failure: LoadFailure;
  constructor(message: string, failure: Partial<LoadFailure> = {}) {
    super(message);
    this.failure = { reason: failure.status === undefined ? 'other' : reasonOfStatus(failure.status), ...failure };
  }
}

export function reasonOfStatus(status: number): LoadFailureReason {
  if (status === 401 || status === 403 || status === 410) return 'refused';
  if (status === 404) return 'missing';
  if (status === 429 || status === 503) return 'busy';
  return status >= 500 ? 'server' : 'other';
}

/** The wait a `Retry-After` header asks for, ms (seconds or a date); undefined without one that can be read. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | undefined {
  const v = header?.trim();
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const at = Date.parse(v);
  // a date that is over by the player's clock says nothing: that clock may be wrong
  return at > now ? at - now : undefined;
}

/** What an answer that is not ok says. */
export function failureOfResponse(res: Response): LoadFailure {
  const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
  return { reason: reasonOfStatus(res.status), status: res.status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
}

/** No server is left alone for longer than this, ms, whatever its `Retry-After` says (or the player's clock makes of its date). */
export const RETRY_AFTER_MAX_MS = 60000;

/** The failure behind an error thrown while loading (`fetch` rejects with a TypeError when there is no answer). */
export function failureOf(err: unknown): LoadFailure {
  const f = err instanceof LoadError ? err.failure : describe(err);
  return f.retryAfterMs === undefined ? f : { ...f, retryAfterMs: Math.min(RETRY_AFTER_MAX_MS, Math.max(0, f.retryAfterMs)) };
}

function describe(err: unknown): LoadFailure {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { reason?: unknown; status?: unknown; retryAfterMs?: unknown; name?: unknown };
  const status = typeof e.status === 'number' ? e.status : undefined;
  let reason: LoadFailureReason = status === undefined ? 'other' : reasonOfStatus(status);
  if (typeof e.reason === 'string' && REASONS.includes(e.reason)) reason = e.reason as LoadFailureReason;
  else if (status === undefined && (err instanceof TypeError || e.name === 'NetworkError' || e.name === 'TimeoutError')) reason = 'network';
  return { reason, ...(status !== undefined ? { status } : {}), ...(typeof e.retryAfterMs === 'number' && !Number.isNaN(e.retryAfterMs) ? { retryAfterMs: e.retryAfterMs } : {}) };
}

/** Tries of one file while the server says it is busy. */
export const BUSY_TRIES = 4;
/** After this many busy answers in a row, reads fail at once until the pause is over (no request is sent). */
export const BUSY_IN_A_ROW = 5;
/** A read of the game does not wait for a longer pause than this, ms: it fails, and the streamer asks again after the pause. */
export const BUSY_WAIT_MS = 5000;
/** The request that goes first after a pause has this long to be answered, ms; then another one goes. */
export const PROBE_MS = 10000;
const PAUSE_FIRST_MS = 1000;
const PAUSE_MAX_MS = 30000;
/** The shortest pause (a `Retry-After: 0`). */
const PAUSE_MIN_MS = 500;

const abortError = (): Error => new DOMException('The read was aborted', 'AbortError');

/** A read held back by the pause. */
interface Held {
  what: string;
  patient: () => boolean;
  go: () => void;
  fail: (err: unknown) => void;
}

/**
 * One pause for all requests to a server that answers 429 or 503: as long as its `Retry-After`, else 1 s doubling to
 * 30 s. After it one request goes first; the others follow once the server has answered it. Requests from before the
 * pause that are still open hold nobody up.
 */
export class BusyGate {
  /** Returned by an attempt that sent nothing because a pause began while it waited. */
  static readonly AGAIN = Symbol('again');
  private readonly makeError: (message: string, failure: LoadFailure) => Error;
  private until = -Infinity;
  /** Counts the pauses: answers to requests sent before the last one began belong to it. */
  private pauses = 0;
  private inARow = 0;
  /** The request that went first after the pause, while it has no answer, and until when the others wait for it. */
  private probe: { until: number } | undefined;
  private held: Held[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(makeError: (message: string, failure: LoadFailure) => Error = (m, f) => new LoadError(m, f)) {
    this.makeError = makeError;
  }

  get paused(): boolean {
    return performance.now() < this.until;
  }

  /**
   * Runs `attempt`, again after a pause when it throws a `busy` failure (at most `BUSY_TRIES` times). It calls `sent`
   * right before its request goes out, and returns `AGAIN` when that says no (a pause began meanwhile). A `patient`
   * read (a preload) waits for long pauses too.
   */
  async run<T>(what: string, signal: AbortSignal | undefined, patient: () => boolean, attempt: (sent: () => boolean) => Promise<T | typeof BusyGate.AGAIN>): Promise<T> {
    for (let tries = 0; ; ) {
      const probe = await this.enter(what, signal, patient);
      const sentIn = this.pauses;
      const maySend = () => sentIn === this.pauses || (this.inARow === 0 && !this.paused);
      try {
        const got = await attempt(maySend);
        if (got !== BusyGate.AGAIN) {
          this.answered(sentIn);
          return got;
        }
      } catch (err) {
        const f = failureOf(err);
        if (signal?.aborted) throw err;
        if (f.reason !== 'busy') {
          // the server answered, only not with the file
          if (f.status !== undefined) this.answered(sentIn);
          throw err;
        }
        this.pause(sentIn, f.retryAfterMs);
        if (++tries >= BUSY_TRIES) throw this.error(what, f.status);
      } finally {
        if (probe && this.probe === probe) this.probe = undefined;
        this.release();
      }
    }
  }

  private error(what: string, status?: number): Error {
    return this.makeError(`${what}: ${status === undefined ? '' : `HTTP ${status}, `}the server is busy`, { reason: 'busy', ...(status !== undefined ? { status } : {}), retryAfterMs: Math.max(0, this.until - performance.now()) });
  }

  private answered(sentIn: number): void {
    if (sentIn === this.pauses) this.inARow = 0;
  }

  private pause(sentIn: number, retryAfterMs: number | undefined): void {
    const now = performance.now();
    if (sentIn === this.pauses) {
      this.inARow++;
      this.pauses++;
      this.probe = undefined;
      // a little longer for some, so many players do not come back in the same moment
      const own = Math.min(PAUSE_MAX_MS, PAUSE_FIRST_MS * 2 ** (this.inARow - 1)) * (1 + Math.random() / 4);
      this.until = now + Math.max(PAUSE_MIN_MS, retryAfterMs ?? own);
    } else if (retryAfterMs !== undefined) this.until = Math.max(this.until, now + retryAfterMs);
  }

  /** Whether a read fails now instead of waiting for the pause. */
  private givesUp(patient: boolean): boolean {
    return this.paused && (this.inARow >= BUSY_IN_A_ROW || (!patient && this.until - performance.now() > BUSY_WAIT_MS));
  }

  private get open(): boolean {
    return !this.paused && (this.inARow === 0 || !this.probe || performance.now() >= this.probe.until);
  }

  /** Ends the pause for one request (the player's "Retry", the browser is online again). */
  retry(): void {
    if (this.paused) this.until = performance.now();
    this.release();
  }

  /** A read goes; the first one after a pause is the probe. */
  private pass(): { until: number } | undefined {
    if (this.inARow === 0) return undefined;
    return (this.probe = { until: performance.now() + PROBE_MS });
  }

  private enter(what: string, signal: AbortSignal | undefined, patient: () => boolean): Promise<{ until: number } | undefined> {
    if (signal?.aborted) return Promise.reject(abortError());
    if (this.givesUp(patient())) return Promise.reject(this.error(what));
    if (this.open && !this.held.length) return Promise.resolve(this.pass());
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.held = this.held.filter((h) => h !== held);
        reject(abortError());
      };
      const settle = (then: () => void) => {
        signal?.removeEventListener('abort', onAbort);
        then();
      };
      const held: Held = { what, patient, go: () => settle(() => resolve(this.pass())), fail: (err) => settle(() => reject(err)) };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.held.push(held);
      this.release();
    });
  }

  /** Lets held reads go when the pause is over (the game's before the patient ones), and ends those that give up. */
  private release(): void {
    this.held = this.held.filter((h) => {
      const over = this.givesUp(h.patient());
      if (over) h.fail(this.error(h.what));
      return !over;
    });
    while (this.held.length && this.open) {
      const i = Math.max(0, this.held.findIndex((h) => !h.patient()));
      const [h] = this.held.splice(i, 1);
      h!.go();
    }
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.held.length) return;
    // at the end of the pause, or when the probe has had its time
    const at = this.paused ? this.until : (this.probe?.until ?? 0);
    this.timer = setTimeout(() => this.release(), Math.max(0, at - performance.now()) + 1);
  }
}
