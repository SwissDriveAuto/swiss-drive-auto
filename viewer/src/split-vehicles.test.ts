/** The box in which a player on the split screen chooses their vehicle, without a game: what is around it is a stand-in. */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Seat } from './game-seat.ts';
import { HALF_BINDINGS } from './input-source.ts';
import type { ChoiceRowId } from './split-choice.ts';
import { partsOf } from './split-layout.ts';
import { makeSplitVehicles, type SplitVehiclesHost } from './split-vehicles.ts';
import { fakePage, FakeNode } from './test-dom.ts';

const dom = fakePage();
Object.assign(globalThis.window, { innerWidth: 1280, innerHeight: 720 });
const parts = partsOf(2, 1280, 720);
let now = 0;
beforeEach(() => (now = 0));

function setup() {
  const keys = { steer: 0, throttle: 0, handbrake: false };
  const grounded = [true, true];
  const seats = [0, 1].map((i) => ({
    desktop: { hasKeys: true, keyBindings: HALF_BINDINGS[i ? 'right' : 'left'], value: (id: 'steer' | 'throttle') => (i ? keys[id] : 0), held: () => !!i && keys.handbrake, yaw: 1, pitch: 1 },
    gamepad: { raw: undefined },
    driving: { active: true, view: 'hood', halt: () => grounded[i] },
  })) as unknown as Seat[];
  const steps: string[] = [];
  const rows = (['vehicle', 'model', 'colour'] as const).map((id) => ({ id, label: id, value: `the ${id}` }));
  const game = { seats, races: { racing: false } };
  const container = new FakeNode('div');
  const vehicles = makeSplitVehicles({ container, game, choices: { who: (place: number) => (place ? { id: 'n1', name: 'Ben' } : undefined), rows: () => rows, step: (place: number, row: ChoiceRowId, by: number) => void steps.push(`${place} ${row} ${by}`) }, keyLayout: () => undefined, signal: new AbortController().signal } as unknown as SplitVehiclesHost);
  const frame = (taken = false) => vehicles.update((now += 20), taken, parts);
  const boxes = () => container.all().filter((n) => n.classList.contains('split-vehicle'));
  return { vehicles, seats: seats as [Seat, Seat], keys, grounded, steps, game, frame, boxes };
}

test('one player chooses in a box of their own while the other one drives on', () => {
  const g = setup();
  const [one, two] = g.seats;
  assert.equal(g.vehicles.action(two, 'vehicle-look'), true);
  g.frame();
  assert.equal(g.boxes().length, 1);
  assert.deepEqual([g.vehicles.busy(one), g.vehicles.busy(two)], [false, true]);
  assert.deepEqual([g.vehicles.holds(one), g.vehicles.holds(two)], [false, true]);
  assert.equal(two.driving!.view, 'chase', 'the vehicle is seen from outside');
  g.keys.throttle = -1;
  g.frame();
  g.keys.throttle = 0;
  g.keys.steer = 1;
  g.frame();
  assert.deepEqual(g.steps, ['1 model 1']);
  // their other keys do nothing, those of the first one do what they do
  assert.deepEqual([g.vehicles.action(two, 'drive-reset'), g.vehicles.action(two, 'pause'), g.vehicles.action(one, 'drive-reset')], [true, false, false]);
  g.keys.steer = 0;
  g.keys.handbrake = true;
  g.frame();
  assert.equal(g.boxes().length, 0);
  assert.deepEqual([g.vehicles.busy(two), g.vehicles.holds(two), two.driving!.view], [false, false, 'hood']);
});

test('a vehicle in the air lands before it stands', () => {
  const g = setup();
  g.grounded[1] = false;
  g.vehicles.action(g.seats[1], 'vehicle-look');
  assert.equal(g.vehicles.holds(g.seats[1]), false);
  g.grounded[1] = true;
  assert.equal(g.vehicles.holds(g.seats[1]), true);
});

test('both can choose at once; Escape closes one box after the other', () => {
  const g = setup();
  for (const s of g.seats) g.vehicles.action(s, 'vehicle-look');
  g.frame();
  assert.equal(g.boxes().length, 2);
  g.frame(true);
  dom.press('Escape');
  assert.equal(g.boxes().length, 2, 'a menu is over it');
  g.frame();
  dom.press('Escape');
  assert.equal(g.boxes().length, 1);
  dom.press('Escape');
  assert.equal(g.boxes().length, 0);
});

test('while something covers the game the keys choose nothing', () => {
  const g = setup();
  g.vehicles.action(g.seats[1], 'vehicle-look');
  g.frame();
  g.keys.steer = 1;
  g.frame(true);
  g.frame();
  assert.deepEqual(g.steps, []);
});

test('the box goes with its player, and a race has none', () => {
  const g = setup();
  g.vehicles.action(g.seats[1], 'vehicle-look');
  g.game.races.racing = true;
  g.frame();
  assert.equal(g.boxes().length, 0);
  g.vehicles.action(g.seats[1], 'vehicle-look');
  assert.equal(g.vehicles.busy(g.seats[1]), false);
  g.game.races.racing = false;
  g.vehicles.action(g.seats[1], 'vehicle-look');
  const [one] = g.seats;
  g.game.seats.pop();
  g.frame();
  assert.equal(g.boxes().length, 0);
  assert.equal(g.vehicles.action(one, 'vehicle-look'), false, 'one player alone has no box');
});

test('the split screen ends while the first person chooses: their vehicle drives again', () => {
  const g = setup();
  const [one] = g.seats;
  g.vehicles.action(one, 'vehicle-look');
  g.frame();
  assert.deepEqual([g.vehicles.busy(one), g.vehicles.holds(one)], [true, true]);
  g.game.seats.pop();
  g.frame();
  assert.deepEqual([g.boxes().length, g.vehicles.busy(one), g.vehicles.holds(one), one.driving!.view], [0, false, false, 'hood']);
});
