/** Vehicles that hit something in a race, on made-up walls on flat ground. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, type Vector3 } from 'three';
import { Bike } from './bike.ts';
import { railPush, type EdgePoint, type Push, type Rail } from './bridge.ts';
import { Collider } from './collider.ts';
import { Vehicle, type DriveVehicle, type VehicleEnv, type VehicleInput, type VehicleKind } from './vehicle.ts';

const KINDS: readonly VehicleKind[] = ['kart', 'car', 'bike'];
const full: VehicleInput = { throttle: 1, steer: 0, handbrake: false };
const kmh = (v: DriveVehicle) => Math.hypot(v.vx, v.vz) * 3.6;
const rad = (deg: number) => (deg * Math.PI) / 180;

const at = (x: number, z: number): EdgePoint => ({ x, y: 0, z, nx: 0, nz: 0 });
/** Rails through these points, all of them asked, the largest push wins. */
function rails(...lines: (readonly [number, number][])[]): (x: number, y: number, z: number, radius: number) => Push | undefined {
  const all: Rail[] = lines.flatMap((l) => l.slice(1).map((b, i) => ({ a: at(...l[i]!), b: at(...b) })));
  return (x, y, z, radius) => {
    let best: Push | undefined;
    for (const r of all) {
      const p = railPush(r, x, y, z, radius);
      if (p && (!best || Math.hypot(p.x, p.z) > Math.hypot(best.x, best.z))) best = p;
    }
    return best;
  };
}

/** Everything that stops a vehicle along z = 0, which comes from the south. */
const northWall = () => {
  const box = new BoxGeometry(6000, 20, 40);
  box.translate(0, 5, -20);
  return box;
};
const WALLS: Record<string, Partial<VehicleEnv>> = {
  'a rail': { railPush: rails([[-3000, 0], [3000, 0]]) },
  'a building': { obstacles: new Collider([northWall()]) },
};
/** A trunk at the middle of the world. */
const trunk: Partial<VehicleEnv> = {
  obstacles: {
    pushOut(b: Vector3, _top: Vector3, radius: number) {
      const d = Math.hypot(b.x, b.z);
      const depth = radius + 0.3 - d;
      return depth > 0 && d > 0 ? { x: (b.x / d) * depth, z: (b.z / d) * depth } : undefined;
    },
  },
};

/** A vehicle with the rules and the top speed of a race. */
function racer(kind: VehicleKind, over: Partial<VehicleEnv>, race = true): Vehicle | Bike {
  const env: VehicleEnv = { groundAt: () => 0, surfaceAt: () => 'paved', ...over };
  const v = kind === 'bike' ? new Bike(env) : new Vehicle(env, kind);
  v.raceRules = race;
  if (kind !== 'kart') v.topSpeedScale = 2.5;
  return v;
}

/** Puts it `from` m before (0, 0), on its way there at `deg` to the wall with `speed` km/h. */
function towards(v: DriveVehicle, deg: number, speed: number, from = 4): void {
  const yaw = rad(deg - 90);
  v.place(-Math.cos(rad(deg)) * from, Math.sin(rad(deg)) * from, yaw);
  v.vx = (-Math.sin(yaw) * speed) / 3.6;
  v.vz = (-Math.cos(yaw) * speed) / 3.6;
}

function drive(v: DriveVehicle, seconds: number, input: VehicleInput, each?: () => void): void {
  for (let i = 0; i < seconds * 60; i++) {
    v.update(1 / 60, input);
    each?.();
  }
}

describe('the end of a race at a wall', () => {
  for (const kind of KINDS)
    it(`the ${kind} drives on as if nothing was left of the hit`, () => {
      const v = racer(kind, WALLS['a rail']!);
      towards(v, 15, 120);
      const fast = kmh(v);
      for (let i = 0; i < 120 && kmh(v) > fast - 10; i++) v.update(1 / 60, full);
      assert.ok(kmh(v) <= fast - 10, 'it hit the rail');
      v.raceRules = false;
      // far from the rail: only what the vehicle still carries with it counts
      v.position.z += 50;
      const { yaw } = v;
      const before = kmh(v);
      drive(v, 0.5, full);
      assert.ok(kmh(v) >= before - 1, `${before} → ${kmh(v)} km/h`);
      assert.ok(Math.abs(v.yaw - yaw) < 0.005, `turned ${v.yaw - yaw}`);
    });
});

