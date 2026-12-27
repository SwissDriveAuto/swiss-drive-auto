/** Driving mode on synthetic data only: fictional terrain functions and road lines. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import type { CollisionWorld } from './collider.ts';
import { Driving, type DriveWorld } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { CAR, Vehicle, type Surface, type VehicleEnv, type VehicleInput } from './vehicle.ts';
import { Walker } from './walker.ts';

const BASE = 100;
const flat = () => BASE;
const env = (over: Partial<VehicleEnv> & { height?: (x: number, z: number) => number; surface?: Surface } = {}): VehicleEnv => ({
  groundAt: (x, z) => (over.height ?? flat)(x, z),
  surfaceAt: () => over.surface ?? 'paved',
  ...over,
});

/** Runs `v` for `seconds` with frames of `frame` seconds; `input` may change with time. */
function drive(v: Vehicle, seconds: number, input: VehicleInput | ((t: number) => VehicleInput), frame = 1 / 60, each?: (t: number) => void): void {
  const n = Math.round(seconds / frame);
  for (let i = 0; i < n; i++) {
    const t = i * frame;
    v.update(frame, typeof input === 'function' ? input(t) : input);
    each?.(t + frame);
  }
}
const full: VehicleInput = { throttle: 1, steer: 0, handbrake: false };
const kmh = (ms: number) => ms * 3.6;

/** A solid slab north of z = `face` (the car drives north, towards −z). */
function wall(face: number, along?: { x0: number; x1: number }): Pick<CollisionWorld, 'pushOut'> {
  return {
    pushOut(bottom: Vector3, _top: Vector3, r: number) {
      if (along && (bottom.x < along.x0 - r || bottom.x > along.x1 + r)) return undefined;
      const pen = face + r - bottom.z;
      return pen > 0 && bottom.z > face - 20 ? { x: 0, z: pen } : undefined;
    },
  };
}

