/** Where the vehicles of a race start when a preview has another garage than the map, and somebody is on its ramp, or when the garage is not built yet. Invented garages on flat ground. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { Driving } from './drive.ts';
import { makeGameDataWait, type GameDataWaitHost } from './game-data-wait.ts';
import type { Seat } from './game-seat.ts';
import { Garages, type ObjectsGarage } from './garages.ts';
import { garageOf } from './object-garage.ts';
import { garageVisitors } from './people.ts';
import { newRace, type PackageStamp } from './race-model.ts';
import { Races, type RacesHost } from './races.ts';
import { RoadNetwork } from './roadnet.ts';
import { makeSplitRace, type SplitRaceHost } from './split-race.ts';
import { fakePage, FakeNode } from './test-dom.ts';
import { MemoryUserStore } from './user-store.ts';
import { CompositeWorld } from './world.ts';

fakePage();
const paint = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => ({ width: 0, addColorStop: () => undefined })), set: (o, k: string, v) => ((o[k] = v), true) });
Object.assign(FakeNode.prototype, { getContext: () => paint });

const ORIGIN = { e0: 2600000, n0: 1200000 };
const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: ORIGIN, data: 'invented 2026' };
const GROUND = 20;

/** A hall around (600, 620) with a ramp down from the east (`side` 1) or from the west (-1), 5 m wide from north to south. */
const garage = (id: string, side: 1 | -1): ObjectsGarage => ({
  id, key: id,
  garage: garageOf(id, { parapet: 1, floors: [{ depth: 3.2, clear: 2.5, outline: [[-20, 10], [20, 10], [20, 30], [-20, 30]] }], ways: [{ shape: 'straight', from: [42 * side, 20], to: [20 * side, 20], width: 5, floor: 0 }] }, { at: [ORIGIN.e0 + 600, ORIGIN.n0 - 600], heading: 180, height: GROUND }),
});
const OLD = garage('house', 1);
const NEW = garage('house-new', -1);
/** On the ramp of the new one, which is not there in a race. */
const ON_RAMP = { x: 565, y: 19, z: 620 };
/** The places beside each other at this start: one on the ground of that ramp, one next to it. */
const START = { x: 570, z: 616.5, yaw: Math.PI / 2 };

