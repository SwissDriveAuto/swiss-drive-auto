/** The shapes of a garage beside a ramp from the ground, on garages as people write them: a ramp between two halls, a level way in, and halls that differ at a round ramp. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeshBasicMaterial, Vector3 } from 'three';
import type { ObjectGarage } from '../../tools/object/garage-format.ts';
import { checkGarage } from '../../tools/object/garage.ts';
import type { ObjectPlace } from '../../tools/object/standard.ts';
import { HILL_HALLS, LEVELS, MARKET, TWO_HALLS, TWO_SIDES } from '../../tools/object/test-garages.ts';
import type { Vec2 } from '../../tools/house/types.ts';
import { Driving } from './drive.ts';
import { frameOf, insideRings, onCircle, openingsOf, ringOf, spiralOf, type Garage, type RoundRamp } from './garage.ts';
import { Garages } from './garages.ts';
import { garageOf } from './object-garage.ts';
import { RoadNetwork } from './roadnet.ts';
import { Walker } from './walker.ts';
import { CompositeWorld } from './world.ts';

/** A place in a garage: x, y in its frame, and how deep its floor is there. */
type Spot = readonly [x: number, y: number, depth: number];
/** The ground of the map over a place of the garage, m above its `height`. */
type Ground = (x: number, y: number) => number;

/** A garage of an object in the ground, with a car and a walker. */
function scene({ garage, place }: { garage: ObjectGarage; place: ObjectPlace }, ground: Ground = (x, y) => 0.1 + 0.002 * x - 0.004 * y) {
  const g = garageOf('test', garage, place);
  const origin = { e0: g.at[0], n0: g.at[1] };
  const frame = frameOf(g, origin);
  const terrain = (x: number, z: number): number => g.height + ground(...frame.toLocal(x, z));
  const garages = new Garages([g], origin, terrain);
  const world = new CompositeWorld();
  const box = { min: { x: -1e9, y: -1e9, z: -1e9 }, max: { x: 1e9, y: 1e9, z: 1e9 } };
  world.add({ name: 'terrain', box, make: () => ({ pushOut: () => undefined, groundAt: (x, z, from, depth) => (garages.hidesTerrain(x, z) || terrain(x, z) > from || terrain(x, z) < from - depth ? undefined : terrain(x, z)) }) });
  world.add(garages.part());
  const d = new Driving({ roads: new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [-200, 0, -160, 200, 0, -160] }]), terrainHeightAt: terrain, obstacles: { pushOut: () => undefined }, underground: garages });
  return { g, garages, terrain, world, d, ...frame };
}
type Scene = ReturnType<typeof scene>;

const depthOf = (s: Scene): number => s.g.height - s.d.car.position.y;
const put = (s: Scene, [x, y]: Vec2, [tx, ty]: Vec2, depth?: number): void => {
  const [a, b] = [s.toWorld(x, y), s.toWorld(tx, ty)];
  const yaw = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
  if (depth === undefined) s.d.placeAt(a[0], a[1], yaw);
  else s.d.car.place(a[0], a[1], yaw, s.g.height - depth + 0.2);
};

/** Drives the car along these points: no wall, no jump, no fall, and its camera sees it. Gives the deepest place. */
function drive(s: Scene, points: readonly Vec2[], depth?: number): number {
  put(s, points[0]!, points[1]!, depth);
  const car = s.d.car;
  let [i, deepest] = [1, -Infinity];
  for (let n = 0; n < 60 * 120 && i < points.length; n++) {
    const p = car.position;
    const [tx, tz] = s.toWorld(...points[i]!);
    if (Math.hypot(tx - p.x, tz - p.z) < 1.8) {
      i++;
      continue;
    }
    const want = Math.atan2(-(tx - p.x), -(tz - p.z));
    const off = Math.atan2(Math.sin(want - car.yaw), Math.cos(want - car.yaw));
    const before = p.y;
    car.update(1 / 60, { throttle: car.speed < 4 ? 0.6 : -0.1, steer: Math.max(-1, Math.min(1, -off * 3)), handbrake: false, lean: 0 });
    const where = `at ${s.toLocal(p.x, p.z).map((v) => v.toFixed(1))}, ${depthOf(s).toFixed(2)} m deep`;
    assert.ok(!car.hit, `the car hits something ${where}`);
    // (it falls onto its wheels in the first steps)
    if (n > 30) assert.ok(Math.abs(p.y - before) < 0.03, `the car jumps by ${(p.y - before).toFixed(3)} m ${where}`);
    deepest = Math.max(deepest, depthOf(s));
    const { x, y, z } = s.d.camera(1 / 60);
    if (s.garages.holds(p.x, p.y, p.z)) assert.ok(s.garages.sight(new Vector3(p.x, p.y + 1.1, p.z), new Vector3(x, y, z)) > 0.99, `the camera is behind a wall ${where}`);
  }
  assert.equal(i, points.length, `the car stands at ${s.toLocal(car.position.x, car.position.z).map((v) => v.toFixed(1))}, ${depthOf(s).toFixed(2)} m deep, on its way to ${points[i]}`);
  return deepest;
}

