import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitWhileDrawn } from './drawn-wait.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames = (f: () => void) => void setTimeout(f, 5);

test('the wait ends when it is ready, and after its limit while the page is drawn', async () => {
  let asked = 0;
  await waitWhileDrawn(60_000, () => ++asked > 2, frames);
  assert.equal(asked, 3);
  const before = performance.now();
  await waitWhileDrawn(120, () => false, frames);
  assert.ok(performance.now() - before < 2000);
});

test('the time in which the page draws nothing does not count', async () => {
  let [over, looked] = [false, false];
  const held: (() => void)[] = [];
  const wait = waitWhileDrawn(120, () => false, (f) => (looked ? frames(f) : void held.push(f))).then(() => (over = true));
  await sleep(500);
  assert.equal(over, false);
  looked = true;
  held.forEach(frames);
  await wait;
});
