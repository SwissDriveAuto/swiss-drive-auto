/** Minimal fetch signature, so tests can inject a mock. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
}

/** An HTTP error that is worth retrying (rate limits, server errors). */
export class RetryableHttpError extends Error {
  readonly status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
  }
}

/** An error that must not be retried. */
export class FatalError extends Error {}

export const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `fn` with truncated exponential backoff and jitter, as recommended by
 * the geo.admin.ch documentation. FatalError is rethrown at once.
 */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { retries = 5, baseDelayMs = 1000, maxDelayMs = 32000, sleep = defaultSleep, onRetry } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (err instanceof FatalError || attempt >= retries) throw err;
      const delay = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs) + Math.random() * baseDelayMs;
      onRetry?.(attempt + 1, err, delay);
      await sleep(delay);
    }
  }
}

/** Throws RetryableHttpError for 429/5xx and FatalError for other non-2xx statuses. */
export function checkResponse(res: Response, url: string): Response {
  if (res.ok) return res;
  if (res.status === 429 || res.status >= 500) throw new RetryableHttpError(res.status, url);
  throw new FatalError(`HTTP ${res.status} for ${url}`);
}

export async function fetchJson<T>(fetchFn: FetchFn, url: string, retry?: RetryOptions): Promise<T> {
  return withRetry(async () => {
    const res = checkResponse(await fetchFn(url), url);
    return (await res.json()) as T;
  }, retry);
}

/** Runs `worker` over `items` with at most `limit` in flight; results keep input order. */
export async function mapPool<T, R>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
