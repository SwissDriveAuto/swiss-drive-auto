/** Getting into a vehicle (game-vehicles.ts); what the keys do with a train is in train-play.test.ts. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Seat } from './game-seat.ts';
import { makeGameVehicles, type GameVehiclesHost } from './game-vehicles.ts';
import { t } from './locale.ts';
import { fakePage, FakeNode } from './test-dom.ts';
import { CompositeWorld } from './world.ts';

fakePage();

function setup() {
  const log: string[] = [];
  const asked: [number, number][] = [];
  let arrive = (): void => undefined;
  const roads = { there: true };
  const seat = {
    walker: { position: { x: 3, y: 0, z: 7 } },
    desktop: { yaw: 0, pitch: 0 },
    gamepad: { active: false },
    // made at the start of the game (`prepare`)
    drivingLoad: Promise.resolve({ kind: 'car', enter: () => void log.push('in') }),
  } as unknown as Seat;
  const game = {
    disposed: false,
    seats: [seat],
    scenery: {
      driveRoads: async () => ({
        around: (x: number, z: number) => {
          asked.push([x, z]);
          return roads.there ? Promise.resolve() : new Promise<void>((resolve) => (arrive = resolve));
        },
      }),
    },
  };
  const area = makeGameVehicles({
    game,
    container: new FakeNode('div'),
    world: new CompositeWorld(),
    renderer: { xr: { isPresenting: false } },
    hud: { setNote: (text: string) => log.push(text) },
    prefs: { settings: {}, options: () => ({}) },
    applied: { usePhysics: () => undefined, useVehicleLooks: () => undefined, useVehicleOptions: () => undefined, tellVehicleProblem: () => true },
    touch: { inUse: true },
    placingHouse: () => false,
    stopAutopilot: () => undefined,
  } as unknown as GameVehiclesHost);
  return { area, seat, game, log, asked, roads, arrive: () => arrive() };
}

test('one gets in at once where the roads are there, and nothing is said', async () => {
  const g = setup();
  assert.equal(await g.area.getIn(g.seat), '');
  assert.deepEqual([g.log, g.asked], [['in'], [[3, 7]]]);
});

test('one waits for the roads that are not there yet, each time, also with vehicles that were made long ago', async () => {
  const g = setup();
  g.roads.there = false;
  for (const place of [3, 900]) {
    g.seat.walker!.position.x = place;
    g.log.length = 0;
    const done = g.area.getIn(g.seat);
    await wait(220);
    assert.deepEqual(g.log, [t('game.drive.loadingRoads')]);
    g.arrive();
    assert.equal(await done, '');
    assert.deepEqual(g.log, [t('game.drive.loadingRoads'), 'in']);
    assert.deepEqual(g.asked.at(-1), [place, 7]);
  }
});

test('who no longer wants to, or leaves the game meanwhile, stays outside', async () => {
  const g = setup();
  g.roads.there = false;
  const [late, gone] = [g.area.getIn(g.seat, undefined, () => false), g.area.getIn(g.seat)];
  await wait(5);
  g.game.disposed = true;
  g.arrive();
  assert.equal(await Promise.race([late, gone]), '');
  assert.deepEqual(g.log, []);
});
