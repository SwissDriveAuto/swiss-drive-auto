/** The ground of a race with two people at the screen: the race rules of each vehicle, and what each driver is told. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group } from 'three';
import { Driving } from './drive.ts';
import { newRace, type PackageStamp } from './race-model.ts';
import { Races, type RacesHost } from './races.ts';
import { RoadNetwork } from './roadnet.ts';
import { fakePage, FakeNode } from './test-dom.ts';
import { MemoryUserStore } from './user-store.ts';
import { CompositeWorld } from './world.ts';

fakePage();
const paint = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => ({ width: 0, addColorStop: () => undefined })), set: (o, k: string, v) => ((o[k] = v), true) });
Object.assign(FakeNode.prototype, { getContext: () => paint });

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1200000 }, data: 'invented 2026' };

/** A race over a square of asphalt without a road; the first person has the car, the second one the go-kart. */
async function start() {
  const told: string[] = [];
  const roads = new RoadNetwork([]);
  roads.hardGround = () => 'paved';
  const [first, second] = [0, 1].map(() => new Driving({ roads, obstacles: { pushOut: () => undefined }, terrainHeightAt: () => 0 })) as [Driving, Driving];
  second.kind = 'kart';
  const notes: string[] = [];
  const notices: string[] = [];
  const store = new MemoryUserStore();
  const host: Partial<RacesHost> = {
    store, parent: new FakeNode('div') as unknown as HTMLElement, stamp: STAMP, scene: new Group(), world: new CompositeWorld(),
    adopt: () => undefined, keepBright: () => undefined, groundAt: () => 0, driving: () => first, canDrive: () => true,
    split: () => true, others: () => [], player: () => ({ x: 0, y: 0, z: 0, yaw: 0, driving: true }), vehicle: () => first.kind,
    note: (text) => void notes.push(text), hint: () => '', startKeys: () => ({ key: '', pad: '' }), ghostOn: () => false, startsShown: () => true,
    rulesChanged: () => void told.push(all.obstacleMode), trees: () => true, realistic: () => false, obstaclesStand: () => false, rumble: () => undefined,
    onRun: (e) => void notices.push(e.type),
    roadGraph: () => roads, roadLinesAt: async () => [],
  };
  const all = new Races(host as RacesHost);
  const race = { ...newRace('sample', STAMP), id: 'sample', start: { x: 0, z: 0, yaw: 0 }, finish: { x: 0, z: -300, yaw: 0 } };
  await store.put('races', race.id, race);
  await all.load();
  // (the first one drove here already, the second one comes with the race)
  all.attach(first);
  const runs = all.startTogether(race, [first, second].map((driving) => ({ driving, driver: undefined })), () => [{ x: -2, z: 5, yaw: 0 }, { x: 2, z: 5, yaw: 0 }])!;
  return { all, first, second, runs, notes, notices, host, told, race, rules: () => [first.vehicle.raceRules, second.vehicle.raceRules] };
}

test('both vehicles stand on the ground of a race, and who gives up drives freely again', async () => {
  const { all, first, second, runs, rules } = await start();
  assert.deepEqual([first.vehicle.surface, second.vehicle.surface], ['paved', 'paved']);
  assert.deepEqual(rules(), [true, true]);
  all.giveUp(runs[1]!);
  assert.deepEqual(rules(), [true, false]);
  assert.equal(all.raceRules, true, 'the race goes on');
  all.abort('');
  assert.deepEqual(rules(), [false, false]);
});

test('a host is told nothing of a race for two, also when a vehicle moves before "go"', async () => {
  const { all, first, second, notices } = await start();
  for (const d of [first, second])
    for (const z of [-20, -299, -301]) {
      d.vehicle.position.set(0, 0, z);
      d.onStep!(1 / 60);
    }
  all.abort('');
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(notices, []);
});

