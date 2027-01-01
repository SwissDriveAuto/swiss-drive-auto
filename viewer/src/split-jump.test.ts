import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { Seat } from './game-seat.ts';
import { SplitJump, type SplitJumpHost } from './split-jump.ts';
import { fakePage, FakeNode } from './test-dom.ts';

fakePage();

function setup(t: { mock: { method(o: object, name: string, fn: () => number): unknown } }) {
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  const vehicle = { position: new Vector3(0, 0, 0), yaw: 0 };
  const placed: number[][] = [];
  const seat = {
    walker: { position: new Vector3() },
    desktop: { yaw: 1, pitch: 1 },
    driving: { active: true, vehicle, placeClear: (x: number, z: number) => (placed.push([x, z]), vehicle.position.set(x, 0, z)), placeBack: (x: number, y: number, z: number) => (placed.push([x, z]), vehicle.position.set(x, y, z)) },
  } as unknown as Seat;
  const world = { ground: false, picture: { ready: false, done: 0, total: 10 }, watched: [] as boolean[], said: [] as string[], map: true, reached: true, height: 0 as number | undefined };
  const part = new FakeNode('div');
  const jump = new SplitJump(seat, {
    extent: { minX: -9000, maxX: 9000, minZ: -9000, maxZ: 9000 },
    covers: () => world.map,
    reaches: (x: number) => world.reached && x > 9000,
    ready: () => world.ground,
    ground: () => world.height,
    bound: () => 0,
    queries: { road: () => undefined, blocked: () => false, top: () => 0, object: () => 20 },
    part,
    watch: (on: boolean) => world.watched.push(on),
    picture: () => world.picture,
    openShare: () => 1,
    say: (text: string) => world.said.push(text),
    reportSoon: () => undefined,
    placed: () => undefined,
  } as unknown as SplitJumpHost);
  const run = (ms: number) => {
    for (const end = clock.now + ms; clock.now < end; ) jump.update((clock.now += 50));
  };
  return { seat, jump, vehicle, placed, world, part, run };
}

test('a teleport: a screen over the part at once, then the vehicle stands on the ground, then the picture', async (t) => {
  const g = setup(t);
  const going = g.jump.go(5000, 100, 'Somewhere');
  assert.deepEqual([g.jump.busy, g.jump.covered, g.part.children.length], [true, true, 1]);
  assert.deepEqual([g.jump.hold!.x, g.vehicle.position.x], [5000, 5000], 'the world loads there');
  g.run(2000);
  assert.ok(g.jump.hold);
  g.world.ground = true;
  g.run(100);
  assert.equal(await going, true);
  assert.deepEqual(g.placed, [[5000, 100]], 'on the ground, also where a building is');
  assert.deepEqual([g.jump.hold, g.jump.busy, g.jump.covered], [undefined, true, true], 'the picture is not there yet');
  g.world.picture.ready = true;
  g.run(1000);
  assert.deepEqual([g.jump.busy, g.jump.covered, g.part.children.length], [false, false, 0]);
  assert.equal(g.world.watched.at(-1), false);
});

test('beside the other one, and on the road when there is no place', async (t) => {
  const g = setup(t);
  g.world.ground = g.world.picture.ready = true;
  let there = true;
  const beside = () => (there && g.vehicle.position.set(77, 0, 77), there);
  void g.jump.go(5000, 100, '', beside);
  g.run(2000);
  assert.deepEqual([g.vehicle.position.x, g.placed.length], [77, 0]);
  there = false;
  void g.jump.go(5000, 100, '', beside);
  g.run(2000);
  assert.deepEqual(g.placed, [[5000, 100]]);
});

test('a place nearby that is ready shows no screen; one without a map says so and nothing moves', async (t) => {
  const g = setup(t);
  g.world.ground = g.world.picture.ready = true;
  void g.jump.go(100, 0, 'Near');
  for (let i = 0; i < 5; i++) {
    g.run(50);
    assert.equal(g.jump.covered, false);
  }
  assert.equal(g.jump.busy, false);
  g.world.map = false;
  g.world.said.length = 0;
  assert.equal(await g.jump.go(5000, 0, 'Nowhere'), false);
  assert.deepEqual([g.jump.busy, g.vehicle.position.x, g.world.said.length], [false, 100, 1]);
});

test('it ends after 15 s without the picture; one that is stopped goes back', async (t) => {
  const g = setup(t);
  g.world.ground = true;
  void g.jump.go(5000, 0, 'Far');
  g.run(14_000);
  assert.equal(g.jump.busy, true);
  g.run(1500);
  assert.equal(g.jump.busy, false);
  g.world.ground = false;
  const going = g.jump.go(-5000, 0, 'Farther');
  g.run(500);
  g.jump.cancel(true);
  assert.equal(await going, false);
  assert.deepEqual([g.jump.busy, g.vehicle.position.x, g.part.children.length], [false, 5000, 0]);
});

test('who flies stays in the air: over the place at once, behind the screen until the picture is there', async (t) => {
  const g = setup(t);
  Object.assign(g.seat.walker!, { fly: true });
  Object.assign(g.seat.driving!, { active: false });
  g.seat.walker!.position.set(0, 300, 0);
  g.seat.desktop.yaw = 2;
  const going = g.jump.go(5000, 100, 'Somewhere');
  assert.equal(await going, true);
  assert.deepEqual([g.seat.walker!.position.toArray(), g.seat.desktop.yaw], [[5000, 300, 100], 2]);
  assert.deepEqual([g.vehicle.position.x, g.placed.length], [0, 0], 'the vehicle stays');
  assert.deepEqual([g.jump.busy, g.jump.covered, g.world.said.length], [true, true, 0]);
  g.world.ground = g.world.picture.ready = true;
  g.run(1000);
  assert.deepEqual([g.jump.busy, g.jump.covered, g.part.children.length], [false, false, 0]);
  // from a train: it does not take them back
  const ride = { train: {} } as unknown as NonNullable<typeof g.seat.ride>;
  Object.assign(g.seat, { ride, rig: { rotation: { y: 1 } } });
  await g.jump.go(5100, 100, '');
  assert.equal(g.seat.ride, undefined);
  g.run(1000);
  void g.jump.go(-5000, 0, '', () => (g.seat.walker!.position.set(1, 2, 3), true));
  assert.deepEqual(g.seat.walker!.position.toArray(), [1, 2, 3], 'beside the other one');
  g.run(1000);
  assert.deepEqual([g.jump.busy, g.seat.walker!.position.toArray()], [false, [1, 2, 3]], 'and stays there');
});

test('a block that cannot be opened: back where they were, never beside the other one, and their part says why', async (t) => {
  const g = setup(t);
  g.world.height = undefined;
  g.world.picture.ready = true;
  let asked = 0;
  const going = g.jump.go(20_000, 0, 'Far away', () => (asked++, true));
  g.run(1000);
  assert.deepEqual([g.jump.busy, g.world.said], [true, []]);
  g.world.reached = false;
  g.run(1000);
  assert.equal(await going, false);
  assert.deepEqual([g.jump.busy, g.vehicle.position.x, asked], [false, 0, 0]);
  assert.equal(g.world.said.length, 1);
  assert.match(g.world.said[0]!, /Far away/);
});
