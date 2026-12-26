import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultBindings, type Action } from './bindings.ts';
import { makeGameControls, type GameControlsHost } from './game-controls.ts';
import { useSource, type Seat } from './game-seat.ts';
import { BUTTON, GamepadInput, type PadState } from './gamepad.ts';
import { DesktopInput } from './input.ts';
import { Keyboard } from './keyboard.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();
let pads: (PadState | null)[] = [];
Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
const pad = (id: string, trigger = 0, ...down: number[]) =>
  ({ id, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: i === BUTTON.rt ? trigger : 0 })) }) as PadState;

/** The controls of a game with `people` at the screen, each in a vehicle; everything else is a stand-in. */
function game(people: number) {
  const did: string[] = [];
  const keyboard = new Keyboard();
  const seats = Array.from({ length: people }, (_, i): Seat => {
    const seat = {
      desktop: new DesktopInput(keyboard, (a) => controls.onAction(seat, a)),
      gamepad: new GamepadInput((a) => controls.onAction(seat, a, 'pad')),
      walker: { fly: false },
      driving: { active: true, kind: 'car', view: 'chase', reset: () => did.push(`reset ${i}`) },
    } as unknown as Seat;
    return seat;
  });
  const pause = {
    on: false,
    action(a: Action) {
      if (a === 'pause') this.on = !this.on;
      return this.on || a === 'pause';
    },
  };
  const container = new FakeNode('div');
  const notes: string[] = [];
  const closed = { isOpen: false };
  const refused: string[] = [];
  /** Which parts of the split screen were asked, and what they take. */
  const asked: string[] = [];
  const mine = { box: false, map: '' };
  const host = {
    $: () => new FakeNode('button'),
    container,
    game: { seats },
    signal: new AbortController().signal,
    touch: { update: () => undefined, intent: { move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, fast: false, climb: 0, throttle: 0, steer: 0, handbrake: false, lean: 0 } },
    hud: { setNote: (text: string) => notes.push(text) },
    menu: closed,
    settingsPage: { isOpen: false, toggle: () => did.push('settings') },
    confirmDialog: closed,
    boardDialog: closed,
    prefs: { settings: { bindings: defaultBindings(), options: { notes: 0 } }, options: () => ({ vehicle: 0 }) },
    applied: { nextBuildings: () => did.push('buildings') },
    walkArea: {},
    houseArea: { placing: () => false, placingHouse: () => false },
    mapArea: { toggle: () => did.push('map') },
    objectArea: {},
    bench: { running: false },
    pause,
    split: { on: people > 1, dialog: closed, refuseAction: (a: Action) => refused.push(a) },
    splitMaps: { action: (_: Seat, a: Action) => (asked.push('map'), mine.map === a), busy: () => false, say: (s: Seat) => people > 1 && !!did.push(`note ${seats.indexOf(s)}`) },
    splitFly: { action: (_: Seat, a: Action) => (asked.push('fly'), people > 1 && (a === 'drive' || a === 'fly')) },
    splitVehicles: { action: () => (asked.push('vehicle'), mine.box), busy: () => mine.box },
    splitRace: { result: closed, action: (a: Action, _: Seat, source?: 'pad') => (asked.push('race'), people > 1 && (a === 'vehicle' || (a === 'drive' && source === 'pad')) && !!did.push('race')) },
    keys: () => '',
    trainAction: () => false,
    toggleDriving: async () => void did.push('out'),
  };
  const controls = makeGameControls(host as unknown as GameControlsHost);
  const frame = () => seats.forEach((s) => controls.pollGamepad(s, false));
  return { asked, mine, seats, controls, pause, did, refused, container, notes, frame };
}

test('with two people an action goes to the vehicle of its person or to the game, and all others only say that they do nothing', () => {
  const g = game(2);
  const [one, two] = g.seats as [Seat, Seat];
  g.controls.onAction(two, 'drive-view');
  g.controls.onAction(two, 'drive-reset');
  assert.deepEqual([one.driving!.view, two.driving!.view], ['chase', 'hood']);
  for (const a of ['drive', 'fly', 'design', 'race-driver', 'measure', 'stairs', 'level-1', 'record', 'map', 'buildings', 'settings'] as const) g.controls.onAction(two, a);
  assert.deepEqual(g.did, ['reset 1', 'note 1', 'map', 'buildings', 'settings']);
  assert.deepEqual(g.refused, ['design', 'race-driver', 'measure', 'stairs', 'level-1', 'record']);
  g.controls.onAction(two, 'vehicle');
  assert.equal(g.did.at(-1), 'race', 'a race of both decides first');
  const alone = game(1);
  alone.controls.onAction(alone.seats[0]!, 'drive');
  assert.deepEqual(alone.did, ['out']);
});

test('only one of the box of the vehicle, the map and the flight gets an action', () => {
  const g = game(2);
  const two = g.seats[1]!;
  const asked = (a: Action) => (g.asked.splice(0), g.controls.onAction(two, a), [...g.asked]);
  assert.deepEqual(asked('vehicle-look'), ['map', 'race', 'fly', 'vehicle'], 'the map, a teleport, the question and who flies may take it');
  // Y starts a race, but not in the air
  g.controls.onAction(two, 'drive', 'pad');
  assert.equal(g.did.at(-1), 'race');
  g.did.splice(0);
  Object.assign(two.driving!, { active: false });
  Object.assign(two.walker!, { fly: true });
  g.controls.onAction(two, 'drive', 'pad');
  assert.deepEqual(g.did, []);
  Object.assign(two.driving!, { active: true });
  g.mine.map = 'vehicle-look';
  assert.deepEqual(asked('vehicle-look'), ['map']);
  g.mine.box = true;
  for (const a of ['drive-map', 'drive', 'vehicle-look'] as const) assert.deepEqual(asked(a), ['vehicle'], `${a} with an open box`);
});

test('each gamepad drives its own vehicle, and the game pauses while one is gone', () => {
  const g = game(2);
  const [one, two] = g.seats as [Seat, Seat];
  useSource(one, { kind: 'pad', index: 0, id: 'a' });
  useSource(two, { kind: 'pad', index: 1, id: 'b' });
  pads = [pad('a'), pad('b')];
  g.frame();
  assert.deepEqual([one.desktop.takesKey('KeyW'), two.desktop.takesKey('KeyW')], [false, false]);
  pads = [pad('a', 1), pad('b')];
  g.frame();
  assert.deepEqual(g.seats.map((s) => s.padIntent.throttle), [1, 0]);
  pads = [pad('a', 1), null];
  g.frame();
  assert.equal(g.pause.on, true);
  assert.equal(g.container.className, 'gamepad', 'the other one is still there');
  // going on without it is not possible; the button of the other person does not take the place
  g.pause.on = false;
  pads = [pad('a', 0, BUTTON.south), null];
  g.frame();
  assert.deepEqual([g.pause.on, two.gamepad.waiting], [true, true]);
  pads = [pad('a'), pad('b', 0, BUTTON.south)];
  g.frame();
  g.pause.on = false;
  g.frame();
  assert.deepEqual([g.pause.on, two.gamepad.waiting, two.gamepad.slot], [false, false, 1]);
});

test('one player with the gamepad gone plays on', () => {
  const g = game(1);
  pads = [pad('a', 0, BUTTON.south)];
  g.frame();
  assert.equal(g.container.className, 'gamepad');
  pads = [null];
  g.frame();
  assert.deepEqual([g.pause.on, g.container.className, g.notes.length], [false, '', 2]);
});