function walk(s: Scene, walker: Walker, points: readonly Vec2[]): number {
  for (const [x, y] of points) {
    const [tx, tz] = s.toWorld(x, y);
    const left = (): number => Math.hypot(tx - walker.position.x, tz - walker.position.z);
    for (let n = 0; n < 60 * 90 && left() > 0.1; n++) {
      const l = Math.max(left(), 0.025) / 0.025;
      walker.step(1 / 60, (tx - walker.position.x) / l, (tz - walker.position.z) / l);
    }
    assert.ok(left() < 0.2, `the person stands at ${s.toLocal(walker.position.x, walker.position.z).map((v) => v.toFixed(1))}, ${(s.g.height - walker.position.y).toFixed(2)} m deep, on the way to ${x}, ${y}`);
  }
  return s.g.height - walker.position.y;
}

/** Places all over the halls. */
function spots(g: Garage): Spot[] {
  const solid = (x: number, y: number, floor: number): boolean =>
    (g.stairs ?? []).some((t) => x > t.at[0] && x < t.at[0] + t.size[0] && y > t.at[1] && y < t.at[1] + t.size[1]) ||
    // (below a ramp inside is rock)
    (g.inner ?? []).some((r) => r.floor === floor && onRamp(r, x, y, 0.3) !== undefined);
  return g.floors.flatMap((f, i) => {
    const ring = ringOf(f.outline);
    const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
    const out: Spot[] = [];
    for (let x = Math.min(...xs) + 1.3; x < Math.max(...xs); x += 4.1) for (let y = Math.min(...ys) + 1.1; y < Math.max(...ys); y += 3.7) if (insideRings([ring], x, y) && !solid(x, y, i)) out.push([x, y, f.depth]);
    return out;
  });
}

/** Metres from the top of a ramp when the point lies over it (and up to `beside` m next to it). */
function onRamp({ from, to, width }: { from: Vec2; to: Vec2; width: number }, x: number, y: number, beside = 0): number | undefined {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const [s, left] = [(x - from[0]) * ux + (y - from[1]) * uy, (y - from[1]) * ux - (x - from[0]) * uy];
  return s > -beside && s < length + beside && Math.abs(left) < width / 2 + beside ? s : undefined;
}

/** From each of these places one sees out only through an opening. `leaves`: where a line of sight that meets nothing may go. */
function closed(s: Scene, from: readonly Spot[], leaves: (x: number, y: number, dx: number, dy: number) => boolean = () => false): void {
  const openings = openingsOf(s.g);
  s.garages.hidesTerrain(...s.toWorld(...openings[0]![0]!));
  const out: string[] = [];
  for (const [x, y, depth] of from) for (const eye of [0.4, 1.7]) {
    const [wx, wz] = s.toWorld(x, y);
    const h = s.g.height - depth + eye;
    if (h > s.g.height - 0.3 && insideRings(openings, x, y)) continue; // the head is out
    for (let turn = 0; turn < 360; turn += 7) for (const tilt of [-0.4, -0.12, 0, 0.12, 0.5]) {
      const [dx, dy] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      const [tx, tz] = s.toWorld(x + dx * 300, y + dy * 300);
      if (s.garages.sight(new Vector3(wx, h, wz), new Vector3(tx, h + tilt * 300, tz)) < 1) continue;
      const far = tilt > 0 ? (s.g.height - h) / tilt : 0;
      if (tilt > 0 && insideRings(openings, x + dx * far, y + dy * far)) continue;
      if (leaves(x, y, dx, dy)) continue;
      out.push(`${[x, y, depth].map((v) => v.toFixed(1))} +${eye}, ${turn}° ${tilt}`);
    }
  }
  assert.equal(out.length, 0, `${out.length} lines of sight, such as ${out.slice(0, 6).join(' | ')}`);
}

// ---------------------------------------------------------------- a ramp between two halls

test('a car drives down two ramps to the second hall, and out again', () => {
  const s = scene(TWO_HALLS);
  assert.ok(Math.abs(drive(s, [[64, 0], [54, 0], [30, 0], [12, 0], [-11, 0], [-19, 0]]) - 6) < 0.03);
  assert.ok(Math.abs(depthOf(s) - 6) < 0.03);
  drive(s, [[-19, 0], [-11, 0], [12, 0], [30, 0], [54, 0], [64, 0]], 6);
  assert.ok(Math.abs(depthOf(s)) < 0.4);
  // beside the ramp there is a lane on both floors
  for (const depth of [3, 6]) assert.ok(Math.abs(drive(s, [[20, 4.5], [0, 4.5], [-20, 4.5]], depth) - depth) < 0.03);
});

