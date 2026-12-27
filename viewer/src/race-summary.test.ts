import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { inFrame, newRace, raceProblem, type PackageStamp, type RaceDoc } from './race-model.ts';
import { boxText, checkDigest, digestCourse, digestInFrame, digestLv95, digestProblem, parseBox, raceDigest } from './race-summary.ts';
import { HttpUserStore, MemoryUserStore } from './user-store.ts';

// invented races: 1000 m east and 500 m north of an invented origin, and the same place in another frame
const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1200000 }, data: 'invented 2026' };
const OTHER: PackageStamp = { ...STAMP, origin: { e0: 2601000, n0: 1201000 } };
const race = (id: string, more: Partial<RaceDoc> = {}): RaceDoc => ({ ...newRace(id, STAMP, new Date('2026-01-01T00:00:00Z')), id, start: { x: 1000, z: -500, yaw: 0 }, finish: { x: 1000, z: -900, yaw: 0, width: 9 }, ...more });

describe('the digest of a race', () => {
  it('has the facts of the list, the length and the time', () => {
    const d = raceDigest(race('a', { checkpoints: [{ x: 1000, z: -600, yaw: 0, tone: 'danger' }] }));
    assert.deepEqual([d.id, d.gates, d.ramps, d.finish, d.length], ['a', 1, 0, true, 400]);
    assert.ok(d.seconds! > 5 && d.seconds! < 60);
    assert.deepEqual(d.next, { x: 1000, z: -600, yaw: 0 });
    assert.deepEqual(checkDigest(JSON.parse(JSON.stringify(d))), d);
  });

  it('says like the race why it cannot be driven', () => {
    const { start: _start, ...noStart } = race('a');
    const { finish: _finish, ...noGates } = race('a');
    for (const r of [race('a'), noStart, noGates, { ...noGates, kind: 'circuit' as const }, { ...race('a'), kind: 'circuit' as const }]) assert.equal(digestProblem(raceDigest(r)), raceProblem(r));
    assert.equal(raceDigest(noStart).length, undefined);
  });

  it('moves into another frame as the race does, and keeps its place in LV95', () => {
    const r = race('a');
    assert.deepEqual(digestInFrame(raceDigest(r), OTHER), raceDigest(inFrame(r, OTHER)));
    assert.deepEqual(digestLv95(raceDigest(r)), { e: 2601000, n: 1200500 });
    assert.deepEqual(digestLv95(digestInFrame(raceDigest(r), OTHER)), { e: 2601000, n: 1200500 });
  });

  it('knows where the race goes, to the metre, in the frame of its map', () => {
    const r = race('a', { checkpoints: [{ x: 1000.4, z: -600.6, yaw: 0 }], kind: 'circuit' });
    const { finish: _finish, ...open } = r;
    assert.deepEqual([raceDigest(r).way, raceDigest(open).way], [[[1000, -601], [1000, -900]], [[1000, -601]]]);
    const course = digestCourse(digestInFrame(raceDigest(r), OTHER))!;
    assert.deepEqual([course.kind, course.package.origin, course.start, course.checkpoints, course.finish], ['circuit', OTHER.origin, { x: 0, z: 500, yaw: 0 }, [{ x: 0, z: 399 }], { x: 0, z: 100 }]);
  });

  it('of an older server has no way: it is accepted, and only its course is not known', () => {
    const { way: _way, ...old } = raceDigest(race('a'));
    assert.deepEqual(checkDigest(old), old);
    assert.equal(digestCourse(old), undefined);
    assert.deepEqual(digestInFrame(old, OTHER).start, { x: 0, z: 500, yaw: 0 });
    for (const way of [[], [[1, 2], [3, 4]], [[1, '2']], [[1, 2, 3]], [[1, 1e9]], 'x']) assert.throws(() => checkDigest({ ...old, way }), /way/);
  });

  it('is refused with every problem', () => {
    assert.throws(() => checkDigest({ ...raceDigest(race('a')), gates: -1, start: { x: 'a', z: 0, yaw: 0 } }), /gates.*start\.x/);
    assert.throws(() => checkDigest(null), /not an object/);
  });

  it('a box is written and read; what is not a box is none', () => {
    const box = { minE: 2600000, minN: 1200000, maxE: 2600001.5, maxN: 1200002 };
    assert.deepEqual(parseBox(boxText(box)), box);
    for (const bad of ['', '1,2,3', '1,2,3,x', '1,,3,4', '1,2,3,4,5']) assert.equal(parseBox(bad), undefined, bad);
  });
});

describe('the races of a box', () => {
  it('are those that start in it, its edges included, whatever frame they were made in', async () => {
    const store = new MemoryUserStore();
    const { origin: _origin, ...noOrigin } = STAMP;
    const { start: _start, ...noStart } = race('no-start');
    for (const r of [race('here'), inFrame(race('other-frame'), OTHER), race('far', { start: { x: 3000, z: -500, yaw: 0 } }), noStart, race('no-origin', { package: noOrigin })]) await store.put('races', r.id, r);
    const ids = async (minE: number, minN: number, maxE: number, maxN: number) => (await store.raceSummaries({ box: { minE, minN, maxE, maxN } })).map((d) => d.id);
    assert.deepEqual(await ids(2600900, 1200400, 2601100, 1200600), ['here', 'other-frame']);
    assert.deepEqual(await ids(2601000, 1200500, 2601000, 1200500), ['here', 'other-frame'], 'on the edges');
    assert.deepEqual(await ids(2601000.1, 1200400, 2601100, 1200600), []);
    assert.equal((await store.raceSummaries()).length, 5, 'without a box: all');
  });

  it('follow a save, a rename, a copy and a delete', async () => {
    const store = new MemoryUserStore();
    const names = async () => (await store.raceSummaries()).map((d) => d.name);
    await store.put('races', 'a', race('a'));
    await store.put('races', 'a', race('a', { name: 'Renamed' }));
    await store.put('races', 'b', race('b', { name: 'Copy' }));
    assert.deepEqual(await names(), ['Renamed', 'Copy']);
    await store.remove('races', 'a');
    assert.deepEqual(await names(), ['Copy']);
  });
});

describe('HttpUserStore.raceSummaries', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });
  const asked: string[] = [];
  const answer = (body: unknown) => {
    globalThis.fetch = async (url) => (asked.push(String(url)), new Response(JSON.stringify(body)));
  };

  it('asks for all or for a box', async () => {
    answer({ entries: [], summaries: [raceDigest(race('a'))] });
    const store = new HttpUserStore('http://x/api/user/');
    assert.equal((await store.raceSummaries())![0]!.id, 'a');
    await store.raceSummaries({ box: { minE: 1, minN: 2, maxE: 3, maxN: 4 } });
    assert.deepEqual(asked.splice(0), ['http://x/api/user/races?summaries=1', 'http://x/api/user/races?summaries=1&box=1,2,3,4']);
  });

  it('is undefined from a server that answers with the list alone', async () => {
    answer({ entries: [{ id: 'a', bytes: 1, modified: 1 }] });
    assert.equal(await new HttpUserStore('http://x/api/user/').raceSummaries(), undefined);
  });

  it('refuses summaries that are none', async () => {
    answer({ entries: [], summaries: [{ id: 'a' }] });
    await assert.rejects(new HttpUserStore('http://x/api/user/').raceSummaries(), /invalid race summary/);
  });
});
