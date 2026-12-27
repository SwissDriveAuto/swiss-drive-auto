import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JUMP_WAIT, JumpWait } from './jump-wait.ts';

function setup(fade?: () => Promise<void>) {
  const log: string[] = [];
  const shares: number[] = [];
  const wait = new JumpWait({
    open(label) {
      log.push(`open ${label}`);
      return {
        progress: (s) => void shares.push(s),
        done() {
          log.push(`done ${label}`);
          return fade?.();
        },
      };
    },
    holdInput() {
      log.push('hold');
      return () => log.push('release');
    },
  });
  return { wait, log, shares };
}

test('a place that is ready at once: no screen, no hold, the picture goes on', async () => {
  const { wait, log } = setup();
  wait.begin('A', 0);
  assert.equal(wait.keepsPicture, false);
  wait.update(16, true, 1);
  assert.equal(wait.keepsPicture, false);
  assert.deepEqual(log, []);
  await wait.over();
});

test('a short wait keeps the last picture and shows no screen', () => {
  const { wait, log } = setup();
  wait.begin('A', 0);
  wait.update(16, false, 0);
  assert.equal(wait.keepsPicture, true);
  wait.update(JUMP_WAIT.delayMs - 1, false, 0.5);
  assert.equal(wait.keepsPicture, true);
  wait.update(JUMP_WAIT.delayMs + 10, true, 1);
  assert.equal(wait.keepsPicture, false);
  assert.deepEqual(log, ['hold', 'release']);
});

test('a long wait shows the screen, for at least its shortest time', () => {
  const { wait, log, shares } = setup();
  wait.begin('A', 0);
  wait.update(16, false, 0);
  wait.update(300, false, 0.6);
  assert.equal(wait.keepsPicture, false, 'the world is drawn under the screen');
  wait.update(400, false, 0.4);
  wait.update(500, false, 1);
  wait.update(600, true, 0.9);
  wait.update(300 + JUMP_WAIT.minMs - 1, true, 1);
  assert.deepEqual(log, ['hold', 'open A']);
  wait.update(300 + JUMP_WAIT.minMs, true, 1);
  assert.deepEqual(log, ['hold', 'open A', 'release', 'done A']);
  assert.deepEqual(shares, [0.6, 0.6, 0.99, 1, 1], 'it never goes back, and is full only when ready');
});

test('a world that never comes: the screen goes at the time limit', () => {
  const { wait, log } = setup();
  wait.begin('A', 0);
  for (let t = 16; t < JUMP_WAIT.maxMs; t += 100) wait.update(t, false, 0.2);
  assert.ok(!log.includes('done A'));
  wait.update(JUMP_WAIT.maxMs, false, 0.2);
  assert.deepEqual(log, ['hold', 'open A', 'release', 'done A']);
});

test('who waits for the end goes on after the fade, also when the fade fails or never ends', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const fade of [() => new Promise<void>(() => undefined), () => Promise.reject(new Error('fade'))]) {
    const { wait, log } = setup(fade);
    wait.begin('A', 0);
    wait.update(16, false, 0);
    wait.update(400, false, 0);
    let over = false;
    const waiting = wait.over().then(() => (over = true));
    wait.end();
    wait.end();
    assert.equal(over, false);
    assert.equal(log.filter((l) => l === 'done A').length, 1, 'taken away once');
    assert.equal(log.at(-2), 'release');
    t.mock.timers.tick(JUMP_WAIT.fadeMs);
    await waiting;
  }
});

test('a jump that replaces another gets its own screen at once, and the input stays held', async () => {
  const { wait, log } = setup();
  wait.begin('A', 0);
  wait.update(16, false, 0);
  wait.update(300, false, 0);
  const first = wait.over();
  wait.begin('B', 1000);
  assert.deepEqual(log, ['hold', 'open A', 'done A', 'open B']);
  assert.equal(wait.keepsPicture, false);
  wait.update(2000, true, 1);
  assert.deepEqual(log.slice(4), ['release', 'done B']);
  await first;
});

test('a tab that was in the background longer than the limit: the next frame ends the wait', () => {
  const { wait, log } = setup();
  wait.begin('A', 0);
  wait.update(16, false, 0);
  wait.update(300, false, 0);
  wait.update(900_000, false, 0);
  wait.update(900_016, false, 0);
  assert.deepEqual(log, ['hold', 'open A', 'release', 'done A']);
});

test('a screen that cannot be shown does not stop the game', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  let released = 0;
  const wait = new JumpWait({ open: () => { throw new Error('no page'); }, holdInput: () => () => void released++ });
  wait.begin('A', 0);
  wait.update(16, false, 0);
  wait.update(400, false, 0);
  assert.equal(released, 1);
  assert.equal(wait.keepsPicture, false);
  await wait.over();
});

test('a block that must be opened first has its own time limit', () => {
  const { wait, log } = setup();
  wait.begin('A', 0, 60_000);
  assert.equal(wait.waiting, true);
  for (let t = 16; t < 60_000; t += 500) wait.update(t, false, 0.2);
  assert.ok(!log.includes('done A'));
  wait.update(60_000, false, 0.2);
  assert.ok(log.includes('done A'));
  assert.equal(wait.waiting, false);
});

test('a short jump keeps the last picture longer before the screen comes', () => {
  const { wait, log } = setup();
  wait.begin('near', 0, JUMP_WAIT.maxMs, JUMP_WAIT.nearDelayMs);
  wait.update(16, false, 0);
  wait.update(JUMP_WAIT.nearDelayMs - 1, false, 0.5);
  assert.equal(wait.keepsPicture, true);
  assert.deepEqual(log, ['hold']);
  wait.update(JUMP_WAIT.nearDelayMs, false, 0.5);
  assert.equal(log.at(-1), 'open near');
});

test('without a delay the screen and the hold are there at once, and stay until the limit that is set later', () => {
  const { wait, log } = setup();
  wait.begin('A', 0, Infinity, 0);
  assert.deepEqual(log, ['hold', 'open A']);
  assert.equal(wait.keepsPicture, false);
  wait.update(60_000, false, 0.5);
  assert.equal(wait.waiting, true, 'as long as the work takes');
  wait.limit(60_000, 1000);
  wait.update(60_900, false, 0.5);
  assert.equal(wait.waiting, true);
  wait.update(61_000, false, 0.5);
  assert.deepEqual(log, ['hold', 'open A', 'release', 'done A']);
});
