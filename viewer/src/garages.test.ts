import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3, type Mesh } from 'three';
import { GARAGE_LIMITS } from '../../tools/object/garage-format.ts';
import { Driving } from './drive.ts';
import { flightsOf, frameOf, insideRings, onCircle, openingsOf, ringOf, spiralOf, stairFrame, type Garage, type RoundRamp } from './garage.ts';
import { Garages } from './garages.ts';
import { EYE_HEIGHT, nearOf } from './game-seat.ts';
import { RoadNetwork } from './roadnet.ts';
import { VIEW_ANGLE, viewAngle } from './split-layout.ts';
import type { TrainRide } from './train-ride.ts';
import { Walker } from './walker.ts';
import { CompositeWorld } from './world.ts';

const load = (name: string): Garage => JSON.parse(readFileSync(new URL(`../public/models/garages/${name}.json`, import.meta.url), 'utf8')) as Garage;

/** A garage under ground that falls a little to the south, with a car and a walker. */
function scene(name: string, change?: (g: Garage) => Garage) {
  const g = change ? change(load(name)) : load(name);
  const origin = { e0: g.at[0], n0: g.at[1] };
  const frame = frameOf(g, origin);
  const round = g.ramps.find((r) => r.kind === 'round');
  // the ground of a real map sinks into a real ramp, already before its wall
  const terrain = (x: number, z: number): number => {
    const [lx, ly] = frame.toLocal(x, z);
    const dip = round ? 2.5 * Math.min(1, Math.max(0, (15.5 - Math.hypot(lx, ly)) / 4)) * Math.min(1, Math.max(0, (lx + 1) / 4)) * Math.min(1, Math.max(0, (10 - ly) / 3)) : 0;
    return g.height + 0.1 - 0.004 * z + 0.002 * x - dip;
  };
  const garages = new Garages([g], origin, terrain);
  const world = new CompositeWorld();
  const big = { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } };
  world.add({ name: 'terrain', box: big, make: () => ({ pushOut: () => undefined, groundAt: (x, z, from, depth) => (garages.hidesTerrain(x, z) || terrain(x, z) > from || terrain(x, z) < from - depth ? undefined : terrain(x, z)) }) });
  world.add(garages.part());
  // a building over all of it, its floor a little above the street, but not over the ramp: no roof for who is in the garage
  const floorAbove = (x: number, z: number, from: number, depth: number): number | undefined => (garages.hidesTerrain(x, z) || terrain(x, z) + 0.3 > from || terrain(x, z) + 0.3 < from - depth ? undefined : terrain(x, z) + 0.3);
  const d = new Driving({ roads: new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [-200, 0, -60, 200, 0, -60] }]), terrainHeightAt: terrain, obstacles: { pushOut: () => undefined }, underground: garages, roofs: { groundAt: floorAbove } });
  return { g, garages, terrain, world, d, ...frame };
}
type Scene = ReturnType<typeof scene>;

/** Drives the car along points of the garage's frame; every step must be smooth and never touch a wall. */
function drive(s: Scene, points: readonly (readonly [number, number])[], speed = 4): { lowest: number; hits: number; jump: number } {
  const car = s.d.car;
  const way = points.map(([x, y]) => s.toWorld(x, y));
  let [i, hits, jump, lowest] = [1, 0, 0, Infinity];
  for (let n = 0; n < 60 * 240 && i < way.length; n++) {
    const p = car.position;
    const [tx, tz] = way[i]!;
    if (Math.hypot(tx - p.x, tz - p.z) < 1.8) {
      i++;
      continue;
    }
    const want = Math.atan2(-(tx - p.x), -(tz - p.z));
    const off = Math.atan2(Math.sin(want - car.yaw), Math.cos(want - car.yaw));
    const before = p.y;
    car.update(1 / 60, { throttle: car.speed < speed ? 0.6 : -0.1, steer: Math.max(-1, Math.min(1, -off * 3)), handbrake: false, lean: 0 });
    if (car.hit) hits++;
    jump = Math.max(jump, Math.abs(p.y - before));
    lowest = Math.min(lowest, p.y);
    const { x, y, z } = s.d.camera(1 / 60);
    if (s.garages.holds(p.x, p.y, p.z)) assert.ok(s.garages.sight(new Vector3(p.x, p.y + 1.1, p.z), new Vector3(x, y, z)) > 0.99, `the camera is behind a wall at ${s.toLocal(p.x, p.z)}`);
  }
  assert.equal(i, way.length, `the car stands at ${s.toLocal(car.position.x, car.position.z).map((v) => v.toFixed(1))}, ${(car.position.y - s.g.height).toFixed(2)} m, on its way to ${points[i]}`);
  return { lowest, hits, jump };
}
const put = (s: Scene, [x, y]: readonly [number, number], [tx, ty]: readonly [number, number]) => {
  const [a, b] = [s.toWorld(x, y), s.toWorld(tx, ty)];
  s.d.placeAt(a[0], a[1], Math.atan2(-(b[0] - a[0]), -(b[1] - a[1])));
};
const circle = (r: number, from: number, to: number, step = 12): [number, number][] => Array.from({ length: Math.floor(Math.abs(to - from) / step) + 1 }, (_, i) => {
  const a = ((from + Math.sign(to - from) * step * i) * Math.PI) / 180;
  return [r * Math.cos(a), r * Math.sin(a)];
});