test('the steepest and narrowest ramp between two halls that the check allows can be driven', () => {
  const s = scene({ ...TWO_HALLS, garage: { ...TWO_HALLS.garage, floors: TWO_HALLS.garage.floors.map((f) => ({ ...f, clear: 2.46 })), ramps: [{ from: [9, 0], to: [-9, 0], width: 2.5, floor: 1 }] } });
  drive(s, [[20, 0], [9, 0], [-9, 0], [-18, 0]], 3);
  assert.ok(Math.abs(depthOf(s) - 6) < 0.03);
  drive(s, [[-18, 0], [-9, 0], [9, 0], [20, 0]], 6);
  assert.ok(Math.abs(depthOf(s) - 3) < 0.03);
});

test('a person walks down the ramp between two halls, and does not get past its low walls', () => {
  const s = scene(TWO_HALLS);
  const walker = new Walker(s.world);
  const [x, z] = s.toWorld(16, 1);
  s.garages.hidesTerrain(...s.toWorld(40, 0));
  walker.teleport(x, s.g.height - 3 + 0.05, z);
  assert.ok(Math.abs(walk(s, walker, [[12, 1], [-11, 1], [-15, 1]]) - 6) < 0.02);
  // under the hole one stays below, beside it above
  const [r] = s.g.inner!;
  for (const [depth, from] of [[3, 0], [6, 0]] as const) for (let at = from + 0.5; at < 22; at += 1.5) for (const side of [-1, 1]) {
    const [px, py] = [r!.from[0] - at, side * (r!.width / 2 + 0.35)];
    const [wx, wz] = s.toWorld(px, py);
    const floor = s.g.height - depth;
    assert.ok(Math.abs(s.world.groundAt(wx, wz, floor + 0.5, 3)! - floor) < 1e-3, `${depth} m deep, ${at} m along the ramp`);
    assert.ok(s.world.pushOut(new Vector3(wx, floor + 0.35, wz), new Vector3(wx, floor + 1.45, wz), 0.35), `on foot, ${depth} m deep, ${at} m along the ramp`);
    assert.ok(s.garages.push(wx, floor, wz, 0.95), `in a car, ${depth} m deep, ${at} m along the ramp`);
  }
});

test('the walls beside a ramp between two halls have no gap', () => {
  const s = scene(TWO_HALLS);
  const [r] = s.g.inner!;
  s.garages.hidesTerrain(...s.toWorld(40, 0));
  for (let m = 0.1; m < 22.9; m += 0.07) for (const side of [-1, 1]) {
    const [x, z] = s.toWorld(r!.from[0] - m, 0);
    const [tx, tz] = s.toWorld(r!.from[0] - m, side * 3);
    // (from below the hall above, where that has a floor again)
    const floor = s.world.groundAt(x, z, s.g.height - (m < 15 ? 2.5 : 3.7), 4)!;
    for (const up of [0.02, 0.1, 0.3, 0.6, 0.9]) {
      const seen = 3 * s.garages.sight(new Vector3(x, floor + up, z), new Vector3(tx, floor + up, tz));
      assert.ok(seen < r!.width / 2 + 0.01, `${m.toFixed(2)} m along the ramp, ${up} m over it: ${seen.toFixed(2)} m`);
    }
  }
});

test('nothing falls through at the joints of a ramp between two halls', () => {
  const s = scene(TWO_HALLS);
  const [r] = s.g.inner!;
  s.garages.hidesTerrain(...s.toWorld(40, 0));
  for (const [end, depth] of [[r!.from, 3], [r!.to, 6]] as const) for (let x = -0.2; x < 0.2; x += 0.003) for (const y of [-1.7, 0, 1.7]) {
    const [wx, wz] = s.toWorld(end[0] + x, end[1] + y);
    const floor = s.world.groundAt(wx, wz, s.g.height - depth + 0.5, 4);
    assert.ok(floor !== undefined && Math.abs(floor - s.g.height + depth) < 0.05, `${x.toFixed(3)}: ${floor}`);
  }
});

test('from two halls with a ramp between them one sees out only through an opening', () => {
  const s = scene(TWO_HALLS);
  const [r] = s.g.inner!;
  const onIt = [2, 6, 10, 14, 18, 22].map((m): Spot => [r!.from[0] - m, 0, 3 + (3 * Math.min(1, Math.max(0, m - 1.5) / 20))]);
  const all = [...spots(s.g), ...onIt];
  assert.ok(all.length > 100);
  closed(s, all);
});

// ---------------------------------------------------------------- a level way in

