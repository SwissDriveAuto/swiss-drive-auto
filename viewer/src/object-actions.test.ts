import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Actions, within } from './object-actions.ts';

const settled = () => new Promise((done) => setImmediate(done));

it('does actions in their order: at once, or behind one that waits', async () => {
  const did: string[] = [];
  const actions = new Actions(() => did.push('-'));
  const say = (what: string) => () => void did.push(what);
  actions.do(say('a'));
  assert.deepEqual([did, actions.waiting], [['a'], false]);
  let [first, second] = [(): void => {}, (): void => {}];
  actions.do(() => new Promise((done) => (first = () => done(() => new Promise((then) => (second = () => then(say('b'))))))));
  actions.do(say('c'));
  first();
  await settled();
  assert.deepEqual([did, actions.waiting], [['a', '-'], true]);
  second();
  await settled();
  assert.deepEqual([did, actions.waiting], [['a', '-', 'b', 'c', '-'], false]);
});

it('drops the last one that waits, also the one under way, and goes on after an error', async () => {
  const did: string[] = [];
  const actions = new Actions(() => did.push('-'));
  const say = (what: string) => () => void did.push(what);
  let answer = (): void => {};
  actions.do(() => new Promise((done) => (answer = () => done(say('a')))));
  actions.do(say('b'));
  assert.deepEqual([actions.cancel(), actions.cancel(), actions.cancel()], [true, true, false]);
  actions.do(say('c'));
  answer();
  await settled();
  assert.deepEqual(did, ['c']);
  assert.throws(() => actions.do(() => { throw new Error('made up'); }));
  actions.do(say('d'));
  assert.deepEqual(did, ['c', 'd']);
  // one that waited, and one behind it
  actions.do(() => Promise.reject(new Error('made up')));
  actions.do(() => { throw new Error('made up'); });
  actions.do(say('e'));
  await settled();
  assert.deepEqual([did, actions.waiting], [['c', 'd', 'e', '-'], false]);
});

it('waits only so long', async () => {
  assert.equal(await within(5, new Promise(() => {})), undefined);
  assert.equal(await within(1000, Promise.resolve(3)), 3);
});
