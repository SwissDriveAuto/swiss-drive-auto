import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { Vector3 } from 'three';
import { defaultBindings, type Action } from './bindings.ts';
import type { Seat } from './game-seat.ts';
import type { PadState } from './gamepad.ts';
import { HALF_BINDINGS } from './input-source.ts';
import { partsOf } from './split-layout.ts';
import { makeSplitMaps, type SplitMapsHost } from './split-maps.ts';
import { fakePage, FakeNode } from './test-dom.ts';

const dom = fakePage();
const paint = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => ({ width: 0 })), set: (o, k: string, v) => ((o[k] = v), true) });
Object.assign(FakeNode.prototype, { getContext: () => paint });
Object.assign(globalThis.window, { devicePixelRatio: 1 });

const pad = (down: number[] = [], axes = [0, 0, 0, 0]) => ({ connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) }) as unknown as PadState;

/** Somebody at (x, 0) who drives; with a gamepad, or with the left half of the keyboard. */
function person(x: number, keys = false) {
  const p = {
    down: new Set<string>(),
    pad: pad(),
    flying: false,
    /** How often they changed between the vehicle and the air. */
    changes: 0,
    /** The box of their vehicle is open. */
    choosing: false,
    halts: 0,
    vehicle: { position: new Vector3(x, 0, 0), yaw: 0 },
    seat: undefined as unknown as Seat,
  };
  const placeClear = (x: number, z: number) => void p.vehicle.position.set(x, 0, z);
  const placeBack = (x: number, y: number, z: number) => void p.vehicle.position.set(x, y, z);
  p.seat = {
    desktop: { hasKeys: keys, half: keys ? 'left' : undefined, keyBindings: HALF_BINDINGS.left, value: (id: string) => (p.down.has(id) ? 1 : 0), held: (id: string) => p.down.has(id), yaw: 0 },
    gamepad: { get raw() { return keys ? undefined : p.pad; } },
    walker: { position: new Vector3() },
    driving: { active: true, vehicle: p.vehicle, placeClear, placeBack, halt: () => !p.flying && !!++p.halts },
  } as unknown as Seat;
  return p;
}

function fakeNav() {
  const nav = {
    destination: undefined as { x: number; z: number; label: string } | undefined,
    country: undefined, placeIndex: undefined, currentRoute: undefined,
    shown: true,
    disposed: false,
    load: () => Promise.resolve(),
    setDestination: (x: number, z: number, label: string) => void (nav.destination = { x, z, label }),
    clearDestination: () => void (nav.destination = undefined),
    status: () => '',
    aim: (own: boolean) => void (nav.shown = own),
    place: () => undefined,
    update: () => undefined,
    teleported: () => undefined,
    dispose: () => void (nav.disposed = true),
  };
  return nav;
}

let stop = new AbortController();
afterEach(() => {
  stop.abort();
  mock.restoreAll();
  stop = new AbortController();
});