test('a car drives down a straight ramp, around the hall and out again', () => {
  const s = scene('straight');
  const way = [[32, 0], [24, 0], [12, 0], [0, 0], [-20, 0], [-40, 0]] as const;
  put(s, way[0], way[1]);
  const down = drive(s, way);
  assert.ok(Math.abs(down.lowest - (s.g.height - 3.2)) < 0.03, `${down.lowest - s.g.height}`);
  assert.equal(down.hits, 0);
  assert.ok(down.jump < 0.03, `${down.jump}`);
  put(s, [32, 0], [40, 0]);
  s.d.car.place(...s.toWorld(-30, 0), Math.atan2(-(s.toWorld(1, 0)[0] - s.toWorld(0, 0)[0]), -(s.toWorld(1, 0)[1] - s.toWorld(0, 0)[1])), s.g.height - 2.9);
  assert.ok(s.d.car.position.y < s.g.height - 3);
  const up = drive(s, [[-30, 0], [-15, 0], [0, 0], [12, 0], [24, 0], [34, 0]]);
  assert.equal(up.hits, 0);
  assert.ok(up.jump < 0.03);
  assert.ok(Math.abs(s.d.car.position.y - s.terrain(s.d.car.position.x, s.d.car.position.z)) < 0.03);
});

test('a car gets through the narrowest, steepest and lowest ways in that the check of objects allows', () => {
  const { slope, lane, footClear, footSlope, clear: [clear] } = GARAGE_LIMITS;
  for (const steep of [0.05, 0.1, slope]) {
    const top = 3.2 / steep + 3;
    const s = scene('straight', (g) => ({ ...g, floors: [{ ...g.floors[0]!, clear: footClear + footSlope * steep }], ramps: [{ kind: 'straight', from: [top, 0], to: [0, 0], width: lane, floor: 0 }] }));
    const way = [[top + 8, 0], [top, 0], [0, 0], [-40, 0]] as const;
    put(s, way[0], way[1]);
    assert.equal(drive(s, way).hits, 0, `${steep}`);
  }
  const s = scene('lugano-piazza-castello', (g) => ({ ...g, floors: g.floors.map((f) => ({ ...f, clear })) }));
  const way: [number, number][] = [[-22, 9.6], [-15, 10], [-12, 7.5], ...circle(11.4, 160, 440), [-6, 11], [-14, 9], [-24, 8]];
  put(s, way[0]!, way[1]!);
  assert.equal(drive(s, way).hits, 0);
});

test('a car drives on the outer lane to both floors, and out on the inner lane', () => {
  const s = scene('lugano-piazza-castello');
  const [first, second] = s.g.floors.map((f) => s.g.height - f.depth);
  const into: [number, number][] = [[-22, 9.6], [-15, 10], [-12, 7.5], ...circle(11.4, 160, 440)];
  put(s, into[0]!, into[1]!);
  const one = drive(s, [...into, [-6, 11], [-14, 9], [-24, 8], [-60, 8]]);
  assert.equal(one.hits, 0);
  assert.ok(one.jump < 0.03, `${one.jump}`);
  assert.ok(Math.abs(s.d.car.position.y - first!) < 0.03, `${s.d.car.position.y - s.g.height}`);
  put(s, into[0]!, into[1]!);
  const two = drive(s, [...into, ...circle(11.4, 452, 800), [-6, 11], [-14, 9], [-24, 8], [-60, 8], [-88, 8], [-97, 0], [-88, -8], [-60, -8], [-27, -8], [-20.5, -5], [-19.5, 0], [-18, 4.5], [-13, 6.9], ...circle(7.4, 850, 160), [-8.5, 6], [-9, 14]]);
  assert.ok(Math.abs(two.lowest - second!) < 0.03, `${two.lowest - s.g.height}`);
  assert.ok(two.hits < 15, `${two.hits}`);
  assert.ok(two.jump < 0.03, `${two.jump}`);
  assert.ok(Math.abs(s.d.car.position.y - s.terrain(s.d.car.position.x, s.d.car.position.z)) < 0.03);
});

test('a round ramp that is open all around: no wheel falls or jumps at the door of a hall', () => {
  // the outline of the hall leaves the circle between two of its steps, where a hairline gap was
  const open = (rim: number, to: number, floors: number) => (g: Garage): Garage => ({
    ...g,
    ramps: g.ramps.map((r) => ({ ...(r as RoundRamp), street: undefined, rim })),
    floors: g.floors.slice(0, floors).map((f) => ({ ...f, outline: f.outline.map((p) => ('around' in p ? { ...p, from: 360 - to, to } : p)) })),
  });
  for (const rim of [0, 2.5]) for (const to of [90, 88, 91.7]) for (const floors of [1, 2]) {
    const s = scene('lugano-piazza-castello', open(rim, to, floors));
    const { around, outside } = s.g.ramps[0] as RoundRamp;
    for (const f of s.g.floors) {
      const y = s.g.height - f.depth;
      // (at less than `to` the rock is behind the wall: a wheel there stays as high as the others)
      for (let a = 82; a < 156; a += 0.31) for (let r = outside - 0.05; r < outside + 0.03; r += 0.002) {
        const [x, z] = s.toWorld(...onCircle(around, r, a));
        const ground = s.garages.groundAt(x, z, y, s.terrain(x, z))!;
        assert.ok(Math.abs(ground - y) < 0.05, `rim ${rim}, hall to ${to}: ${(ground - y).toFixed(2)} m at ${a.toFixed(1)} degrees, ${r.toFixed(3)} m`);
      }
    }
  }
  // angles below 0, with a corner of the hall between two steps (it is on the other side of the ramp then)
  const below = scene('lugano-piazza-castello', (g) => ({
    ...g,
    stairs: [],
    ramps: g.ramps.map((r) => ({ ...(r as RoundRamp), street: undefined, rim: 0, landing: [-100, -20] as [number, number] })),
    floors: g.floors.map((f) => ({ depth: f.depth, clear: f.clear, outline: [[60, -30], [60, 0], [13.6, 0], { around: [0, 0], radius: 13.6, from: 0, to: -88 }, [0.4746, -30]] })),
  }));
  for (const f of below.g.floors) for (let a = -86; a < -22; a += 0.31) for (let r = 13.55; r < 13.63; r += 0.002) {
    const [x, z] = below.toWorld(...onCircle([0, 0], r, a));
    const y = below.g.height - f.depth;
    assert.ok(Math.abs(below.garages.groundAt(x, z, y, below.terrain(x, z))! - y) < 0.05, `a fall at ${a.toFixed(1)} degrees, ${r.toFixed(3)} m`);
  }
  const s = scene('lugano-piazza-castello', open(2.5, 91.7, 2));
  const way: [number, number][] = [[9, 21], [0, 17], [-5, 13], [-9, 7.5], ...circle(11.4, 160, 428), [-1.5, 12.2], [-6, 14], [-14, 11], [-24, 8]];
  put(s, way[0]!, way[1]!);
  const { jump, lowest } = drive(s, way);
  assert.ok(jump < 0.03, `${jump}`);
  assert.ok(Math.abs(lowest - (s.g.height - s.g.floors[0]!.depth)) < 0.03, `${lowest - s.g.height}`);
});

