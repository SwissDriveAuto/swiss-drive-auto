/** What a teleport says to who asked for it. The world, the player and the screen are stand-ins. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { makeGameTeleport, type GameTeleportHost } from './game-teleport.ts';
import type { Scenery } from './scenery.ts';

/** A player who flies (or sits in the vehicle of `driving`) over an invented flat world of 2 km, with a host that has a screen for jumps. */
function flying(driving?: object) {
  const walker = { fly: true, position: new Vector3(0, 100, 0), velocityY: 0 };
  const at = () => ({ x: walker.position.x, y: walker.position.y, z: walker.position.z, yaw: 0 });
  const scenery = { origin: { e0: 2_600_000, n0: 1_200_000 }, extent: { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 }, terrainHeightAt: () => 0 };
  const nothing = () => undefined;
  const jumps = makeGameTeleport({
    options: { loading: { jump: nothing }, source: { reaches: nothing } },
    game: { loaded: true, disposed: false, scenery, walker, driving },
    splash: { jump: () => ({ progress: nothing, done: nothing }) },
    holdInput: () => nothing,
    renderer: { xr: { isPresenting: false } },
    rig: new Group(),
    desktop: { yaw: 0, pitch: 0 },
    hud: { setNote: nothing },
    world: { subset: () => ({ groundAt: nothing, pushOut: nothing }), groundAt: nothing },
    plugins: { events: { emit: nothing } },
    boundKeys: () => '',
    covers: () => true,
    worldReaches: () => false,
    position: at,
    place: at,
    drawnObjects: () => [],
    leaveCar: nothing,
    placed: nothing,
    leaveTrain: nothing,
    stopAutopilot: nothing,
    recentreXr: nothing,
    reportSoon: nothing,
  } as unknown as GameTeleportHost);
  jumps.setup(scenery as unknown as Scenery);
  return jumps;
}
/** Lets everything go on that waits for nothing else. */
const soon = () => new Promise((r) => setTimeout(r));

test('a teleport that another one replaces while its screen waits did not arrive', async () => {
  const jumps = flying();
  const first = jumps.go(500, 0, {});
  await soon();
  const second = jumps.go(-500, 0, {});
  await soon();
  jumps.jumpWait.end();
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
});

test('a teleport that is refused does not count: the one before it arrived', async () => {
  const jumps = flying();
  const first = jumps.go(500, 0, {});
  await soon();
  assert.equal(await jumps.go(9000, 0, {}), false);
  jumps.jumpWait.end();
  assert.equal(await first, true);
});

test('a vehicle is put on the level of the road that the teleport chose, else on the road that is there', async () => {
  const put: [string, ...number[]][] = [];
  const jumps = flying({
    active: true,
    vehicle: { position: new Vector3(), yaw: 0 },
    world: {},
    placeClear: (x: number, z: number, yaw: number) => put.push(['clear', x, z, yaw]),
    placeBack: (x: number, y: number, z: number, yaw: number) => put.push(['at height', x, y, z, yaw]),
  });
  jumps.queries!.object = (x) => (x === 500 ? 20 : undefined);
  jumps.queries!.deck = (x, z, above) => ({ x, y: above + 6, z, yaw: 1 });
  for (const x of [500, 300]) {
    const going = jumps.go(x, 0, {});
    jumps.teleporter!.update(0);
    await soon();
    jumps.jumpWait.end();
    assert.equal(await going, true);
  }
  assert.deepEqual(put, [['at height', 500, 26, 0, 1], ['clear', 300, 0, 0]]);
});

test('a key waits only for a jump after which nothing goes on by itself, not for one to the start of a race', () => {
  const jumps = flying();
  const keeps = () => {
    jumps.jumpWait.update(performance.now(), false, 0);
    return !!jumps.keysWaitFor;
  };
  jumps.to(500, 0, 'a place');
  assert.equal(keeps(), true);
  void jumps.go(-500, 0, { roads: true });
  jumps.jumpWait.end();
  void jumps.go(500, 0, { roads: true });
  assert.equal(keeps(), false);
});
