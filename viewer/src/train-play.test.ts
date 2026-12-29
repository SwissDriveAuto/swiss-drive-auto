/** What the keys do with a train (game-vehicles.ts): start it, go with it, fly away, come back, get off; alone and with two at the screen. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, PerspectiveCamera, Vector3 } from 'three';
import { RAILS_FORMAT, RAILS_VERSION, type RailsFile } from '../../tools/map/world/rails-format.ts';
import { defaultBindings } from './bindings.ts';
import type { TrainLine } from './controls-help.ts';
import type { Seat } from './game-seat.ts';
import { makeGameVehicles, type GameVehiclesHost } from './game-vehicles.ts';
import { HALF_BINDINGS } from './input-source.ts';
import { Collider } from './collider.ts';
import { RailNet } from './rail-paths.ts';
import { fakePage, FakeNode } from './test-dom.ts';
import { Trains } from './trains.ts';
import { CompositeWorld } from './world.ts';

fakePage();

/** 4 km to the east, with a station at 1000 m and one at 3000 m. */
const rails: RailsFile = {
  format: RAILS_FORMAT, version: RAILS_VERSION, x0: 0, z0: 0,
  paths: [{ points: [0, 0, 0, 400000, 0, 0], kind: 'main', spans: [], switches: [] }],
  stations: [{ name: 'Mill', stops: [{ path: 0, at: 1000, platform: [950, 1050] }] }, { name: 'Bridge', stops: [{ path: 0, at: 3000, platform: [2950, 3050] }] }],
};

function play(people = 1, { helpLevel = 1, pad = false } = {}) {
  const trains = new Trains(() => undefined);
  trains.setNet(new RailNet([rails]));
  const seats = Array.from({ length: people }, (_, i) => {
    const rig = new Group();
    const camera = new PerspectiveCamera(50, 1.8, 0.1, 1000);
    rig.add(camera);
    const half = people > 1 ? (i ? 'right' : 'left') : undefined;
    return { rig, camera, walker: { position: new Vector3(), fly: people > 1, velocityY: 0 }, desktop: { yaw: 0, pitch: 0, value: () => 0, half, hasKeys: true, usedAt: 1, activeAt: 0, keyBindings: half && HALF_BINDINGS[half] }, gamepad: { active: pad, usedAt: 2, activeAt: 0 }, padIntent: { look: { x: 0, y: 0 } }, ride: undefined, driving: undefined, driveHud: { rideSpeed: undefined } } as unknown as Seat;
  });
  const container = new FakeNode('div');
  const notes: string[] = [];
  const said: string[] = [];
  const lines: (TrainLine | undefined)[] = [];
  const races = { racing: false };
  const shows = { speed: true, quiet: false, help: false };
  /** Everybody is in a garage under the ground. */
  let under = false;
  const settings = { bindings: defaultBindings() };
  const world = new CompositeWorld();
  const area = makeGameVehicles({
    container,
    storage: undefined,
    game: { seats, races, worldPkg: { trains, terrainHeightAt: () => 0, garages: { holds: () => under } } },
    renderer: { xr: { isPresenting: false } },
    eyeHeight: 1.6,
    world,
    touch: { inUse: false, sign: () => undefined },
    hud: { setNote: (text: string) => notes.push(text) },
    prefs: { settings, options: () => ({ helpLevel, trainSpeed: shows.speed }) },
    applied: { showTrainLine: (line: TrainLine | undefined) => lines.push(line), quietTrainLine: (on: boolean) => void (shows.quiet = on), get helpOpen() { return shows.help; } },
    jumps: { put: (x: number, y: number, z: number) => void Object.assign(seats[0]!, { ride: undefined }).walker!.position.set(x, y, z) },
    say: (s: Seat, text: string) => said.push(`${seats.indexOf(s)}: ${text}`),
    stopAutopilot: () => undefined,
  } as unknown as GameVehiclesHost);
  const parts = seats.map((_, i) => ({ x: i * 640, y: 0, width: 1280 / people, height: 720 }));
  /** Seconds go by. */
  const run = (seconds = 0.1, covered = false) => {
    for (let t = 0; t < seconds; t += 0.1) {
      area.updateTrains(0.1);
      for (const s of seats) if (s.ride) area.updateRide(s, s.ride, 0.1);
      area.updateTrainHelp(parts, covered, () => false);
    }
  };
  /** Puts somebody at a place, looking at another one. */
  const stand = (i: number, [x, y, z]: readonly number[], at: readonly number[]) => {
    const { rig, camera, walker } = seats[i]!;
    walker!.position.set(x!, y! - 1.6, z!);
    rig.position.set(x!, y!, z!);
    rig.rotation.set(0, 0, 0);
    camera.position.set(0, 0, 0);
    rig.updateMatrixWorld(true);
    camera.lookAt(at[0]!, at[1]!, at[2]!);
    rig.updateMatrixWorld(true);
  };
  /** The label of a person; '' while it is hidden. */
  const label = (i = 0) => {
    const el = container.children[0]!.children[i]!.children[0]!;
    return el.hidden ? '' : el.children.filter((c) => c.tag !== 'small').map((c) => c.textContent).join('');
  };
  /** The line under it: how to go the other way. */
  const otherWay = () => {
    const el = container.children[0]!.children[0]!.children[0]!;
    return el.hidden ? '' : (el.children.find((c) => c.tag === 'small')?.textContent ?? '');
  };
  seats[0]!.walker!.position.set(1000, 0, 6);
  run();
  return { area, seats, trains, train: trains.list[0]!, races, world, notes, said, lines, settings, run, stand, shows, container, label, under: otherWay, goUnder: () => (under = true) };
}