/** Two people; the first one is far away, the second one at `second`. `loaded`: whether the ground at this x is there. */
async function scene(o: { preview: boolean; second?: { x: number; y: number; z: number }; loaded?: (x: number) => boolean }) {
  const groundAt = (x: number): number | undefined => (o.loaded?.(x) === false ? undefined : GROUND);
  const garages = new Garages([], ORIGIN, groundAt);
  const solid = garages.part().make()!;
  const roads = new RoadNetwork([]);
  const seats = [{ x: 400, y: GROUND, z: 400 }, o.second ?? ON_RAMP].map((p) => {
    const driving = new Driving({ roads, obstacles: solid, terrainHeightAt: groundAt, underground: garages });
    driving.active = true;
    driving.vehicle.position.set(p.x, p.y, p.z);
    return { driving, desktop: { yaw: 0, pitch: 0 }, walker: { position: new Vector3(p.x, p.y, p.z) }, dataHold: false, gamepad: { rumble: () => undefined } };
  });
  const [first, second] = seats as [(typeof seats)[number], (typeof seats)[number]];
  let split = true;
  const host: Partial<RacesHost> = {
    store: new MemoryUserStore(), parent: new FakeNode('div') as unknown as HTMLElement, stamp: STAMP, scene: new Group(), world: new CompositeWorld(),
    adopt: () => undefined, keepBright: () => undefined, groundAt: () => GROUND, driving: () => first.driving, canDrive: () => true, enterCar: async () => first.driving,
    split: () => split, others: () => [], player: () => ({ x: 0, y: 0, z: 0, yaw: 0, driving: true }), vehicle: () => 'car',
    note: () => undefined, hint: () => '', startKeys: () => ({ key: '', pad: '' }), ghostOn: () => false, startsShown: () => true,
    trees: () => true, realistic: () => false, obstaclesStand: () => false, rumble: () => undefined, roadGraph: () => roads, roadLinesAt: async () => [],
    // (as landmark-layer.ts `garages`)
    rulesChanged: () => garages.want([o.preview && races.obstacleMode === 'free' ? NEW : OLD]),
  };
  const races = new Races(host as RacesHost);
  garages.want([o.preview ? NEW : OLD]);
  garages.people = () => garageVisitors(seats as unknown as Seat[], races);
  const race = { ...newRace('sample', STAMP), id: 'sample', start: START, finish: { x: 300, z: START.z, yaw: START.yaw } };
  await host.store!.put('races', race.id, race);
  await races.load();
  const splitRace = makeSplitRace({
    container: new FakeNode('div'), game: { seats, races }, split: { on: true, racers: [], display: { views: [] } }, gather: () => undefined, stopJump: () => undefined, hint: () => '', startHint: () => '',
    say: () => undefined, keyLayout: () => undefined, updatePause: () => undefined, changed: () => undefined, askConfirm: () => undefined, startRace: async () => undefined,
  } as unknown as SplitRaceHost);
  const panel = new FakeNode('div');
  const wait = makeGameDataWait({
    options: {}, container: { querySelector: (id: string) => (id === '#data-wait' ? panel : new FakeNode('div')) } as unknown as HTMLElement, signal: new AbortController().signal, jumps: () => false,
    game: { seats, races, worldPkg: { garages, drivableAt: () => ({ ok: true, failed: false, networkErrors: 0, reason: undefined, lost: [] }), placeObstacles: () => undefined } } as unknown as GameDataWaitHost['game'],
  });
  let now = 0;
  return {
    /** So much time, in frames; returns who waits. */
    frames(seconds: number) {
      for (const end = now + seconds * 1000; now < end; ) {
        splitRace.begin(0.05);
        wait((now += 50), true);
      }
      return seats.map((s) => s.dataHold);
    },
    races, race, splitRace, garages, second,
    open: () => garages.list.map((g) => g.id),
    places: () => seats.map(({ driving: { vehicle: v } }) => [v.position.x, v.position.y, v.position.z, v.yaw]),
    alone: () => void (split = false),
  };
}

test('two people start at the same places with and without a preview whose ramp one of them is on', async () => {
  const [plain, preview] = [await scene({ preview: false }), await scene({ preview: true })];
  assert.deepEqual([plain.open(), preview.open()], [['house'], ['house-new']]);
  for (const s of [plain, preview]) assert.ok(s.splitRace.start(s.race));
  assert.deepEqual(preview.places(), plain.places());
  assert.deepEqual(preview.open(), ['house'], 'the garage of the map');
  for (const [x, y, z] of preview.places()) assert.ok(x === START.x && Math.abs(y! - GROUND) < 0.5 && Math.abs(z! - START.z) < 2, 'side by side on the ground');
  // one more time from the line, and the preview comes back after the race, not under who still stands there
  assert.ok(preview.splitRace.start(preview.race, true));
  assert.deepEqual([preview.open(), preview.places()], [['house'], plain.places()]);
  preview.races.abort('');
  assert.ok(!preview.open().includes('house-new'));
});

test('the same when somebody is in the hall of the preview, or where the ramp of the map will open', async () => {
  for (const second of [{ x: 600, y: GROUND - 3.2, z: 620 }, { x: 635, y: GROUND, z: 620 }]) {
    const [plain, preview] = [await scene({ preview: false }), await scene({ preview: true, second })];
    for (const s of [plain, preview]) assert.ok(s.splitRace.start(s.race));
    assert.deepEqual([preview.open(), preview.places()], [['house'], plain.places()]);
  }
});

test('one person alone starts at the same place, too; a garage never closes around somebody who does not start', async () => {
  const [plain, preview] = [await scene({ preview: false, second: { x: 400, y: GROUND, z: 410 } }), await scene({ preview: true, second: { x: 400, y: GROUND, z: 410 } })];
  for (const s of [plain, preview]) {
    s.alone();
    s.races.attach(s.second.driving);
  }
  // (they are on the ramp themselves)
  const first = preview.races['host'].driving()!;
  first.vehicle.position.set(ON_RAMP.x, ON_RAMP.y, ON_RAMP.z);
  // (the line is over that ramp)
  for (const s of [plain, preview]) assert.ok(await s.races.start({ ...s.race, start: { ...START, z: ON_RAMP.z } }));
  assert.deepEqual([preview.places()[0], preview.open()], [plain.places()[0], ['house']]);

  // a test drive of one of two: the other one stays where they are, in the garage
  const test = await scene({ preview: true });
  assert.ok(await test.races.start(test.race, { test: true }));
  assert.deepEqual(test.open(), ['house-new']);
});

