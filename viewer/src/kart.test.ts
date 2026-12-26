/** The go-kart: quick, fast through curves with a soft slide, shaken off the road. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3, type Mesh, type Object3D } from 'three';
import { Bike } from './bike.ts';
import { CAR_TOP_SPEED, KART, RACE_LIMITS, RACE_TOP_SPEED_KMH } from './car-specs.ts';
import type { CollisionWorld } from './collider.ts';
import { Driving } from './drive.ts';
import { engineAt, KART_VOICE, SoundModel } from './engine-sound.ts';
import { KartModel } from './kart-model.ts';
import { startPrompt } from './race-prompt.ts';
import { RoadNetwork } from './roadnet.ts';
import { FOREARM, UPPER_ARM } from './rider.ts';
import { BIKE_TOP_SPEED_KMH } from './settings.ts';
import { Vehicle, type Surface, type VehicleInput, type VehicleKind } from './vehicle.ts';
import { Walker } from './walker.ts';

const DEG = Math.PI / 180;
const flat = (surface: Surface = 'paved') => ({ groundAt: () => 0, surfaceAt: () => surface });
const make = (kind: 'car' | 'kart', kmh = 0, surface: Surface = 'paved'): Vehicle => {
  const v = new Vehicle(flat(surface), kind);
  v.place(0, 0, 0);
  v.vz = -kmh / 3.6;
  return v;
};
const gas = (steer = 0, more: Partial<VehicleInput> = {}): VehicleInput => ({ throttle: 1, steer, handbrake: false, ...more });
const kmh = (v: Vehicle) => Math.hypot(v.vx, v.vz) * 3.6;
/** The angle between where the vehicle looks and where it goes, rad. */
const slip = (v: Vehicle) => Math.abs(Math.atan2(v.vx * Math.cos(v.yaw) - v.vz * Math.sin(v.yaw), v.speed));
/** Frame times: even at 60 a second, or uneven between 4 and 60 ms. */
const EVEN = () => 1 / 60;
const uneven = () => {
  let seed = 7;
  return () => 0.004 + 0.056 * ((seed = (seed * 16807) % 2147483647) / 2147483647);
};
function run(v: Vehicle | Bike, seconds: number, input: (t: number) => VehicleInput, frame: () => number = EVEN, each?: () => void): void {
  for (let t = 0; t < seconds; ) {
    const dt = frame();
    v.update(dt, input(t));
    each?.();
    t += dt;
  }
}

/** A curve to the right with radius `r` at full throttle, after a short straight; the driver looks 0.4 s ahead and steers for the line. */
function curve(kind: 'car' | 'kart', r: number, frame: () => number = EVEN): { speed: number; slip: number; off: number } {
  const v = make(kind, 120);
  v.position.z = 30;
  let most = 0;
  let off = 0;
  /** How far (x, z) is to the outside of the line. */
  const outside = (x: number, z: number) => (z > 0 ? -x : Math.hypot(x - r, z) - r);
  const steer = () => {
    const ahead = 0.4;
    const [x, z] = [v.position.x + v.vx * ahead, v.position.z + v.vz * ahead];
    const needed = z > 0 ? 0 : v.speed ** 2 / r / (9.81 * KART.cornering);
    return Math.max(-1, Math.min(1, needed + outside(x, z) * 0.3));
  };
  run(v, 4, () => gas(steer()), frame, () => {
    most = Math.max(most, slip(v));
    off = Math.max(off, Math.abs(outside(v.position.x, v.position.z)));
  });
  return { speed: kmh(v), slip: most, off };
}

