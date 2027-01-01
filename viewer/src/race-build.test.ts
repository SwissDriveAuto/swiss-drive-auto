import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareBuilds, isRunBuild, mapBuild, readRaceBuilds, RunBuildRecorder, UNKNOWN_BLOCK, type RaceBuild, type RunBuild } from './race-build.ts';
import { addResult, checkResult, FIRST_PLAYER, mergePlayerResults, playerResults, type PackageStamp, type RaceClass, type ResultDoc } from './race-model.ts';
import { raceRow } from './race-rows.ts';
import { localLeaderboard } from './race-board.ts';

// fictional blocks, runs and players
const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1208000 }, data: 'invented 2026' };
const block = (id: string, groups: Record<string, string>): RaceBuild => {
  const [e, n] = id.split('-').map((k) => Number(k) * 1000) as [number, number];
  return { id, area: { minE: e, minN: n, maxE: e + 16000, maxN: n + 16000 }, groups };
};
const IDS = { roads: 'aaaa0001', terrain: 'aaaa0002', buildings: 'aaaa0003', ground: 'aaaa0004' };
const arcade: RaceClass = { vehicle: 'car', trees: true };
const realistic: RaceClass = { ...arcade, realistic: true };
const A = { '2592-1200': IDS };
const B = { '2592-1200': { ...IDS, roads: 'bbbb0001' } };
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
const add = (doc: ResultDoc | undefined, time: number, minute: number, build = undefined as RunBuild | undefined, c = arcade, player = FIRST_PLAYER) => addResult(doc, 'r-1', STAMP, time, [time], at(minute), c, player, build);

const noTrees: RaceClass = { vehicle: 'car', trees: false };
/** The build of a run that is at these places one after the other. */
const runBuild = (track: { x: number; z: number }[], origin: PackageStamp['origin'] | undefined, map: readonly RaceBuild[]) => {
  const r = new RunBuildRecorder();
  for (const p of track) r.add(p.x, p.z, origin, map);
  return r.build;
};