function setup(second = person(500)) {
  const people = [person(0), second];
  const navs = [fakeNav(), fakeNav()] as const;
  const [first, other] = navs;
  const game = {
    seats: people.map((p) => p.seat),
    nav: first,
    races: { racing: false },
    disposed: false,
    worldPkg: { watchView: () => undefined, viewPicture: () => ({ ready: world.ready, done: 0, total: 1 }), source: {}, manifest: { map: { levels: [{ level: 0, size: 1000, minMetresPerPixel: 0, tiles: [] }] } } },
    scenery: { extent: { minX: -9000, maxX: 9000, minZ: -9000, maxZ: 9000 } },
  };
  const world = { ready: true, moving: false, told: [] as string[] };
  const container = new FakeNode('div');
  const maps = makeSplitMaps({ container, game, prefs: { settings: { bindings: defaultBindings() } }, hud: { notesOff: false }, credits: { sources: {} }, keyLayout: () => undefined, makeNavigation: () => other, house: () => undefined,
    asks: () => ({ ready: () => world.ready, ground: () => 0, bound: () => 0, queries: { road: () => undefined, blocked: () => false, top: () => 0 } }),
    covers: () => true, openShare: () => 1, joining: () => false, reportSoon: () => undefined, moving: () => world.moving,
    choosing: (who: Seat) => people.find((p) => p.seat === who)!.choosing,
    change: (who: Seat) => void people.find((p) => p.seat === who)!.changes++,
    beside: (who: Seat, other: Seat) => (who.driving!.vehicle.position.copy(other.driving!.vehicle.position).x += 3),
    teleported: (_: Seat, label: string) => world.told.push(label),
    signal: stop.signal } as unknown as SplitMapsHost);
  let now = 1000;
  mock.method(performance, 'now', () => now);
  const parts = partsOf(2, 1280, 720);
  const frame = (covered = false) => {
    maps.update((now += 100), covered);
    maps.draw(now, parts);
  };
  frame();
  const run = async (n: number, covered = false) => {
    for (let i = 0; i < n; i++) {
      frame(covered);
      await Promise.resolve().then(() => undefined);
    }
  };
  /** What a person presses and lets go. */
  const tap = (i: number, button: number) => {
    people[i]!.pad = pad([button]);
    frame();
    people[i]!.pad = pad();
    frame();
  };
  /** The person opens the map, has a destination, and teleports. */
  const jump = (i: number) => {
    maps.action(people[i]!.seat, 'drive-map');
    navs[i]!.setDestination(i ? -3000 : 3000, 0, i ? 'Elsewhere' : 'There');
    tap(i, 5);
  };
  const x = () => people.map((p) => Math.round(p.vehicle.position.x));
  return { world, run, tap, jump, x, maps, people, game, navs, frame, act: (i: number, a: Action) => maps.action(people[i]!.seat, a), open: () => maps.state.map((s) => s.open) };
}

test('M of the whole keyboard (`map`) opens and closes the map of its person', () => {
  const g = setup();
  assert.equal(g.act(1, 'map'), true);
  assert.deepEqual(g.open(), [false, true]);
  g.act(1, 'map');
  assert.deepEqual(g.open(), [false, false]);
});

test('each one opens their own map, and only their own gamepad moves it', () => {
  const g = setup();
  g.act(1, 'drive-map');
  assert.deepEqual(g.open(), [false, true]);
  g.act(0, 'drive-map');
  assert.deepEqual(g.open(), [true, true], 'both at the same time');
  const before = g.maps.state.map((s) => s.view.cx);
  g.people[1]!.pad = pad([], [1, 0, 0, 0]);
  g.frame();
  const after = g.maps.state.map((s) => s.view.cx);
  assert.equal(after[0], before[0]);
  assert.ok(after[1]! > before[1]!);
  g.people[1]!.pad = pad([0]);
  g.frame();
  assert.deepEqual(g.navs.map((n) => !!n.destination), [false, true], 'a destination of their own');
  g.people[1]!.pad = pad();
  g.frame();
  g.people[1]!.pad = pad([12]);
  g.frame();
  assert.deepEqual(g.open(), [true, false], 'the button that opened it closes it');
});

test('the vehicle of who looks at the map stands at once; in the air it lands first', () => {
  const g = setup();
  const [one, two] = g.people;
  assert.equal(g.maps.holds(one!.seat), false);
  g.act(0, 'drive-map');
  assert.equal(g.maps.holds(one!.seat), true);
  assert.equal(g.maps.holds(one!.seat), true);
  assert.equal(one!.halts, 1, 'put to rest once');
  assert.equal(g.maps.holds(two!.seat), false, 'the other one drives on');
  two!.flying = true;
  g.act(1, 'drive-map');
  assert.equal(g.maps.holds(two!.seat), false);
  two!.flying = false;
  assert.equal(g.maps.holds(two!.seat), true);
  g.act(0, 'drive-map');
  assert.equal(g.maps.holds(one!.seat), false, 'it drives again');
});

test('half of the keyboard: the driving keys move the map, and the others do what they do on it', () => {
  const g = setup(person(500, true));
  const two = g.people[1]!;
  assert.equal(g.act(1, 'drive-reset'), false, 'no map: the vehicle');
  g.act(1, 'drive-map');
  g.frame();
  const { cz } = g.maps.state[1]!.view;
  two.down.add('throttle');
  g.frame();
  assert.ok(g.maps.state[1]!.view.cz < cz, 'up is north');
  two.down.clear();
  two.down.add('handbrake');
  g.frame();
  assert.ok(g.navs[1]!.destination);
  assert.equal(g.act(1, 'drive-reset'), true);
  assert.equal(g.navs[1]!.destination, undefined);
  assert.equal(g.act(1, 'pause'), false, 'a pause is one of the game');
  dom.press('Escape');
  assert.deepEqual(g.open(), [false, false]);
});

