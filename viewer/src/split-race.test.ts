/** What stays of a race for two when something else covers the game, or the split screen ends (split-race.ts). The race and the vehicles are stand-ins. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RaceDoc } from './race-model.ts';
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
  const frames = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) {
      race.update(false);
      race.begin(0.05);
      race.look(0.05);
    }
  };
  const start = () => {
    race.start({ name: 'Sample', ramps: [] as RaceDoc['ramps'] } as RaceDoc);
    frames(4);
  };
  /** Both are at the finish. */
  const finish = () => {
    start();
    runs.forEach((r, i) => {
      r.finished = true;
      r.run.finishedIn = 10 + i;
      r.run.splits = [10 + i];
    });
  };
  return { race, races, split, seats, runs, frames, start, finish };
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
  g.race.update(false);
  assert.equal(g.race.result.isOpen, false);
});
