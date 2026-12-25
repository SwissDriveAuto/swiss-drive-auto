/** The motorbike on made-up ground only: flat land, a wedge ramp and a wall. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Vector3 } from 'three';
import { BIKE, Bike, BIKE_SURFACES, rampLean } from './bike.ts';
import type { CollisionWorld } from './collider.ts';
import { Driving } from './drive.ts';
import { LaunchTracker, RAMP_LIP, rampGround, rampPush, type Launch, type Ramp } from './ramp.ts';
import { RoadNetwork } from './roadnet.ts';
import { SURFACES, Vehicle, type DriveVehicle, type Surface, type VehicleEnv, type VehicleInput } from './vehicle.ts';
import { Walker } from './walker.ts';

const BASE = 100;
const env = (height: (x: number, z: number) => number = () => BASE, surface: Surface = 'paved', obstacles?: VehicleEnv['obstacles']): VehicleEnv => ({
  groundAt: (x, z) => height(x, z),
  surfaceAt: () => surface,
  ...(obstacles ? { obstacles } : {}),
});

function ride(v: DriveVehicle, seconds: number, input: VehicleInput | ((t: number) => VehicleInput), each?: (t: number) => boolean | void): void {
  const frame = 1 / 60;
  const n = Math.round(seconds / frame);
  for (let i = 0; i < n; i++) {
    v.update(frame, typeof input === 'function' ? input(i * frame) : input);
    if (each?.((i + 1) * frame)) return;
  }
}
const kmh = (ms: number) => ms * 3.6;
const input = (throttle: number, lean = 0, steer = 0): VehicleInput => ({ throttle, steer, handbrake: false, lean });

/** A wedge ramp rising north from z = 0 for 10 m at `deg`, then flat ground again. */
const wedge =
  (deg: number) =>
  (_x: number, z: number): number =>
    z <= 0 && z >= -10 ? BASE - z * Math.tan((deg * Math.PI) / 180) : BASE;

/** Sets a vehicle going north at `speed` m/s from z. */
function launch(v: DriveVehicle, z: number, speed: number): void {
  v.place(0, z, 0);
  v.vz = -speed;
}

/** A wall north of z = `face`. */
const wall = (face: number): Pick<CollisionWorld, 'pushOut'> => ({
  pushOut(bottom: Vector3, _top: Vector3, r: number) {
    const pen = face + r - bottom.z;
    return pen > 0 && bottom.z > face - 20 ? { x: 0, z: pen } : undefined;
  },
});