describe('vehicle', () => {
  it('drives up a sudden step without being launched off it', () => {
    // a 5 m step 60 m ahead (a seam where the ground jumps): put on it, not thrown into the air
    const v = new Vehicle(env({ height: (_x, z) => (z < -60 ? BASE + 5 : BASE) }));
    v.place(0, 0, 0);
    let top = 0;
    drive(v, 8, full, 1 / 60, () => (top = Math.max(top, v.position.y)));
    assert.ok(v.position.z < -100, 'past the step');
    assert.ok(top < BASE + 5.5, `stays on the ground above the step (peak ${(top - BASE).toFixed(1)} m)`);
  });

  it('accelerates to about 120 km/h on a road and holds it', () => {
    const v = new Vehicle(env());
    v.place(0, 0, 0);
    let at10 = 0;
    drive(v, 10, full, 1 / 60, (t) => {
      if (Math.abs(t - 10) < 1e-6) at10 = v.speed;
    });
    assert.ok(kmh(at10) > 90, `100 km/h within 10 s (${kmh(at10).toFixed(0)})`);
    drive(v, 40, full);
    const top = v.speed;
    drive(v, 10, full);
    assert.ok(kmh(top) > 112 && kmh(top) < 126, `top speed ${kmh(top).toFixed(1)} km/h`);
    assert.ok(Math.abs(v.speed - top) < 0.1, 'holds it');
    assert.ok(Math.abs(v.position.x) < 1e-6, 'straight on');
    assert.ok(v.position.z < -1000, 'forward is north (−z) at yaw 0');
  });

  it('reaches a higher top speed with a larger top-speed scale', () => {
    const v = new Vehicle(env());
    v.topSpeedScale = 2.5;
    v.place(0, 0, 0);
    drive(v, 120, full);
    assert.ok(kmh(v.speed) > 270 && kmh(v.speed) < 330, `top speed ${kmh(v.speed).toFixed(1)} km/h`);
    assert.ok(Math.abs(v.position.x) < 1e-6, 'straight on');
  });

  it('stops from 100 km/h in a plausible distance, then reverses slowly', () => {
    const v = new Vehicle(env());
    v.place(0, 0, 0);
    v.vz = -100 / 3.6;
    let stopZ: number | undefined;
    drive(v, 6, { throttle: -1, steer: 0, handbrake: false }, 1 / 60, () => {
      if (stopZ === undefined && v.speed <= 0) stopZ = v.position.z;
    });
    assert.ok(stopZ !== undefined);
    const distance = -stopZ;
    assert.ok(distance > 30 && distance < 50, `braking distance ${distance.toFixed(1)} m`);
    assert.ok(v.speed < -1, 'reverses once stopped');
    drive(v, 20, { throttle: -1, steer: 0, handbrake: false });
    assert.ok(v.speed > -CAR.reverseTop - 0.01, `reverse is limited (${v.speed.toFixed(1)})`);
  });

  it('steers the right way, with a turning radius that grows with speed', () => {
    const radius = (target: number, steer: number) => {
      const v = new Vehicle(env());
      v.place(0, 0, 0);
      v.vz = -target;
      const hold = (): VehicleInput => ({ throttle: Math.max(-1, Math.min(1, (target - v.speed) * 2)), steer, handbrake: false });
      drive(v, 3, hold);
      const yaw0 = v.yaw;
      drive(v, 1, hold);
      return { r: v.speed / Math.abs(v.yaw - yaw0), turn: v.yaw - yaw0 };
    };
    const right = radius(8, 1);
    assert.ok(right.turn < 0, 'steering right turns clockwise (yaw decreases)');
    assert.ok(radius(8, -1).turn > 0, 'steering left turns counter-clockwise');
    const fast = radius(25, 1);
    assert.ok(right.r > 4 && right.r < 12, `tight at 8 m/s: ${right.r.toFixed(1)} m`);
    assert.ok(fast.r > 2 * right.r, `wider at 25 m/s: ${fast.r.toFixed(1)} m`);
  });

  it('slides a little with the handbrake in a turn', () => {
    const slip = (handbrake: boolean) => {
      const v = new Vehicle(env());
      v.place(0, 0, 0);
      v.vz = -20;
      let max = 0;
      drive(v, 1.2, { throttle: 0, steer: 1, handbrake }, 1 / 60, () => {
        const heading = v.yaw;
        const moving = Math.atan2(-v.vx, -v.vz);
        max = Math.max(max, Math.abs(Math.atan2(Math.sin(moving - heading), Math.cos(moving - heading))));
      });
      return { max, speed: v.speed };
    };
    const normal = slip(false);
    const sliding = slip(true);
    assert.ok(sliding.max > 0.15 && sliding.max > 3 * normal.max, `slip ${sliding.max.toFixed(2)} rad vs ${normal.max.toFixed(2)} rad`);
    assert.ok(sliding.speed < normal.speed, 'and it slows the car');
  });

  it('is slower and less grippy off the road in a race', () => {
    const top = (surface: Surface) => {
      const v = new Vehicle(env({ surface }));
      v.raceRules = true;
      v.place(0, 0, 0);
      drive(v, 40, full);
      return v.speed;
    };
    const road = top('paved');
    const off = top('off');
    assert.ok(off < road * 0.5, `off-road ${kmh(off).toFixed(0)} km/h vs ${kmh(road).toFixed(0)} km/h`);
    assert.ok(top('track') > off && top('track') < road);
    // leaving the road at speed slows the car down
    const v = new Vehicle(env({ surface: 'off' }));
    v.raceRules = true;
    v.place(0, 0, 0);
    v.vz = -30;
    drive(v, 4, full);
    assert.ok(v.speed < 18, `slowed to ${kmh(v.speed).toFixed(0)} km/h`);
  });

  it('gives the same result at 30 and 120 frames per second', () => {
    const script = (t: number): VehicleInput => ({ throttle: t < 8 ? 1 : -0.5, steer: t >= 3 && t < 6 ? 0.4 : 0, handbrake: t >= 6 && t < 7 });
    const run = (frame: number) => {
      const v = new Vehicle(env({ height: (x, z) => BASE + 0.05 * x + 2 * Math.sin(z / 30) }));
      v.place(0, 0, 0.3);
      drive(v, 10, script, frame);
      return v;
    };
    const a = run(1 / 30);
    const b = run(1 / 120);
    const d = a.position.distanceTo(b.position);
    assert.ok(d < 0.05, `positions differ by ${d.toFixed(3)} m`);
    assert.ok(Math.abs(a.yaw - b.yaw) < 1e-3);
    assert.ok(a.position.length() > 100, 'it did go somewhere');
  });

  it('follows sloped terrain, pitches with it, and flies over a crest', () => {
    const slope = (x: number, z: number) => BASE + 0.1 * -z + 0 * x; // rises northwards
    const v = new Vehicle(env({ height: slope }));
    v.place(0, 0, 0);
    drive(v, 3, full);
    assert.ok(Math.abs(v.position.y - slope(v.position.x, v.position.z)) < 0.01, 'on the ground');
    assert.ok(Math.abs(v.pitch - Math.atan(0.1)) < 0.01, `nose up ${v.pitch.toFixed(3)}`);
    assert.ok(v.speed < new Vehicle(env()).speed + 30, 'climbing');
    // a ramp up to 3 m, then a drop: airborne at speed, lands again, never below the ground
    const ramp = (_x: number, z: number) => BASE + (-z > 100 && -z <= 110 ? (-z - 100) * 0.3 : 0);
    const w = new Vehicle(env({ height: ramp }));
    w.place(0, 0, 0);
    w.vz = -25;
    let flew = false;
    drive(w, 7, full, 1 / 60, () => {
      if (!w.grounded) flew = true;
      // the body sits at the mean height of its wheels: never below the lowest of them
      const wheels = [-1, 1].flatMap((f) => [-1, 1].map((r) => ramp(w.position.x + (r * CAR.track) / 2, w.position.z - (f * CAR.wheelbase) / 2)));
      assert.ok(w.position.y >= Math.min(...wheels) - 1e-6, 'never under the ground');
    });
    assert.ok(flew, 'left the ground');
    assert.ok(w.grounded && Math.abs(w.position.y - BASE) < 1e-6, 'landed');
  });

  it('stops at a wall at top speed without passing through, and slides along it at an angle', () => {
    const v = new Vehicle(env({ obstacles: wall(-200) }));
    v.place(0, 0, 0);
    v.vz = -34;
    let minZ = 0;
    drive(v, 8, full, 1 / 30, () => (minZ = Math.min(minZ, v.position.z)));
    assert.ok(minZ > -200 + CAR.bodyRadius + 1.25 - 0.05, `front stayed out of the wall (centre ${minZ.toFixed(2)})`);
    assert.ok(Math.abs(v.speed) < 3, `stopped (${v.speed.toFixed(2)} m/s)`);
    // 30° to the wall: keeps moving along it, slower
    const s = new Vehicle(env({ obstacles: wall(-50) }));
    s.place(0, 0, -Math.PI / 6);
    s.vz = -20 * Math.cos(Math.PI / 6);
    s.vx = 20 * Math.sin(Math.PI / 6);
    drive(s, 4, { throttle: 0, steer: 0, handbrake: false }, 1 / 60);
    assert.ok(s.position.z > -50 + CAR.bodyRadius - 0.05);
    assert.ok(s.position.x > 20, `slid along to x = ${s.position.x.toFixed(1)}`);
  });
});

