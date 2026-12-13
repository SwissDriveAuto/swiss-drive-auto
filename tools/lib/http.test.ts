import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkResponse, FatalError, mapPool, RetryableHttpError, withRetry } from './http.ts';

const noSleep = async () => {};

test('withRetry retries transient failures, then succeeds', async () => {
  let calls = 0;
  const result = await withRetry(
    async () => {
      if (++calls < 3) throw new RetryableHttpError(503, 'x');
      return 'ok';
    },
    { sleep: noSleep },
  );
  assert.equal(result, 'ok');
  assert.equal(calls, 3);
});

test('withRetry gives up after the retry budget and never retries FatalError', async () => {
  let calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw new Error('boom'); }, { retries: 2, sleep: noSleep }), /boom/);
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw new FatalError('404'); }, { sleep: noSleep }), FatalError);
  assert.equal(calls, 1);
});

test('withRetry uses exponential backoff with jitter, capped', async () => {
  const delays: number[] = [];
  await assert.rejects(
    withRetry(async () => { throw new Error('x'); }, { retries: 4, baseDelayMs: 100, maxDelayMs: 300, sleep: async (ms) => { delays.push(ms); } }),
  );
  const floors = [100, 200, 300, 300];
  delays.forEach((d, i) => assert.ok(d >= floors[i]! && d < floors[i]! + 100, `delay ${i}: ${d}`));
});

test('checkResponse classifies statuses', () => {
  assert.throws(() => checkResponse(new Response('', { status: 429 }), 'u'), RetryableHttpError);
  assert.throws(() => checkResponse(new Response('', { status: 502 }), 'u'), RetryableHttpError);
  assert.throws(() => checkResponse(new Response('', { status: 404 }), 'u'), FatalError);
});

test('mapPool keeps order and respects the limit', async () => {
  let active = 0;
  let peak = 0;
  const out = await mapPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14]);
  assert.equal(peak, 3);
});
