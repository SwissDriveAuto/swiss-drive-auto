import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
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
    halts: 0,
    vehicle: { position: new Vector3(x, 0, 0), yaw: 0 },
    seat: undefined as unknown as Seat,
  };
  p.seat = {
    desktop: { hasKeys: keys, half: keys ? 'left' : undefined, keyBindings: HALF_BINDINGS.left, value: (id: string) => (p.down.has(id) ? 1 : 0), held: (id: string) => p.down.has(id), yaw: 0 },
    gamepad: { get raw() { return keys ? undefined : p.pad; } },
    driving: { active: true, vehicle: p.vehicle, halt: () => !p.flying && !!++p.halts },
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
    dispose: () => void (nav.disposed = true),
  };
  return nav;
}

let stop = new AbortController();
afterEach(() => {
  stop.abort();
  stop = new AbortController();
});

function setup(second = person(500)) {
  const people = [person(0), second];
  const [first, other] = [fakeNav(), fakeNav()];
  const game = {
    seats: people.map((p) => p.seat),
    nav: first,
    races: { racing: false },
    worldPkg: { source: {}, manifest: { map: { levels: [{ level: 0, size: 1000, minMetresPerPixel: 0, tiles: [] }] } } },
    scenery: { extent: { minX: -9000, maxX: 9000, minZ: -9000, maxZ: 9000 } },
  };
  const container = new FakeNode('div');
  const maps = makeSplitMaps({ container, game, prefs: { settings: { bindings: defaultBindings() } }, hud: { notesOff: false }, credits: { sources: {} }, keyLayout: () => undefined, makeNavigation: () => other, house: () => undefined, signal: stop.signal } as unknown as SplitMapsHost);
  let now = 1000;
  const parts = partsOf(2, 1280, 720);
  const frame = (covered = false) => {
    maps.update((now += 100), covered);
    maps.draw(now, parts);
  };
  frame();
  return { maps, people, game, navs: [first, other], frame, act: (i: number, a: Action) => maps.action(people[i]!.seat, a), open: () => maps.state.map((s) => s.open) };
}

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
