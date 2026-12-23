/** The way of a train over switches and borders, its motion, and the trains that wait, go, stop and stand in the way. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { RAILS_FORMAT, RAILS_VERSION, type RailPath, type RailsFile } from '../../tools/map/world/rails-format.ts';
import { placeOn, RailNet } from './rail-paths.ts';
import { routeThrough, speedLimit, standAt } from './rail-routes.ts';
import { brakeAt, motionAt, runOver } from './train-motion.ts';
import { TrainRide } from './train-ride.ts';
import { Trains } from './trains.ts';

const path = (points: number[][], o: Partial<RailPath> = {}): RailPath => ({ points: points.flat().map((v) => Math.round(v * 100)), kind: 'main', spans: [], switches: [], ...o });
const file = (x0: number, paths: RailPath[], stations: RailsFile['stations'] = []): RailsFile => ({ format: RAILS_FORMAT, version: RAILS_VERSION, x0, z0: 0, paths, stations });

/** A straight line of 4 km with two stations, a second track that joins it at 1000 m, and the next block from 4000 m on, drawn the other way. */
const west = file(
  0,
  [
    path([[0, 0, 0], [2000, 10, 0], [4000, 10, 0]], { switches: [1000], spans: [[3000, 3400, 'tunnel']] }),
    path([[200, 2, 40], [700, 5, 20], [1000, 5, 0]]),
  ],
  [
    { name: 'Upper Mill', stops: [{ path: 0, at: 2000, platform: [1880, 2120] }] },
    { name: 'Lower Mill', stops: [{ path: 0, at: 600, platform: [550, 650] }] },
  ],
);
const east = file(4000, [path([[3000, 40, 0], [0, 10, 0]])], [{ name: 'East End', stops: [{ path: 0, at: 1000, platform: [850, 1150] }] }]);

describe('the way of a train', () => {
  it('goes over a switch and the border of a block, in one direction', () => {
    const r = routeThrough(new RailNet([west, east]), 1, 100);
    assert.deepEqual(r.parts.map((p) => p.track), [1, 0, 2]);
    assert.ok(Math.abs(r.start - 100) < 0.01);
    const x = [...r.x];
    assert.ok(x.every((v, i) => !i || v > x[i - 1]!));
    assert.equal(x.at(-1), 7000);
    assert.deepEqual(r.stops.map((s) => s.name), ['Upper Mill', 'East End']);
    // the station of the second block lies 2000 m into it, seen from here
    assert.ok(Math.abs(placeOn(r, r.stops[1]!.at).x - 6000) < 0.1);
    assert.equal(r.spans[0]![2], 'tunnel');
    assert.ok(Math.abs(placeOn(r, r.spans[0]![0]).x - 3000) < 0.1);
  });

  it('gives a place between the switches, or none', () => {
    const route = { length: 1000, switches: [100, 500] };
    const at = (length: number) => standAt(route, { name: 'A', at: 200, platform: [120, 280] }, length);
    assert.equal(at(60), 200);
    assert.equal(at(200), 240);
    assert.equal(at(330), undefined);
  });

  it('is slower in a curve', () => {
    const net = new RailNet([file(0, [path(Array.from({ length: 200 }, (_, i) => [300 * Math.sin(i / 40), 0, 300 - 300 * Math.cos(i / 40)]))])]);
    const v = speedLimit(net.tracks[0]!, 0, 1400, 40);
    assert.ok(Math.abs(v - Math.sqrt(1.6 * 300)) < 1, `${v}`);
  });
});

describe('the motion of a train', () => {
  const rules = { speedUp: 0.5, brake: 0.5, wait: 20, limit: () => 30 };
  it('starts and stops smoothly at each stop, never jumps and never goes back', () => {
    const run = runOver(100, [2100, 2400], rules);
    let last = motionAt(run, 0);
    assert.deepEqual([last.s, last.v], [100, 0]);
    let waited = 0;
    for (let t = 0.1; t < 250; t += 0.1) {
      const m = motionAt(run, t);
      assert.ok(m.s >= last.s - 1e-9 && m.s - last.s <= 3.01);
      assert.ok(Math.abs(m.v - last.v) <= 0.1 * 0.6);
      assert.ok(Math.abs((m.s - last.s) / 0.1 - (m.v + last.v) / 2) < 0.02);
      if (m.standing && Math.abs(m.s - 2100) < 1e-6) waited += 0.1;
      last = m;
    }
    assert.ok(Math.abs(waited - 20) < 0.3);
    assert.deepEqual([last.s, last.done], [2400, true]);
  });

  it('brakes from the speed it has, against the way too', () => {
    const run = runOver(3000, [0], rules);
    const m = motionAt(run, 70);
    assert.equal(m.v, -30);
    const stop = brakeAt(run, 70, 1);
    assert.deepEqual([motionAt(stop, 0).s, motionAt(stop, 0).v], [m.s, -30]);
    const end = motionAt(stop, 200);
    assert.ok(end.done && Math.abs(m.s - end.s - 450) < 1e-6);
  });
});