test('the label names the key, the button or the changed key, and the next station in the direction of the look', () => {
  const g = play();
  g.stand(0, [1000, 1.6, 6], [1012, 2, 0]);
  g.run();
  assert.equal(g.label(), 'V Ride the train to Bridge');
  g.stand(0, [1000, 1.6, 6], [988, 2, 0]);
  g.run();
  assert.equal(g.label(), 'V Ride the train, direction W', 'no station on that side');
  assert.equal(g.under(), 'Look along the train the other way to go to Bridge.');
  g.settings.bindings = { ...g.settings.bindings, drive: { keys: ['KeyG'], neg: [], pad: ['b1'] } };
  g.run();
  assert.equal(g.label(), 'G Ride the train, direction W');
  Object.assign(g.seats[0]!.gamepad, { active: true });
  g.run();
  assert.equal(g.label(), 'B Ride the train, direction W');
  g.run(0.1, true);
  assert.equal(g.label(), '', 'a box is open');
});

test('start in the air, fly away, come back while it goes, stop, and get off on foot', () => {
  const g = play(1, { pad: true });
  const one = g.seats[0]!;
  one.walker!.fly = true;
  g.stand(0, [990, 25, 25], [1000, 2, 0]);
  g.run();
  assert.equal(g.label(), 'Y Ride the train to Bridge');
  assert.equal(g.area.trainAction(one, 'drive'), true);
  assert.equal(one.walker!.fly, false);
  g.run(20);
  assert.ok(g.train.v > 10);
  assert.deepEqual(g.lines.at(-1), { at: 'ride', to: 'To Bridge', stands: false, shared: false });
  assert.equal(g.label(), '');
  // away, where the camera is, and the train goes on
  assert.equal(g.area.trainAction(one, 'fly'), true);
  assert.deepEqual([!!one.ride, one.walker!.fly], [false, true]);
  g.run(1);
  assert.equal(g.train.moving, true);
  const at = g.train.cars[1]!;
  g.stand(0, [at.x, 30, 70], [at.x, 2, 0]);
  g.run();
  assert.equal(g.label(), 'Y Get on the train');
  g.area.trainAction(one, 'drive');
  assert.ok(one.ride?.train === g.train);
  assert.equal(g.train.moving, true, 'it goes on as before');
  g.area.trainAction(one, 'jump');
  g.run(60);
  assert.deepEqual(g.lines.at(-1), { at: 'ride', to: 'To Bridge', stands: true, shared: false });
  g.area.trainAction(one, 'drive');
  assert.deepEqual([!!one.ride, one.walker!.fly], [false, false]);
});