test('a straight ramp that ends 4 cm before its hall has a floor there', () => {
  const s = scene('straight', (g) => ({ ...g, ramps: g.ramps.map((r) => (r.kind === 'straight' ? { ...r, to: [r.to[0] + 0.04, r.to[1]] as [number, number] } : r)) }));
  const r = s.g.ramps[0]!;
  assert.ok(r.kind === 'straight');
  const y = s.g.height - s.g.floors[r.floor]!.depth;
  for (let x = -0.2; x < 0.2; x += 0.003) {
    const [wx, wz] = s.toWorld(r.to[0] + x, r.to[1]);
    const floor = s.world.groundAt(wx, wz, y + 0.5, 3);
    assert.ok(floor !== undefined && Math.abs(floor - y) < 0.05, `${x.toFixed(3)}: ${floor}`);
  }
});

test('a motorbike drives slowly down the stairs into the hall, and up again to the street', () => {
  const s = scene('lugano-piazza-castello');
  s.d.kind = 'bike';
  const bike = s.d.bike;
  for (const stair of s.g.stairs!) {
    const turn = stairFrame(stair);
    const [x0, y0] = stair.at;
    const y1 = y0 + stair.size[1];
    const [flight, door] = [x0 + stair.size[0] / 4, x0 + stair.size[0] / 2];
    /** Rides at about 10 km/h along points of the stairs, slower in the turn, and gives the height at the end. */
    const ride = (points: [number, number][], from: number): number => {
      const way = points.map((p) => turn(p));
      const ends = way.map(([x, y]) => s.toWorld(x, y));
      const [[ax, az], [bx, bz]] = [ends[0]!, ends[1]!];
      s.d.placeAt(ax, az, Math.atan2(ax - bx, az - bz), s.g.height + from);
      let i = 1;
      for (let n = 0; n < 60 * 30 && i < ends.length; n++) {
        const p = bike.position;
        const [tx, tz] = ends[i]!;
        if (Math.hypot(tx - p.x, tz - p.z) < (i === ends.length - 1 ? 1.5 : 0.7)) {
          i++;
          continue;
        }
        const want = Math.atan2(p.x - tx, p.z - tz);
        const off = Math.atan2(Math.sin(want - bike.yaw), Math.cos(want - bike.yaw));
        const speed = Math.abs(off) > 0.5 ? 1.2 : 2.8;
        bike.update(1 / 60, { throttle: bike.speed < speed ? 0.8 : bike.speed > speed + 1 ? -0.5 : 0, steer: Math.max(-1, Math.min(1, -off * 3)), handbrake: false, lean: 0 });
        assert.ok(!bike.crash, `the motorbike falls at ${s.toLocal(p.x, p.z).map((v) => v.toFixed(1))}`);
      }
      assert.equal(i, ends.length, `the motorbike stands at ${s.toLocal(bike.position.x, bike.position.z).map((v) => v.toFixed(1))}, ${(bike.position.y - s.g.height).toFixed(2)} m`);
      return bike.position.y - s.g.height;
    };
    const floor = -s.g.floors[0]!.depth;
    const down = ride([[flight, y0 - 7], [flight, y0 + 1], [flight, y1 - 1.1], [door, y1 - 0.6], [door, y1 + 5]], 0);
    assert.ok(Math.abs(down - floor) < 0.1, `in the hall at ${down.toFixed(2)} m`);
    // (from the landing, straight up)
    const street = ride([[flight, y1 - 0.9], [flight, y0 + 1], [flight, y0 - 6]], floor);
    assert.ok(Math.abs(street) < 0.5, `on the street at ${street.toFixed(2)} m`);
  }
});

