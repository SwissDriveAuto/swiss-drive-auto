/** What stays of a race for two when something else covers the game, or the split screen ends (split-race.ts). The race and the vehicles are stand-ins. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Seat } from './game-seat.ts';
import type { RaceDoc } from './race-model.ts';
import { LONGEST_WAIT } from './split-landing.ts';
import { makeSplitRace, type SplitRaceHost } from './split-race.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();
// the parts of a table that the box with the result uses
const grow = (tag: string) => function (this: FakeNode) {
  const e = new FakeNode(tag);
  this.append(e);
  return e;
};
Object.assign(FakeNode.prototype, { insertRow: grow('tr'), insertCell: grow('td'), createTHead: grow('thead'), createTBody: grow('tbody') });

function setup() {
  const seats = [0, 1].map(() => ({ desktop: { yaw: 0, pitch: 0 }, walker: {}, rig: { rotation: { y: 0 } }, dataHold: false, gamepad: { rumble: () => undefined }, driving: { active: true, update: () => undefined, vehicle: { position: { x: 0, z: 0 }, vx: 0, vz: 0, grounded: true, pendingTime: 0 } } }));
  const runs = seats.map(({ driving }) => ({ driving, finished: false, out: false, clock: 0, run: { splits: [] as number[], gates: [{ x: 0, z: 0, yaw: 0, width: 8 }], next: 0, finishedIn: undefined as number | undefined, go: () => undefined } }));
  const races = {
    landed: 0,
    gaveUp: 0,
    giveUp(a: (typeof runs)[number]) {
      if (a.finished) return;
      a.out = true;
      races.gaveUp++;
    },
    allLanded: () => void races.landed++,
    together: undefined as unknown,
    startTogether: () => (order.push('line'), (races.together = [...runs])),
    abort: () => void (races.together = undefined),
    list: () => [{ id: 'a', name: 'Sample', startable: true, start: { x: 0, z: 0 } }],
    estimate: () => undefined,
    promptOf: () => undefined,
    groundNote: () => '',
  };
  const asked: [string, () => void][] = [];
  const split = { on: true, racers: [{ name: 'Ann' }, { name: 'Ben' }], display: { views: [] } };
  const told: string[] = [];
  /** What came first at a start, and who has no road below them. */
  const order: string[] = [];
  let away: number | undefined;
  const race = makeSplitRace({
    container: new FakeNode('div'), game: { seats, races }, split, gather: () => away, stopJump: () => void order.push('stop'), hint: () => '', startHint: () => '',
    say: () => undefined, keyLayout: () => undefined, updatePause: () => undefined, changed: ({ on, racing }: { on: boolean; racing: boolean }) => void told.push(`${on ? 'two' : 'one'}${racing ? ' race' : ''}`), askConfirm: (question: string, yes: () => void) => void asked.push([question, yes]), startRace: async () => undefined,
  } as unknown as SplitRaceHost);
  const frames = (seconds: number, over = false) => {
    for (let i = 0; i < seconds * 20; i++) {
      race.update(over, over);
      race.begin(0.05);
      race.look(0.05);
    }
  };
  const start = () => {
    for (const r of runs) Object.assign(r, { finished: false, out: false, run: { ...r.run, splits: [], finishedIn: undefined } });
    race.start({ name: 'Sample', ramps: [] as RaceDoc['ramps'] } as RaceDoc);
    frames(4);
  };
  /** The first `last + 1` people are at the finish; the runs of a race before are over. */
  const cross = (last = 1) => {
    runs.slice(0, last + 1).forEach((r, i) => {
      r.finished = true;
      r.run.finishedIn = 0.5 + i / 10;
      r.run.splits = [0.5 + i / 10];
    });
  };
  const finish = () => {
    start();
    cross();
  };
  return { race, order, strand: (place?: number) => void (away = place), told, races, asked, split, seats, runs, frames, start, cross, finish };
}

test('the result that something else covers does not come back: the race is over', () => {
  const g = setup();
  g.finish();
  g.frames(3);
  assert.equal(g.race.result.isOpen, true);
  g.race.dismiss();
  g.frames(3);
  assert.deepEqual([g.race.result.isOpen, g.races.together, g.race.rules], [false, undefined, undefined]);
});

test('nor does it open later when it was about to show', () => {
  const [left, covered] = [setup(), setup()];
  for (const g of [left, covered]) {
    g.finish();
    g.frames(0.5);
    assert.deepEqual([g.race.result.isOpen, g.race.rules?.phase, g.races.landed], [false, 'over', 1]);
  }
  covered.race.dismiss();
  for (const g of [left, covered]) g.frames(3);
  assert.deepEqual([left, covered].map((g) => g.race.result.isOpen), [true, false]);
  assert.equal(covered.races.together, undefined);
});

test('a race that is still driven goes on', () => {
  const g = setup();
  g.start();
  g.race.dismiss();
  g.frames(1);
  assert.equal(g.race.rules?.phase, 'racing');
});

test('the list of the races goes with the split screen', () => {
  const g = setup();
  g.race.entry()!();
  assert.equal(g.race.result.isOpen, true);
  g.split.on = false;
  g.race.update(false, false);
  assert.equal(g.race.result.isOpen, false);
});