test('the garages of these tests pass the check', () => {
  for (const { garage, place } of [TWO_HALLS, HILL_HALLS, TWO_SIDES]) {
    const found: string[] = [];
    checkGarage({ kind: 'landmark', real: true, collision: 'none', place, garage }, (_rule, field, problem) => found.push(`${field}: ${problem}`));
    assert.deepEqual(found, []);
  }
});

/** The open ground is a little lower than the hall. Behind the edge of the hall the hill goes up, all at once or slowly: then the first metres of the hall lie higher than the ground. */
const hill = (slope: number): Ground => (x) => Math.min(0, -10.15 + Math.max(0, 30.5 - x) * slope);
/** A building on flat ground, with its cars below it. */
const flat: Ground = () => -10.05;
const GROUNDS: readonly (readonly [string, Ground])[] = [['a steep hill', hill(20)], ['a slope', hill(0.35)], ['flat ground under a building', flat]];
/** Whether one looks out through the door. */
const throughDoor = (s: Scene) => (x: number, y: number, dx: number, dy: number): boolean => s.g.ramps.some((r) => {
  if (r.kind !== 'level' || dx <= 0) return false;
  const at = y + ((r.to[0] - x) / dx) * dy;
  return Math.abs(at - r.to[1]) < r.width / 2 + 0.05;
});

for (const [name, ground] of GROUNDS) test(`a level way in at ${name}: a car drives in, down to the second hall, and out`, () => {
  const s = scene(HILL_HALLS, ground);
  const into: Vec2[] = [[44, 12], [38, 12], [30, 12], [24, 11], [21, 8], [16, 8]];
  const deepest = drive(s, [...into, [-8, 8], [-16, 8]]);
  assert.ok(Math.abs(deepest - 13) < 0.03, `${deepest}`);
  drive(s, [[-16, 8], [-8, 8], [16, 8], [21, 8.5], [30, 12], [38, 12], [46, 12]], 13);
  const { x, z } = s.d.car.position;
  assert.ok(Math.abs(s.d.car.position.y - s.terrain(x, z)) < 0.05);
});

/** Another level way, on the other side and into the lower hall. */
const twoDoors = { ...HILL_HALLS, garage: { ...HILL_HALLS.garage, ways: [{ shape: 'level', from: [-38, 0], to: [-30, 0], width: 6, floor: 1 }, ...HILL_HALLS.garage.ways] } } as const;
for (const [name, ground, def] of [...GROUNDS.map((g) => [...g, HILL_HALLS] as const), ['a garage with two doors', (x: number) => (x < -30 ? -13.05 : -10.05), twoDoors] as const]) test(`a level way in at ${name}: the camera comes through the door behind the vehicle, not over the roof`, () => {
  for (const kind of ['car', 'bike', 'kart'] as const) for (const speed of [2, 5, 12]) {
    const s = scene(def, ground);
    s.d.kind = kind;
    const v = s.d.vehicle;
    const [[ax, az], [bx, bz]] = [s.toWorld(10, 12), s.toWorld(60, 12)];
    s.garages.hidesTerrain(ax, az);
    v.place(ax, az, Math.atan2(ax - bx, az - bz), s.g.height - 9.8);
    let last: Vector3 | undefined;
    for (let n = 0; n < 60 * 40 && s.toLocal(v.position.x, v.position.z)[0] < 55; n++) {
      v.update(1 / 60, { throttle: v.speed < speed ? 0.6 : -0.1, steer: 0, handbrake: false, lean: 0 });
      const c = s.d.camera(1 / 60);
      const p = v.drawn.position;
      const x = s.toLocal(p.x, p.z)[0];
      const where = `${kind}, ${speed} m/s, at ${x.toFixed(1)}`;
      const eye = new Vector3(c.x, c.y, c.z);
      const [ex] = s.toLocal(c.x, c.z);
      if (ex < 30) assert.ok(c.y < s.g.height - 10 + 2.15, `the camera is ${(c.y - s.g.height + 10).toFixed(2)} m over the floor of the hall: ${where}`);
      // (the wheels too: over the edge of the roof one saw only the top of the car)
      for (const up of [0.2, 1]) assert.equal(s.garages.sight(eye, new Vector3(p.x, p.y + up, p.z)), 1, `hidden: ${where}`);
      const way = eye.sub(p);
      // (from the last metres of the hall on)
      if (last && x > 28) assert.ok(way.distanceTo(last) < 0.12, `the camera jumps by ${way.distanceTo(last).toFixed(2)} m: ${where}`);
      last = way;
    }
    assert.ok(s.toLocal(v.position.x, v.position.z)[0] >= 55);
  }
});

