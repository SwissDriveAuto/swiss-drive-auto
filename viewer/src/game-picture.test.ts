import assert from 'node:assert/strict';
import { it } from 'node:test';
import { inTime } from './game-picture.ts';

it('waits for what comes in time, and not for what is late or never comes', async () => {
  assert.equal(await inTime(Promise.resolve(1), 1000), 1);
  assert.equal(await inTime(new Promise<number>(() => undefined), 5), undefined);
  assert.equal(await inTime(undefined, 1000), undefined);
  await assert.rejects(inTime(Promise.reject(new Error('no')), 1000), /no/);
});
