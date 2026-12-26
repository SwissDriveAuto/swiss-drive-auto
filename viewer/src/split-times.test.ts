import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PackageStamp, RaceClass } from './race-model.ts';
import { SplitTimes } from './split-times.ts';
import { SPLIT_TIMES_KEY } from './storage-keys.ts';

const CAR: RaceClass = { vehicle: 'car', trees: true, realistic: false };
const BIKE: RaceClass = { ...CAR, vehicle: 'bike' };
const run = (raceId: string, who: string, time: number, cls = CAR) => ({ raceId, who, time, splits: [time / 2, time], cls, stamp });
const stamp: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 100000, n0: 200000 }, data: 'invented 2026' };
function browser() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}

test('each name has its own best time in each race and class, also the next time', () => {
  const storage = browser();
  const t = new SplitTimes(storage);
  assert.deepEqual(t.add(run('street', 'n1', 50)), { before: undefined });
  assert.deepEqual(t.add(run('street', 'n2', 60)), { before: undefined });
  assert.equal(t.add(run('street', 'n1', 55)), undefined, 'slower');
  assert.deepEqual(t.add(run('street', 'n2', 40)), { before: 60 });
  assert.deepEqual(t.add(run('street', 'n1', 70, BIKE)), { before: undefined });
  const later = new SplitTimes(storage);
  assert.deepEqual([later.best('street', 'n1', CAR), later.best('street', 'n1', BIKE), later.best('street', 'n2', CAR), later.best('other', 'n1', CAR)], [50, 70, 40, undefined]);
  assert.deepEqual(later.add(run('street', 'n1', 49)), { before: 50 });
});

test('the times of a race come with the names of now; who has none there, or is no longer known, is not in it', () => {
  const t = new SplitTimes(browser());
  t.add(run('street', 'n1', 50));
  t.add(run('street', 'n3', 40));
  t.add(run('other', 'n2', 30));
  const names = [{ id: 'n1', name: 'Ann' }, { id: 'n2', name: 'Ben' }];
  assert.deepEqual(t.resultsOf('street', names).map((r) => [r.name, r.results.best?.time]), [['Ann', 50]]);
  assert.deepEqual(t.resultsOf('nowhere', names), []);
  assert.deepEqual(new SplitTimes(undefined).resultsOf('street', names), []);
});

test('a race that is gone takes its times along, no others', () => {
  const storage = browser();
  const t = new SplitTimes(storage);
  t.add(run('one', 'n1', 50));
  t.add(run('two', 'n1', 51));
  t.drop('one');
  const later = new SplitTimes(storage);
  assert.deepEqual([later.has('one'), later.best('two', 'n1', CAR)], [false, 51]);
});

test('damaged data costs only what is damaged', () => {
  const storage = browser();
  const t = new SplitTimes(storage);
  t.add(run('one', 'n1', 50));
  t.add(run('two', 'n1', 51));
  const data = JSON.parse(storage.data.get(SPLIT_TIMES_KEY)!) as { results: [string, { players: object }][] };
  data.results[0]![1].players = { n1: { best: 'fast' } };
  storage.data.set(SPLIT_TIMES_KEY, JSON.stringify({ ...data, results: [null, 3, [], ['n1'], ...data.results] }));
  const later = new SplitTimes(storage);
  assert.deepEqual([later.best('one', 'n1', CAR), later.best('two', 'n1', CAR)], [undefined, 51]);
  for (const text of ['{', '7', '[]', '{"version":2,"results":[]}', '{"version":1,"results":{}}']) {
    storage.data.set(SPLIT_TIMES_KEY, text);
    assert.deepEqual(new SplitTimes(storage).add(run('one', 'n1', 50)), { before: undefined }, text);
  }
});

test('a full storage does not stop a race: the times hold for the visit', () => {
  const t = new SplitTimes({ getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => undefined });
  t.add(run('one', 'n1', 50));
  assert.deepEqual(t.add(run('one', 'n1', 45)), { before: 50 });
  assert.deepEqual(new SplitTimes(undefined).add(run('one', 'n1', 45)), { before: undefined });
});