test('a person walks down the stairs to both floors, along the hall, and out by the ramp', () => {
  const s = scene('lugano-piazza-castello');
  const walker = new Walker(s.world);
  const go = (points: readonly (readonly [number, number])[]) => {
    for (const [x, y] of points) {
      const [tx, tz] = s.toWorld(x, y);
      for (let n = 0; n < 60 * 90 && Math.hypot(tx - walker.position.x, tz - walker.position.z) > 0.1; n++) {
        const [dx, dz] = [tx - walker.position.x, tz - walker.position.z];
        const l = Math.max(Math.hypot(dx, dz), 0.025) / 0.025;
        walker.step(1 / 60, dx / l, dz / l);
      }
      assert.ok(Math.hypot(tx - walker.position.x, tz - walker.position.z) < 0.2, `the person stands at ${s.toLocal(walker.position.x, walker.position.z).map((v) => v.toFixed(1))}, ${(walker.position.y - s.g.height).toFixed(2)} m, on the way to ${x}, ${y}`);
    }
  };
  const [x, z] = s.toWorld(-27.3, -6);
  walker.teleport(x, s.terrain(x, z) + 0.05, z);
  go([[-27.3, -4], [-27.3, 4.2], [-25.7, 4.2], [-25.7, 6.5]]);
  assert.ok(Math.abs(walker.position.y - (s.g.height - 3.5)) < 0.02);
  go([[-25.7, 4.2], [-24.1, 4.1], [-24.1, -2.5], [-25.7, -2.5], [-25.7, -7]]);
  assert.ok(Math.abs(walker.position.y - (s.g.height - 6.5)) < 0.02);
  // up again by the other stairs, that are turned around
  go([[-60, -8], [-97, -8], [-97, 6], [-90.8, 6], [-90.8, 2.1], [-92.1, 2.1], [-92.1, -4.8]]);
  assert.ok(Math.abs(walker.position.y - (s.g.height - 3.5)) < 0.02);
  go([[-89.5, -4.8], [-89.5, 5]]);
  assert.ok(Math.abs(walker.position.y - s.terrain(walker.position.x, walker.position.z)) < 0.05);
  // down once more, and out on foot by the ramp
  go([[-89.5, -4.8], [-90.8, -4.8], [-90.8, -8], [-60, -8]]);
  go([[-20, -7], [-20, 6.4], [-13, 6.4], ...circle(6.7, 140, -205, 10), [-8.5, 6], [-9, 14]]);
  assert.ok(Math.abs(walker.position.y - s.terrain(walker.position.x, walker.position.z)) < 0.05);
});

test('the street over the garage and the ground beside it stay as they are', () => {
  const s = scene('lugano-piazza-castello');
  for (const [x, y] of [[0, 10], [-50, 12], [-50, 0], [-15, 9], [20, 0], [-80, 14]] as const) {
    const [wx, wz] = s.toWorld(x, y);
    const top = s.terrain(wx, wz);
    assert.equal(s.garages.hidesTerrain(wx, wz), false);
    assert.equal(s.garages.groundAt(wx, wz, top, top), top);
    assert.equal(s.garages.groundAt(wx, wz, 1e5, top), top);
    assert.equal(s.d.groundAt(wx, wz, top), top);
  }
  const [far, z] = s.toWorld(400, 0);
  assert.equal(s.garages.groundAt(far, z, 0, 12), 12);
});

test('every place on the two floors has its full height, and each turn of the ramp too', () => {
  const s = scene('lugano-piazza-castello');
  s.garages.hidesTerrain(...s.toWorld(-2, -8));
  for (const f of s.g.floors) for (let x = -105; x < -15; x += 3.7) for (const y of [-14, -8, 8, 14]) {
    const [wx, wz] = s.toWorld(x, y);
    const floor = s.g.height - f.depth;
    assert.ok(Math.abs(s.garages.groundAt(wx, wz, floor, s.terrain(wx, wz))! - floor) < 1e-3, `${x} ${y}`);
    assert.ok(Math.abs(s.garages.ceilingAt(wx, wz, floor + 0.5)! - floor - f.clear) < 1e-3, `${x} ${y}`);
  }
  const ramp = s.g.ramps[0] as RoundRamp;
  const spiral = spiralOf(ramp, s.g.floors);
  for (let a = spiral.start + 1; a < spiral.end; a += 3.3) for (const r of [5, 7, 9.5, 11.4, 13]) {
    const [x, y] = [r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180)];
    if (a < 190 && y > 7) continue;
    const [wx, wz] = s.toWorld(x, y);
    const h = s.g.height - spiral.depthAt(a);
    const floor = s.garages.groundAt(wx, wz, h + 0.2, s.terrain(wx, wz))!;
    assert.ok(Math.abs(floor - h) < (a < 207 ? 0.35 : 0.05), `${a} ${r}: ${floor - h}`);
    const roof = s.garages.ceilingAt(wx, wz, floor + 0.5);
    assert.ok(roof === undefined || roof - floor > 2.3, `${a} ${r}: ${roof! - floor} m`);
    // (the nose of a car at the walls: nothing hangs into the lane)
    if (r === 11.4 && a < spiral.end - 6) assert.equal(s.garages.push(wx, floor, wz, 0.95), undefined, `${a}`);
  }
});

test('two cameras have their own hole, and far away there is none', () => {
  const s = scene('lugano-piazza-castello');
  s.garages.update([{ x: 0, z: 0 }, { x: 5000, z: 0 }]);
  s.garages.aim(0);
  assert.equal(s.garages.uniforms.vtHoleN.value, openingsOf(s.g).flat().length);
  s.garages.aim(1);
  assert.equal(s.garages.uniforms.vtHoleN.value, 0);
  assert.equal(insideRings(openingsOf(s.g), 0, -8), true);
});

test('one gets out of a car in a garage, and into it again where it stands', () => {
  const s = scene('lugano-piazza-castello');
  const [x, z] = s.toWorld(-40, 8);
  const floor = s.g.height - 3.5;
  s.garages.hidesTerrain(...s.toWorld(0, -8));
  const walker = new Walker(s.world);
  walker.teleport(x, floor + 0.05, z);
  assert.equal(s.d.enter(walker, 0), undefined);
  assert.ok(Math.abs(s.d.car.position.y - floor) < 0.02, 'the car comes to the person, not to the street');
  s.d.exit(walker);
  assert.ok(Math.abs(walker.position.y - floor) < 0.3);
  assert.ok(Math.hypot(walker.position.x - x, walker.position.z - z) > 1);
  const parked = s.d.car.position.clone();
  walker.teleport(...([s.toWorld(-60, 8)].map(([a, b]) => [a, floor + 0.05, b] as const)[0]!));
  s.d.enter(walker, 1);
  assert.ok(s.d.car.position.distanceTo(parked) < 0.05);
});

/** A third floor, and the lanes meet the floors somewhere else. */
const deeper = (g: Garage): Garage => ({
  ...g,
  floors: [...g.floors, { ...g.floors[1]!, depth: 9.7 }],
  ramps: g.ramps.map((r) => (r.kind === 'round' ? { ...r, landing: [91, 171] as const } : r)) as Garage['ramps'],
});