describe('the build of a run', () => {
  const map = [block('2592-1200', IDS), block('2608-1200', { roads: 'cccc0001' }), block('2592-1216', { roads: 'dddd0001' })];

  it('names the blocks the run went through, no others', () => {
    assert.deepEqual(runBuild([{ x: 0, z: 0 }, { x: 7999, z: 0 }], STAMP.origin, map), A);
    assert.deepEqual(runBuild([{ x: 7999, z: 0 }, { x: 8000, z: 0 }, { x: 0, z: 0 }], STAMP.origin, map), { ...A, '2608-1200': { roads: 'cccc0001' } });
    // z is south: north of the block is the next one
    assert.deepEqual(runBuild([{ x: 0, z: -8001 }], STAMP.origin, map), { '2592-1216': { roads: 'dddd0001' } });
  });

  it('is absent on a map without ids, outside it, and without an origin', () => {
    assert.equal(runBuild([{ x: 0, z: 0 }], STAMP.origin, []), undefined);
    assert.equal(runBuild([{ x: 90000, z: 0 }], STAMP.origin, map), undefined);
    assert.equal(runBuild([{ x: 0, z: 0 }], undefined, map), undefined);
  });

  it('says when it went through a place without ids, and is then never surely the same', () => {
    const part = runBuild([{ x: 0, z: 0 }, { x: 90000, z: 0 }, { x: 0, z: 0 }], STAMP.origin, map)!;
    assert.deepEqual(part, { ...A, [UNKNOWN_BLOCK]: {} });
    assert.ok(isRunBuild(part));
    assert.equal(compareBuilds(part, A, arcade), 'unknown');
    assert.equal(compareBuilds(part, part, arcade), 'unknown');
    assert.equal(compareBuilds(part, B, arcade), 'other');
  });

  it('keeps what it has seen when the map changes during the run', () => {
    const r = new RunBuildRecorder();
    r.add(0, 0, STAMP.origin, [map[0]!]);
    r.add(9000, 0, STAMP.origin, map);
    r.add(0, 0, STAMP.origin, [block('2592-1200', B['2592-1200'])]);
    assert.deepEqual(r.build, { ...A, '2608-1200': { roads: 'cccc0001' } });
  });

  it('has no id for street objects that were not there, so a realistic run is not taken for one on this map', () => {
    const objects = { '2592-1200': { ...IDS, objects: 'aaaa0005' } };
    const map = [block('2592-1200', objects['2592-1200']), block('2608-1200', { roads: 'cccc0001', objects: 'cccc0005' })];
    const r = new RunBuildRecorder();
    r.add(0, 0, STAMP.origin, map, true);
    r.add(50, 0, STAMP.origin, map, false);
    r.add(100, 0, STAMP.origin, map, true);
    r.add(9000, 0, STAMP.origin, map, true);
    assert.deepEqual(r.build, { ...A, '2608-1200': { roads: 'cccc0001', objects: 'cccc0005' } });
    assert.equal(compareBuilds(r.build, mapBuild(map), realistic), 'other');
    assert.equal(compareBuilds(r.build, mapBuild(map), arcade), 'same');
    assert.deepEqual(map[0]!.groups, objects['2592-1200'], 'the map keeps its id');
  });

  it('distinguishes different ballast and runs that drove with unread rails, only in realistic races', () => {
    const current = [block('2592-1200', { ...IDS, rails: 'bbbb0001' })];
    const before = [block('2592-1200', { ...IDS, rails: 'bbbb0002' })];
    const r = new RunBuildRecorder();
    r.add(0, 0, STAMP.origin, current, true, false);
    r.add(50, 0, STAMP.origin, current);
    const build = mapBuild(current);
    assert.deepEqual(r.build, A, 'loses the rails id even on a map with no mapped street objects');
    for (const other of [A, r.build, mapBuild(before)]) {
      assert.equal(compareBuilds(other, build, realistic), 'other');
      assert.equal(compareBuilds(other, build, arcade), 'same');
    }
    const withoutObjects = new RunBuildRecorder();
    withoutObjects.add(0, 0, STAMP.origin, current, false, true);
    assert.deepEqual(withoutObjects.build, build, 'loaded rails keep their own id');
  });

  it('marks no time on a map from before the rail ids, in a realistic race too', () => {
    const r = new RunBuildRecorder();
    r.add(0, 0, STAMP.origin, map, true, true);
    r.add(50, 0, STAMP.origin, map, true, false);
    assert.equal(r.build!['2592-1200']!.rails, undefined);
    assert.equal(compareBuilds(r.build, mapBuild(map), realistic), 'same');
  });

  it('takes broken entries of a manifest as not there', () => {
    const good = map[0]!;
    const { area: _, ...noArea } = good;
    const broken = [noArea, null, 'x', { ...good, id: 'home' }, { ...good, groups: { roads: 'not an id' } }, { ...good, groups: null }, { ...good, area: { ...good.area, minE: '0' } }];
    assert.deepEqual(readRaceBuilds([...broken, good]), [good]);
    for (const v of [undefined, null, {}, 'x', 3]) assert.deepEqual(readRaceBuilds(v), []);
    assert.deepEqual(mapBuild(broken as RaceBuild[]), {});
  });

  it('differs by the groups that count in the class', () => {
    assert.equal(compareBuilds(A, A, arcade), 'same');
    assert.equal(compareBuilds(A, B, arcade), 'other');
    const ground = { '2592-1200': { ...IDS, ground: 'bbbb0004' } };
    assert.equal(compareBuilds(A, ground, arcade), 'other', 'the ground places the trees');
    assert.equal(compareBuilds(A, ground, realistic), 'other');
    assert.equal(compareBuilds(A, ground, noTrees), 'other', 'the ground says where squares and car parks are');
    const { ground: _, ...without } = IDS;
    assert.equal(compareBuilds({ '2592-1200': without }, A, realistic), 'other', 'the map got the layer since');
    const objects = { '2592-1200': { ...IDS, objects: 'bbbb0005' } };
    assert.equal(compareBuilds(A, objects, arcade), 'same', 'no lamp and no parked car is in the way');
    assert.equal(compareBuilds(A, objects, realistic), 'other', 'the map got the mapped lamps since');
    assert.equal(compareBuilds({ '2592-1200': { ...IDS, later: 'eeee0001' } }, A, realistic), 'same', 'a group this version does not know');
  });

  it('is compared only over the blocks both have', () => {
    const two = { ...A, '2608-1200': { roads: 'cccc0001' } };
    assert.equal(compareBuilds(A, two, arcade), 'same', 'a change in a block the race does not touch is none');
    assert.equal(compareBuilds(two, A, arcade), 'unknown', 'a block that is not loaded');
    assert.equal(compareBuilds(two, B, arcade), 'other');
    assert.equal(compareBuilds(undefined, A, arcade), 'unknown');
    assert.equal(compareBuilds(A, undefined, arcade), 'unknown');
    assert.deepEqual(mapBuild([block('2592-1200', IDS)]), A);
  });

  it('is checked when it is read', () => {
    assert.ok(isRunBuild(A));
    assert.ok(isRunBuild({ '-12--8': { roads: 'aaaa0001' } }), 'a local frame');
    for (const bad of [{}, [], 'x', { home: IDS }, { '2592-1200': 'x' }, { '2592-1200': { roads: '<b>' } }, { '2592-1200': { 'a b': 'aaaa0001' } }]) assert.equal(isRunBuild(bad), false, JSON.stringify(bad));
    const doc = add(undefined, 60, 0, A).doc;
    assert.deepEqual(checkResult(structuredClone(doc)), doc);
    const broken = structuredClone(doc);
    broken.players[FIRST_PLAYER]!.recent[0]!.build = null as unknown as RunBuild;
    broken.players[FIRST_PLAYER]!.best!.build = { x: {} };
    broken.players[FIRST_PLAYER]!.buildBest = { time: 'x' } as never;
    broken.players['player-2'] = { recent: [], classes: { 'car-obs': structuredClone(broken.players[FIRST_PLAYER]!) } };
    const was = structuredClone(broken);
    const plain = { best: { time: 60, at: at(0).toISOString(), splits: [60] }, recent: [{ time: 60, at: at(0).toISOString() }] };
    assert.deepEqual(checkResult(broken).players, { [FIRST_PLAYER]: plain, 'player-2': { recent: [], classes: { 'car-obs': plain } } }, 'the times stay, their build is unknown');
    assert.deepEqual(broken, was, 'the given file is not changed');
    broken.players[FIRST_PLAYER]!.recent[0]!.time = -1;
    assert.throws(() => checkResult(broken), /recent/);
  });
});