test('nothing moves a map under a menu, a race closes the maps, and alone there are none', () => {
  const g = setup();
  g.act(0, 'drive-map');
  g.frame();
  const { cx } = g.maps.state[0]!.view;
  g.people[0]!.pad = pad([1], [1, 0, 0, 0]);
  g.frame(true);
  assert.equal(g.maps.state[0]!.view.cx, cx);
  assert.deepEqual(g.open(), [true, false]);
  g.game.races.racing = true;
  g.frame();
  assert.deepEqual(g.open(), [false, false]);
  g.act(0, 'drive-map');
  assert.deepEqual(g.open(), [false, false]);
  g.maps.aim(1);
  assert.deepEqual(g.navs.map((n) => n.shown), [false, true], 'each picture has its own ribbon');
  g.game.seats.pop();
  g.frame();
  assert.equal(g.navs[1]!.disposed, true);
  assert.equal(g.navs[0]!.shown, true);
  assert.equal(g.act(0, 'drive-map'), false, 'the large map again');
});

test('a teleport takes only its person; the other one is asked, and yes puts them beside', async () => {
  const g = setup();
  g.world.ready = false;
  g.jump(0);
  assert.deepEqual([g.x(), g.open()], [[3000, 500], [false, false]]);
  assert.deepEqual(g.maps.state.map((s) => s.covered), [true, false], 'the screen is over one half');
  assert.deepEqual([g.maps.holds(g.people[0]!.seat), g.maps.holds(g.people[1]!.seat)], [true, false]);
  assert.equal(g.act(0, 'drive-map'), true);
  assert.deepEqual(g.open(), [false, false], 'no map behind the screen');
  await g.run(5);
  assert.equal(g.maps.state[1]!.asked, false, 'not there yet');
  g.world.ready = true;
  await g.run(12);
  assert.deepEqual(g.maps.state.map((s) => [s.covered, s.asked]), [[false, false], [false, true]]);
  assert.deepEqual(g.world.told, ['There']);
  g.tap(1, 15);
  await g.run(3);
  assert.deepEqual(g.x(), [3000, 3003]);
  await g.run(12);
  assert.deepEqual(g.maps.state.map((s) => s.asked), [false, false], 'who came along asks nobody');
});

test('no, no answer, and the seconds that run only while the question is seen', async () => {
  const g = setup();
  g.jump(0);
  await g.run(2);
  const count = () => g.maps.state[1]!.count;
  assert.equal(g.maps.state[1]!.asked, true);
  g.tap(1, 14);
  assert.equal(g.maps.state[1]!.asked, false, 'no');
  await g.run(12);
  g.jump(0);
  await g.run(12);
  const before = count();
  await g.run(20, true);
  assert.equal(count(), before, 'it stands still in a pause');
  g.act(1, 'drive-map');
  await g.run(20);
  assert.equal(count(), before, 'and under their map');
  g.act(1, 'drive-map');
  await g.run(20);
  assert.ok(count() < before && g.maps.state[1]!.asked);
  g.people[1]!.pad = pad([15]);
  g.frame(true);
  g.frame();
  assert.equal(g.maps.state[1]!.asked, true, 'a button from before does not answer');
  await g.run(60);
  assert.equal(g.maps.state[1]!.asked, false);
  assert.deepEqual(g.x(), [3000, 500], 'no answer is a no');
});

test('the keys of a half answer; a teleport of the asked one, or of the game, takes the question away', async () => {
  const g = setup(person(500, true));
  g.jump(0);
  await g.run(2);
  assert.equal(g.maps.state[1]!.asked, true);
  dom.press('KeyT');
  await g.run(12);
  assert.deepEqual(g.x(), [3000, 3003]);
  const h = setup();
  h.jump(0);
  await h.run(2);
  h.jump(1);
  await h.run(2);
  assert.deepEqual(h.maps.state.map((s) => s.asked), [true, false], 'now the first one is asked');
  h.world.moving = true;
  await h.run(1);
  assert.deepEqual(h.maps.state.map((s) => s.asked), [false, false]);
});