describe('motorbike', () => {
  it('pulls away quicker than the car and tops out near 100 km/h', () => {
    const bike = new Bike(env());
    const car = new Vehicle(env());
    bike.place(0, 0, 0);
    car.place(0, 0, 0);
    let bikeAt = 0;
    let carAt = 0;
    ride(bike, 10, input(1), (t) => void (!bikeAt && kmh(bike.speed) >= 60 && (bikeAt = t)));
    ride(car, 10, input(1), (t) => void (!carAt && kmh(car.speed) >= 60 && (carAt = t)));
    assert.ok(bikeAt > 0 && carAt > 0 && bikeAt < carAt * 0.8, `0–60 km/h: bike ${bikeAt.toFixed(2)} s, car ${carAt.toFixed(2)} s`);
    ride(bike, 40, input(1));
    assert.ok(kmh(bike.speed) > 95 && kmh(bike.speed) < 106, `top speed ${kmh(bike.speed).toFixed(1)} km/h`);
    bike.topSpeedScale = 1.5;
    ride(bike, 40, input(1));
    assert.ok(kmh(bike.speed) > 140, `faster with the setting (${kmh(bike.speed).toFixed(0)} km/h)`);
  });

  it('turns tighter than the car and leans into the corner', () => {
    const radius = (v: DriveVehicle): number => {
      v.place(0, 0, 0);
      v.vz = -25 / 3.6;
      let yaw0 = 0;
      let speed = 0;
      // full left at 25 km/h, held with a little throttle
      ride(v, 3, (t) => input(kmh(v.speed) < 25 ? 0.3 : 0, 0, -1), (t) => {
        if (Math.abs(t - 2) < 1e-6) {
          yaw0 = v.yaw;
          speed = v.speed;
        }
      });
      return speed / (v.yaw - yaw0);
    };
    const bike = new Bike(env());
    const rb = radius(bike);
    const rc = radius(new Vehicle(env()));
    assert.ok(rb > 0 && rb < rc * 0.8, `turning radius: bike ${rb.toFixed(1)} m, car ${rc.toFixed(1)} m`);
    assert.ok(bike.roll < -0.2 && bike.roll >= -BIKE.maxLean, `leans left (roll ${bike.roll.toFixed(2)})`);
  });

  it('wheelies with throttle and lean back, higher with more pull, and falls back when let go', () => {
    const angle = (pull: number): number => {
      const b = new Bike(env());
      b.place(0, 0, 0);
      b.vz = -80 / 3.6;
      ride(b, 1.5, input(1, pull));
      return b.wheelie;
    };
    assert.ok(Math.abs(angle(0)) < 1e-9, 'no lean, no wheelie');
    const half = angle(0.5);
    const full = angle(1);
    assert.ok(half > 0.1 && full > half + 0.1 && full < BIKE.wheelie.balance, `half ${half.toFixed(2)}, full ${full.toFixed(2)} rad`);
    const noGas = new Bike(env());
    noGas.place(0, 0, 0);
    noGas.vz = -30 / 3.6;
    ride(noGas, 1.5, input(0, 1));
    assert.equal(noGas.wheelie, 0, 'leaning back without throttle lifts nothing');

    const b = new Bike(env());
    b.place(0, 0, 0);
    b.vz = -80 / 3.6;
    ride(b, 1.5, input(1, 1));
    const up = b.pose();
    assert.ok(up.pitch > 0.4, 'the body pitches up');
    // the rear contact stays on the ground: the model pivots about it
    const rearY = up.y - Math.sin(up.pitch) * (BIKE.wheelbase / 2);
    assert.ok(Math.abs(rearY - BASE) < 1e-6, `rear wheel on the ground (${(rearY - BASE).toFixed(3)} m)`);
    ride(b, 0.8, input(1, 0));
    assert.equal(b.wheelie, 0, 'falls back once let go');
    assert.ok(b.lastWheelie && b.lastWheelie.time > 1 && b.lastWheelie.distance > 10, 'the wheelie is counted');
    assert.ok(!b.crash);
  });

  it('steers weakly on the rear wheel', () => {
    const turn = (pull: number): number => {
      const b = new Bike(env());
      b.place(0, 0, 0);
      b.vz = -30 / 3.6;
      ride(b, 1, input(1, pull));
      const y0 = b.yaw;
      ride(b, 0.5, input(1, pull, -1));
      return b.yaw - y0;
    };
    assert.ok(turn(1) < turn(0) * 0.6, `turned ${turn(1).toFixed(2)} vs ${turn(0).toFixed(2)} rad`);
  });

  it('loops out when held past the balance point, and is put back after the crash', () => {
    const b = new Bike(env());
    b.place(0, 0, 0);
    let cause = '';
    b.onCrash = (c) => (cause = c);
    let peak = 0;
    ride(b, 3, input(1, 1), () => {
      peak = Math.max(peak, b.wheelie);
      return !!b.crash;
    });
    assert.equal(cause, 'loop', `loops out (peak ${peak.toFixed(2)} rad)`);
    assert.ok(peak > BIKE.wheelie.balance);
    ride(b, 1, input(1, 1));
    assert.ok(b.crash, 'still down: no control during the crash');
    assert.ok(Math.abs(b.roll) > 1, 'the bike lies on its side');
    ride(b, BIKE.crash.time, input(0));
    assert.equal(b.crash, undefined);
    assert.equal(b.roll, 0, 'upright again');
    assert.equal(b.wheelie, 0);
  });

  it('pitches in the air with the lean and lands on both wheels or crashes nose-down', () => {
    const jump = (lean: number) => {
      const b = new Bike(env(wedge(20)));
      launch(b, 20, 15);
      let maxPitch = -Infinity;
      let flew = false;
      ride(b, 6, (t) => input(0, flew ? lean : 0), () => {
        if (!b.grounded) flew = true;
        if (flew) maxPitch = Math.max(maxPitch, b.pitch);
        return flew && b.grounded;
      });
      return { b, maxPitch, flew };
    };
    const still = jump(0);
    const back = jump(1);
    const fwd = jump(-1);
    assert.ok(still.flew && back.flew && fwd.flew, 'off the lip');
    assert.ok(back.maxPitch > still.maxPitch + 0.2, `lean back pitches up (${back.maxPitch.toFixed(2)} vs ${still.maxPitch.toFixed(2)})`);
    assert.ok(still.b.lastLanding?.ok && !still.b.crash, `a 20° ramp without input lands (${still.b.lastLanding?.rel.toFixed(2)} rad)`);
    assert.ok(Math.abs(still.b.lastLanding!.rel) < 0.12, `let go, it settles level: on both wheels (${still.b.lastLanding!.rel.toFixed(2)} rad)`);
    assert.ok(fwd.b.crash?.cause === 'landing', `full lean forward the whole jump lands on the nose (${fwd.b.lastLanding?.rel.toFixed(2)} rad)`);
  });

  it('keeps its speed on a good landing, turns its flight with the steering, and crashes landing sideways', () => {
    const b = new Bike(env());
    b.place(0, 0, 0);
    b.vz = -15;
    b.position.y = BASE + 3;
    b.grounded = false;
    ride(b, 2, input(0), () => b.grounded);
    assert.ok(b.lastLanding?.ok && !b.crash);
    assert.ok(b.speed > 14, `speed kept (${b.speed.toFixed(1)} m/s)`);

    const s = new Bike(env());
    s.place(0, 0, 0);
    s.vz = -15;
    s.position.y = BASE + 3;
    s.grounded = false;
    // steering in the air turns the bike and its flight together: it lands cleanly, going the new way
    ride(s, 2, input(0, 0, 1), () => s.grounded);
    assert.ok(s.lastLanding?.ok && !s.crash, 'steered in the air, still a clean landing');
    assert.ok(s.yaw < -0.2 && Math.abs(Math.atan2(-s.vx, -s.vz) - s.yaw) < 0.05, `turned right and flies the way it points (yaw ${s.yaw.toFixed(2)})`);

    const x = new Bike(env());
    x.place(0, 0, 0);
    // facing north but flying west (thrown sideways)
    x.vx = -15;
    x.position.y = BASE + 3;
    x.grounded = false;
    ride(x, 2, input(0), () => x.grounded);
    assert.equal(x.crash?.cause, 'landing');
  });

  it('jumps further off a ramp than the car at the same speed', () => {
    const distance = (v: DriveVehicle): number => {
      launch(v, 20, 14);
      let flew = false;
      let from = 0;
      let to = 0;
      ride(v, 6, input(0), () => {
        if (!v.grounded && !flew) {
          flew = true;
          from = v.position.z;
        }
        if (flew && v.grounded) {
          to = v.position.z;
          return true;
        }
      });
      return from - to;
    };
    const car = distance(new Vehicle(env(wedge(15))));
    const bike = distance(new Bike(env(wedge(15))));
    assert.ok(car > 5 && bike > car * 1.1, `bike ${bike.toFixed(1)} m, car ${car.toFixed(1)} m`);
  });

  it('rides up a race ramp of any angle and is launched at its angle, car and bike, but stops at its back', () => {
    /** A race ramp on flat ground, rising north from z = 0, as the driving mode sees it: ground and walls from the ramp, launched off its top edge (races.ts `step`). */
    const onRamp = (r: Ramp, make: (e: VehicleEnv) => DriveVehicle): { v: DriveVehicle; launches: Launch[] } => {
      const base = { foot: BASE, top: BASE };
      const v = make({
        groundAt: (x, z, nearY) => Math.max(BASE, rampGround(r, base, x, z, nearY) ?? BASE),
        surfaceAt: () => 'paved',
        railPush: (x, y, z, radius) => rampPush(r, base, x, y, z, radius),
      });
      const tracker = new LaunchTracker();
      const launches: Launch[] = [];
      v.onStep = () => {
        const p = v.position;
        const l = tracker.update([{ ramp: r, base }], { x: p.x, y: p.y, z: p.z, vx: v.vx, vz: v.vz, grounded: v.grounded });
        if (!l) return;
        launches.push(l);
        v.vx = l.vx;
        v.vz = l.vz;
        v.vy = l.vy;
      };
      return { v, launches };
    };
    const vehicles = [(e: VehicleEnv) => new Vehicle(e), (e: VehicleEnv) => new Bike(e)];
    for (const angle of [20, 45, 70])
      for (const make of vehicles) {
        const r: Ramp = { x: 0, z: 0, yaw: 0, length: 6, width: 4, angle, boost: { mode: 'off', value: 50 } };
        const { v, launches } = onRamp(r, make);
        launch(v, 20, 14);
        let hit = false;
        let landed = false;
        ride(v, 20, input(0.5), () => {
          hit ||= v.hit;
          landed = launches.length > 0 && v.grounded;
          return landed;
        });
        const what = `${v.kind} at ${angle}°`;
        assert.ok(!hit, `${what}: never caught on the ramp`);
        assert.equal(launches.length, 1, `${what}: launched once`);
        const l = launches[0]!;
        const at = (Math.atan2(l.vy, Math.hypot(l.vx, l.vz)) * 180) / Math.PI;
        assert.ok(Math.abs(at - angle) < 1e-6, `${what}: launched at the ramp's angle (${at.toFixed(2)}°)`);
        assert.ok(landed && v.position.z < -6 - RAMP_LIP && !(v instanceof Bike && v.crash), `${what}: lands beyond it`);
      }
    // into the high back from beyond it, driving south: a wall
    const r: Ramp = { x: 0, z: 0, yaw: 0, length: 6, width: 4, angle: 35, boost: { mode: 'off', value: 50 } };
    const { v: car } = onRamp(r, vehicles[0]!);
    car.place(0, -20, Math.PI);
    ride(car, 4, input(1));
    assert.ok(car.position.z < -6 && car.position.y - BASE < 0.1, `the car stays behind the back (z ${car.position.z.toFixed(1)})`);
  });

  it('in the air brakes at any speed, speeds up only under the top speed, and crashes landing far too fast', () => {
    for (const make of [(e: VehicleEnv) => new Vehicle(e), (e: VehicleEnv) => new Bike(e)]) {
      /** Flying north 400 m up at `kmh`, for `seconds` with `throttle`; returns the speed after. */
      const fly = (kmh: number, seconds: number, throttle: number): DriveVehicle => {
        const v = make(env());
        v.topSpeedScale = 300 / 3.6 / (v instanceof Bike ? BIKE_SURFACES : SURFACES).paved.topSpeed;
        v.place(0, 0, 0);
        v.position.y = BASE + 400;
        v.vz = -kmh / 3.6;
        v.grounded = false;
        ride(v, seconds, input(throttle));
        return v;
      };
      const kind = make(env()).kind;
      const coasting = kmh(fly(1000, 2, 0).speed);
      const braked = kmh(fly(1000, 2, -1).speed);
      assert.ok(braked < 450 && braked < coasting * 0.7, `${kind}: braking from 1000 km/h (${braked.toFixed(0)} km/h after 2 s)`);
      assert.ok(kmh(fly(400, 2, 1).speed) <= 400, `${kind}: no throttle above the top speed`);
      assert.ok(kmh(fly(150, 2, 1).speed) > 170, `${kind}: throttle under it`);
      // landing a long jump: too fast crashes, at the top speed it rides on
      for (const [at, crash] of [[1000, true], [300, false]] as const) {
        const v = make(env());
        v.topSpeedScale = 300 / 3.6 / (v instanceof Bike ? BIKE_SURFACES : SURFACES).paved.topSpeed;
        let crashed = false;
        if (v instanceof Vehicle) v.onCrash = () => (crashed = true);
        if (v instanceof Bike) v.onCrash = () => (crashed = true);
        v.place(0, 0, 0);
        v.position.y = BASE + 10;
        v.vz = -at / 3.6;
        v.grounded = false;
        ride(v, 3, input(0), () => v.grounded);
        assert.equal(crashed, crash, `${kind} landing at ${at} km/h`);
        if (crash && v instanceof Vehicle) assert.equal(v.speed, 0, 'the car stops dead');
      }
      // a short hop at that speed (under AIR.crashAfter in the air) is no crash
      const hop = make(env());
      hop.topSpeedScale = 300 / 3.6 / (hop instanceof Bike ? BIKE_SURFACES : SURFACES).paved.topSpeed;
      hop.place(0, 0, 0);
      hop.position.y = BASE + 0.5;
      hop.vz = -1000 / 3.6;
      hop.grounded = false;
      ride(hop, 1, input(0), () => hop.grounded);
      assert.ok(hop.grounded && kmh(hop.speed) > 900 && !(hop instanceof Bike && hop.crash), `${kind}: a short hop at 1000 km/h`);
    }
  });

  it('turns the car with its flight in the air, as the motorbike', () => {
    const v = new Vehicle(env());
    v.place(0, 0, 0);
    v.position.y = BASE + 20;
    v.vz = -20;
    v.grounded = false;
    ride(v, 1, input(0, 0, 1), () => v.grounded);
    assert.ok(!v.grounded && v.yaw < -0.9, `turned right (yaw ${v.yaw.toFixed(2)})`);
    const along = v.vx * -Math.sin(v.yaw) + v.vz * -Math.cos(v.yaw);
    assert.ok(along > 0.99 * Math.hypot(v.vx, v.vz), 'its flight turned with it');
  });

  it('flies off a small hump and off the top of a steep bank, but is not launched by a vertical step', () => {
    /** Seconds in the air from z = 20 going north at `speed` over the ground `h`, coasting. */
    const airtime = (h: (x: number, z: number) => number, speed: number): { air: number; up: number } => {
      const v = new Bike(env(h));
      launch(v, 20, speed);
      let air = 0;
      let up = 0;
      ride(v, 5, input(0), () => {
        if (!v.grounded) {
          air += 1 / 60;
          up = Math.max(up, v.position.y - h(v.position.x, v.position.z));
        }
      });
      return { air, up };
    };
    // a hump 1 m high and 10 m long, as the terrain beside a road has them: the suspension's kick throws the bike off its top
    const hump = (_x: number, z: number) => (z < 0 && z > -10 ? BASE + 0.5 * (1 - Math.cos((2 * Math.PI * -z) / 10)) : BASE);
    const fast = airtime(hump, 25);
    assert.ok(fast.air > 1 && fast.up > 2, `off the hump at 90 km/h: ${fast.air.toFixed(2)} s, ${fast.up.toFixed(2)} m up`);
    assert.ok(airtime(hump, 12).air < fast.air * 0.8, 'less air when slower');
    // a bank of 55° (steeper than the car's step limit) up 2 m onto a plateau 3 m long, then down again: a kicker
    const tan = Math.tan((55 * Math.PI) / 180);
    const bank = (_x: number, z: number) => (z > 0 ? BASE : -z < 2 / tan ? BASE - z * tan : -z < 2 / tan + 3 ? BASE + 2 : BASE);
    assert.ok(airtime(bank, 20).up > 3, 'launched off the top of the bank');
    // a 1 m step (a kerb, a deck's edge): put onto it, never launched
    const step = (_x: number, z: number) => (z < 0 && z > -6 ? BASE + 1 : BASE);
    assert.ok(airtime(step, 20).up < 1.3, `not thrown up by a step (${airtime(step, 20).up.toFixed(2)} m)`);
  });

  it('does not pass through a thin wall at 2000 km/h (shorter steps at speed)', () => {
    // a wall 1 m thick: only a body that ends a step inside it is pushed back
    const thin: Pick<CollisionWorld, 'pushOut'> = {
      pushOut(bottom: Vector3, _top: Vector3, r: number) {
        const pen = -50 + r - bottom.z;
        return pen > 0 && bottom.z > -51 - r ? { x: 0, z: pen } : undefined;
      },
    };
    for (const v of [new Vehicle(env(undefined, 'paved', thin)), new Bike(env(undefined, 'paved', thin))]) {
      launch(v, 0, 2000 / 3.6);
      ride(v, 0.5, input(0));
      assert.ok(v.position.z > -51, `${v instanceof Bike ? 'bike' : 'car'} stopped at the wall (z ${v.position.z.toFixed(1)})`);
    }
  });

  it('throws the rider into a wall at speed and just stops at walking pace', () => {
    const fast = new Bike(env(undefined, 'paved', wall(-30)));
    launch(fast, 0, 15);
    ride(fast, 4, input(1), () => !!fast.crash);
    assert.equal(fast.crash?.cause, 'wall');
    const slow = new Bike(env(undefined, 'paved', wall(-30)));
    launch(slow, -25, 3);
    ride(slow, 4, input(0.15));
    assert.equal(slow.crash, undefined);
    assert.ok(slow.position.z > -30 + BIKE.bodyRadius - 0.6 && Math.abs(slow.speed) < 1, 'stopped at the wall');
  });

  it('lifts the rear in a stoppie and goes over the bars past the limit', () => {
    const b = new Bike(env());
    b.place(0, 0, 0);
    b.vz = -60 / 3.6;
    let low = 0;
    ride(b, 0.6, input(-1, -0.5), () => void (low = Math.min(low, b.wheelie)));
    assert.ok(low < -0.1 && !b.crash, `stoppie ${low.toFixed(2)} rad`);
    const over = new Bike(env());
    over.place(0, 0, 0);
    over.vz = -60 / 3.6;
    ride(over, 2, input(-1, -1), () => !!over.crash);
    assert.equal(over.crash?.cause, 'endo');
  });

  it('ramps the keyboard lean up over about half a second and drops it faster', () => {
    let l = 0;
    for (let i = 0; i < 15; i++) l = rampLean(l, 1, 1 / 60);
    assert.ok(l > 0.4 && l < 0.7, `quarter second: ${l.toFixed(2)}`);
    for (let i = 0; i < 30; i++) l = rampLean(l, 1, 1 / 60);
    assert.equal(l, 1);
    for (let i = 0; i < 12; i++) l = rampLean(l, 0, 1 / 60);
    assert.equal(l, 0);
  });
});