describe('the go-kart', () => {
  it('reaches 130 km/h on a paved road and starts quicker than the car', () => {
    const [kart, car] = [make('kart'), make('car')];
    run(kart, 2, () => gas());
    run(car, 2, () => gas());
    assert.ok(kmh(kart) > 60 && kmh(kart) > kmh(car) * 1.3, `after 2 s: kart ${kmh(kart)}, car ${kmh(car)}`);
    run(kart, 30, () => gas());
    assert.ok(Math.abs(kmh(kart) - 130) < 1.5, `top speed ${kmh(kart)}`);
  });

  it('is shaken off the road with the race rules, but stays on the ground; only open ground is slow', () => {
    for (const surface of ['track', 'path', 'off'] as const) {
      const v = make('kart', 0, surface);
      v.raceRules = true;
      let [low, high, tilt] = [Infinity, -Infinity, 0];
      run(v, 15, () => gas(), EVEN, () => {
        [low, high, tilt] = [Math.min(low, v.position.y), Math.max(high, v.position.y), Math.max(tilt, Math.abs(v.pitch), Math.abs(v.roll))];
        assert.ok(v.grounded);
      });
      assert.ok(surface === 'off' ? kmh(v) < 50 && kmh(v) > 15 : kmh(v) > 125, `${surface}: ${kmh(v)} km/h`);
      assert.ok(high - low > 0.01 && high - low < 0.08 && tilt > 0.2 * DEG && tilt < 3 * DEG, `${surface}: ${high - low} m, ${tilt / DEG}°`);
    }
    const road = make('kart');
    run(road, 3, () => gas(0.5));
    assert.equal(road.position.y, 0, 'a road is smooth');
  });

  for (const [name, frame] of [['even', () => EVEN], ['uneven', uneven]] as const) {
    it(`keeps more speed than the car in the same curve at full throttle, with a larger slip angle, at ${name} frame rates`, () => {
      // from the top speed of each, the wheel turned until both make the same curve
      const kart = make('kart');
      const car = make('car');
      for (const v of [kart, car]) run(v, 40, () => gas());
      const top = { kart: kmh(kart), car: kmh(car) };
      const most = { kart: 0, car: 0 };
      run(kart, 5, () => gas(0.354), frame(), () => void (most.kart = Math.max(most.kart, slip(kart))));
      run(car, 5, () => gas(1), frame(), () => void (most.car = Math.max(most.car, slip(car))));
      const turned = (v: Vehicle) => Math.abs(v.yaw);
      assert.ok(Math.abs(turned(kart) / turned(car) - 1) < 0.05, `the same curve: ${turned(kart)}, ${turned(car)}`);
      assert.ok(top.kart - kmh(kart) < top.car - kmh(car), `lost: kart ${top.kart - kmh(kart)}, car ${top.car - kmh(car)} km/h`);
      assert.ok(most.kart > most.car * 1.3, `slip: kart ${most.kart / DEG}°, car ${most.car / DEG}°`);
    });

    it(`takes a curve of 45 m at 120 km/h without braking, where the car leaves the road, at ${name} frame rates`, () => {
      const kart = curve('kart', 45, frame());
      assert.ok(kart.off < 2.8, `${kart.off} m off the line`);
      assert.ok(kart.speed > 114, `${kart.speed} km/h`);
      assert.ok(kart.slip > 6 * DEG && kart.slip < 15 * DEG, `slip ${kart.slip / DEG}°`);
      assert.ok(curve('car', 45, frame()).off > 10);
    });

    it(`never spins by itself, and the slide ends when the wheel is straight, at ${name} frame rates`, () => {
      for (const speed of [30, 60, 90, 130]) {
        const v = make('kart', speed);
        // the wheel thrown from side to side, on and off the throttle
        run(v, 12, (t) => ({ throttle: t % 5 > 4 ? 0 : 1, steer: Math.sign(Math.sin(t * 2.2)), handbrake: false }), frame(), () => assert.ok(slip(v) < 16 * DEG, `${speed} km/h: ${slip(v) / DEG}°`));
        run(v, 0.8, () => gas(), frame());
        assert.ok(slip(v) < 1 * DEG, `${speed} km/h: still ${slip(v) / DEG}°`);
      }
    });
  }

  it('ends a slide sooner with counter-steering, and slides wider with the handbrake but does not turn round', () => {
    const until = (steer: number) => {
      const v = make('kart', 110);
      run(v, 2, () => gas(1));
      let t = 0;
      for (; slip(v) > 1.5 * DEG && t < 2; t += 1 / 120) v.update(1 / 120, gas(steer));
      return t;
    };
    assert.ok(until(-0.5) < until(0) * 0.8, `${until(-0.5)} s, ${until(0)} s`);
    const v = make('kart', 110);
    let most = 0;
    run(v, 1.5, () => gas(1, { handbrake: true }), EVEN, () => void (most = Math.max(most, slip(v))));
    assert.ok(most > 20 * DEG && most <= KART.drift.most + 0.12, `${most / DEG}°`);
  });

  it('steers in proportion at top speed: half the wheel is half the curve', () => {
    const turn = (steer: number) => {
      const v = make('kart', 120);
      run(v, 2, () => gas(steer));
      return Math.abs(v.yaw);
    };
    assert.ok(Math.abs(turn(0.5) / turn(1) - 0.5) < 0.06);
  });

  it('stops at walls', () => {
    const v = new Vehicle({ ...flat(), obstacles: { pushOut: (bottom: Vector3, _top: Vector3, r: number) => (bottom.z < -50 + r ? new Vector3(0, 0, -50 + r - bottom.z) : undefined) } }, 'kart');
    v.place(0, 0, 0);
    run(v, 6, () => gas());
    assert.ok(v.position.z > -50 + 0.9 && v.hit);
  });
});