/** The lower floor goes only around a part of the ramp. */
const ringFloor = (g: Garage): Garage => ({ ...g, stairs: [], floors: [g.floors[0]!, { depth: 6.5, clear: 2.5, outline: [{ around: [0, 0], radius: 13.6, from: 212, to: 77 }, { around: [0, 0], radius: 20, from: 77, to: 212 }] }] });

for (const [name, change, how] of [['straight'], ['lugano-piazza-castello'], ['lugano-piazza-castello', deeper, ' with a third floor'], ['lugano-piazza-castello', ringFloor, ' with a floor around a part of the ramp']] as const)
  test(`from every place in ${name}${how ?? ''} one sees out only through an opening`, () => {
    const s = scene(name, change);
    const openings = openingsOf(s.g);
    s.garages.hidesTerrain(...s.toWorld(-2, -8));
    const from: [number, number, number][] = [];
    // (the steps are solid: on them one stands higher)
    const inStairs = (x: number, y: number) => (s.g.stairs ?? []).some((t) => x > t.at[0] && x < t.at[0] + t.size[0] && y > t.at[1] && y < t.at[1] + t.size[1]);
    for (const t of s.g.stairs ?? []) {
      const turn = stairFrame(t);
      for (const { box: [x0, y0, x1, y1], down, from: top, to } of flightsOf(t, s.g.floors)) for (const w of [0.1, 0.5, 0.9]) {
        const [x, y] = turn([(x0 + x1) / 2, down === 1 ? y0 + (y1 - y0) * w : y1 - (y1 - y0) * w]);
        from.push([x, y, top + (to - top) * w]);
      }
    }
    for (const f of s.g.floors) {
      const ring = ringOf(f.outline);
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      for (let x = Math.min(...xs) + 1.3; x < Math.max(...xs); x += 4.1) for (let y = Math.min(...ys) + 1.1; y < Math.max(...ys); y += 3.7) if (insideRings([ring], x, y) && !inStairs(x, y)) from.push([x, y, f.depth]);
    }
    for (const r of s.g.ramps)
      if (r.kind === 'round') {
        const spiral = spiralOf(r, s.g.floors);
        for (let a = r.top[1] + 90; a < spiral.end; a += 17) for (const radius of [6.7, 11.4]) from.push([...onCircle(r.around, radius, a), spiral.depthAt(a)]);
      }
    assert.ok(from.length > 50);
    const out: string[] = [];
    for (const [x, y, depth] of from) for (const eye of [0.4, 1.7]) {
      const [wx, wz] = s.toWorld(x, y);
      const h = s.g.height - depth + eye;
      if (h > s.g.height - 0.3 && insideRings(openings, x, y)) continue; // the head is out
      for (let turn = 0; turn < 360; turn += 7) for (const tilt of [-0.4, -0.12, 0, 0.12, 0.5]) {
        const [dx, dy] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        const [tx, tz] = s.toWorld(x + dx * 300, y + dy * 300);
        if (s.garages.sight(new Vector3(wx, h, wz), new Vector3(tx, h + tilt * 300, tz)) < 1) continue;
        // where it comes to the height of the ground
        const far = tilt > 0 ? (s.g.height - h) / tilt : 0;
        if (tilt > 0 && insideRings(openings, x + dx * far, y + dy * far)) continue;
        out.push(`${[x, y, depth].map((v) => v.toFixed(1))} +${eye}, ${turn}° ${tilt}`);
      }
    }
    assert.equal(out.length, 0, `${out.length} lines of sight, such as ${out.slice(0, 6).join(' | ')}`);
  });

for (const change of [undefined, deeper]) test(`nobody drives or walks from a floor below the lanes of a round ramp${change ? ', also with a third floor' : ''}`, () => {
  const s = scene('lugano-piazza-castello', change);
  const r = s.g.ramps[0] as RoundRamp;
  s.garages.hidesTerrain(...s.toWorld(-2, -8));
  for (const f of s.g.floors)
    for (let a = r.landing[1] + 4; a < 268; a += 5) {
      const [x, z] = s.toWorld(...onCircle(r.around, r.outside + 0.3, a));
      for (const radius of [0.35, 0.8]) assert.ok(s.garages.push(x, s.g.height - f.depth, z, radius), `${f.depth} m deep, ${a}°`);
      const [low, high] = [0.35, 1.45].map((h) => new Vector3(x, s.g.height - f.depth + h, z));
      assert.ok(s.world.pushOut(low!, high!, 0.35), `on foot, ${f.depth} m deep, ${a}°`);
    }
});

test('the camera of a car close to a wall never stands in it', () => {
  const s = scene('lugano-piazza-castello');
  s.garages.hidesTerrain(...s.toWorld(-2, -8));
  for (const f of s.g.floors)
    for (const [x, y] of [[-8, -14.6], [-60, -14.6], [-60, 14.6], [-107, 0], [-7, 14.6]] as const)
      for (let a = 0; a < 360; a += 15) {
        const [px, pz] = s.toWorld(x, y);
        const [qx, qz] = s.toWorld(x + Math.cos((a * Math.PI) / 180), y + Math.sin((a * Math.PI) / 180));
        s.d.car.place(px, pz, Math.atan2(-(qx - px), -(qz - pz)), s.g.height - f.depth + 0.05);
        const c = s.d.camera(1);
        const eye = new Vector3(c.x, c.y, c.z);
        assert.equal(s.garages.sight(new Vector3(px, s.g.height - f.depth + 1.1, pz), eye), 1, `behind a wall: ${x} ${y}, ${a}°`);
        for (let turn = 0; turn < 360; turn += 30) {
          const near = eye.clone().add(new Vector3(Math.cos(turn), 0, Math.sin(turn)).multiplyScalar(0.2));
          assert.equal(s.garages.sight(eye, near), 1, `in a wall: ${x} ${y}, ${a}°`);
        }
      }
});

