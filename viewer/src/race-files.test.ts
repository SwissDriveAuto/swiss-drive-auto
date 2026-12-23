import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import { RaceFiles } from './race-files.ts';
import { addResult, inFrame, newRace, type PackageStamp, type RaceDoc } from './race-model.ts';
import { raceDigest } from './race-summary.ts';
import { MemoryUserStore, type Collection } from './user-store.ts';

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1200000 }, data: 'invented 2026' };
const OTHER: PackageStamp = { ...STAMP, origin: { e0: 2601000, n0: 1201000 } };
const race = (id: string, more: Partial<RaceDoc> = {}): RaceDoc => ({ ...newRace(id, STAMP, new Date('2026-01-01T00:00:00Z')), id, start: { x: 1000, z: -500, yaw: 0 }, finish: { x: 1000, z: -900, yaw: 0 }, ...more });
const LATER = '2026-02-01T00:00:00.000Z';

/** A store that counts what is read; `summaries` false: one of a host without the method. */
class TestStore extends MemoryUserStore {
  readonly read: string[] = [];
  broken = '';
  constructor(summaries = true) {
    super();
    if (!summaries) Object.assign(this, { raceSummaries: undefined });
  }
  override async get<T>(collection: Collection, id: string): Promise<T | undefined> {
    this.read.push(`${collection}/${id}`);
    if (this.broken === `${collection}/${id}`) throw new Error('broken');
    return super.get<T>(collection, id);
  }
  override async raceSummaries() {
    const n = this.read.length;
    const out = await super.raceSummaries();
    this.read.length = n;
    return out;
  }
}

async function filled(store: TestStore): Promise<TestStore> {
  for (const id of ['a', 'b', 'c']) await store.put('races', id, race(id));
  await store.put('results', 'a', addResult(undefined, 'a', STAMP, 30, [30]).doc);
  return store;
}

describe('the races of the game', () => {
  beforeEach(() => void mock.method(console, 'warn', () => undefined));

  it('are listed without reading one; each is read once, with its results, when it is needed', async () => {
    const store = await filled(new TestStore());
    const files = new RaceFiles(store, STAMP);
    await files.load();
    assert.deepEqual([[...files.digests.keys()], files.docs.size, store.read], [['a', 'b', 'c'], 0, []]);
    const first = files.fetch(['a', 'b', 'not-there']);
    assert.equal(files.fetch(['a']), undefined, 'being read');
    const second = files.fetch(['a'], true);
    assert.deepEqual([await first, await second], [false, false]);
    assert.deepEqual(store.read.sort(), ['races/a', 'races/b', 'results/a']);
    assert.ok(files.results.has('a') && files.docs.has('b') && !files.docs.has('c'));
    assert.equal(files.fetch(['a', 'b'], true), undefined, 'all here');
  });

  for (const [what, make] of [
    ['without the method', () => new TestStore(false)],
    ['that cannot answer', () => Object.assign(new TestStore(), { raceSummaries: async () => undefined })],
    ['that fails to answer', () => Object.assign(new TestStore(), { raceSummaries: async () => Promise.reject(new Error('no')) })],
  ] as const)
    it(`a store ${what}: every race is read, with the same digests`, async () => {
      const files = new RaceFiles(await filled(make()), OTHER);
      const same = new RaceFiles(await filled(new TestStore()), OTHER);
      await files.load();
      await same.load();
      assert.deepEqual([files.docs.size, files.results.size], [3, 1]);
      assert.deepEqual(new Map([...files.digests].sort()), same.digests);
    });

  it('are in the frame of this map', async () => {
    const files = new RaceFiles(await filled(new TestStore()), OTHER);
    await files.load();
    assert.deepEqual(files.digests.get('a')!.start, { x: 0, z: 500, yaw: 0 });
    await files.fetch(['a']);
    assert.deepEqual(files.docs.get('a'), inFrame(race('a'), OTHER));
  });

  it('those with ramps to show or a newer draft are read at once', async () => {
    const store = await filled(new TestStore());
    await store.put('races', 'b', race('b', { showRamps: true }));
    await store.put('drafts', 'a', race('a'));
    await store.put('drafts', 'c', race('c', { name: 'Draft', updated: LATER }));
    const files = new RaceFiles(store, STAMP);
    await files.load();
    assert.deepEqual([[...files.docs.keys()].sort(), [...files.drafts.keys()]], [['b', 'c'], ['c']]);
  });

  it('a race changed or deleted in another tab since the list', async () => {
    const store = await filled(new TestStore());
    const files = new RaceFiles(store, STAMP);
    await files.load();
    await store.put('races', 'a', race('a', { name: 'Changed', updated: LATER }));
    await store.remove('races', 'b');
    assert.equal(await files.fetch(['a', 'b']), true);
    assert.equal(files.digests.get('a')!.name, 'Changed');
    assert.ok(!files.digests.has('b') && !files.docs.has('b'));
  });

  it('what was saved or deleted here while a race was read stays', async () => {
    const files = new RaceFiles(await filled(new TestStore()), STAMP);
    await files.load();
    const reading = files.fetch(['a', 'b']);
    const result = addResult(undefined, 'a', STAMP, 20, [20]).doc;
    files.keep(race('a', { name: 'Saved' }));
    files.results.set('a', result);
    files.forget('b');
    await reading;
    assert.equal(files.docs.get('a')!.name, 'Saved');
    assert.equal(files.results.get('a'), result);
    assert.ok(!files.docs.has('b'));
  });

  it('a race or a result that cannot be read is kept, is not asked for all the time, and is read when it must be', async () => {
    const store = await filled(new TestStore());
    const files = new RaceFiles(store, STAMP);
    await files.load();
    store.broken = 'races/b';
    assert.equal(await files.fetch(['b']), false);
    assert.match(String(files.failure('b')), /broken/);
    assert.ok(files.digests.has('b'));
    assert.equal(files.fetch(['b']), undefined);
    store.broken = 'results/a';
    await files.fetch(['b', 'a'], true);
    assert.deepEqual([files.docs.has('b'), files.failure('b')], [true, undefined]);
    // its results are known to be there: a finish reads them before it writes (races.ts `record`)
    assert.deepEqual([files.docs.has('a'), files.results.has('a'), files.resultIds.has('a')], [true, false, true]);
  });

  it('shared races stay when the races are loaded again, unless an own race has the id', async () => {
    const store = await filled(new TestStore());
    const files = new RaceFiles(store, STAMP);
    for (const id of ['shared', 'a']) {
      files.keep(race(id, { name: 'Shared' }));
      files.sharedIds.add(id);
    }
    await files.load();
    assert.deepEqual([[...files.sharedIds], files.digests.get('a')!.name, files.docs.get('shared')!.name], [['shared'], 'a', 'Shared']);
    assert.deepEqual(files.digests.get('b'), raceDigest(race('b')));
  });
});