/** A level way of 3 m: y is its middle in the garage's frame. */
const shortWay = (y: number) => ({ ...HILL_HALLS, garage: { ...HILL_HALLS.garage, ways: [{ shape: 'level', from: [33, -y], to: [30, -y], width: 6, floor: 0 }] } }) as const;
/** Puts the car at x, y and its nose at an angle to the way out (0: straight out). */
const stand = (s: Scene, x: number, y: number, turn = 0): void => {
  const [[ax, az], [bx, bz]] = [s.toWorld(x, y), s.toWorld(x + Math.cos(turn), y + Math.sin(turn))];
  s.d.car.place(ax, az, Math.atan2(ax - bx, az - bz), s.g.height - 9.9);
};
/** Moves the car out to `to` in steps of 7 cm; what its camera sees then. */
const moveOut = (s: Scene, from: number, to: number, y: number, orbit = 0): Vector3[] => {
  const eyes: Vector3[] = [];
  for (let x = from; x < to; x += 0.07) {
    stand(s, x, y);
    const c = s.d.camera(1 / 60, orbit);
    eyes.push(new Vector3(c.x, c.y, c.z));
  }
  return eyes;
};

test('the camera does not stay at the door of a garage when the car drives along the wall beside it', () => {
  // (a hill that comes forward beside the way)
  const s = scene(HILL_HALLS, (x, y) => (x < 30.5 || (x < 34 && Math.abs(y - 12) > 3) ? -2 : -10.15));
  moveOut(s, 20, 37.6, 12);
  const out = s.d.car.yaw;
  stand(s, 37.6, 12, Math.PI / 2);
  const side = out - s.d.car.yaw;
  // the car drives to the side, and the camera stays 20 cm before the door and its wall
  for (let y = 12; y < 72; y += 0.1) {
    stand(s, 37.6, y, Math.PI / 2);
    const c = s.d.camera(1 / 60, side);
    const [ex, ey] = s.toLocal(c.x, c.z);
    if (Math.abs(ey - 12) > 4) assert.ok(c.y > s.terrain(c.x, c.z), `${(s.terrain(c.x, c.z) - c.y).toFixed(1)} m in the hill at ${ex.toFixed(1)}, ${ey.toFixed(1)}`);
  }
});

test('the camera does not stay in the hill when the wall beside the door pulls it out of the hall', () => {
  // (also at a low frame rate: a fast fall back to its height over the vehicle)
  for (const dt of [1 / 60, 1 / 8]) {
    const s = scene(HILL_HALLS, (x) => (x < 31 ? -2 : -10.15));
    moveOut(s, 20, 35, 12);
    const back = s.d.car.yaw;
    const eyes: Vector3[] = [];
    // along the wall, the camera turned towards the garage all the time, and then the car stands
    for (let n = 0; n < 700; n++) {
      stand(s, 35, Math.min(19, 12 + n * 0.07), Math.min(Math.PI / 2, n * 0.05));
      const c = s.d.camera(dt, back - s.d.car.yaw);
      eyes.push(new Vector3(c.x, c.y, c.z));
    }
    const deep = eyes.filter((e) => !s.garages.hidesTerrain(e.x, e.z) && s.garages.ceilingAt(e.x, e.z, e.y) === undefined && e.y < s.terrain(e.x, e.z));
    assert.ok(deep.length <= 1, `${deep.length} frames in the hill, the last one ${(s.terrain(deep.at(-1)?.x ?? 0, deep.at(-1)?.z ?? 0) - (deep.at(-1)?.y ?? 0)).toFixed(1)} m`);
    const jumps = eyes.slice(1).filter((e, i) => e.distanceTo(eyes[i]!) > 1);
    assert.ok(jumps.length <= 1, `the camera jumps ${jumps.length} times`);
  }
});

test('the chase camera is still in the hall after a look from the bonnet, but not after a teleport', () => {
  for (const ground of GROUNDS.map((g) => g[1])) for (const long of [false, true]) {
    const s = scene(shortWay(12), ground);
    moveOut(s, 20, long ? 29 : 33.5, 12);
    s.d.view = 'hood';
    if (long) moveOut(s, 29, 33.5, 12);
    s.d.camera(1 / 60);
    s.d.view = 'chase';
    const c = s.d.camera(1 / 60);
    assert.ok(s.toLocal(c.x, c.z)[0] < 30 && c.y < s.g.height - 10 + 2.15, `${(c.y - s.g.height + 10).toFixed(2)} m over the floor`);
    // put there from elsewhere: as for a car that never was in the garage
    const [x, z] = s.toWorld(33.5, 12);
    const yaw = s.d.car.yaw;
    const fresh = scene(shortWay(12), ground);
    for (const d of [s.d, fresh.d]) d.placeAt(x, z, yaw);
    assert.deepEqual(s.d.camera(1 / 60), fresh.d.camera(1 / 60));
  }
});