describe('the sound of the go-kart', () => {
  it('has no gears: the revs follow the speed and the throttle, and the tyres squeal in a curve', () => {
    const { voice, pack } = engineAt('kart', [{ name: 'x', vehicle: 'car', loops: [{ file: 'a', rpm: 1000 }] }], 1);
    assert.equal(voice, KART_VOICE);
    assert.equal(pack, undefined);
    const m = new SoundModel(voice);
    const v = make('kart');
    const at = (seconds: number, input: VehicleInput) => {
      let f = m.step(0, v, input);
      for (let i = 0; i < seconds * 60; i++) {
        v.update(1 / 60, input);
        f = m.step(1 / 60, v, input);
      }
      return f;
    };
    assert.ok(at(1, gas(0, { throttle: 0 })).rpm < voice.idle * 1.05, 'idle');
    const start = at(1, gas());
    // (the highest tone only near the top speed: not yet at 120 km/h)
    const quick = at(4, gas());
    assert.ok(kmh(v) > 110 && kmh(v) < 125 && quick.rpm < voice.redline * 0.96, `${quick.rpm} rpm at ${kmh(v)} km/h`);
    const fast = at(15, gas());
    assert.ok(fast.rpm > voice.redline * 0.99, `${fast.rpm} rpm at the top speed`);
    assert.ok(fast.rpm > 13000 && fast.rpm > start.rpm && fast.skid === 0, `${start.rpm} then ${fast.rpm} rpm`);
    assert.equal(fast.freq, fast.rpm / 60, 'a two-stroke single fires at every turn');
    assert.equal(m.gear, 1);
    assert.ok(at(1.5, gas(1)).skid > 0.3, 'the squeal');
    assert.ok(at(0.2, gas(0, { throttle: 0 })).load < 0.2, 'off the throttle');
  });
});

describe('the model of the go-kart', () => {
  it('has its real size, and few triangles', () => {
    const { root } = new KartModel();
    let triangles = 0;
    root.traverse((o) => {
      const g = (o as Mesh).geometry;
      if (g) triangles += (g.index?.count ?? g.attributes.position!.count) / 3;
    });
    assert.ok(triangles < 20000, `${triangles}`);
  });

  it('keeps the hands on the turning wheel without stretching the arms, and hides the head in the view from the seat', () => {
    const m = new KartModel();
    const v = make('kart');
    const rider = m.root.getObjectByName('rider')!;
    const [arm, forearm, , , hand] = rider.children.filter((c) => (c as Mesh).isMesh) as [Object3D, Object3D, Object3D, Object3D, Object3D];
    const heights: number[] = [];
    for (const steer of [-0.5, -0.27, 0, 0.27, 0.5]) {
      v.steer = steer;
      m.sync(v);
      assert.ok(Math.abs(arm.scale.y - UPPER_ARM) < 0.01 && Math.abs(forearm.scale.y - FOREARM) < 0.03, `steer ${steer}: ${arm.scale.y}, ${forearm.scale.y}`);
      heights.push(hand.position.y);
    }
    assert.deepEqual(heights, heights.toSorted((a, b) => a - b), 'to the right: the left hand goes up');
    const hidden = () => {
      let n = 0;
      rider.traverse((o) => void (n += o.visible || o.name === 'santa-hat' ? 0 : 1));
      return n;
    };
    assert.equal(hidden(), 0);
    m.firstPerson = true;
    m.sync(v);
    assert.ok(hidden() > 0 && hand.visible);
  });
});