test('in a garage the building above is no roof: neither for a vehicle in the air nor for who gets out of it', () => {
  for (const below of [1.3, 2, 3]) {
    const s = scene('lugano-piazza-castello');
    const hall = s.g.height - s.g.floors[0]!.depth;
    const [x, z] = s.toWorld(-60, 8);
    s.d.placeAt(x, z, 0, hall);
    const v = s.d.vehicle;
    v.position.y = s.g.height - below;
    v.grounded = false;
    const w = new Walker({ groundAt: (...a) => s.world.groundAt(...a), pushOut: (...a) => s.world.pushOut(...a) });
    s.d.exit(w);
    assert.ok(w.position.y < s.g.height - 1, `out ${(w.position.y - s.g.height).toFixed(2)} m from the street`);
    for (let i = 0; i < 90; i++) v.update(1 / 60, { throttle: 0, steer: 0, handbrake: true });
    assert.ok(!v.roof.carried && Math.abs(v.position.y - hall) < 0.1, `from ${below} m below the street: ${(v.position.y - s.g.height).toFixed(2)}`);
  }
});

test('solid things above a garage still say how steep they are, for the roofs', () => {
  const { garages } = scene('lugano-piazza-castello');
  const roof = garages.above({ pushOut: () => undefined, groundAt: (_x, _z, _from, _depth, normal) => (normal?.set(0.6, 0.8, 0), 5) });
  const normal = new Vector3(0, 1, 0);
  assert.equal(roof.groundAt(0, 0, 6, 2, normal), 5);
  assert.deepEqual(normal.toArray(), [0.6, 0.8, 0]);
});

/** Who flies with `speed` m/s from a place on a floor towards another one, by the rules of the game (game-load.ts): where they end, in the garage's frame, and how far they rose or sank. */
function fly(s: Scene, floor: number, from: readonly [number, number], to: readonly [number, number], speed: number, { seconds = 4, over = 0.3, rock = false, down = 0 } = {}) {
  const w = new Walker(s.world);
  w.fly = true;
  w.flyFloor = (x, z, y) => {
    const g = s.terrain(x, z);
    return ((y! < g + 1.3 ? s.garages.floorInFlight(x, z, y!, g) : undefined) ?? g) + 0.3;
  };
  w.flyWalls = (a, b) => s.garages.stopFlight(a, b);
  const y = s.g.height - s.g.floors[floor]!.depth + over;
  const [a, b] = [s.toWorld(...from), s.toWorld(...to)];
  w.position.set(a[0], y, a[1]);
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let high = 0;
  for (let n = 0; n < 60 * seconds; n++) {
    w.step(1 / 60, ((b[0] - a[0]) / long) * (speed / 60), ((b[1] - a[1]) / long) * (speed / 60), -down / 60);
    high = Math.max(high, Math.abs(w.position.y - y));
    if (!rock) assert.ok(s.garages.ceilingAt(w.position.x, w.position.z, w.position.y) !== undefined, `in the rock at ${s.toLocal(w.position.x, w.position.z)} with ${speed} m/s`);
  }
  return { at: s.toLocal(w.position.x, w.position.z), high, y: w.position.y };
}

test('who flies against a wall of a garage stays in the hall, at the same height', () => {
  for (const [name, floor, from] of [['straight', 0, [-20, 0]], ['lugano-piazza-castello', 0, [-40, 8]], ['lugano-piazza-castello', 1, [-40, 8]]] as const) {
    const s = scene(name);
    // (at last close under the ceiling)
    for (const [over, down] of [[0.3, 0], [1.9, 0], [0.3, 1], [s.g.floors[floor]!.clear - 0.1, 0]] as const)
      for (const speed of [4, 50, 400])
        for (const [dx, dy] of [[-1, 0], [0, 1], [0, -1], [-1, 0.7], [-0.6, -1]] as const) {
          const { high } = fly(s, floor, from, [from[0] + dx, from[1] + dy], speed, { over, down: down * speed, seconds: speed < 50 ? 12 : 2 });
          assert.ok(high < 0.01, `${name} ${floor} ${over} m up, ${speed} m/s to ${dx}, ${dy}: ${high}`);
        }
  }
});

/** The camera of who flies with their feet at a place in the garage's frame, `over` m over a floor, with a picture of this shape; and its near plane. */
function flyingCamera(s: Scene, [lx, ly]: readonly [number, number], y: number, aspect: number, angle: number) {
  const camera = new PerspectiveCamera(angle, aspect);
  const walker = new Walker(s.world);
  walker.fly = true;
  const [x, z] = s.toWorld(lx, ly);
  walker.position.set(x, y, z);
  camera.position.set(x, y + EYE_HEIGHT, z);
  camera.near = nearOf({ camera, walker, driving: undefined, ride: undefined }, s.garages);
  camera.updateProjectionMatrix();
  return camera;
}

/** Whether a wall, a floor or a ceiling is cut open in the picture: between the camera and a corner of its near plane, looking all around. */
function cutOpen(s: Scene, camera: PerspectiveCamera): boolean {
  const { walls, floors } = s.garages['slots'][0]!.built!;
  for (const pitch of [-0.8, 0, 0.8])
    for (let yaw = 0; yaw < 360; yaw += 15) {
      camera.rotation.set(pitch, (yaw * Math.PI) / 180, 0, 'YXZ');
      camera.updateMatrixWorld(true);
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const corner = new Vector3(x, y, -1).unproject(camera);
        if (walls.blocks(camera.position, corner) || floors.blocks(camera.position, corner)) return true;
      }
    }
  return false;
}

