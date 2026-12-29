/** The way of a train over switches and borders, its motion, and the trains that wait, go, stop and stand in the way. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type InstancedMesh, Vector3 } from 'three';
import { RAILS_FORMAT, RAILS_VERSION, type RailPath, type RailsFile } from '../../tools/map/world/rails-format.ts';
import { placeOn, RailNet } from './rail-paths.ts';
import { routeThrough, speedLimit, standAt } from './rail-routes.ts';
import { brakeAt, motionAt, runOver } from './train-motion.ts';
import { TrainRide } from './train-ride.ts';
import { disposeTrainModels } from './train-models.ts';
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
    t.update(0, [eye], player);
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

  it('are drawn around two cameras, near each of them in the fine shape', () => {
    const w = world();
    const shown = (...eyes: Vector3[]) => {
      for (let i = 0; i < 100; i++) w.update(i, eyes, player);
      return w.root.children.filter((m) => m.visible).map((m) => `${m.name} ${(m as InstancedMesh).count}`).sort();
    };
    const [one, other] = [shown(eye), shown(new Vector3(600, 20, 5))];
    assert.ok(one.length && other.length);
    const count = (list: string[]) => list.reduce((n, s) => n + Number(s.split(' ').at(-1)), 0);
    assert.deepEqual(shown(eye, eye), one);
    assert.deepEqual(shown(eye, new Vector3(9e5, 20, 5)), one);
    assert.deepEqual(shown(new Vector3(9e5, 20, 5), eye), one);
    assert.deepEqual(shown(new Vector3(9e5, 20, 5)), []);
    const both = shown(eye, new Vector3(600, 20, 5));
    assert.equal(count(both), Math.max(count(one), count(other)));
    assert.notDeepEqual(both, one);
  });

  it('use a platform that the border of two blocks cuts', () => {
    // 260 m of platform, 100 m of it in the west
    const half = (x0: number, points: number[][], at: number, platform: [number, number]) => file(x0, [path(points)], [{ name: 'Border Halt', number: 9, stops: [{ path: 0, at, platform }] }]);
    const net = new RailNet([half(0, [[0, 0, 0], [4000, 0, 0]], 4000, [3900, 4000]), half(4000, [[0, 0, 0], [3000, 0, 0]], 30, [0, 160])]);
    assert.equal(routeThrough(net, 0, 3950).stops.length, 1);
    const w = new Trains(() => undefined);
    w.setNet(net);
    w.update(0, [new Vector3(4000, 5, 0)], { x: 4000, z: 0 });
    assert.ok(w.list.some((t) => t.kind === 'long-distance'), w.list.map((t) => t.kind).join());
  });

  it('start in a direction that has a way, name the next station there, and stop', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const dir = ([1, -1] as const).find((d) => w.canGo(long, d) && placeOn(long.route, long.s + d).x > placeOn(long.route, long.s).x)!;
    const x = placeOn(long.route, long.s).x;
    assert.equal(w.nextStop(long, dir), 'East End');
    assert.notEqual(w.nextStop(long, -dir as 1 | -1), 'East End');
    assert.ok(w.start(long, dir));
    w.update(60, [eye], player);
    const x1 = placeOn(long.route, long.s).x;
    assert.ok(x1 > x + 300);
    w.stop(long);
    w.update(200, [eye], player);
    assert.ok(!long.moving && placeOn(long.route, long.s).x > x1);
  });

  it('go on where the next block joins during the run', () => {
    const w = world([west]);
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const forward = placeOn(long.route, long.s + 1).x > placeOn(long.route, long.s).x;
    w.start(long, forward ? 1 : -1);
    w.update(40, [eye], player);
    const x = placeOn(long.route, long.s).x;
    w.setNet(new RailNet([west, east]));
    w.update(40, [eye], player);
    assert.ok(Math.abs(placeOn(long.route, long.s).x - x) < 0.01);
    w.update(2000, [eye], player);
    assert.ok(placeOn(long.route, long.s).x > 6800);
  });

  it('stay beside somebody else at the screen, far from the one whom they wait for', () => {
    const w = world();
    const [t] = w.list;
    t!.used = true;
    const at = placeOn(t!.route, t!.s);
    const beside = new Vector3(at.x, 20, at.z + 15);
    w.update(5, [eye, beside], { x: at.x + 20000, z: 0 });
    assert.ok(w.list.includes(t!));
    w.update(10, [eye, eye.clone().setX(at.x + 20500)], { x: at.x + 20500, z: 0 });
    const other = new Vector3(at.x + 20900, 20, 0);
    w.update(15, [other, other], { x: at.x + 20900, z: 0 });
    assert.ok(!w.list.includes(t!), 'and go when nobody is there');
  });

  it('do not run into each other', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    const regional = w.list.find((t) => t.kind === 'regional')!;
    // (one that somebody left there: a waiting one goes out of the way)
    regional.used = true;
    w.start(long, -1);
    for (let t = 0; t < 200; t += 0.25) w.update(t, [eye], player);
    assert.ok(!long.moving);
    assert.ok(long.end(-1).x > regional.end(1).x, 'before the other train');
  });

  it('find no waiting train in their way, wherever the player goes with them', () => {
    const w = world();
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    assert.ok(w.start(long, -1));
    assert.ok(!w.list.some((t) => t.kind === 'regional'), 'the one ahead is gone');
    for (let t = 0; t < 400 && long.moving; t += 0.25) {
      const p = long.end(-1);
      w.update(t, [new Vector3(p.x, 30, p.z)], p);
    }
    assert.ok(!long.moving && long.end(-1).x < 10, `at the end of the line: ${long.end(-1).x}`);
  });

  it('go back from the end of the line, and let one get off in a tunnel there', () => {
    // the line ends in a tunnel
    const w = world([file(0, [path([[0, 0, 0], [4000, 0, 0]], { spans: [[3000, 4000, 'tunnel']] })], [{ name: 'Upper Mill', stops: [{ path: 0, at: 2000, platform: [1880, 2120] }] }])]);
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    w.start(long, 1);
    const ride = new TrainRide(long, () => undefined);
    w.update(70, [eye], player);
    assert.ok(long.moving && long.end(1).x > 3100);
    assert.equal(ride.door(), undefined, 'not while it goes');
    w.update(900, [eye], player);
    assert.ok(!long.moving && long.end(1).x > 3990);
    const door = ride.door()!;
    assert.ok(door.x > 2950 && door.x < 3000, `${door.x}`);
    assert.ok(!w.start(long, 1) && w.goOn(long) && long.dir === -1);
  });

  it('brake once, evenly, and stand also when a block joins meanwhile', () => {
    const w = world([west]);
    const long = w.list.find((t) => t.kind === 'long-distance')!;
    w.start(long, 1);
    w.update(50, [eye], player);
    const v = long.v;
    assert.ok(v > 20);
    let hardest = 0;
    let t = 50;
    for (let last = v; long.moving && t < 200; last = long.v) {
      w.stop(long);
      if (t > 53 && t < 53.2) w.setNet(new RailNet([west, east]));
      w.update((t += 0.1), [eye], player);
      hardest = Math.max(hardest, (last - long.v) / 0.1);
    }
    assert.ok(t < 50 + (2.2 * v) / 1.2, `${t}`);
    assert.ok(hardest < 1.6, `${hardest}`);
    w.update(400, [eye], player);
    assert.equal(long.moving, false);
  });

  it('keep all cars where they are when a block joins while they are on a switch', () => {
    const w = world([west]);
    const t = w.list.find((q) => q.kind === 'regional')!;
    // its rear still on the track that joins at 1000 m, its middle on the other
    const route = routeThrough(new RailNet([west]), 1, 100);
    Object.assign(t, { route, s: 812, placed: NaN });
    t.place();
    const before = t.cars.map((c) => [c.x, c.z]);
    assert.ok(Math.abs(before.at(-1)![1]!) > 0.5 && Math.abs(before[0]![1]!) < 0.01);
    w.setNet(new RailNet([west, east]));
    t.place();
    t.cars.forEach((c, i) => assert.ok(Math.hypot(c.x - before[i]![0]!, c.z - before[i]![1]!) < 0.01, `car ${i}`));
    assert.ok(t.route.length > route.length + 2900);
  });

  it('get their shapes one a frame, and none without a station near', () => {
    disposeTrainModels();
    const w = new Trains(() => undefined);
    w.setNet(new RailNet([west]));
    const drawn = (x: number, n: number) => {
      for (let i = 0; i < n; i++) w.update(i / 60, [new Vector3(x, 20, 5)], { x, z: 5 });
      return w.root.children.length;
    };
    assert.equal(drawn(90_000, 20), 0);
    assert.equal(w.list.length, 0);
    assert.equal(drawn(1900, 5), 0);
    assert.ok(w.list.length && drawn(1900, 20) > 0);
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
    w.update(20, [eye], player);
    assert.ok(w.list.every((t) => t.moving && Math.abs(t.v) > 5));
    w.test(0, player);
    w.update(21, [eye], player);
    assert.equal(w.list.length, 2);
  });

  it('of a picture stand on the rails at their place, those of the game come back as they were', () => {
    const w = world();
    const own = [...w.list];
    const before = own.map((t) => [t.s, t.v]);
    const place = { kind: 'regional', x: 2500, y: 10, z: 0, dx: 1, dz: 0, speed: 12 } as const;
    w.showPicture([place, { ...place, x: 4500, y: 15, dx: -1 }, { ...place, z: 300 }, { ...place, x: 9000 }]);
    assert.equal(w.pictureMissing, 2, 'two have no rails there');
    assert.equal(w.list.length, 2);
    const at = () => w.list.map((t) => { const p = placeOn(t.route, t.s); return [Math.round(p.x), Math.round(p.dx), t.v]; });
    assert.deepEqual(at(), [[2500, 1, 12], [4500, -1, 12]], 'one looks the other way');
    w.update(5, [eye], player);
    w.update(9, [eye], player);
    assert.deepEqual(at(), [[2500, 1, 12], [4500, -1, 12]], 'and they do not move');
    w.showPicture(undefined);
    assert.deepEqual(w.list, own);
    assert.deepEqual(own.map((t) => [t.s, t.v]), before);
  });

  it('of a picture come when their rails are loaded', () => {
    const w = world([west]);
    w.showPicture([{ kind: 'regional', x: 5000, y: 20, z: 0, dx: 1, dz: 0, speed: 0 }]);
    assert.equal(w.pictureMissing, 1);
    w.setNet(new RailNet([west, east]));
    assert.deepEqual([w.pictureMissing, w.list.length], [0, 1]);
    w.showPicture(undefined);
    assert.equal(w.list.length, 2);
  });
});
