import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { BUSY_IN_A_ROW, BUSY_TRIES, BusyGate, failureOf, LoadError, parseRetryAfter } from './load-failure.ts';

test('the reason of a failure', () => {
  assert.equal(failureOf(new TypeError('Failed to fetch')).reason, 'network');
  assert.equal(failureOf(new Error('?')).reason, 'other');
  assert.equal(failureOf(undefined).reason, 'other');
  for (const [status, reason] of [[401, 'refused'], [403, 'refused'], [410, 'refused'], [404, 'missing'], [429, 'busy'], [503, 'busy'], [500, 'server'], [400, 'other']] as const) assert.deepEqual(failureOf(new LoadError('x', { status })), { reason, status });
  // an error of the host's own
  assert.deepEqual(failureOf(Object.assign(new Error('x'), { reason: 'busy', retryAfterMs: 5 })), { reason: 'busy', retryAfterMs: 5 });
});

test('Retry-After in seconds or as a date', () => {
  assert.equal(parseRetryAfter('7'), 7000);
  assert.equal(parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT', Date.parse('2026-10-21T07:27:50Z')), 10000);
  assert.equal(parseRetryAfter(null), undefined);
  assert.equal(parseRetryAfter('soon'), undefined);
});

/** A gate on a clock the test moves; `ask` sends one request, answered by `server`. */
function setup(t: TestContext, server: () => number, retryAfterMs?: number) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  t.mock.method(Math, 'random', () => 0);
  const gate = new BusyGate();
  const sentAt: number[] = [];
  const ask = (patient = false, signal?: AbortSignal) =>
    gate.run('a file', signal, () => patient, async (sent) => {
      sent();
      sentAt.push(clock.now);
      const status = server();
      await Promise.resolve();
      if (status !== 200) throw new LoadError('x', { status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
      return 'ok';
    });
  const flush = () => new Promise((r) => setImmediate(r));
  const pass = async (ms: number) => {
    await flush();
    for (let i = 0; i < ms; i += 100) {
      clock.now += 100;
      t.mock.timers.tick(100);
      await flush();
    }
  };
  return { ask, pass, sentAt, clock };
}

test('many requests refused at once make one pause of Retry-After, then one request goes first', async (t) => {
  let busy = true;
  const { ask, pass, sentAt } = setup(t, () => (busy ? 429 : 200), 3000);
  const all = Promise.all(Array.from({ length: 20 }, () => ask()));
  await pass(2900);
  assert.equal(sentAt.length, 20, 'nothing is sent during the pause');
  await pass(200);
  assert.equal(sentAt.length, 21, 'one request tries');
  busy = false;
  await pass(3100);
  assert.deepEqual(await all, Array(20).fill('ok'));
  assert.equal(sentAt.length, 41);
});

test('a read gives up after a few tries, and says when to come back', async (t) => {
  const { ask, pass, sentAt } = setup(t, () => 503);
  const got = ask(true).catch((err: unknown) => err);
  await pass(60000);
  const err = (await got) as LoadError;
  assert.deepEqual([err.failure.reason, err.failure.status, sentAt.length], ['busy', 503, BUSY_TRIES]);
  assert.ok(err.failure.retryAfterMs! > 0);
});

test('after many busy answers in a row, hundreds of waiting reads fail without a request', async (t) => {
  const { ask, pass, sentAt } = setup(t, () => 429);
  let failed = 0;
  for (let i = 0; i < 6; i++) void ask(true).catch(() => failed++);
  await pass(100);
  for (let i = 0; i < 300; i++) void ask(true).catch(() => failed++);
  await pass(60000);
  assert.equal(failed, 306);
  assert.ok(sentAt.length <= 6 + BUSY_IN_A_ROW, `${sentAt.length} requests`);
});

test('a read of the game does not wait for a long pause, a preload does; an abort ends the wait', async (t) => {
  let status = 429;
  const { ask, pass, sentAt } = setup(t, () => status, 20000);
  const game = ask().catch((err: unknown) => err);
  const preload = ask(true);
  const abort = new AbortController();
  const stopped = ask(true, abort.signal).catch((err: unknown) => err);
  await pass(100);
  assert.ok(((await game) as LoadError).failure.retryAfterMs! > 19000);
  abort.abort();
  assert.equal(((await stopped) as Error).name, 'AbortError');
  status = 200;
  await pass(21000);
  assert.equal(await preload, 'ok');
  assert.equal(sentAt.length, 4);
});
