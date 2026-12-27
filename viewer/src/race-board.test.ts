import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addResult, FIRST_PLAYER, playerResults, type PackageStamp, type RaceClass, type ResultDoc } from './race-model.ts';
import { RACE_CLASSES, raceRow } from './race-rows.ts';
import { BOARD_MANY_PLAYS, cleanStats, hostTypicalLine, localLeaderboard, memoryLeaderboard, openingClass, ownTypicalLine, PageStats, playsTip, rankBoard, type BoardCategory, type RaceStats } from './race-board.ts';

const [carTrees, car, bikeTrees, bike] = RACE_CLASSES as [RaceClass, RaceClass, RaceClass, RaceClass];
const race = { id: 'sample-race', name: 'Sample sprint', kind: 'sprint' as const, laps: 1, gates: 3, ramps: 0 };
const stamp = { manifest: 'sample', roads: 'sample' } as unknown as PackageStamp;
const signal = new AbortController().signal;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function runs(times: number[], c: RaceClass, prev?: ResultDoc, player = FIRST_PLAYER, minute = 0): ResultDoc {
  let doc = prev;
  for (const [i, time] of times.entries()) doc = addResult(doc, race.id, stamp, time, [], new Date(Date.UTC(2026, 0, 1, 0, minute + i)), c, player).doc;
  return doc!;
}

/** A loader that records its calls and answers with `answer`. */
function loader(answer: (ids: readonly string[]) => Promise<Record<string, RaceStats>>) {
  const calls: string[][] = [];
  return { calls, load: (ids: readonly string[]) => (calls.push([...ids]), answer(ids)) };
}

describe('the race stats of the list', () => {
  const stats = (ids: readonly string[]) => Promise.resolve(Object.fromEntries(ids.map((id, i) => [id, { plays: 10 + i, typical: { time: 90 + i, class: carTrees } }])));

  it('loads once per page, never per row or per redraw', async () => {
    const l = loader(stats);
    let changed = 0;
    const s = new PageStats(l.load, () => changed++);
    s.want(['a', 'b', 'c']);
    s.want(['a', 'b', 'c']);
    await settle();
    s.want(['a', 'b', 'c']);
    assert.deepEqual(l.calls, [['a', 'b', 'c']]);
    assert.equal(changed, 1);
    assert.equal(s.get('b')?.plays, 11);
    // the next page: one more load
    s.want(['d', 'e']);
    await settle();
    assert.deepEqual(l.calls, [['a', 'b', 'c'], ['d', 'e']]);
    assert.equal(s.get('a')?.plays, 10);
    assert.equal(s.get('e')?.plays, 11);
  });

  it('an empty page loads nothing; the list opened again loads again', async () => {
    const l = loader(stats);
    const s = new PageStats(l.load, () => {});
    s.want([]);
    s.want(['a']);
    await settle();
    s.reset();
    assert.equal(s.get('a'), undefined);
    s.want(['a']);
    assert.equal(l.calls.length, 2);
  });

  it('an answer from before the list was opened again is dropped', async () => {
    const answers: ((v: Record<string, RaceStats>) => void)[] = [];
    const s = new PageStats(() => new Promise((resolve) => answers.push(resolve)), () => {});
    s.want(['a']);
    s.reset();
    s.want(['a']);
    answers[1]!({ a: { plays: 12 } });
    await settle();
    answers[0]!({ a: { plays: 4 } });
    await settle();
    assert.equal(s.get('a')?.plays, 12);
  });

  it('a failing or throwing loader leaves the own numbers (no stats) and is not asked again for that page', async () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      for (const load of [() => Promise.reject(new Error('offline')), () => { throw new Error('bug'); }]) {
        let calls = 0;
        let changed = 0;
        const s = new PageStats(() => (calls++, load()), () => changed++);
        s.want(['a']);
        await settle();
        s.want(['a']);
        assert.equal(s.get('a'), undefined);
        assert.equal(changed, 0);
        assert.equal(calls, 1);
      }
    } finally {
      console.warn = warn;
    }
  });

  it('keeps only the asked races and what looks like stats', async () => {
    const s = new PageStats(async () => ({ a: { plays: 3.7, last: 'not a date', typical: { time: -1, class: carTrees } }, b: { plays: 'many' }, other: { plays: 1 } }) as never, () => {});
    s.want(['a', 'b']);
    await settle();
    assert.deepEqual(s.get('a'), { plays: 3 });
    assert.equal(s.get('b'), undefined);
    assert.equal(s.get('other'), undefined);
    assert.deepEqual(cleanStats({ plays: 2, typical: { time: 80, class: { vehicle: 'bike', trees: false } }, last: '2026-01-02T00:00:00Z' }), { plays: 2, typical: { time: 80, class: bike }, last: '2026-01-02T00:00:00Z' });
  });

  it('the time keeps the own typical time with the host\'s in the tooltip; a host\'s table shows the host\'s with the own in the tooltip', () => {
    const own = raceRow({ race, results: playerResults(runs([100, 104], carTrees), FIRST_PLAYER)! });
    const host: RaceStats = { plays: 42, typical: { time: 95.5, class: car }, last: '2026-01-05T10:00:00Z' };
    assert.equal(own.time?.kind, 'typical');
    assert.equal(hostTypicalLine(host), 'Typical time of all players (Car · without trees): 1:35.50');
    assert.equal(ownTypicalLine(own), 'Your typical time (Car · with trees): 1:42.00');
    // not driven yet: no own line
    assert.equal(ownTypicalLine(raceRow({ race, estimate: { length: 3000, seconds: 120 } })), '');
    assert.equal(hostTypicalLine({ plays: 1 }), '');
    assert.match(playsTip(host), /^42 plays by all players\nLast play: /);
    assert.equal(playsTip({ plays: 1 }), '1 play by all players');
  });
});

