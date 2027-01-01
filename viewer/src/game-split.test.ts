/** The start of the split screen and all its ways out, without a page and a map: what is around it is a stand-in. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { defaultBindings } from './bindings.ts';
import type { Seat } from './game-seat.ts';
import { makeGameSplit, SPLIT_CLASS, type GameSplitHost } from './game-split.ts';
import { GamepadInput } from './gamepad.ts';
import { DesktopInput } from './input.ts';
import { Keyboard } from './keyboard.ts';
import { t } from './locale.ts';
import type { SplitPerson } from './split-join.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();
Object.assign(globalThis.window, { innerWidth: 1280, innerHeight: 720 });

const PEOPLE: readonly [SplitPerson, SplitPerson] = [
  { source: { kind: 'keys', half: 'left' }, vehicle: 'car' },
  { source: { kind: 'keys', half: 'right' }, vehicle: 'bike' },
];

/** One player, in the car or, with `foot`, flying. */
function setup({ foot = false }: { foot?: boolean } = {}) {
  const keyboard = new Keyboard();
  const log: string[] = [];
  let note = '';
  const model = () => ({ root: new Group() });
  const vehicle = (name: string) =>
    ({
      active: true,
      vehicle: { position: new Vector3(5, 0, 5), yaw: 0, level: undefined, roof: { carried: false } },
      world: { roads: { nearest: () => undefined }, obstacles: { pushOut: () => false } },
      groundAt: () => 0,
      model: model(),
      bikeModel: model(),
      kartModel: model(),
      switchTo: () => undefined,
      enter: () => undefined,
      dispose: () => log.push(`${name} disposed`),
    }) as unknown as NonNullable<Seat['driving']>;
  const first = {
    rig: new Group(),
    camera: new PerspectiveCamera(),
    desktop: new DesktopInput(keyboard, () => undefined),
    gamepad: new GamepadInput(() => undefined),
    walker: { position: new Vector3(1, 2, 3), fly: foot, options: {} },
    driving: foot ? undefined : vehicle('first'),
  } as unknown as Seat;
  const seats: [Seat, ...Seat[]] = [first];
  const second = vehicle('second');
  const world = { ground: true, plays: true };
  const game = { disposed: false, scenery: { hasRoads: true }, races: { racing: false, detach: () => undefined }, designer: undefined, worldPkg: { drivableAt: () => ({ ok: world.ground }) } };
  const area = {
    async getIn(seat: Seat, _back?: unknown, _wanted?: () => boolean): Promise<string> {
      seat.driving = vehicle('first');
      seat.walker!.position.set(5, 0, 5);
      return '';
    },
    makeDriving: async (): Promise<unknown> => second,
    leaveCar(seat: Seat) {
      (seat.driving as { active: boolean }).active = false;
      log.push('left');
    },
  };
  const container = new FakeNode('div');
  const covers: string[] = [];
  const split = makeGameSplit({
    container,
    game,
    seats,
    scene: new Group(),
    world: {},
    graphics: { release: () => undefined },
    keyboard,
    hud: {
      // (the notes are off: only what is always said shows)
      setNote: (text: string, always = false) => void ((always || !text) && (note = text)),
      replaceNote: () => undefined,
      letNotesGo: () => undefined,
    },
    prefs: { settings: { bindings: defaultBindings() }, options: () => ({ vehicle: 0 }) },
    applied: { keyLayout: undefined, choices: { setKind: (place: number, v: string) => log.push(`place ${place} ${v}`), play: () => undefined, who: (place: number) => (place ? { id: 'n1', name: 'Ann' } : undefined) }, useVehicleOptions: () => log.push('vehicle of the settings'), useControls: () => undefined, usePhysics: () => undefined, useVehicleLooks: () => undefined },
    vehicleArea: () => area,
    jumps: {
      async cover(text: string, work: () => Promise<string | undefined>) {
        covers.push(text);
        const failed = await work();
        covers.push('gone');
        return failed;
      },
      put: (x: number, y: number, z: number) => first.walker!.position.set(x, y, z),
    },
    coarsePointer: false,
    onAction: () => undefined,
    raceKeys: () => 'Y',
    canPlay: () => world.plays,
    placingHouse: () => false,
    endPause: () => undefined,
    updatePause: () => undefined,
    signal: new AbortController().signal,
  } as unknown as GameSplitHost);
  return { split, seats, first, game, world, area, log, covers, container, note: () => note };
}

test('behind the screen both get their vehicle, then the picture is split', async () => {
  const g = setup();
  const starts = g.split.start(PEOPLE);
  assert.deepEqual(g.covers, [t('game.split.loading')], 'the screen comes at once');
  await g.split.start(PEOPLE);
  assert.equal(g.covers.length, 1, 'a second press changes nothing');
  await starts;
  assert.equal(g.seats.length, 2);
  assert.deepEqual(g.log, ['place 0 car', 'place 1 bike'], 'the kind of each is remembered');
  assert.deepEqual(g.split.racers, [{ name: t('game.split.player', { number: 1 }), driver: undefined }, { name: 'Ann', driver: 'n1' }]);
  assert.ok(g.container.classList.contains(SPLIT_CLASS));
  assert.equal(g.note(), '');
  g.split.end();
  g.split.dispose();
});