/** One picture on a normal and on a wide window, and two on a split screen. */
const PICTURES = [[16 / 9, VIEW_ANGLE], [2560 / 720, VIEW_ANGLE], [8 / 9, viewAngle(8 / 9)], [2560 / 360, viewAngle(2560 / 360)]] as const;

test('who flies close to a wall, a pillar, the ceiling or the floor of a garage does not see through it', () => {
  for (const [name, floor, from] of [['straight', 0, [-20, 0]], ['lugano-piazza-castello', 0, [-40, 8]], ['lugano-piazza-castello', 1, [-40, 8]]] as const) {
    const s = scene(name);
    const low = s.g.height - s.g.floors[floor]!.depth;
    const { clear } = s.g.floors[floor]!;
    // (the first row goes along the hall, with a pillar 0.5 m behind the line at every third place)
    const row = s.g.floors[floor]!.rows![0]!;
    const pillar = [row.from[0] + ((row.to[0] - row.from[0]) * 9) / row.count, row.from[1] + 0.5] as const;
    const ends = [[-1, 0], [0, 1], [0, -1], [-1, 0.7], [-0.6, -1]].map(([dx, dy]) => fly(s, floor, from, [from[0] + dx!, from[1] + dy!], 4, { seconds: 12 }).at);
    const atPillar = fly(s, floor, [pillar[0], pillar[1] - 3], pillar, 4, { seconds: 1 }).at;
    assert.ok(Math.abs(Math.hypot(atPillar[0] - pillar[0], atPillar[1] - pillar[1]) - 0.22 - 0.3) < 0.03, `${name}: at the pillar`);
    ends.push(atPillar);
    for (const [aspect, angle] of PICTURES) {
      const where = `${name} ${floor}, picture ${aspect.toFixed(2)}`;
      for (const at of ends) assert.ok(!cutOpen(s, flyingCamera(s, at, low + 0.3, aspect, angle)), `${where}: wall or pillar at ${at}`);
      // (up to 1 cm below the ceiling: the eye goes on through it, to the street)
      for (const gap of [0.6, 0.3, 0.1, 0.05, 0.01]) assert.ok(!cutOpen(s, flyingCamera(s, from, low + clear - gap - EYE_HEIGHT, aspect, angle)), `${where}: ${gap} m below the ceiling`);
      assert.ok(!cutOpen(s, flyingCamera(s, from, low + 0.05, aspect, angle)), `${where}: floor`);
    }
  }
});

test('the near plane of who flies is 0.5 m outside of garages, and comes down to a wall without a jump', () => {
  const s = scene('straight');
  const near = (at: readonly [number, number], y: number) => flyingCamera(s, at, y, 16 / 9, VIEW_ANGLE).near;
  // over the street, the hall and the ramp, also with the feet still below the street
  for (const [lx, ly] of [[-20, 0], [10, 0], [60, 0], [400, 0]] as const) for (const over of [0.3, 1, 5, 200]) assert.equal(near([lx, ly], s.terrain(...s.toWorld(lx, ly)) + over), 0.5, `${lx}, ${ly}, ${over} m up`);
  assert.equal(near([-20, 0], s.terrain(...s.toWorld(-20, 0)) - EYE_HEIGHT + 0.05), 0.5);
  // over the open ramp beside its wall, the feet still below the street: the eye is over the street, and then below it
  for (const at of [[10, 2.7], [10, -2.7]] as const) {
    assert.equal(near(at, s.g.height - 0.35), 0.5, `${at}`);
    assert.ok(near(at, s.g.height - EYE_HEIGHT - 0.1) < 0.3, `${at}: the eye below the street`);
  }
  // in the hall: from its middle to the wall
  const low = s.g.height - s.g.floors[0]!.depth;
  const end = fly(s, 0, [-20, 0], [-20, 1], 4, { seconds: 12 }).at;
  let before = near([-20, end[1] - 1.5], low);
  for (let y = end[1] - 1.5; y < end[1]; y += 0.01) {
    const now = near([-20, y], low);
    assert.ok(now <= before + 1e-6 && before - now < 0.02, `${y}: ${before} → ${now}`);
    before = now;
  }
  assert.ok(before < 0.2, `${before}`);
  // on foot, in a vehicle and on a train it is as it was, also at that wall
  const { position } = flyingCamera(s, end, low, 2, VIEW_ANGLE);
  const camera = new PerspectiveCamera(VIEW_ANGLE, 2);
  camera.position.copy(position);
  const walker = new Walker(s.world);
  walker.position.set(position.x, low, position.z);
  const seat = { camera, walker, driving: undefined, ride: undefined };
  assert.equal(nearOf(seat, s.garages), 0.1);
  assert.equal(nearOf({ ...seat, driving: { active: true } as Driving }, s.garages), 0.2);
  assert.equal(nearOf({ ...seat, ride: {} as TrainRide }, s.garages), 0.5);
});

test('of two garages close together, the one with the flyer in it counts for what they see', () => {
  const g = load('straight');
  // (the end walls of the two halls are 0.5 m apart; each garage is once the first in the list)
  const turned = { ...g, id: 'turned', heading: g.heading + 180 };
  const { toWorld } = frameOf(g, { e0: g.at[0], n0: g.at[1] });
  const [x, z] = toWorld(-100.5, 0);
  turned.at = [g.at[0] + x, g.at[1] - z];
  for (const list of [[g, turned], [turned, g]]) {
    const garages = new Garages(list, { e0: g.at[0], n0: g.at[1] }, () => g.height);
    garages.update([{ x: 0, y: g.height, z: 0 } as never]);
    for (const along of [-49.7, -50.8]) {
      const [wx, wz] = toWorld(along, 0);
      const y = g.height - g.floors[0]!.depth + 0.3;
      const room = garages.roomInFlight(new Vector3(wx, y, wz), new Vector3(wx, y + EYE_HEIGHT, wz), 1);
      assert.ok(room !== undefined && Math.abs(room - 0.3) < 0.01, `${list[0]!.id} first, at ${along}: ${room}`);
    }
  }
});