test('with nothing in view, and in a race, the key is for the car', () => {
  const g = play();
  const one = g.seats[0]!;
  g.stand(0, [1000, 1.6, 6], [1000, 2, 30]);
  g.run();
  assert.equal(g.area.trainAction(one, 'drive'), false);
  assert.deepEqual(g.lines.at(-1), { at: 'near' });
  g.stand(0, [1000, 1.6, 6], [1000, 2, 0]);
  g.races.racing = true;
  g.run();
  assert.deepEqual([g.label(), g.area.trainAction(one, 'drive')], ['', false]);
  assert.equal(g.lines.at(-1), undefined);
});

test('without the line of keys a note says what the keys do', () => {
  const g = play(1, { helpLevel: 0, pad: true });
  g.stand(0, [1000, 1.6, 6], [1000, 2, 0]);
  g.run();
  g.area.trainAction(g.seats[0]!, 'drive');
  g.run();
  assert.equal(g.notes.at(-1), 'A: stop, or go on; Y: get off; X: fly away');
  assert.ok(g.lines.every((l) => l === undefined));
});

test('two at one screen: each has their own label, train and keys, and flies when they get off', () => {
  const g = play(2);
  const [one, two] = g.seats as [Seat, Seat];
  g.stand(0, [1000, 20, 25], [1010, 2, 0]);
  g.stand(1, [1000, 20, 25], [1000, 20, 60]);
  g.run();
  assert.deepEqual([g.label(0), g.label(1)], ['1 Ride the train to Bridge', '']);
  assert.equal(g.area.trainAction(two, 'drive'), false);
  g.area.trainAction(one, 'drive');
  g.run(5);
  g.stand(1, [g.train.cars[0]!.x, 20, 25], [g.train.cars[0]!.x, 2, 0]);
  g.run();
  assert.equal(g.label(1), '0 Get on the train');
  g.area.trainAction(two, 'drive');
  assert.ok(two.ride?.train === one.ride?.train);
  g.area.trainAction(one, 'drive');
  assert.deepEqual([!!one.ride, one.walker!.fly, !!two.ride], [false, true, true]);
  assert.ok(g.said.at(-1)!.startsWith('0: '));
  assert.ok(g.lines.every((l) => l === undefined), 'the line of one player is not used');
});

test('a house hides a train, the roof of a platform does not hide it from above', () => {
  const g = play();
  const one = g.seats[0]!;
  const add = (name: string, [w, h, d]: readonly [number, number, number], y: number, z: number) =>
    g.world.add({ name, box: { min: { x: 1000 - w / 2, y: y - h / 2, z: z - d / 2 }, max: { x: 1000 + w / 2, y: y + h / 2, z: z + d / 2 } }, make: () => new Collider([new BoxGeometry(w, h, d).translate(1000, y, z)]) });
  add('buildings/roof', [300, 0.3, 8], 6, 0);
  const looks = () => {
    g.stand(0, [1000, 25, 20], [1000, 2, 0]);
    one.walker!.fly = true;
    g.run(0.5);
    return g.label();
  };
  assert.notEqual(looks(), '');
  add('buildings/house', [100, 40, 4], 10, 8);
  assert.equal(looks(), '');
});

test('how to go the other way stands under the label of the first three trains only', () => {
  const g = play();
  const one = g.seats[0]!;
  for (let i = 0; i < 3; i++) {
    g.stand(0, [1000, 1.6, 6], [1012, 2, 0]);
    g.run();
    assert.equal(g.under(), 'Look along the train the other way for direction W.');
    g.area.trainAction(one, 'drive');
    g.run();
    g.area.trainAction(one, 'jump');
    g.run(3);
    g.area.trainAction(one, 'drive');
    assert.ok(!one.ride);
  }
  g.stand(0, [1000, 1.6, 6], [1012, 2, 0]);
  g.run();
  assert.notEqual(g.label(), '');
  assert.equal(g.under(), '');
});

test('the destination is the next station, and after it the end of the line', () => {
  const g = play();
  g.trains.start(g.train, g.trains.nextStop(g.train, 1) ? 1 : -1);
  assert.equal(g.trains.destination(g.train), 'Bridge');
  let stood = false;
  for (let i = 0; i < 300 && g.trains.destination(g.train); i++) {
    g.run(1);
    stood ||= g.train.v === 0;
  }
  assert.ok(stood, 'the name stays until the train stands there');
  assert.equal(g.trains.destination(g.train), undefined);
});

