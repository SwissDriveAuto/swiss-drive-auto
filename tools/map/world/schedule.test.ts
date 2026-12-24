/** The incremental job runner of the world build: skips, rebuilds, order, time limit. */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { JobDef, JobResult } from './jobs.ts';
import { planJobs, previewJobs, readState, runJobs, writeState, type BuildState, type Job } from './schedule.ts';

describe('world build jobs', () => {
  let dir: string;
  before(async () => (dir = await mkdtemp(path.join(tmpdir(), 'vt-schedule-'))));
  after(() => rm(dir, { recursive: true, force: true }));

  /** a → b, a → c; each writes one file named after it */
  const jobs = (keys: Record<string, string>, extra: Partial<Record<string, Partial<Job>>> = {}): Job[] =>
    [
      { id: 'a', kind: 'k1', key: keys.a!, deps: [], priority: 0 },
      { id: 'b', kind: 'k2', key: keys.b!, deps: ['a'], priority: 2 },
      { id: 'c', kind: 'k2', key: keys.c!, deps: ['a'], priority: 1 },
    ].map((j) => ({ ...j, def: () => ({ kind: 'fill', rect: { minE: 0, minN: 0, maxE: 1, maxN: 1 }, res: 1 }) as JobDef, ...extra[j.id] }));

  const run = async (list: Job[], state: BuildState, opts: { deadlineMs?: number; concurrency?: number } = {}) => {
    const order: string[] = [];
    const summary = await runJobs(
      list,
      state,
      dir,
      async (id) => {
        order.push(id);
        await writeFile(path.join(dir, `${id}.out`), id);
        return { result: { files: [`${id}.out`], bytes: 1 } satisfies JobResult, ms: 5 };
      },
      { concurrency: opts.concurrency ?? 1, ...(opts.deadlineMs !== undefined ? { deadlineMs: opts.deadlineMs } : {}), save: () => writeState(dir, state) },
    );
    return { summary, order };
  };

  it('runs dependencies first, then by priority, and saves the state', async () => {
    const state = await readState(dir);
    const { summary, order } = await run(jobs({ a: '1', b: '1', c: '1' }), state);
    assert.deepEqual(order, ['a', 'c', 'b']);
    assert.equal(summary.built, 3);
    const saved = await readState(dir);
    assert.deepEqual(Object.keys(saved.jobs).sort(), ['a', 'b', 'c']);
  });

  it('skips unchanged jobs on the next run', async () => {
    const state = await readState(dir);
    const { summary, order } = await run(jobs({ a: '1', b: '1', c: '1' }), state);
    assert.deepEqual(order, []);
    assert.equal(summary.skipped, 3);
  });

  it('rebuilds a changed job and everything that depends on it, nothing else', async () => {
    const state = await readState(dir);
    const { order } = await run(jobs({ a: '1', b: '2', c: '1' }), state);
    assert.deepEqual(order, ['b']);
    const again = await run(jobs({ a: '2', b: '2', c: '1' }), await readState(dir));
    assert.deepEqual(again.order, ['a', 'c', 'b'], 'a changed input reaches its dependants through their hashes');
  });

  it('rebuilds a job whose output file is missing', async () => {
    await rm(path.join(dir, 'c.out'));
    const { order } = await run(jobs({ a: '2', b: '2', c: '1' }), await readState(dir));
    assert.deepEqual(order, ['c']);
  });

  it('waits for order-only dependencies without taking their hash', async () => {
    const later = { c: { deps: [], after: ['a'], priority: -1 } };
    const first = await run(jobs({ a: '3', b: '2', c: '1' }, later), await readState(dir));
    assert.deepEqual(first.order, ['a', 'c', 'b'], 'c waits for a although it is more urgent');
    const { order } = await run(jobs({ a: '4', b: '2', c: '1' }, later), await readState(dir));
    assert.deepEqual(order, ['a', 'b'], 'c does not take a\'s hash: unchanged');
  });

  it('stops starting jobs at the time limit and continues on the next run', async () => {
    const list = jobs({ a: '9', b: '9', c: '9' });
    const first = await run(list, await readState(dir), { deadlineMs: -1 });
    assert.deepEqual(first.order, []);
    assert.equal(first.summary.left, 3);
    const second = await run(list, await readState(dir));
    assert.deepEqual(second.order, ['a', 'c', 'b']);
  });

  it('ends after the last save, never beside one that still runs', async () => {
    let open = 0;
    let saves = 0;
    const save = async () => {
      assert.equal(open++, 0, 'one save at a time');
      await new Promise((r) => setTimeout(r, 15));
      open--;
      saves++;
    };
    await runJobs(jobs({ a: 's', b: 's', c: 's' }), await readState(dir), dir, async () => ({ result: { files: [], bytes: 0 }, ms: 1 }), { concurrency: 1, save, saveMs: 0 });
    assert.equal(open, 0);
    assert.ok(saves > 1);
  });

  it('reports a failed job and skips its dependants', async () => {
    const state = await readState(dir);
    const list = jobs({ a: 'x', b: 'x', c: 'x' });
    const summary = await runJobs(list, state, dir, async (id) => {
      if (id === 'a') throw new Error('broken input');
      return { result: { files: [], bytes: 0 }, ms: 1 };
    }, { concurrency: 2 });
    assert.deepEqual(summary.failed.map((f) => f.id).sort(), ['a', 'b', 'c']);
    assert.equal(summary.built, 0);
  });

  it('makes a missing cache file again only for a job that runs and reads it, and then what that needs', async () => {
    const state: BuildState = { version: 1, jobs: {} };
    // a → b → c by their cache files; d reads nothing
    const cache = (id: string) => () => ({ files: [path.join(dir, 'cache', id)] });
    const base = { a: { cache: cache('a') }, b: { deps: [], after: ['a'], cache: cache('b') }, c: { deps: ['b'] } };
    const list = (c: string, extra: Partial<Record<string, Partial<Job>>> = {}) => jobs({ a: 'a', b: 'b', c }, { a: { ...base.a, ...extra.a }, b: { ...base.b, ...extra.b }, c: { ...base.c, ...extra.c } });
    assert.deepEqual((await run(list('1'), state)).order, ['a', 'b', 'c']);
    const there = (...ids: string[]) => (f: string) => !f.includes('cache') || ids.includes(path.basename(f));
    const built = (l: Job[], ...ids: string[]) => [...planJobs(l, state, dir, there(...ids)).build].sort();
    assert.deepEqual(built(list('1')), [], 'nothing reads the cache');
    assert.deepEqual(built(list('2'), 'a', 'b'), ['c']);
    assert.deepEqual(built(list('2'), 'b'), ['c'], 'a is not read, as b does not run');
    assert.deepEqual(built(list('2'), 'a'), ['b', 'c']);
    assert.deepEqual(built(list('2')), ['a', 'b', 'c']);
    // fewer files than it can have written, as its result says
    const two = { a: { cache: (r: JobResult) => ({ files: ['a', 'none'].map((f) => path.join(dir, 'cache', f)), written: r.bytes }) } };
    assert.deepEqual(built(list('2', two), 'a'), ['b', 'c']);

    // the layer of a and b is not built: they run for c only, if they give the same as before
    const spare = { a: { spare: 'x' }, b: { spare: 'x' } };
    assert.deepEqual(planJobs(list('2', spare), state, dir, there('a', 'b')).jobs.map((j) => j.id), ['c']);
    const plan = planJobs(list('2', spare), state, dir, there());
    assert.deepEqual([[...plan.build].sort(), plan.changed], [['a', 'b', 'c'], []]);
    const other = list('2', { ...spare, b: { spare: 'x', key: 'other' } });
    assert.deepEqual(planJobs(other, state, dir, there('a', 'b')).changed, [], 'as the package has it while its file is there');
    assert.deepEqual(planJobs(other, state, dir, there('a')).changed.map((j) => j.id), ['b']);
    const { order } = await run(list('2', spare), state);
    assert.deepEqual(order, ['a', 'b', 'c'], 'a run does what the plan says');
  });

  it('previews a run without running it: a changed key rebuilds the job and those that depend on it', async () => {
    const state: BuildState = { version: 1, jobs: {} };
    await run(jobs({ a: 'a1', b: 'b1', c: 'c1' }), state);
    assert.deepEqual(previewJobs(jobs({ a: 'a1', b: 'b1', c: 'c1' }), state, dir), { k1: { build: 0, skip: 1 }, k2: { build: 0, skip: 2 } });
    assert.deepEqual(previewJobs(jobs({ a: 'a1', b: 'b2', c: 'c1' }), state, dir), { k1: { build: 0, skip: 1 }, k2: { build: 1, skip: 1 } });
    assert.deepEqual(previewJobs(jobs({ a: 'a2', b: 'b1', c: 'c1' }), state, dir), { k1: { build: 1, skip: 0 }, k2: { build: 2, skip: 0 } });
  });
});