const fails: [string, string, (g: ReturnType<typeof setup>) => void][] = [
  ['the roads cannot be read', t('game.drive.roadsFailed', { message: 'HTTP 500' }), (g) => (g.area.makeDriving = () => Promise.reject(new Error('HTTP 500')))],
  ['the map has no roads', 'no roads', (g) => (g.area.makeDriving = async () => 'no roads')],
  ['there is no road for the second one', t('game.split.noRoom'), (g) => {
    const make = g.area.makeDriving;
    g.area.makeDriving = async () => Object.assign((await make()) as object, { enter: () => 'no road' });
  }],
  ['a race begins meanwhile', t('game.race.on'), (g) => {
    const make = g.area.makeDriving;
    g.area.makeDriving = () => ((g.game.races.racing = true), make());
  }],
  ['the map opens meanwhile', t('game.split.stopped'), (g) => {
    const make = g.area.makeDriving;
    g.area.makeDriving = () => ((g.world.plays = false), make());
  }],
];
for (const foot of [false, true])
  for (const [what, sentence, change] of fails)
    test(`${what}${foot ? ' (from the air)' : ''}: a sentence says so, and one player goes on as before`, async () => {
      const g = setup({ foot });
      change(g);
      await g.split.start(PEOPLE);
      assert.equal(g.note(), sentence);
      assert.equal(g.covers.at(-1), 'gone');
      assert.equal(g.seats.length, 1);
      assert.equal(g.container.classList.contains(SPLIT_CLASS), false);
      assert.equal(!!g.first.driving?.active, !foot);
      assert.deepEqual(g.first.walker!.position.toArray(), [1, 2, 3]);
      assert.equal(g.first.walker!.fly, foot);
      g.game.races.racing = false;
      g.world.plays = true;
      g.split.dispose();
    });

test('the first one cannot drive here: the sentence of the vehicle stays', async () => {
  const g = setup({ foot: true });
  g.area.getIn = async () => 'no roads here';
  await g.split.start(PEOPLE);
  assert.equal(g.note(), 'no roads here');
  g.split.dispose();
});

test('the ground does not come: it says so after a while', async (context) => {
  const g = setup();
  g.world.ground = false;
  let now = 0;
  context.mock.method(performance, 'now', () => (now += 1000));
  await g.split.start(PEOPLE);
  assert.equal(g.note(), t('game.split.noMap'));
  assert.equal(g.seats.length, 1);
  g.split.dispose();
});

test('while a race is on or a headset is used, no screen comes', async () => {
  const g = setup();
  g.game.races.racing = true;
  await g.split.start(PEOPLE);
  assert.equal(g.note(), t('game.race.on'));
  g.game.races.racing = false;
  g.world.plays = false;
  await g.split.start(PEOPLE);
  assert.equal(g.note(), t('game.split.stopped'));
  assert.deepEqual(g.covers, []);
  g.split.dispose();
});

for (const foot of [false, true])
  test(`what never comes${foot ? ' (from the air)' : ''}: the screen goes after a while, and what comes later is thrown away`, async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const g = setup({ foot });
    let arrive: (() => void) | undefined;
    const make = g.area.makeDriving;
    g.area.makeDriving = () => new Promise((resolve) => (arrive = () => void make().then(resolve)));
    const starts = g.split.start(PEOPLE);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    assert.ok(arrive, 'it waits for the second vehicle');
    context.mock.timers.tick(44_000);
    assert.equal(g.covers.length, 1, 'still covered');
    context.mock.timers.tick(2000);
    await starts;
    assert.equal(g.covers.at(-1), 'gone');
    assert.equal(g.note(), t('game.split.noMap'));
    assert.deepEqual([g.first.walker!.position.toArray(), !!g.first.driving?.active], [[1, 2, 3], !foot]);
    arrive();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    assert.equal(g.seats.length, 1);
    assert.equal(g.container.classList.contains(SPLIT_CLASS), false);
    assert.ok(g.log.includes('second disposed'));
    g.split.dispose();
  });

test('the first vehicle never comes: afterwards it is not wanted any more', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const g = setup({ foot: true });
  let wanted = () => true;
  g.area.getIn = (_seat: Seat, _back?: unknown, still = wanted) => ((wanted = still), new Promise(() => undefined));
  const starts = g.split.start(PEOPLE);
  await Promise.resolve();
  assert.equal(wanted(), true);
  context.mock.timers.tick(45_000);
  await starts;
  assert.equal(wanted(), false);
  assert.equal(g.note(), t('game.split.noMap'));
  g.split.dispose();
});

test('who flies is put behind and above the other one; who drives, onto the road below who flies', async () => {
  const g = setup();
  await g.split.start(PEOPLE);
  const [one, two] = g.seats as [Seat, Seat];
  Object.assign(two.driving!, { active: false });
  two.walker!.fly = true;
  one.driving!.vehicle.position.set(50, 3, 50);
  assert.equal(g.split.beside(two, one), true);
  assert.deepEqual(two.walker!.position.toArray(), [50, 6, 57]);
  assert.equal(two.driving!.active, false);
  const asked: unknown[] = [];
  Object.assign(one.driving!, { enter: (w: { position: Vector3 }, _yaw: number, at?: unknown) => void asked.push(w.position.toArray(), at) });
  two.walker!.position.set(900, 80, 0);
  assert.equal(g.split.beside(one, two), true);
  assert.deepEqual(asked, [[900, 80, 0], undefined]);
  g.split.dispose();
});