test('a train that the other person has just sent away takes nobody', () => {
  const g = play(2);
  const two = g.seats[1]!;
  g.stand(1, [1000, 20, 25], [1000, 2, 0]);
  g.run();
  assert.notEqual(g.label(1), '');
  g.trains.list.splice(0);
  assert.equal(g.area.trainAction(two, 'drive'), true, 'nor into the vehicle');
  assert.ok(!two.ride);
});

test('a press that was for a train is known until the next frame: a second reader of the button leaves it alone', () => {
  const g = play(2);
  const one = g.seats[0]!;
  g.stand(0, [1000, 20, 25], [1000, 2, 0]);
  g.run();
  assert.equal(g.area.aimsAtTrain(one), true);
  assert.equal(g.area.usedKey(one), false);
  g.area.trainAction(one, 'drive');
  assert.equal(g.area.usedKey(one), true);
  assert.equal(g.area.usedKey(g.seats[1]!), false);
  g.run();
  assert.equal(g.area.usedKey(one), false);
});

test('from a garage under the ground no train is meant', () => {
  const g = play();
  g.goUnder();
  g.stand(0, [1000, 1.6, 6], [1000, 2, 0]);
  g.run(0.5);
  assert.equal(g.label(), '');
  assert.equal(g.area.trainAction(g.seats[0]!, 'drive'), false);
});

test('the speed of the train can be switched off, and is back at once', () => {
  const g = play();
  const one = g.seats[0]!;
  g.stand(0, [1000, 1.6, 6], [1012, 2, 0]);
  g.run();
  g.area.trainAction(one, 'drive');
  g.run(5);
  assert.ok(one.driveHud!.rideSpeed! > 1);
  g.shows.speed = false;
  g.run();
  assert.equal(one.driveHud!.rideSpeed, undefined);
  g.shows.speed = true;
  g.run();
  assert.ok(one.driveHud!.rideSpeed! > 1);
});

test('the line of keys fades out in a ride when nobody touches anything, not beside a train', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const g = play();
  const one = g.seats[0]!;
  const after = (ms: number) => ((now += ms), g.run(), g.shows.quiet);
  assert.equal(after(60000), false, 'near a train it helps to begin');
  g.stand(0, [1000, 1.6, 6], [1012, 2, 0]);
  g.run();
  g.area.trainAction(one, 'drive');
  assert.deepEqual([after(0), after(5900), after(200)], [false, false, true]);
  const said = g.lines.length;
  Object.assign(one.gamepad, { activeAt: now });
  assert.equal(after(16), false, 'the gamepad');
  assert.equal(after(6100), true);
  Object.assign(one.desktop, { activeAt: now });
  assert.equal(after(16), false, 'a key or the mouse');
  assert.equal(g.lines.length, said, 'the line itself is not written again');
  assert.equal(after(6100), true);
  g.shows.help = true;
  assert.deepEqual([after(16), after(20000)], [false, false], 'the full help is open');
  g.shows.help = false;
  assert.deepEqual([after(5900), after(200)], [false, true]);
  g.run(0.1, true);
  assert.equal(g.shows.quiet, false, 'a box is open');
  assert.deepEqual([after(16), after(6100)], [false, true], 'after it the line is there again for a while');
  g.area.trainAction(one, 'drive');
  assert.equal(after(16), false);
});

test('on the split screen each line fades on its own', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const g = play(2);
  for (const [i, s] of g.seats.entries()) {
    g.stand(i, [1000, 20, 25], [1000, 2, 0]);
    g.run();
    g.area.trainAction(s, 'drive');
  }
  g.run();
  const quiet = () => g.seats.map((_, i) => g.container.children[0]!.children[i]!.children[1]!.classList.contains('quiet'));
  now += 6100;
  Object.assign(g.seats[1]!.desktop, { activeAt: now });
  g.run();
  assert.deepEqual([quiet(), g.shows.quiet], [[true, false], false]);
});