// ---------------------------------------------------------------- roads

/** A fictional network: an east–west main road, a road north from it, a narrow path, and a bridge 10 m above flat ground. */
const LINES: RoadCentreline[] = [
  { kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [-450, BASE, 0, 0, BASE, 0, 450, BASE, 0] },
  { kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: [0, BASE, 0, 0, BASE, -200, 150, BASE, -420] },
  { kind: '1m Weg', surface: 'path', width: 1.2, carried: false, points: [250, BASE, 50, 250, BASE, 300] },
  { kind: '4m Strasse', surface: 'paved', width: 5, carried: true, points: [-100, BASE + 10, 100, 100, BASE + 10, 100] },
  { kind: '3m Strasse', surface: 'paved', width: 3.4, carried: false, points: [-300, BASE, 0, -300, BASE, 400, 200, BASE, 420] },
];
const roads = new RoadNetwork(LINES);

describe('road network', () => {
  it('knows the surface and the bridge decks', () => {
    assert.equal(roads.surfaceAt(30, 3), 'paved');
    assert.equal(roads.surfaceAt(30, 4), 'off');
    assert.equal(roads.surfaceAt(250, 100), 'path');
    assert.equal(roads.surfaceAt(251, 100), 'off');
    assert.equal(roads.deckAt(0, 101, BASE + 9.9), BASE + 10, 'on the deck');
    assert.equal(roads.deckAt(0, 101, BASE), undefined, 'not when driving under the bridge');
    assert.equal(roads.deckAt(0, 110, BASE), undefined);
  });

  it('in a race a path has a margin, a paved road has none, and hard ground counts', () => {
    const net = new RoadNetwork(LINES);
    const at = (x: number, z: number) => net.surfaceAt(x, z, true);
    // the path is 1.2 m wide
    assert.deepEqual([at(251.8, 100), at(251.9, 100), at(248.2, 100), at(248.1, 100)], ['path', 'off', 'path', 'off']);
    assert.deepEqual([at(30, 3), at(30, 3.6)], ['paved', 'off']);
    net.hardGround = (x) => (x > 252 && x < 300 ? 'paved' : x > 300 ? 'track' : undefined);
    assert.deepEqual([at(260, 100), at(310, 100), at(250, 100), at(240, 100)], ['paved', 'track', 'path', 'off']);
    assert.deepEqual([net.surfaceAt(260, 100), net.surfaceAt(310, 100)], ['off', 'off'], 'not outside races');
    // a square over a path is paved, a yard is no worse than the road through it
    net.hardGround = () => 'paved';
    assert.equal(at(250, 100), 'paved');
    net.hardGround = () => 'track';
    assert.deepEqual([at(30, 3), at(250, 100)], ['paved', 'path']);
  });

  it('in a race a paved path has the margin of the other paths', () => {
    const net = new RoadNetwork([{ kind: '2m Weg', surface: 'paved', width: 2.2, carried: false, points: [0, BASE, 0, 0, BASE, 200] }]);
    assert.deepEqual([net.surfaceAt(2.3, 100, true), net.surfaceAt(2.4, 100, true)], ['paved', 'off']);
    assert.deepEqual([net.surfaceAt(1, 100), net.surfaceAt(1.2, 100)], ['paved', 'off'], 'not outside races');
  });

  it('finds the nearest drivable road and its direction', () => {
    const h = roads.nearest(20, -30)!;
    assert.ok(h);
    assert.ok(Math.abs(h.x - 0) < 1e-9 && Math.abs(h.z + 30) < 1e-9, 'on the road north');
    assert.ok(Math.abs(Math.abs(h.yaw) - 0) < 1e-9 || Math.abs(Math.abs(h.yaw) - Math.PI) < 1e-9);
    // facing north it points north (yaw 0), facing south it turns round
    assert.ok(Math.abs(roads.nearest(20, -30, 500, 0.3)!.yaw) < 1e-9);
    assert.ok(Math.abs(Math.abs(roads.nearest(20, -30, 500, 3)!.yaw) - Math.PI) < 1e-9);
    // the path is nearer but not drivable
    const p = roads.nearest(252, 200)!;
    assert.notEqual(p.segment.surface, 'path');
    assert.equal(roads.nearest(5000, 5000), undefined);
  });

});

