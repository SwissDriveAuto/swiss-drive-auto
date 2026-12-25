/** Which message about map data on its way the player reads, and when. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataMessageText, DataWait, LINGER_MS, MISSING_MS, NETWORK_ERRORS, SHOW_AFTER_MS, SLOW_MS, STAY_MS, type DataWaitInput } from './data-wait.ts';
import type { LoadFailureReason } from './load-failure.ts';

const input = (i: Partial<DataWaitInput> = {}): DataWaitInput => ({ waiting: false, online: true, networkErrors: 0, lost: [], ...i });

/** The message after the vehicle has waited for `ms`, a frame every 50 ms. */
function after(ms: number, i: Partial<DataWaitInput>) {
  const w = new DataWait();
  let m;
  for (let at = 0; at <= ms; at += 50) m = w.update(at, input({ waiting: true, ...i }));
  return m;
}

test('data on its way: a calm message after a short wait, another one when it takes long', () => {
  assert.equal(after(SHOW_AFTER_MS - 50, {}), undefined);
  assert.equal(after(SHOW_AFTER_MS, {})?.kind, 'loading');
  assert.equal(after(SLOW_MS, {})?.kind, 'slow');
});

test('the connection is named only when the browser is offline or network errors repeat', () => {
  assert.equal(after(1000, { online: false })?.kind, 'offline');
  assert.equal(after(1000, { networkErrors: NETWORK_ERRORS, reason: 'network' })?.kind, 'offline');
  assert.equal(after(1000, { networkErrors: NETWORK_ERRORS - 1, reason: 'network' })?.kind, 'loading');
});

test('never after a refusal, a busy server or another answer, however long it takes', () => {
  for (const reason of ['refused', 'busy', 'server', 'missing', 'broken', 'other'] satisfies LoadFailureReason[]) {
    assert.deepEqual(after(1000, { reason }), { kind: 'loading', waiting: true, reason });
    assert.equal(after(120000, { reason })?.kind, 'slow');
  }
});

test('no flicker: short waits show nothing, a message stays a while and across the gaps of a slow drive', () => {
  const w = new DataWait();
  let changes = 0;
  let last: string | undefined;
  const run = (from: number, to: number, i: Partial<DataWaitInput>) => {
    for (let at = from; at < to; at += 20) {
      const kind = w.update(at, input(i))?.kind;
      if (kind !== last) changes++;
      last = kind;
    }
  };
  run(0, 300, { waiting: true });
  run(300, 2000, {});
  assert.equal(changes, 0);
  run(2000, 2500, { waiting: true });
  assert.equal(last, 'loading');
  run(2500, 2400 + STAY_MS, {});
  assert.equal(last, 'loading', 'it stays');
  // waits with gaps shorter than the linger
  let at = 2400 + STAY_MS;
  for (let n = 0; n < 5; n++, at += 1000) {
    run(at, at + 500, { waiting: true });
    run(at + 500, at + 1000, {});
  }
  assert.equal(changes, 1);
  run(at, at + LINGER_MS + 100, {});
  assert.deepEqual([last, changes], [undefined, 2]);
});

test('a file that is missing for good is told once, for a while', () => {
  const w = new DataWait();
  const lost = ['terrain:1'];
  assert.equal(w.update(0, input({ lost })), undefined);
  assert.deepEqual(w.update(SHOW_AFTER_MS, input({ lost })), { kind: 'missing', waiting: false });
  assert.equal(w.update(MISSING_MS + LINGER_MS, input({ lost })), undefined);
  assert.equal(w.update(MISSING_MS + 5000, input({ lost })), undefined);
});

test('the block ahead is named', () => {
  const w = new DataWait();
  w.update(0, input({ block: '2608-1200' }));
  const m = w.update(500, input({ block: '2608-1200' }))!;
  assert.deepEqual(m, { kind: 'loading', waiting: false, block: '2608-1200' });
  assert.equal(dataMessageText(m), 'Loading the map ahead: Burgdorf, Sumiswald, Hasle bei Burgdorf…');
  w.reset();
  assert.equal(w.update(600, input()), undefined);
});

test('the message about a missing file waits until the vehicle drives on', () => {
  const w = new DataWait();
  const lost = ['terrain:1'];
  for (let at = 0; at <= 10000; at += 100) assert.notEqual(w.update(at, input({ waiting: true, lost }))?.kind, 'missing');
  assert.equal(w.update(10100, input({ lost }))?.kind, 'missing');
  assert.equal(w.update(10000 + MISSING_MS, input({ lost }))?.kind, 'missing');
  assert.equal(w.update(10200 + MISSING_MS + LINGER_MS, input({ lost })), undefined);
});