test('the camera at a door looks at the walls of its own garage, not at those of one beside it', () => {
  const at = HILL_HALLS.place.at;
  const place = { ...HILL_HALLS.place, heading: 0 };
  const drive = (neighbour: boolean, rebuild = false) => {
    const s = scene({ ...shortWay(14), place }, flat);
    const [ox, oz] = s.toWorld(0, 0);
    const [nx, nz] = s.toWorld(0, 40.2);
    // (the post of the door stands between the car and the camera, and the camera less than 1 m from the other garage)
    const other = { ...s.g, id: 'other', at: [s.g.at[0] + nx - ox, s.g.at[1] - (nz - oz)] as typeof s.g.at };
    const garages = new Garages(neighbour ? [other, s.g] : [s.g], { e0: s.g.at[0], n0: s.g.at[1] }, s.terrain);
    const d = new Driving({ ...s.d.world, underground: garages });
    const mine = { ...s, d, garages };
    const eyes = moveOut(mine, 20, 34.2, 14, -0.8);
    if (rebuild) {
      garages.allow([]);
      eyes.splice(0);
    }
    return [...eyes, ...moveOut(mine, 34.2, 38, 14, -0.8)];
  };
  const alone = drive(false);
  assert.ok(alone.length > 200);
  // (until the hold ends, at the post)
  const held = Math.floor((34.2 - 20) / 0.07);
  assert.deepEqual(drive(true).slice(0, held), alone.slice(0, held));
  // both close while the car is out and the camera is in the hall: the door is gone
  const closed = drive(true, true);
  assert.ok(closed.every((e, i) => i === 0 || e.distanceTo(closed[i - 1]!) < 0.5) && closed.at(-20)!.distanceTo(alone.at(-20)!) > 0.2);
});

for (const [name, ground] of GROUNDS) test(`a level way in at ${name}: one sees out only through the door`, () => {
  const s = scene(HILL_HALLS, ground);
  const all = spots(s.g);
  assert.ok(all.length > 150);
  closed(s, all, throughDoor(s));
});

for (const [name, ground] of GROUNDS) test(`a level way in at ${name}: a person walks in, and on the roof of what stands out of the ground`, () => {
  const s = scene(HILL_HALLS, ground);
  const walker = new Walker(s.world);
  const [x, z] = s.toWorld(44, 12);
  s.garages.hidesTerrain(...s.toWorld(34, 12));
  walker.teleport(x, s.terrain(x, z) + 0.05, z);
  assert.ok(Math.abs(walk(s, walker, [[38, 12], [30, 12], [27, 12], [27, -2], [20, -2]]) - 10) < 0.02);
  // everywhere in the hall its floor carries, and over it the hill or the roof
  for (let hx = 28.8; hx > -29; hx -= 2.3) for (const hy of [-2, 2]) {
    const [wx, wz] = s.toWorld(hx, hy);
    const [floor, terrain] = [s.g.height - 10, s.terrain(wx, wz)];
    const roof = Math.max(terrain, floor + 2.15 + 0.28);
    assert.ok(Math.abs(s.garages.groundAt(wx, wz, floor, terrain)! - floor) < 0.01, `in the hall at ${hx}`);
    assert.ok(Math.abs(s.garages.groundAt(wx, wz, roof + 0.1, terrain)! - roof) < 0.01, `over the hall at ${hx}: ${s.garages.groundAt(wx, wz, roof + 0.1, terrain)! - floor}`);
    assert.ok(s.garages.holds(wx, floor, wz) && !s.garages.holds(wx, roof, wz), `${hx}`);
    assert.equal(s.garages.hidesTerrain(wx, wz), terrain < floor + 2.43, `${hx}`);
  }
  // beside the door a wall stops from both sides
  for (const wy of [5, 17]) for (const wx of [29.7, 30.3]) if (wx < 30 || ground(wx, wy) < -9) {
    const [px, pz] = s.toWorld(wx, wy);
    assert.ok(s.garages.push(px, s.g.height - 10, pz, 0.95), `${wx} ${wy}`);
  }
});

test('the example of the guide with a level way in can be driven', () => {
  const s = scene(LEVELS, (x) => Math.min(0.2, -6 + Math.max(0, 31 - x) * 2));
  assert.ok(Math.abs(drive(s, [[46, 0], [38, 0], [30, 0], [25, -1.5], [19, -5.5], [13, -6], [-9, -6], [-17, -6]]) - 9) < 0.03);
  drive(s, [[-17, -6], [-9, -6], [13, -6], [18, -5.5], [30, 0], [38, 0], [46, 0]], 9);
  closed(s, spots(s.g), throughDoor(s));
});