test('who is at the finish drives freely, the other one is still in the race', async () => {
  const { first, runs, rules } = await start();
  for (const a of runs) a.run.go(0);
  for (const z of [-299, -301]) {
    first.vehicle.position.set(0, 0, z);
    first.onStep!(1 / 60);
  }
  assert.ok(runs[0]!.finished);
  assert.deepEqual(rules(), [false, true]);
});

test('the obstacles and the top speed of the race stay until everybody has landed, and end with the race at the latest', async () => {
  const { all, first, second, runs, told, race, rules } = await start();
  const finish = (attempts: typeof runs) => {
    for (const a of attempts) a.run.go(0);
    for (const d of [first, second])
      for (const z of [-299, -301]) {
        d.vehicle.position.set(0, 0, z);
        d.onStep!(1 / 60);
      }
    assert.ok(attempts.every((a) => a.finished));
  };
  finish(runs);
  assert.deepEqual([all.obstacleMode, all.raceRules], ['arcade', true]);
  assert.deepEqual(rules(), [false, false], 'the ground is that of free driving from the line on');
  all.allLanded();
  assert.deepEqual([all.obstacleMode, all.raceRules], ['free', false]);
  assert.deepEqual(told, ['arcade', 'free']);

  // the next race has them again; ended before the landing nothing stays
  const again = () => all.startTogether(race, [first, second].map((driving) => ({ driving, driver: undefined })), () => [{ x: -2, z: 5, yaw: 0 }, { x: 2, z: 5, yaw: 0 }])!;
  finish(again());
  assert.equal(all.obstacleMode, 'arcade');
  all.abort('');
  assert.equal(all.obstacleMode, 'free');
  const both = again();
  both.forEach((a) => all.giveUp(a));
  all.allLanded();
  assert.equal(all.obstacleMode, 'free');
  assert.equal(told.at(-1), 'free');
});

test('only who has the go-kart is told of open ground, in their own part', async () => {
  const { all, runs, notes } = await start();
  runs.forEach((a) => all.groundNote(a));
  await new Promise((r) => setTimeout(r, 20));
  const [car, kart] = runs.map((a) => all.groundNote(a));
  assert.equal(car, '');
  assert.match(kart!, /100/);
  assert.deepEqual(notes, [], 'no note for both');
});

test('a host is asked before a race for two, once for both; its no cancels it, and so does the end of the split screen meanwhile', async () => {
  const { all, host, race } = await start();
  all.abort('');
  let answer = Promise.resolve(false);
  let split = true;
  const asked: unknown[] = [];
  let started = 0;
  Object.assign(host, {
    split: () => split,
    beforeRun: (r: { id: string }, how: string, vehicle: string, together: boolean) => (asked.push([r.id, how, vehicle, together]), answer),
    startTogether: async () => !!++started,
  } satisfies Partial<RacesHost>);
  assert.equal(await all.start(race), false);
  assert.deepEqual([asked, started], [[['sample', 'normal', 'car', true]], 0]);
  let say!: (yes: boolean) => void;
  const wait = () => (answer = new Promise((r) => (say = r)));
  wait();
  const first = all.start(race);
  assert.equal(await all.start(race), false, 'a second start while the hook waits');
  assert.equal(started, 0);
  say(true);
  assert.deepEqual([await first, started, asked.length], [true, 1, 2]);
  wait();
  const left = all.start(race);
  split = false;
  say(true);
  assert.deepEqual([await left, started], [false, 1]);
});

test('a host that ends the run when it hears of the start is told of no gate after the end', async () => {
  for (const end of [false, true]) {
    const { all, first, notices, host, race } = await start();
    all.abort('');
    host.split = () => false;
    host.enterCar = async () => first;
    host.onRun = (e) => {
      notices.push(e.type);
      if (end && e.type === 'go') all.abort('');
    };
    // the first step passes the checkpoint too
    assert.ok(await all.start({ ...race, checkpoints: [{ x: 0, z: -1, yaw: 0 }] }));
    first.vehicle.position.set(0, 0, -2);
    first.onStep!(1 / 60);
    assert.deepEqual(notices, end ? ['ready', 'go', 'abort'] : ['ready', 'go', 'gate']);
  }
});