test('when the split screen ends, who is still held over a point goes back', async () => {
  const g = setup();
  g.world.ready = false;
  g.jump(0);
  await g.run(3);
  assert.equal(g.x()[0], 3000);
  g.game.seats.pop();
  await g.run(2);
  assert.equal(g.people[0]!.vehicle.position.x, 0);
  assert.equal(g.world.told.length, 0);
});

test('the right stick changes between the vehicle and the air, but not under a menu, a map or a teleport', async () => {
  const g = setup();
  const changes = () => g.people.map((p) => p.changes);
  g.tap(1, 11);
  assert.deepEqual(changes(), [0, 1]);
  g.people[0]!.pad = pad([11]);
  g.frame(true);
  g.frame();
  assert.deepEqual(changes(), [0, 1], 'pressed under a menu');
  g.act(1, 'drive-map');
  g.tap(1, 11);
  assert.deepEqual(changes(), [0, 1]);
  g.world.ready = false;
  g.jump(0);
  g.tap(0, 11);
  assert.deepEqual(changes(), [0, 1]);
});

test('who flies opens and closes the map with the same button, and hovers meanwhile', () => {
  const g = setup();
  const [one, two] = g.people;
  Object.assign(two!.seat.walker!, { fly: true });
  Object.assign(two!.seat.driving!, { active: false });
  g.tap(1, 12);
  assert.deepEqual(g.open(), [false, true]);
  assert.deepEqual([g.maps.holds(two!.seat), two!.halts], [true, 0], 'the vehicle below is not touched');
  g.tap(1, 12);
  assert.deepEqual(g.open(), [false, false], 'and it does not open again at once');
  g.tap(0, 12);
  assert.deepEqual(g.open(), [false, false], 'in the vehicle this is an action');
  assert.equal(one!.changes, 0);
});

test('the box of the vehicle: the question waits behind it, and it does not open over a question, a map or a teleport', async () => {
  const g = setup();
  const two = g.people[1]!;
  assert.equal(g.act(1, 'vehicle-look'), false, 'free: it opens');
  two.choosing = true;
  g.jump(0);
  await g.run(20);
  const { asked } = g.maps.state[1]!;
  await g.run(60);
  assert.deepEqual([g.maps.state[1]!.count, asked], [5, true]);
  g.tap(1, 15);
  g.tap(1, 11);
  assert.deepEqual([g.x(), two.changes], [[3000, 500], 0], 'the buttons are those of the box');
  two.choosing = false;
  await g.run(2);
  assert.equal(g.maps.state[1]!.asked, true);
  assert.equal(g.act(1, 'vehicle-look'), true, 'nothing while it is asked');
  g.tap(1, 14);
  g.act(1, 'drive-map');
  assert.equal(g.act(1, 'vehicle-look'), true, 'nothing on the map');
  g.act(1, 'drive-map');
  assert.equal(g.act(1, 'vehicle-look'), false);
});

test('before a race the maps close, and who is on the way of a teleport is back first', () => {
  const g = setup();
  g.act(0, 'drive-map');
  g.world.ready = false;
  g.jump(1);
  g.maps.settle();
  assert.deepEqual(g.open(), [false, false]);
  assert.deepEqual([g.x()[1], g.maps.busy(g.people[1]!.seat)], [500, false]);
});

test('a pasted point takes its person without their map, and nobody in a race', async () => {
  const g = setup();
  g.maps.teleport(g.people[0]!.seat, 3000, 0, 'There');
  await g.run(3);
  assert.deepEqual(g.x(), [3000, 500]);
  assert.deepEqual(g.world.told, ['There']);
  assert.deepEqual(g.people.map((p) => g.maps.asked(p.seat)), [false, true]);
  assert.equal(g.maps.busy(g.people[1]!.seat), false, 'who is asked drives on');
  g.game.races.racing = true;
  g.maps.teleport(g.people[1]!.seat, -3000, 0, 'Elsewhere');
  await g.run(3);
  assert.deepEqual(g.x(), [3000, 500]);
});