test('a host that fails when the rules of a race begin: nobody starts, and the garages know of everybody again', async () => {
  for (const together of [true, false]) {
    const s = await scene({ preview: true });
    if (!together) s.alone();
    const host = s.races['host'];
    const { rulesChanged } = host;
    host.rulesChanged = () => {
      host.rulesChanged = rulesChanged;
      throw new Error('it fails');
    };
    if (together) assert.throws(() => s.splitRace.start(s.race), /it fails/);
    else await assert.rejects(s.races.start(s.race), /it fails/);
    assert.deepEqual([s.races.obstacleMode, s.races.isPlacing(host.driving()!), s.races.isPlacing(s.second.driving)], ['free', false, false]);
    // (the second person is still on its ramp)
    s.garages.want([OLD]);
    assert.deepEqual(s.open(), ['house-new']);
  }
});

/** A start on the ramp of the garage of the map, 10 m from its upper end. */
const ON_LINE = { x: 632, z: 620, yaw: -Math.PI / 2 };

test('a start on the ramp of a garage that is not built yet waits for it, alone and together', async () => {
  for (const together of [false, true]) {
    const whole = await scene({ preview: false });
    // the ground under the line is there, that at the upper end of the ramp comes later
    let all = false;
    const late = await scene({ preview: false, loaded: (x) => all || x < 638 });
    for (const s of [whole, late]) {
      const race = { ...s.race, start: ON_LINE };
      if (together) assert.ok(s.splitRace.start(race));
      else {
        s.alone();
        assert.ok(await s.races.start(race));
      }
    }
    assert.deepEqual(whole.frames(1), [false, false], 'a garage that is there: nobody waits');
    assert.ok(Math.abs(late.places()[0]![1]! - GROUND) < 0.5, 'no ramp yet');
    assert.deepEqual(late.frames(1), [true, together]);
    all = true;
    assert.deepEqual(late.frames(0.2), [false, false]);
    assert.ok(late.places()[0]![1]! < GROUND - 1, `on the ramp: ${late.places()[0]![1]}`);
    assert.deepEqual(late.places().slice(0, together ? 2 : 1), whole.places().slice(0, together ? 2 : 1));
  }
});

test('ground that never loads does not block a race, and it is waited for once only', async () => {
  for (const together of [false, true]) {
    let all = false;
    const s = await scene({ preview: false, loaded: (x) => all || x < 638 });
    const race = { ...s.race, start: ON_LINE };
    if (!together) s.alone();
    const start = async () => assert.ok(together ? s.splitRace.start(race) : await s.races.start(race));
    await start();
    assert.deepEqual(s.frames(5), [true, together]);
    assert.deepEqual(s.frames(6), [false, false]);
    await start();
    assert.deepEqual(s.frames(1), [false, false]);
    // it loads after all, before they drive off: nobody drops
    all = true;
    assert.deepEqual(s.frames(0.2), [false, false]);
    assert.ok(s.places()[0]![1]! < GROUND - 1, `on the ramp: ${s.places()[0]![1]}`);
  }
});

test('a garage that is not built yet holds nobody beside its openings, and nobody without a race', async () => {
  const s = await scene({ preview: false, loaded: (x) => x < 638 });
  s.alone();
  assert.ok(await s.races.start(s.race));
  assert.deepEqual(s.frames(1), [false, false], 'the line is on the other side of the hall');
  // on a bridge over the ramp
  const v = s.races['host'].driving()!.vehicle.position;
  v.set(ON_LINE.x, GROUND + 5, ON_LINE.z);
  assert.deepEqual(s.frames(1), [false, false], 'a bridge');
  s.races.abort('');
  v.set(ON_LINE.x, GROUND, ON_LINE.z);
  assert.deepEqual(s.frames(1), [false, false], 'a free drive');
});