test('a garage with a level way in does not open around somebody, and does not close around them', () => {
  const s = scene(HILL_HALLS, flat);
  const garages = new Garages([], { e0: s.g.at[0], n0: s.g.at[1] }, s.terrain);
  let at: Vec2 = [34, 12];
  let y = s.g.height - 10.05;
  garages.people = () => [{ x: s.toWorld(...at)[0], y, z: s.toWorld(...at)[1] }];
  const mine = [{ id: 'mine', key: 'mine', garage: s.g }];
  // on the way in, in the place of the hall, and where its wall comes
  for (at of [[34, 12], [0, 0], [31, -5]] as Vec2[]) {
    garages.want(mine);
    assert.equal(garages.list.length, 0, `${at}`);
  }
  at = [50, 12];
  garages.want(mine);
  assert.equal(garages.list.length, 1);
  at = [0, 0];
  y = s.g.height - 10;
  garages.want([]);
  assert.equal(garages.list.length, 1);
  // and on its roof
  y = s.g.height - 10 + 2.15 + 0.28;
  garages.want([]);
  assert.equal(garages.list.length, 1);
  at = [50, 12];
  garages.want([]);
  assert.equal(garages.list.length, 0);
});

/** What the shader says about a point: its own text, run here. */
function inHalls(garages: Garages): (x: number, z: number, height: number) => boolean {
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: 'void main() {' };
  const material = new MeshBasicMaterial();
  garages.keepOut(material);
  material.onBeforeCompile(shader as never, undefined as never);
  const body = shader.fragmentShader.match(/bool vtInHalls\(vec3 at\) \{([\s\S]*?)\n\}/)![1]!;
  const run = new Function('at', 'vtHall', 'vtHallN', 'vtHallWall', body.replace(/\bint\(/g, '(').replace(/\b(int|bool|vec4) (?=\w+ =)/g, 'let '));
  const { vtHall, vtHallN, vtHallWall } = garages.rooms;
  return (x, z, height) => run({ x, y: height, z }, vtHall.value, vtHallN.value, vtHallWall.value) as boolean;
}

test('finer ground in the middle of a level way in builds its floor again', () => {
  let bump = 0.8;
  const s = scene(MARKET, (x, y) => (x > 30 ? -10 + (Math.abs(y - 12) < 2 && x > 36 ? bump : 0) : 0));
  const [x, z] = s.toWorld(37.99, 12);
  const floor = (): number => s.garages.groundAt(x, z, s.g.height - 9, undefined)! - s.g.height + 10;
  s.garages.update([{ x, z }]);
  assert.ok(floor() > 0.7, `${floor()}`);
  bump = 0;
  for (let i = 0; i < 70; i++) s.garages.update([{ x, z }]);
  assert.ok(Math.abs(floor()) < 0.02, `${floor()}`);
});

test('who flies before the door of a level way in sees the street, as anywhere else', () => {
  const s = scene(MARKET, (x) => (x > 30 ? -10 : 0));
  const room = (x: number): number | undefined => {
    const [wx, wz] = s.toWorld(x, 12);
    const feet = new Vector3(wx, s.g.height - 9.7, wz);
    return s.garages.roomInFlight(feet, new Vector3(wx, feet.y + 1.6, wz), 5);
  };
  assert.equal(room(37), undefined);
  assert.ok(room(0)! < 5, 'in the hall');
});

test('nobody flies down through the roof of a hall that stands out of the hill', () => {
  // (the ground over the hall is 8 m deep, its roof 7.57 m)
  const s = scene(MARKET, () => -8);
  const [x, z] = s.toWorld(0, 0);
  const to = new Vector3(x, s.g.height - 9, z);
  s.garages.stopFlight(new Vector3(x, s.g.height - 5, z), to);
  assert.ok(Math.abs(to.y - (s.g.height - 7.57)) < 0.02, `${to.y - s.g.height}`);
});

test('a hall at a round ramp has its wall also where the ground beside it is as low as its floor', () => {
  const { garage, place } = TWO_SIDES;
  const [way] = garage.ways;
  assert.ok(way!.shape === 'round');
  const { landings: _, ...round } = way!;
  const s = scene({ place, garage: { ...garage, floors: [{ ...garage.floors[0]!, rows: [] }], ways: [{ ...round, landing: [140, 215] }, { shape: 'level', from: [-68, 0], to: [-60, 0], width: 6, floor: 0 }] } }, (_x, y) => (y < -4 ? -3.2 : 0));
  s.garages.hidesTerrain(...s.toWorld(-64, 0));
  for (let a = 217; a < 229; a += 1.3) for (const up of [0.3, 1.2, 2.4]) {
    const [from, to] = [16, 0].map((r) => new Vector3(s.toWorld(...onCircle([0, 0], r, a))[0], s.g.height - 3.2 + up, s.toWorld(...onCircle([0, 0], r, a))[1]));
    assert.ok(16 * s.garages.sight(from!, to!) < 2.5, `${a.toFixed(1)} degrees, ${up} m over the floor: ${(16 * s.garages.sight(from!, to!)).toFixed(1)} m`);
  }
});