describe('driving the go-kart', () => {
  const ground: CollisionWorld = { groundAt: () => 0, pushOut: () => undefined };
  const drive = () => {
    const d = new Driving({ roads: new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [0, 0, 400, 0, 0, -400] }]), terrainHeightAt: () => 0, obstacles: ground });
    const w = new Walker(ground);
    w.position.set(5, 1, 0);
    d.switchTo('kart');
    assert.equal(d.enter(w, 0), undefined);
    return { d, w };
  };

  it('gets in and out, looks from the seat and from close behind, and leaves the whole driver', () => {
    const { d, w } = drive();
    assert.equal(d.vehicle, d.kart);
    assert.ok(d.kartModel.root.visible && !d.model.root.visible && !d.bikeModel.root.visible);
    for (let i = 0; i < 120; i++) d.update(1 / 60, gas(), w);
    const p = d.vehicle.drawn.position;
    for (let i = 0; i < 60; i++) d.camera(1 / 60);
    const behind = d.camera(1 / 60);
    assert.ok(Math.hypot(behind.x - p.x, behind.z - p.z) < 5 && behind.y - p.y < 2, 'low and near');
    d.view = 'hood';
    d.update(1 / 60, gas(), w);
    const eyes = d.camera(1 / 60);
    assert.ok(eyes.y - d.vehicle.drawn.position.y < 1 && d.kartModel.firstPerson);
    assert.deepEqual(d.headlights().kind, 'kart');
    d.exit(w);
    assert.equal(d.kartModel.firstPerson, false);
  });

  it('drives races of its own: its best time, its button, and what the way is like', () => {
    const base = { name: 'x', kind: 'sprint', laps: 1, problem: '', moving: 'walk', canDrive: true, vehicle: 'kart' } as const;
    const p = startPrompt(base);
    assert.deepEqual([p.facts, p.action?.label, p.reason], ['Sprint · no best time with the go-kart yet', 'Get in and start (go-kart)', '']);
    assert.equal(startPrompt({ ...base, best: 61.5, trees: false }).facts, 'Sprint · best go-kart without trees 1:01.50');
    assert.equal(startPrompt({ ...base, ground: 'Much gravel' }).reason, 'Much gravel');
  });

  it('leaves the ground in a race by the rule of the other vehicles', () => {
    const { d } = drive();
    d.raceRules = true;
    assert.ok(d.car.raceRules && d.bike.raceRules && d.kart.raceRules);
  });

  it('reaches in a race what hosts are told of each vehicle, and not more', () => {
    for (const [kind, limit] of Object.entries(RACE_LIMITS) as [VehicleKind, { topSpeed: number; acceleration: number }][]) {
      const v = kind === 'bike' ? new Bike(flat()) : new Vehicle(flat(), kind);
      if (kind !== 'kart') v.topSpeedScale = RACE_TOP_SPEED_KMH / (kind === 'car' ? CAR_TOP_SPEED : BIKE_TOP_SPEED_KMH);
      v.raceRules = true;
      v.place(0, 0, 0);
      run(v, 1, () => gas());
      assert.ok(v.speed <= limit.acceleration && v.speed > limit.acceleration * 0.7, `${kind}: ${v.speed} m/s after 1 s`);
      run(v, 90, () => gas());
      assert.ok(Math.abs(v.speed * 3.6 - limit.topSpeed) < limit.topSpeed * 0.03, `${kind}: ${v.speed * 3.6} km/h`);
    }
  });
});
