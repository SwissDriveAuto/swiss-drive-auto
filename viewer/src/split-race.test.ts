/** What stays of a race for two when something else covers the game, or the split screen ends (split-race.ts). The race and the vehicles are stand-ins. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    allLanded: () => void races.landed++,
    together: undefined as unknown,
    startTogether: () => (races.together = runs),
    abort: () => void (races.together = undefined),
    list: () => [{ id: 'a', name: 'Sample', startable: true, start: { x: 0, z: 0 } }],
    estimate: () => undefined,
    promptOf: () => undefined,
    groundNote: () => '',
  };
  const split = { on: true, racers: [{ name: 'Ann' }, { name: 'Ben' }], display: { views: [] } };
  const race = makeSplitRace({
    container: new FakeNode('div'), game: { seats, races }, split, gather: () => undefined, hint: () => '', startHint: () => '',
    say: () => undefined, keyLayout: () => undefined, updatePause: () => undefined, askConfirm: () => undefined, startRace: async () => undefined,
  } as unknown as SplitRaceHost);
  const frames = (seconds: number, over = false) => {
    for (let i = 0; i < seconds * 20; i++) {
      race.update(over, over);
      race.begin(0.05);
      race.look(0.05);
    }
  };
  const start = () => {
    race.start({ name: 'Sample', ramps: [] as RaceDoc['ramps'] } as RaceDoc);
    frames(4);
  };
  /** Both are at the finish. */
  const cross = () => {
    runs.forEach((r, i) => {
      r.finished = true;
      r.run.finishedIn = 10 + i;
      r.run.splits = [10 + i];
    });
  };
  const finish = () => {
    start();
    cross();
  };
  return { race, races, split, seats, runs, frames, start, cross, finish };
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