test('the ground beside a hall with a corner cut out stays there, also when it is as low as its floor', () => {
  const s = scene({ ...MARKET, garage: { ...MARKET.garage, floors: [{ ...MARKET.garage.floors[0]!, rows: [], outline: [[-30, -20], [30, -20], [30, 0], [10, 0], [10, 20], [-30, 20]] }] } }, hill(0.35));
  const [x, z] = s.toWorld(20, -10);
  assert.equal(s.garages.hidesTerrain(x, z), false);
  s.garages.update([{ x, z }]);
  s.garages.aim(0);
  const discards = inHalls(s.garages);
  const at = (px: number, py: number, height: number): boolean => discards(...s.toWorld(px, py), height);
  const low = s.g.height - 9;
  assert.equal(s.garages.rooms.vtHallN.value, 1);
  assert.ok(at(20, 10, low) && at(0, -10, low));
  assert.ok(!at(20, -10, low) && !at(0, -10, low + 3));
  // also when that ground is a little lower than the lowest floor
  assert.equal(at(20, -10, s.g.height - 10.6), false);
  // two halls with the same outline need its corners once
  const two = scene(HILL_HALLS);
  two.garages.update([{ x: 0, z: 0 }]);
  two.garages.aim(0);
  assert.deepEqual(two.garages.rooms.vtHall.value.slice(0, 2).map((h) => [h.z, h.w]), [[0, 4], [0, 4]]);
  for (const depth of [9, 12]) assert.ok(inHalls(two.garages)(...two.toWorld(0, 0), two.g.height - depth));
  // a garage without a level way in keeps its box
  const other = scene(TWO_HALLS);
  other.garages.update([{ x: 0, z: 0 }]);
  other.garages.aim(0);
  assert.equal(other.garages.rooms.vtHallN.value, 0);
});

// ---------------------------------------------------------------- halls on different sides of a round ramp

/** Points on a lane of the ramp around [0, 0]. */
const lane = (r: number, from: number, to: number): Vec2[] => Array.from({ length: Math.floor(Math.abs(to - from) / 12) + 1 }, (_, i) => onCircle([0, 0], r, from + Math.sign(to - from) * 12 * i));

test('a round ramp with a hall on each side: a car drives to each of them, and out again', () => {
  const s = scene(TWO_SIDES);
  const into: Vec2[] = [[9, 21], [0, 17], [-5, 13], [-9, 7.5]];
  assert.ok(Math.abs(drive(s, [...into, ...lane(11.4, 160, 532), [-13, -6], [-19, -9], [-30, -8]]) - 3.2) < 0.03);
  assert.ok(Math.abs(drive(s, [...into, ...lane(11.4, 160, 748), [12.5, 9], [18, 12], [30, 10]]) - 6.2) < 0.03);
  drive(s, [[-11.5, -21], [-12.3, -13], [-12.9, -7.1], onCircle([0, 0], 10, 197), ...lane(6.6, 536, 160), [-8.5, 6], [-9, 14], [-8, 22]], 3.2);
  assert.ok(Math.abs(depthOf(s)) < 0.4);
  drive(s, [[10, 21], [9.5, 16], [9, 11.6], onCircle([0, 0], 10, 42), ...lane(6.6, 741, 160), [-8.5, 6], [-9, 14], [-8, 22]], 6.2);
  assert.ok(Math.abs(depthOf(s)) < 0.4);
});

test('a round ramp with a hall on each side: one sees out only through its hole, and nothing falls at the doors', () => {
  const s = scene(TWO_SIDES);
  const r = s.g.ramps[0] as RoundRamp;
  const spiral = spiralOf(r, s.g.floors);
  const onIt: Spot[] = [];
  for (let a = r.top[1] + 90; a < spiral.end; a += 17) for (const radius of [6.7, 11.4]) onIt.push([...onCircle(r.around, radius, a), spiral.depthAt(a)]);
  closed(s, [...spots(s.g), ...onIt]);
  s.g.floors.forEach((f, i) => {
    const [from, to] = r.landings![i]!;
    const y = s.g.height - f.depth;
    for (let a = from + 1; a < to - 1; a += 0.31) for (let d = -0.05; d < 0.05; d += 0.004) {
      const [x, z] = s.toWorld(...onCircle(r.around, r.outside + d, a));
      assert.ok(Math.abs(s.garages.groundAt(x, z, y, s.terrain(x, z))! - y) < 0.05, `floor ${i}, ${a.toFixed(1)} degrees`);
    }
    // where the other floor has its door, this one has a wall
    const [x, z] = s.toWorld(...onCircle(r.around, r.outside - 0.4, (r.landings![1 - i]![0] + r.landings![1 - i]![1]) / 2));
    assert.ok(s.garages.push(x, s.g.height - s.g.floors[1 - i]!.depth, z, 0.8) === undefined, `the door of floor ${1 - i}`);
  });
});