describe('wheelie meter', () => {
  it('fills to the loop-out angle and turns red past the balance point', async () => {
    const { wheelieGauge, wheelieText } = await import('./bike-hud.ts');
    assert.deepEqual(wheelieGauge(0), { fill: 0, zone: 'flat' });
    assert.equal(wheelieGauge(0.5).zone, 'ok');
    assert.equal(wheelieGauge(BIKE.wheelie.balance + 0.01).zone, 'over');
    assert.equal(wheelieGauge(2).fill, 1);
    assert.equal(wheelieGauge(-0.3).fill, 0, 'a stoppie shows nothing');
    const run = { time: 2.04, distance: 31.6 };
    assert.equal(wheelieText({ wheelieRun: run, lastWheelie: undefined, bestWheelie: undefined, crash: undefined }), 'Wheelie 2.0 s · 32 m');
    assert.equal(wheelieText({ wheelieRun: { time: 0, distance: 0 }, lastWheelie: run, bestWheelie: { time: 5, distance: 80 }, crash: undefined }), 'Last wheelie 2.0 s · 32 m · best 80 m');
  });
});

describe('driving mode with the motorbike', () => {
  /** One fictional straight road north, flat ground, no walls. */
  const ground: CollisionWorld = {
    groundAt: (_x, _z, fromY, depth) => (fromY >= BASE && fromY - depth <= BASE ? BASE : undefined),
    pushOut: () => undefined,
  };
  const make = () =>
    new Driving({ roads: new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [0, BASE, 400, 0, BASE, -400] }]), terrainHeightAt: () => BASE, obstacles: ground });

  it('swaps the vehicle in place, keeping the speed, and steps races with either', () => {
    const d = make();
    let steps = 0;
    d.onStep = () => steps++;
    assert.equal(d.switchTo('bike'), true, 'chosen before getting in');
    const w = new Walker(ground);
    w.position.set(5, BASE + 1, 0);
    assert.equal(d.enter(w, 0), undefined);
    assert.equal(d.vehicle, d.bike);
    assert.ok(d.bikeModel.root.visible && !d.model.root.visible, 'the bike is shown');
    for (let i = 0; i < 120; i++) d.update(1 / 60, input(1), w);
    assert.ok(steps > 200, 'the bike steps the race');
    const { x, z } = d.bike.position;
    const speed = d.bike.speed;
    assert.equal(d.switchTo('bike'), false);
    assert.equal(d.switchTo('car'), true);
    assert.equal(d.vehicle, d.car);
    assert.ok(Math.hypot(d.car.position.x - x, d.car.position.z - z) < 1e-6, 'the car takes its place');
    assert.ok(Math.abs(d.car.speed - speed) < 1e-6, 'at the same speed');
    assert.ok(d.model.root.visible && !d.bikeModel.root.visible);
    const before = steps;
    d.update(1 / 60, input(1), w);
    assert.ok(steps > before, 'the car steps it too');
  });

  it('shows the whole rider again after getting off in the view over the bars', () => {
    const d = make();
    d.switchTo('bike');
    const w = new Walker(ground);
    w.position.set(5, BASE + 1, 0);
    d.enter(w, 0);
    d.view = 'hood';
    d.update(1 / 60, input(0), w);
    const hidden = () => {
      let n = 0;
      d.bikeModel.root.getObjectByName('rider')!.traverse((o) => void (n += o.visible ? 0 : 1));
      return n;
    };
    assert.ok(hidden() > 0);
    d.exit(w);
    assert.equal(hidden(), 0);
    d.setBikeLook('naked');
    // otherwise the hat is hidden
    d.bikeModel.xmas = true;
    assert.equal(hidden(), 0, 'with a look chosen on foot too');
  });

  it('drives exactly the same with either look, which changes in place while driving', () => {
    const run = (look?: 'naked') => {
      const d = make();
      d.switchTo('bike');
      const w = new Walker(ground);
      w.position.set(5, BASE + 1, 0);
      d.enter(w, 0);
      const poses: unknown[] = [];
      for (let i = 0; i < 240; i++) {
        if (i === 60 && look) {
          assert.equal(d.setBikeLook(look), true);
          assert.equal(d.setBikeLook(look), false, 'the look in use');
          assert.ok(d.bikeModel.root.visible, 'still shown');
        }
        d.update(1 / 60, input(1, i > 120 ? 0.6 : 0, Math.sin(i / 20) * 0.3), w);
        poses.push(d.bike.pose());
      }
      return { poses, look: d.bikeModel.look, kind: d.kind };
    };
    const moto = run();
    const naked = run('naked');
    assert.deepEqual(naked.poses, moto.poses);
    assert.deepEqual([moto.look, naked.look, moto.kind, naked.kind], ['motocross', 'naked', 'bike', 'bike']);
  });

  it('puts a crashed bike back upright where it fell', () => {
    const d = make();
    d.switchTo('bike');
    const w = new Walker(ground);
    w.position.set(5, BASE + 1, 0);
    d.enter(w, 0);
    for (let i = 0; i < 300 && !d.bike.crash; i++) d.update(1 / 60, input(1, 1), w);
    assert.equal(d.bike.crash?.cause, 'loop');
    const at = d.bike.position.z;
    for (let i = 0; i < 200; i++) d.update(1 / 60, input(0), w);
    assert.equal(d.bike.crash, undefined);
    assert.equal(d.bike.roll, 0);
    assert.ok(Math.abs(d.bike.position.z - at) < 8 && Math.abs(d.bike.position.x) < 4, 'near where it fell, on the road');
  });
});