test('ground that still loads under a vehicle in its jump is no landing, and ends the wait only after the longest time', () => {
  const g = setup();
  g.start();
  for (const s of g.seats) s.driving.vehicle.grounded = false;
  g.cross();
  g.frames(0.5);
  g.seats[1]!.dataHold = true;
  g.frames(2);
  assert.equal(g.races.landed, 0, 'it loads');
  g.seats[1]!.dataHold = false;
  g.frames(1);
  assert.equal(g.races.landed, 0, 'still in the air');
  for (const s of g.seats) s.driving.vehicle.grounded = true;
  g.frames(0.5);
  assert.equal(g.races.landed, 1);
  g.frames(2);
  assert.equal(g.race.result.isOpen, true);

  // it never loads
  const never = setup();
  never.start();
  never.seats[1]!.driving.vehicle.grounded = false;
  never.cross();
  never.frames(0.1);
  never.seats[1]!.dataHold = true;
  never.frames(LONGEST_WAIT - 1);
  assert.equal(never.races.landed, 0);
  never.frames(4);
  assert.equal(never.race.result.isOpen, true);
});

test('a page over the game during a jump at the finish keeps the race, and the result comes when the page is closed', () => {
  const g = setup();
  g.start();
  g.seats[1]!.driving.vehicle.grounded = false;
  g.cross();
  g.frames(0.5);
  g.race.dismiss();
  g.frames(1, true);
  assert.ok(g.race.rules, 'the race is still there');
  g.seats[1]!.driving.vehicle.grounded = true;
  g.frames(5, true);
  assert.deepEqual([g.races.landed, g.race.result.isOpen], [1, false], 'nothing opens over the page');
  // another page after this one
  g.race.dismiss();
  g.frames(1, true);
  assert.equal(g.race.result.isOpen, false);
  g.frames(2);
  assert.equal(g.race.result.isOpen, true);
});

test('"End the race now?" during a jump at the finish ends the wait and shows the result', () => {
  const g = setup();
  g.start();
  g.seats[1]!.driving.vehicle.grounded = false;
  g.cross();
  g.frames(0.5);
  assert.equal(g.race.action('race-abort', g.seats[0] as unknown as Seat), true);
  assert.match(g.asked[0]![0], /^End the race now\?/);
  g.frames(0.5);
  assert.equal(g.race.result.isOpen, false);
  g.asked[0]![1]();
  g.frames(0.1);
  assert.deepEqual([g.races.landed, g.race.result.isOpen], [1, true]);
  // the answer to a question from a race that is gone does nothing
  g.race.dismiss();
  g.start();
  g.asked[0]![1]();
  g.frames(0.1);
  assert.deepEqual([g.race.rules?.phase, g.races.gaveUp], ['racing', 0]);
});

test('the same yes while the other one still drives waits for the own landing', () => {
  const g = setup();
  g.start();
  g.seats[0]!.driving.vehicle.grounded = false;
  g.cross(0);
  g.frames(0.5);
  g.race.action('race-abort', g.seats[0] as unknown as Seat);
  g.asked[0]![1]();
  g.frames(1);
  assert.deepEqual([g.races.gaveUp, g.race.rules?.phase, g.races.landed], [1, 'over', 0]);
  g.seats[0]!.driving.vehicle.grounded = true;
  g.frames(3);
  assert.equal(g.race.result.isOpen, true);
});

test('who gives up while the map loads under the other one is not waited for', () => {
  const g = setup();
  g.start();
  g.cross(0);
  g.frames(0.5);
  g.seats[0]!.dataHold = true;
  g.races.giveUp(g.runs[1]!);
  g.frames(0.1);
  assert.equal(g.races.landed, 1);
  g.frames(2);
  assert.equal(g.race.result.isOpen, true);
});

test('a host is told once when the split screen or a race on it begins and ends, in every way', () => {
  const done = setup();
  done.finish();
  done.frames(3);
  assert.deepEqual(done.told, ['two race', 'two'], 'finished');
  done.race.start({ name: 'Sample', ramps: [] as RaceDoc['ramps'] } as RaceDoc, true);
  done.frames(1);
  assert.deepEqual(done.told, ['two race', 'two', 'two race'], 'again');

  const ended = setup();
  ended.frames(1);
  ended.start();
  ended.races.abort();
  ended.frames(1);
  assert.deepEqual(ended.told, ['two', 'two race', 'two'], 'ended from somewhere else');

  const left = setup();
  left.start();
  left.split.on = false;
  left.races.abort();
  left.race.update(false, true);
  left.frames(1);
  assert.deepEqual(left.told, ['two race', 'one'], 'the split screen ended in the race, under an open menu');

  const gone = setup();
  gone.start();
  for (const r of gone.runs) gone.races.giveUp(r);
  gone.frames(1);
  assert.deepEqual(gone.told, ['two race', 'two'], 'everybody gave up');
});

test('a teleport that still waits when a race starts takes nobody off the line; it goes on when no race starts', () => {
  const g = setup();
  g.strand(1);
  g.start();
  assert.deepEqual(g.order, []);
  g.strand();
  g.start();
  assert.deepEqual(g.order, ['stop', 'line']);
});