test('a flight at one garage does not build another one far away', () => {
  const g = load('straight');
  const far = { ...g, id: 'far', at: [g.at[0] + 5000, g.at[1]] as typeof g.at };
  let asked = 0; // (who builds a garage asks for the ground around it)
  const terrain = (x: number): number => {
    if (x > 4000) asked++;
    return g.height;
  };
  const garages = new Garages([g, far], { e0: g.at[0], n0: g.at[1] }, terrain);
  asked = 0;
  garages.stopFlight(new Vector3(0, g.height + 2, 0), new Vector3(0.5, g.height + 1.9, 0));
  assert.equal(asked, 0);
});

test('one flies out of a garage by its ramp, into it again, and out of the rock', () => {
  const s = scene('straight');
  for (const speed of [2, 10, 50]) {
    const out = fly(s, 0, [-20, 0], [60, 0], speed, { seconds: 70 / speed, rock: true });
    assert.ok(out.at[0] > 40 && out.y > s.terrain(...s.toWorld(...out.at)), `${speed} m/s: out at ${out.at}, ${out.y - s.g.height}`);
  }
  // (from the street over the hall, far from the ramp: nobody dives through the street into it)
  for (const down of [20, 72, 150, 390]) {
    const out = fly(s, 0, [-20, 0], [60, 0], 1, { seconds: 1 / 60, over: s.g.floors[0]!.depth + 0.3, rock: true, down });
    assert.ok(out.y > s.g.height, `${down} m/s down: ${out.y - s.g.height}`);
  }
  // (nor through the roof of the ramp, when the way began over its opening)
  for (const back of [3, 6]) {
    const [a, b] = [s.toWorld(back, 0), s.toWorld(-back, 0)];
    const end = new Vector3(b[0], s.terrain(...b) - 2, b[1]);
    s.garages.stopFlight(new Vector3(a[0], s.terrain(...a) + 2, a[1]), end);
    assert.ok(end.y >= s.terrain(...b), `from ${back} m before: ${end.y - s.g.height}`);
  }
  // (a road tunnel close to the garage stays free)
  const [bySide, next] = [s.toWorld(22, 8), s.toWorld(21, 8)];
  const into = new Vector3(next[0], s.g.height - 0.9, next[1]);
  s.garages.stopFlight(new Vector3(bySide[0], s.g.height + 0.3, bySide[1]), into, () => true);
  assert.equal(into.y, s.g.height - 0.9);
  s.garages.stopFlight(new Vector3(bySide[0], s.g.height + 0.3, bySide[1]), into, () => false);
  assert.ok(into.y >= s.terrain(...next));
  // (far from a garage a flight is left alone: it may go down into the tunnel of a road, and the ground is not asked for)
  const far = s.toWorld(400, 0);
  const to = new Vector3(far[0] + 1, s.g.height - 0.7, far[1]);
  s.garages.stopFlight(new Vector3(far[0], s.g.height + 0.1, far[1]), to);
  assert.equal(to.y, s.g.height - 0.7);
  // (out at full speed with the key for down: already in the next frame not under the street, just behind the mouth)
  let behind = 0;
  for (let from = 14; from < 24; from += 0.25)
    for (const speed of [50, 150, 390]) {
      const out = fly(s, 0, [from, 0], [60, 0], speed, { seconds: 1 / 60, over: (3.2 * from) / 24 + 0.3, rock: true, down: speed });
      if (out.at[0] < 24.1) continue;
      if (out.at[0] < 25) behind++;
      assert.ok(out.y > s.terrain(...s.toWorld(...out.at)), `${speed} m/s from ${from}: at ${out.at}, ${out.y - s.g.height}`);
    }
  assert.ok(behind > 3, `${behind}`);
  // (over the street, down all the time: along the ramp to the far wall)
  for (const speed of [4, 10, 50]) {
    const into = fly(s, 0, [45, 0], [0, 0], speed, { seconds: 160 / speed, over: 6, rock: true, down: speed });
    assert.ok(into.at[0] < -20 && Math.abs(into.y - (s.g.height - s.g.floors[0]!.depth + 0.3)) < 0.05, `${speed} m/s: in at ${into.at}, ${into.y - s.g.height}`);
  }
  // in the rock, not in a hall: they come up, as before
  const outline = ringOf(s.g.floors[0]!.outline);
  const beside: [number, number] = [Math.min(...outline.map((p) => p[0])) - 0.7, 0];
  const rock = fly(s, 0, beside, [beside[0] - 1, 0], 0.001, { rock: true });
  assert.ok(rock.y > s.g.height, `${rock.y - s.g.height}`);
});

test('finer ground between the corners of a straight ramp builds it again', () => {
  const g = load('straight');
  const origin = { e0: g.at[0], n0: g.at[1] };
  const { toWorld, toLocal } = frameOf(g, origin);
  let bump = 0;
  const garages = new Garages([g], origin, (x, z) => g.height - (Math.abs(toLocal(x, z)[1]) < 2 ? bump : 0));
  const [x, z] = toWorld(24, 0);
  const lowest = (): number => {
    for (let i = 0; i < 70; i++) garages.update([{ x, z }]);
    const at = (garages.root.children[0] as Mesh).geometry.getAttribute('position');
    // at the top of the ramp, where the square begins
    return Math.min(...Array.from({ length: at.count }, (_, i) => {
      const [px, py] = toLocal(at.getX(i), at.getZ(i));
      return Math.abs(px - 24) < 0.01 && Math.abs(py) < 2.9 ? at.getY(i) - g.height : 0;
    }));
  };
  assert.ok(lowest() > -0.001);
  bump = 0.1;
  assert.ok(Math.abs(lowest() + 0.1) < 0.001, `${lowest()}`);
});