describe('results of several builds', () => {
  const mine = (d: ResultDoc, c = arcade) => (c.realistic ? playerResults(d, FIRST_PLAYER)!.classes!['car-obs']! : playerResults(d, FIRST_PLAYER)!);

  it('keep an old best with its build and the best of the new build beside it', () => {
    let r = add(undefined, 60, 0, A);
    assert.deepEqual(mine(r.doc).best!.build, A);
    r = add(r.doc, 70, 1, B);
    assert.equal(r.record, false, 'one list: the old time stays the best');
    r = add(r.doc, 65, 2, B);
    r = add(r.doc, 68, 3, B);
    assert.deepEqual(mine(r.doc).buildBest, { time: 65, at: at(2).toISOString(), build: B });
    assert.deepEqual(mine(r.doc).recent.map((x) => x.build), [B, B, B, A]);
    assert.equal(mine(r.doc).best!.time, 60);
    r = add(r.doc, 59, 4, B);
    assert.equal(r.record, true);
    assert.deepEqual([mine(r.doc).best!.build, mine(r.doc).buildBest], [B, undefined]);
  });

  it('find the best of the newest build among all runs that are known', () => {
    const C = { '2592-1200': { ...IDS, roads: 'cccc0001' } };
    let doc = add(undefined, 60, 0, A).doc;
    doc = add(doc, 65, 1, B).doc;
    doc = add(doc, 70, 2, C).doc;
    doc = add(doc, 68, 3, B).doc;
    assert.equal(mine(doc).buildBest!.time, 65);
    // the best of the new build stays when a run without ids is faster than all, also when many follow
    doc = add(doc, 64, 4, B).doc;
    for (let i = 0; i < 25; i++) doc = add(doc, 59, 5 + i).doc;
    assert.deepEqual([mine(doc).best!.time, mine(doc).buildBest!.time], [59, 64]);
    // a run that was also somewhere unknown is not the measure
    doc = add(doc, 69, 40, { ...C, [UNKNOWN_BLOCK]: {} }).doc;
    assert.equal(mine(doc).buildBest!.time, 64);
  });

  it('keep the best of the newest build when the runs of an older client push it out of the list', () => {
    let doc = add(add(undefined, 60, 0, A).doc, 65, 1, B).doc;
    for (let i = 0; i < 20; i++) doc = add(doc, 80, 10 + i, undefined, arcade, 'player-2').doc;
    // written by a client that does not know `buildBest`: only the run itself has it
    delete doc.players[FIRST_PLAYER]!.buildBest;
    const m = mine(mergePlayerResults(doc, 'player-2', FIRST_PLAYER));
    assert.ok(m.recent.every((x) => !x.build));
    assert.deepEqual([m.best!.time, m.buildBest!.time], [60, 65]);
  });

  it('take results without ids as they are, and mark none of them', () => {
    let r = add(undefined, 60, 0);
    assert.equal('build' in mine(r.doc).best!, false);
    r = add(r.doc, 70, 1, B);
    assert.equal(mine(r.doc).buildBest!.time, 70, 'the best is of an unknown build: the new one is kept too');
    const [c] = raceRow({ race: ROW, results: mine(r.doc), build: B }).classes;
    assert.equal(c!.otherBuild, undefined);
    assert.deepEqual(add(r.doc, 80, 2).doc.players[FIRST_PLAYER]!.buildBest!.time, 70, 'a run on a map without ids changes nothing');
  });

  it('mark a best time of another build, only in the classes the change counts in', () => {
    const doc = add(add(add(undefined, 60, 0, A).doc, 61, 1, A, realistic).doc, 66, 2, A).doc;
    const row = (build: typeof A | undefined) => raceRow({ race: ROW, results: playerResults(doc, FIRST_PLAYER)!, ...(build ? { build } : {}) }).classes.map((c) => !!c.otherBuild);
    assert.deepEqual(row(A), [false, false]);
    assert.deepEqual(row(B), [true, true]);
    assert.deepEqual(row({ '2592-1200': { ...IDS, ground: 'bbbb0004' } }), [true, true]);
    assert.deepEqual(row(undefined), [false, false]);
    const [c] = raceRow({ race: ROW, results: playerResults(add(doc, 63, 3, B).doc, FIRST_PLAYER)!, build: B }).classes;
    assert.deepEqual([c!.best, c!.buildBest], [60, 63]);
  });

  it('name the best time on the map as it is now, also of a run that was in more blocks', () => {
    const more = { ...B, '2608-1200': { roads: 'cccc0001' } };
    let doc = add(add(undefined, 60, 0, A).doc, 65, 1, more).doc;
    doc = add(doc, 70, 2, B, arcade, 'player-2').doc;
    const m = mine(mergePlayerResults(doc, 'player-2', FIRST_PLAYER));
    const best = (build: RunBuild) => raceRow({ race: ROW, results: m, build }).classes[0]!.buildBest;
    assert.equal(best(more), 65);
    assert.equal(best(B), 70, 'the other block is not loaded');
  });

  it('keep the build of each run when two players become one', () => {
    let doc = add(undefined, 60, 0, A).doc;
    doc = add(doc, 65, 5, B, arcade, 'player-2').doc;
    doc = add(doc, 64, 4, B, realistic, 'player-2').doc;
    doc = add(doc, 62, 3, A, realistic).doc;
    const m = mergePlayerResults(doc, 'player-2', FIRST_PLAYER);
    assert.deepEqual(mine(m).best, { time: 60, at: at(0).toISOString(), build: A, splits: [60] });
    assert.deepEqual(mine(m).recent.map((x) => x.build), [B, A]);
    assert.equal(mine(m).buildBest!.time, 65);
    assert.deepEqual([mine(m, realistic).best!.build, mine(m, realistic).buildBest!.time], [A, 64]);
    assert.deepEqual(checkResult(structuredClone(m)), m);
  });

  it('give the build of each time to the leaderboard', async () => {
    const doc = add(add(undefined, 60, 0, A).doc, 55, 1, undefined, arcade, 'player-2').doc;
    const players = [{ id: FIRST_PLAYER, name: 'One', colour: '#ffffff' }, { id: 'player-2', name: 'Two', colour: '#ffffff' }];
    const { entries } = await localLeaderboard(doc, players, FIRST_PLAYER).page({ page: 0, size: 20, signal: new AbortController().signal });
    assert.deepEqual(entries.map((e) => [e.player, e.rank, e.build]), [['Two', 1, undefined], ['One', 2, A]]);
  });
});

const ROW = { id: 'r-1', name: 'Invented sprint', kind: 'sprint' as const, laps: 1, gates: 2, ramps: 0 };