describe('the trains', () => {
  const player = { x: 1900, z: 5 };
  const eye = new Vector3(1900, 20, 5);
  const world = (files = [west, east]): Trains => {
    const t = new Trains(() => undefined);
    t.setNet(new RailNet(files));
    t.update(0, eye, player);
    return t;
  };

  it('wait at the nearest stations, clear of the switches, on different places', () => {
    const { list } = world();
    assert.deepEqual(list.map((t) => t.kind).sort(), ['long-distance', 'regional']);
    const long = list.find((t) => t.kind === 'long-distance')!;
    assert.ok(Math.abs(placeOn(long.route, long.s).x - 2000) < 1);
    const regional = list.find((t) => t.kind === 'regional')!;
    assert.ok(Math.abs(placeOn(regional.route, regional.s).x - 600) < 1);
  });

  it('use a platform that the border of two blocks cuts', () => {
    // 260 m of platform, 100 m of it in the west
    const half = (x0: number, points: number[][], at: number, platform: [number, number]) => file(x0, [path(points)], [{ name: 'Border Halt', number: 9, stops: [{ path: 0, at, platform }] }]);
    const net = new RailNet([half(0, [[0, 0, 0], [4000, 0, 0]], 4000, [3900, 4000]), half(4000, [[0, 0, 0], [3000, 0, 0]], 30, [0, 160])]);
    assert.equal(routeThrough(net, 0, 3950).stops.length, 1);
    const w = new Trains(() => undefined);
    w.setNet(net);
    w.update(0, new Vector3(4000, 5, 0), { x: 4000, z: 0 });
    assert.ok(w.list.some((t) => t.kind === 'long-distance'), w.list.map((t) => t.kind).join());
  });

  it('start at one of their ends in its direction, and stop', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const tip = long.end(1);
    const cab = w.cabAt({ x: tip.x + 5, y: tip.y, z: tip.z + 3 })!;
    assert.equal(cab.train, long);
    assert.equal(w.cabAt({ x: 2000, y: tip.y, z: 3 }), undefined);
    const x = placeOn(long.route, long.s).x;
    assert.ok(w.start(long, cab.dir));
    w.update(60, eye, player);
    const x1 = placeOn(long.route, long.s).x;
    assert.ok(x1 > x + 300);
    w.stop(long);
    w.update(200, eye, player);
    assert.ok(!long.moving && placeOn(long.route, long.s).x > x1);
  });

  it('go on where the next block joins during the run', () => {
    const w = world([west]);
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const forward = placeOn(long.route, long.s + 1).x > placeOn(long.route, long.s).x;
    w.start(long, forward ? 1 : -1);
    w.update(40, eye, player);
    const x = placeOn(long.route, long.s).x;
    w.setNet(new RailNet([west, east]));
    w.update(40, eye, player);
    assert.ok(Math.abs(placeOn(long.route, long.s).x - x) < 0.01);
    w.update(2000, eye, player);
    assert.ok(placeOn(long.route, long.s).x > 6800);
  });

  it('do not run into each other', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const regional = w.list.find((t) => t.kind === 'regional')!;
    w.start(long, -1);
    for (let t = 0; t < 200; t += 0.25) w.update(t, eye, player);
    assert.ok(!long.moving);
    assert.ok(long.end(-1).x > regional.end(1).x, 'before the other train');
  });

  it('stop a car at the side and at the end, and let it pass when they are off', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const at = (x: number, z: number) => w.pushOut(new Vector3(x, 10.5, z), new Vector3(x, 11.5, z), 0.9);
    const side = at(2000, 2)!;
    assert.ok(Math.abs(side.x) < 1e-6 && Math.abs(side.z - 0.35) < 0.02);
    const tip = long.end(1).x;
    assert.ok(at(tip + 0.5, 0)!.x > 0);
    assert.equal(at(2000, 4), undefined);
    w.enabled = false;
    assert.equal(at(2000, 2), undefined);
  });

  it('are followed by a camera behind the front car, over the ground', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const pose = new TrainRide(long, () => 0).camera(0.016, 0, 0);
    const tip = long.end(1);
    assert.ok(pose.x < tip.x && pose.y > tip.y + 6);
    assert.ok(new TrainRide(long, () => 100).camera(0.016, 0, 0).y >= 102);
    // it looks to the front car
    assert.ok(Math.abs(pose.x - Math.sin(pose.yaw) * 32 * Math.cos(-pose.pitch) - tip.x) < 0.1);
  });

  it('come in any number for a performance test, all moving', () => {
    const w = world();
    assert.equal(w.test(3, player), 3);
    w.update(20, eye, player);
    assert.ok(w.list.every((t) => t.moving && Math.abs(t.v) > 5));
    w.test(0, player);
    w.update(21, eye, player);
    assert.equal(w.list.length, 2);
  });
});