// ---------------------------------------------------------------- getting in and out

/** Flat ground for the walker, no walls. */
const ground: CollisionWorld = {
  groundAt: (_x, _z, fromY, depth) => (fromY >= BASE && fromY - depth <= BASE ? BASE : undefined),
  pushOut: () => undefined,
};

function world(over: Partial<DriveWorld> = {}): DriveWorld {
  return { roads, terrainHeightAt: flat, obstacles: ground, ...over };
}

describe('driving mode', () => {
  it('gets in on the nearest road facing along it, and out on foot beside the car', () => {
    const d = new Driving(world());
    const w = new Walker(ground);
    w.fly = true;
    w.position.set(30, BASE + 40, -60);
    assert.equal(d.enter(w, -0.2), undefined);
    assert.ok(d.active);
    const v = d.vehicle;
    assert.ok(Math.abs(v.position.x) < 2, `on the road north (x ${v.position.x.toFixed(2)})`);
    assert.equal(v.position.y, BASE);
    assert.ok(Math.abs(v.yaw) < 1e-9, 'facing north, along the road');
    // drive a little
    for (let i = 0; i < 120; i++) d.update(1 / 60, full, w);
    assert.ok(v.speed > 5);
    assert.ok(w.position.distanceTo(v.position) < 1e-9, 'the walker rides along');
    const yaw = d.exit(w);
    assert.equal(d.active, false);
    assert.equal(w.fly, false, 'on foot, not flying');
    assert.ok(w.onGround && w.position.y === BASE);
    const beside = Math.hypot(w.position.x - v.position.x, w.position.z - v.position.z);
    assert.ok(beside > 1 && beside < 2.5, `beside the car (${beside.toFixed(2)} m)`);
    assert.equal(yaw, v.yaw);
    // walking works as before
    const x0 = w.position.x;
    w.step(1 / 60, 0.02, 0);
    assert.ok(Math.abs(w.position.x - x0 - 0.02) < 1e-9 && w.position.y === BASE);
    w.fly = true;
    w.step(1 / 60, 0, 0, 1);
    assert.equal(w.position.y, BASE + 1, 'and so does flying');
  });

  it('comes to rest without a driver: at once on the ground, in a jump after it has landed', () => {
    const d = new Driving(world());
    const w = new Walker(ground);
    w.position.set(8, BASE, -50);
    d.enter(w, 0.4);
    for (let i = 0; i < 120; i++) d.update(1 / 60, full, w);
    const v = d.vehicle;
    d.park();
    assert.equal(d.active, false);
    assert.ok(d.settle(1 / 60) && v.speed === 0);
    v.position.y = BASE + 6;
    v.grounded = false;
    const { x, z } = v.position;
    let frames = 0;
    while (!d.settle(1 / 60) && frames < 600) frames++;
    assert.ok(frames > 20 && frames < 600, `it fell for ${frames} frames`);
    assert.ok(Math.abs(v.position.y - BASE) < 0.5 && Math.hypot(v.position.x - x, v.position.z - z) < 1, 'below where it was');
  });

  it('leaves the vehicle with the headlights of a standing one', () => {
    const d = new Driving(world());
    const w = new Walker(ground);
    w.position.set(8, BASE, -50);
    d.enter(w, 0.4);
    d.vehicle.vz = -80;
    assert.ok(d.headlights().speed > 70);
    d.exit(w);
    assert.equal(d.headlights().speed, 0);
  });

  it('says so when there is no road near', () => {
    const d = new Driving(world());
    const w = new Walker(ground);
    w.position.set(3000, BASE, 3000);
    assert.match(d.enter(w, 0) ?? '', /No road/);
    assert.equal(d.active, false);
  });

  it('keeps the chase camera behind, above and out of the ground', () => {
    const d = new Driving(world({ terrainHeightAt: (x, z) => BASE + (z > -48 ? 20 : 0) + 0 * x }));
    const w = new Walker(ground);
    w.position.set(0, BASE, -50);
    d.enter(w, 0);
    const c = d.camera(1 / 60);
    assert.ok(c.z > d.vehicle.position.z + 5, 'behind (south of) a car facing north');
    assert.ok(c.y >= BASE + 20 + 0.8, 'lifted over the hill behind');
    assert.ok(c.pitch < 0, 'looking down at the car');
    // a building right behind the car: the camera stays in front of it
    const walled = new Driving(world({ obstacles: { pushOut: (b: Vector3) => (b.z > -46 ? { x: 0, z: -0.1 } : undefined) } }));
    walled.enter(w, 0);
    const close = walled.camera(1 / 60);
    assert.ok(close.z <= -46 && close.z > walled.vehicle.position.z, `camera at z ${close.z.toFixed(2)}, car at ${walled.vehicle.position.z.toFixed(2)}`);
    d.view = 'hood';
    const h = d.camera(1 / 60);
    assert.ok(h.z < d.vehicle.position.z && h.y > BASE + 1);
  });

  it('opens the chase camera up in a jump: it looks down along the fall, pulls back and can look straight down', () => {
    for (const kind of ['car', 'bike'] as const) {
      const d = new Driving(world());
      d.switchTo(kind);
      const w = new Walker(ground);
      w.position.set(0, BASE, -50);
      d.enter(w, 0);
      const v = d.vehicle;
      const dist = (c: { x: number; y: number; z: number }) => Math.hypot(c.x - v.position.x, c.y - v.position.y, c.z - v.position.z);
      const grounded = d.camera(1 / 60);
      const groundDist = dist(grounded);
      let lookDown = d.camera(1 / 60, 0, -1.5);
      for (let i = 0; i < 300; i++) lookDown = d.camera(1 / 60, 0, -1.5);
      // 60 m up, falling steeply, a second into the jump; the camera settles over a few seconds
      v.position.y = BASE + 60;
      v.vz = -20;
      v.vy = -30;
      v.grounded = false;
      v.airTime = 1;
      let air = d.camera(1 / 60);
      for (let i = 0; i < 300; i++) air = d.camera(1 / 60);
      assert.ok(air.pitch < grounded.pitch - 0.4, `${kind}: looks down along the fall (${air.pitch.toFixed(2)} rad, ${grounded.pitch.toFixed(2)} on the ground)`);
      assert.ok(dist(air) > groundDist * 1.4, `${kind}: pulled back with the height`);
      let down = d.camera(1 / 60, 0, -1.5);
      for (let i = 0; i < 300; i++) down = d.camera(1 / 60, 0, -1.5);
      assert.ok(down.pitch < -1.35 && down.pitch < lookDown.pitch - 0.1, `${kind}: can look almost straight down (${down.pitch.toFixed(2)} rad, ${lookDown.pitch.toFixed(2)} on the ground)`);
    }
  });
});