describe('a hit in a race', () => {
  for (const [name, wall] of Object.entries(WALLS))
    for (const kind of KINDS)
      it(`the ${kind} slides along ${name} that it hits at an angle, slower than before`, () => {
        for (const deg of [10, 30, 60])
          for (const speed of [20, 80, kind === 'kart' ? 130 : 300]) {
            if (kind === 'bike' && deg === 60 && speed > 20) continue;
            const v = racer(kind, wall);
            // (near enough that the motorbike is not fast by then)
            const from = kind === 'bike' ? 1.6 : 4;
            towards(v, deg, speed, from);
            const what = `${deg}° at ${speed} km/h`;
            let least = Infinity;
            drive(v, 1, full, () => {
              // (a rider who hits it steeply is thrown, as everywhere: below)
              assert.ok(!(v instanceof Bike && v.crash), `${what}: not thrown`);
              least = Math.min(least, v.position.z);
            });
            drive(v, 1.5, full, () => (least = Math.min(least, v.position.z)));
            assert.ok(kmh(v) > 12, `${what}: goes on (${kmh(v).toFixed(0)} km/h)`);
            assert.ok(v.position.x > 2, `${what}: along the wall (${v.position.x.toFixed(1)} m)`);
            assert.ok(least > 0.4, `${what}: not into the wall`);
            const free = racer(kind, {});
            towards(free, deg, speed, from);
            drive(free, 2.5, full);
            assert.ok(kmh(v) < kmh(free), `${what}: no faster than without a hit`);
          }
      });

  for (const kind of KINDS) {
    it(`the ${kind} gets away from a wall straight ahead: it turns where the driver steers, or goes back`, () => {
      const stand = () => {
        const v = racer(kind, WALLS['a building']!);
        // (slow enough that no rider is thrown)
        towards(v, 90, 5, 2.6);
        drive(v, 1.5, full);
        assert.ok(kmh(v) < 3, 'it stands');
        return v;
      };
      for (const steer of [1, -1]) {
        const v = stand();
        drive(v, 0.8, { ...full, steer });
        drive(v, 1.5, full);
        assert.ok(v.position.x * steer > 1.5, `steering ${steer}: ${v.position.x.toFixed(1)} m to the side`);
        assert.ok(kmh(v) > 5);
      }
      const v = stand();
      const z = v.position.z;
      drive(v, 1, { ...full, throttle: -1 });
      assert.ok(v.position.z > z + 0.8, 'reverse works at once');
    });

    it(`the ${kind} slides along a wall that it backs into`, () => {
      const v = racer(kind, WALLS['a rail']!);
      v.place(0, 3, rad(140));
      drive(v, 4, { ...full, throttle: -1 });
      assert.ok(kmh(v) > 6, `${kmh(v).toFixed(1)} km/h`);
      assert.ok(v.position.z > 0.4, 'not through it');
    });

    it(`the ${kind} comes past a tree that it hits with its side`, () => {
      const v = racer(kind, trunk);
      v.place(0.35, 8, 0);
      v.vz = -12;
      drive(v, 4, full);
      assert.ok(v.position.z < -5, `past the tree (${v.position.z.toFixed(1)})`);
    });

    it(`the ${kind} gets out of a corner between two walls`, () => {
      const v = racer(kind, { railPush: rails([[-60, 0], [0, 0], [0, 60]]) });
      v.place(-8, 9, rad(-45));
      drive(v, 7, full);
      assert.ok(Math.hypot(v.position.x, v.position.z) > 5, `${v.position.x.toFixed(1)}, ${v.position.z.toFixed(1)}`);
    });

    it(`the ${kind} gets out of the gap between the end of a railing and a wall, also when it is steered into it`, () => {
      const gap = kind === 'bike' ? 0.6 : 1.1;
      const v = racer(kind, { railPush: rails([[0, 0], [0, -8]], [[gap, -0.7], [8, 0.2]]) });
      v.place(3, 4, rad(38));
      let inGap = Infinity;
      let out = 0;
      for (let t = 0; t < 8; t += 1 / 60) {
        // always towards the same place behind the gap
        const e = Math.atan2(v.position.x + 0.5, v.position.z + 3) - v.yaw;
        v.update(1 / 60, { ...full, steer: Math.max(-1, Math.min(1, -3 * Math.atan2(Math.sin(e), Math.cos(e)))) });
        if (v.hit) inGap = Math.min(inGap, t);
        out = Math.max(out, Math.hypot(v.position.x - 0.5, v.position.z));
      }
      assert.ok(inGap < 3, 'it came to the gap');
      assert.ok(out > 6, `and out of it (${out.toFixed(1)} m)`);
    });

    it(`the ${kind} never leaves a closed yard with narrow corners, however it is driven`, () => {
      // a triangle with a corner of 20°, between rails and between houses
      const yard: [number, number][] = [[0, 0], [170, 0], [170, 62], [0, 0]];
      const houses = yard.slice(1).map(([bx, bz], i) => {
        const [ax, az] = yard[i]!;
        const length = Math.hypot(bx - ax, bz - az);
        const house = new BoxGeometry(length + 20, 20, 10);
        // (outside: to the left of the way from a to b)
        house.translate(length / 2, 5, -5);
        house.rotateY(-Math.atan2(bz - az, bx - ax));
        house.translate(ax, 0, az);
        return house;
      });
      const inside = ({ x, z }: { x: number; z: number }) => z > 0 && x < 170 && z < (x * 62) / 170;
      for (const walls of [{ railPush: rails(yard) }, { obstacles: new Collider(houses) }]) {
        let seed = 7;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let round = 0; round < 12; round++) {
          const v = racer(kind, walls);
          v.place(130, 20, random() * 6.28);
          const speed = ((kind === 'kart' ? 130 : 300) / 3.6) * random();
          v.vx = -Math.sin(v.yaw) * speed;
          v.vz = -Math.cos(v.yaw) * speed;
          for (let k = 0; k < 15; k++) {
            const input = { throttle: random() < 0.8 ? 1 : -1, steer: Math.round(random() * 2 - 1), handbrake: random() < 0.1 };
            drive(v, 1, input, () => assert.ok(inside(v.position), `${Object.keys(walls)[0]}, round ${round}: ${v.position.x}, ${v.position.z}`));
          }
        }
      }
    });
  }

  it('a rider is thrown by a steep hit, and not by one below 45°', () => {
    const thrown = (deg: number) => {
      const v = racer('bike', WALLS['a rail']!);
      towards(v, deg, 80);
      let crash = false;
      drive(v, 1, full, () => (crash ||= !!(v as Bike).crash));
      return crash;
    };
    assert.deepEqual([30, 40, 50, 90].map(thrown), [false, false, true, true]);
  });

  it('is no brake that wins time: after a hit the vehicle stays slow for as long as the speed that it lost', () => {
    const after = (speed: number) => {
      const v = racer('car', WALLS['a rail']!);
      towards(v, 60, speed);
      let t = 0;
      let slow = 0;
      drive(v, 15, full, () => {
        t += 1 / 60;
        if (kmh(v) < 19) slow = t;
      });
      return slow;
    };
    assert.ok(after(60) < 3, `${after(60).toFixed(1)} s`);
    assert.ok(after(300) > 8, `${after(300).toFixed(1)} s`);
  });

  it('changes nothing outside races', () => {
    for (const kind of KINDS) {
      const v = racer(kind, WALLS['a building']!, false);
      towards(v, 30, 30);
      drive(v, 3, full);
      assert.ok(kmh(v) < 2, `the ${kind} stands, as before`);
    }
  });
});
