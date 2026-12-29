/** Who flies on the split screen: out of the vehicle, back onto the road, and what is left of the vehicle meanwhile. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import type { Seat } from './game-seat.ts';
import { NO_PAD_INTENT } from './gamepad.ts';
import { flyingSpeed } from './fly-move.ts';
import { makeSplitFly, type SplitFlyHost } from './split-fly.ts';

/** Somebody who drives at (x, 0), looking north. */
function person(x: number) {
  const keys = new Map<string, number>();
  const p = { keys, pad: { ...NO_PAD_INTENT }, noRoad: '', settled: 0, stands: true, seat: undefined as unknown as Seat };
  const vehicle = { position: new Vector3(x, 10, 0), yaw: 0, speed: 20 };
  const walker = { position: new Vector3(x, 10, 0), fly: false, velocityY: 0, step(_dt: number, dx: number, dz: number, dy: number) { walker.position.add(new Vector3(dx, dy, dz)); } };
  const driving = {
    active: true,
    vehicle,
    park: () => void (driving.active = false),
    settle: () => (p.settled++, p.stands),
    enter(w: typeof walker) {
      if (p.noRoad) return p.noRoad;
      vehicle.position.set(w.position.x, 0, w.position.z);
      driving.active = true;
      w.fly = false;
      return undefined;
    },
  };
  const desktop = { yaw: 0, pitch: 0, value: (id: string) => keys.get(id) ?? 0, held: (id: string) => !!keys.get(id), tilt: (a: number) => void (desktop.pitch += a) };
  p.seat = { rig: new Group(), camera: new PerspectiveCamera(), desktop, walker, driving, driveHud: { visible: true }, keyLean: 0, get padIntent() { return p.pad; } } as unknown as Seat;
  return p;
}

function setup() {
  const people = [person(0), person(100)];
  const world = { loaded: true, racing: false, trainSpeed: true };
  const said: string[] = [];
  const game = { seats: people.map((p) => p.seat), worldPkg: { drivableAt: () => ({ ok: world.loaded }) }, scenery: { terrainHeightAt: () => 4 }, races: { get racing() { return world.racing; } } };
  const fly = makeSplitFly({ game, eyeHeight: 1.6, flySpeed: () => 10, trainSpeed: () => world.trainSpeed, say: (_s: Seat, text: string) => said.push(text) } as unknown as SplitFlyHost);
  return { people, one: people[0]!, two: people[1]!, world, game, said, fly };
}

test('it starts behind and above the vehicle, which comes to rest, and the other one notices nothing', () => {
  const { one, two, fly, world } = setup();
  assert.equal(fly.action(two.seat, 'drive'), true);
  const { walker, driving, driveHud } = two.seat;
  assert.deepEqual([driving!.active, walker!.fly, driveHud!.visible], [false, true, false]);
  assert.deepEqual(walker!.position.toArray(), [100, 13, 7], 'it looks north: behind is south');
  assert.deepEqual([one.seat.driving!.active, one.settled], [true, 0]);
  // in a jump, and over ground that is not there yet
  two.stands = false;
  fly.update(0.1);
  fly.update(0.1);
  assert.equal(two.settled, 2);
  world.loaded = false;
  fly.update(0.1);
  assert.equal(two.settled, 2);
  world.loaded = two.stands = true;
  fly.update(0.1);
  fly.update(0.1);
  assert.equal(two.settled, 3, 'once it stands it stays');
});

test('back on the road below; without a road they fly on and hear why', () => {
  const { two, fly, said } = setup();
  fly.change(two.seat);
  two.seat.walker!.position.set(300, 90, 40);
  two.noRoad = 'no road';
  fly.action(two.seat, 'fly');
  assert.deepEqual([said, two.seat.driving!.active, two.seat.walker!.fly], [['no road'], false, true]);
  two.noRoad = '';
  fly.change(two.seat);
  assert.deepEqual([two.seat.driving!.active, two.seat.driving!.vehicle.position.x, two.seat.desktop.pitch, two.seat.driveHud!.visible], [true, 300, 0, true]);
  fly.update(0.1);
  assert.equal(two.settled, 0, 'it drives again');
});

test('the keys and the gamepad fly; the display has the speed and the height', () => {
  const { one, two, fly } = setup();
  fly.change(two.seat);
  const { position } = two.seat.walker!;
  two.seat.desktop.pitch = 0;
  assert.equal(fly.flight(one.seat), undefined);
  two.keys.set('forward', 1);
  for (let i = 0; i < 60; i++) fly.fly(two.seat, 1 / 60, false);
  assert.ok(Math.abs(position.z - -3) < 1e-6, `10 m to the north (${position.z})`);
  const { speed = 0, height } = fly.flight(two.seat)!;
  assert.ok(Math.abs(speed - 10) < 0.1 && Math.abs(height - 9) < 1e-6, `${speed} ${height}`);
  // (Shift, L3)
  two.pad = { ...NO_PAD_INTENT, climb: 1, fast: true };
  two.keys.clear();
  fly.fly(two.seat, 0.1, false);
  assert.ok(Math.abs(position.y - 13 - flyingSpeed(10, true) * 0.1) < 1e-6);
  const y = position.y;
  fly.fly(two.seat, 0.1, true);
  assert.equal(position.y, y, 'they hover over their map');
});

test('what is for the vehicle does nothing in the air, and Y, X and the button of the change say nothing', () => {
  const { one, two, fly } = setup();
  for (const a of ['drive', 'fly', 'quality'] as const) assert.equal(fly.action(two.seat, a, 'pad'), true);
  assert.equal(two.seat.driving!.active, true);
  assert.equal(fly.action(two.seat, 'drive-view'), false);
  fly.change(two.seat);
  assert.equal(fly.action(two.seat, 'drive-view'), true);
  assert.equal(fly.action(two.seat, 'vehicle-look', 'pad'), true);
  assert.equal(fly.action(one.seat, 'drive-view'), false);
  assert.equal(fly.action(two.seat, 'pause'), false, 'what is for everybody goes on');
});

test('nobody flies in a race of two, and one player has their own way', () => {
  const { one, two, fly, world, game } = setup();
  world.racing = true;
  fly.change(two.seat);
  assert.equal(two.seat.driving!.active, true);
  world.racing = false;
  game.seats.pop();
  assert.equal(fly.action(one.seat, 'drive'), false);
  fly.change(one.seat);
  assert.equal(one.seat.driving!.active, true);
});

test('before a race everybody is back in their vehicle, or it says who has no road', () => {
  const { one, two, fly, said } = setup();
  assert.equal(fly.landAll(), undefined);
  fly.change(one.seat);
  fly.change(two.seat);
  two.noRoad = 'no road';
  assert.equal(fly.landAll(), 1);
  assert.deepEqual([said, two.seat.driving!.active], [[], false], 'the race says it');
  two.noRoad = '';
  assert.equal(fly.landAll(), undefined);
  assert.deepEqual([one.seat.driving!.active, two.seat.driving!.active], [true, true]);
});

test('on a train they read its speed, unless that is switched off', () => {
  const { two, fly, world } = setup();
  fly.action(two.seat, 'drive');
  Object.assign(two.seat, { ride: { train: { v: -30 } } });
  assert.equal(fly.flight(two.seat)!.speed, 30);
  world.trainSpeed = false;
  assert.equal(fly.flight(two.seat)!.speed, undefined);
  two.seat.ride = undefined;
  assert.equal(fly.flight(two.seat)!.speed, 0, 'their own stays');
});