describe('the leaderboard', () => {
  const cats = (plays: number[]): BoardCategory[] => RACE_CLASSES.map((c, i) => ({ class: c, plays: plays[i] ?? 0 }));

  it('opens on "All categories" below 10 plays, on the category played most from 10 on', () => {
    assert.equal(BOARD_MANY_PLAYS, 10);
    assert.equal(openingClass(cats([3, 2, 4, 0])), undefined);
    assert.deepEqual(openingClass(cats([3, 2, 5, 0])), bikeTrees);
    assert.deepEqual(openingClass(cats([0, 6, 0, 6])), car);
    assert.equal(openingClass([]), undefined);
  });

  const rows = [
    { player: 'Ada', class: carTrees, time: 92, runs: 4 },
    { player: 'Bo', class: carTrees, time: 90, runs: 2 },
    { player: 'Cy', class: carTrees, time: 92, runs: 1, me: true },
    { player: 'Di', class: bike, time: 85, runs: 7 },
    { player: 'Ed', class: bike, time: 99, runs: 1 },
  ];

  it('"All categories" is sorted by time, each rank within its category (ties share it)', () => {
    const all = rankBoard(rows);
    assert.deepEqual(all.map((r) => [r.player, r.rank]), [['Di', 1], ['Bo', 1], ['Ada', 2], ['Cy', 2], ['Ed', 2]]);
    assert.deepEqual(rankBoard(rows, bike).map((r) => [r.player, r.rank]), [['Di', 1], ['Ed', 2]]);
    assert.deepEqual(rankBoard(rows, bikeTrees), []);
  });

  it('pages, with where the player\'s own row is', async () => {
    const source = memoryLeaderboard(rows, cats([7, 0, 0, 8]));
    const first = await source.page({ page: 0, size: 2, signal });
    assert.deepEqual(first.entries.map((r) => r.player), ['Di', 'Bo']);
    assert.equal(first.total, 5);
    assert.equal(first.mine, 3);
    const second = await source.page({ page: 1, size: 2, signal });
    assert.deepEqual(second.entries.map((r) => r.player), ['Ada', 'Cy']);
    assert.equal((await source.page({ class: bike, page: 0, size: 2, signal })).mine, undefined);
  });

  const sampleA = { id: FIRST_PLAYER, name: 'Sample A', colour: '#3b82f6' };
  const sampleB = { id: 'player-2', name: 'Sample B', colour: '#ef4444' };

  it('without a host: the results of the players of this computer, one row per player and category driven', async () => {
    const results = runs([70, 66, 68], bike, runs([100, 98], carTrees));
    const source = localLeaderboard(results, [sampleA], FIRST_PLAYER);
    const categories = await source.categories(signal);
    assert.deepEqual(categories.map((c) => c.plays), [2, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(categories[3]!.last, '2026-01-01T00:02:00.000Z');
    assert.equal(categories[1]!.last, undefined);
    const page = await source.page({ page: 0, size: 20, signal });
    assert.deepEqual(page.entries.map((r) => [r.player, r.time, r.runs, r.rank, r.me]), [['Sample A', 66, 3, 1, true], ['Sample A', 98, 2, 1, true]]);
    assert.equal(page.mine, 0);
    // two players on the same race: each their own row, the driver's marked; a player no longer listed is left out
    const two = runs([95, 99], carTrees, runs([110], carTrees, runs([90], carTrees, results, 'player-9'), 'player-2', 10), 'player-2', 20);
    const board = localLeaderboard(two, [sampleA, sampleB], 'player-2');
    const rows = (await board.page({ class: carTrees, page: 0, size: 20, signal })).entries;
    assert.deepEqual(rows.map((r) => [r.player, r.time, r.runs, r.rank, !!r.me]), [['Sample B', 95, 3, 1, true], ['Sample A', 98, 2, 2, false]]);
    const cats2 = await board.categories(signal);
    assert.equal(cats2[0]!.plays, 5);
    assert.equal(cats2[0]!.last, '2026-01-01T00:21:00.000Z');
    const none = localLeaderboard(undefined, [sampleA], FIRST_PLAYER);
    assert.deepEqual((await none.page({ page: 0, size: 20, signal })).entries, []);
    assert.equal(openingClass(await none.categories(signal)), undefined);
  });

  it('the times of the split screen are in it too: one row for a name in both, with the better time and a mark', async () => {
    const of = (name: string, doc: ResultDoc) => ({ name, results: playerResults(doc, FIRST_PLAYER)! });
    const own = runs([95], bike, runs([100, 98], carTrees));
    const split = [of('SAMPLE Á', runs([80, 90], bike, runs([99], carTrees, undefined, FIRST_PLAYER, 50))), of('Sample C', runs([97], carTrees))];
    const board = localLeaderboard(own, [sampleA, sampleB], FIRST_PLAYER, split);
    const rows = async (c?: RaceClass) => (await board.page({ ...(c ? { class: c } : {}), page: 0, size: 20, signal })).entries.map((r) => [r.player, r.time, r.runs, r.rank, !!r.me, !!r.splitScreen]);
    assert.deepEqual(await rows(carTrees), [['Sample C', 97, 1, 1, false, true], ['Sample A', 98, 3, 2, true, false]]);
    assert.deepEqual(await rows(bike), [['Sample A', 80, 3, 1, true, true]]);
    assert.equal((await rows()).length, 3);
    const [first] = await board.categories(signal);
    assert.deepEqual([first!.plays, first!.last], [4, '2026-01-01T00:50:00.000Z']);
    // the same time in both: no mark; and only times of the split screen
    assert.equal((await localLeaderboard(runs([90], bike), [sampleA], FIRST_PLAYER, [of('Sample A', runs([90], bike))]).page({ page: 0, size: 20, signal })).entries[0]!.splitScreen, undefined);
    const alone = await localLeaderboard(undefined, [sampleA], FIRST_PLAYER, split).page({ class: carTrees, page: 0, size: 20, signal });
    assert.deepEqual([alone.entries.map((r) => r.player), alone.mine], [['Sample C', 'Sample A'], 1]);
  });
});
