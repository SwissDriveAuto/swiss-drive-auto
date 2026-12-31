/** Vehicles on roofs, with real collision meshes of fictional houses. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, BufferAttribute, BufferGeometry } from 'three';
import { Bike } from './bike.ts';
import { Collider } from './collider.ts';
import { Vehicle, type DriveVehicle, type VehicleEnv, type VehicleInput } from './vehicle.ts';

const coast: VehicleInput = { throttle: 0, steer: 0, handbrake: false };
const full: VehicleInput = { ...coast, throttle: 1 };
const brake: VehicleInput = { ...coast, handbrake: true };

/** A house 20 m long (z from 0 to −20) and 12 m wide: its roof is 6 m high at the south end and rises by `slope` degrees to the north, where it ends in a high wall. */
function house(slope: number): BufferGeometry {
  const top = 6 + 20 * Math.tan((slope * Math.PI) / 180);
  const [a, b, c, d] = [[-6, 0], [6, 0], [6, -20], [-6, -20]] as const;
  const h = [6, 6, top, top];
  const corners = [a, b, c, d];
  const triangles: number[] = [];
  const quad = (...p: number[][]) => triangles.push(...p[0]!, ...p[1]!, ...p[2]!, ...p[0]!, ...p[2]!, ...p[3]!);
  const at = (i: number, y: number) => [corners[i]![0], y, corners[i]![1]];
  quad(at(0, h[0]!), at(1, h[1]!), at(2, h[2]!), at(3, h[3]!));
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad(at(i, 0), at(j, 0), at(j, h[j]!), at(i, h[i]!));
  }
  return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(triangles), 3));
}

const makers: [string, (env: VehicleEnv) => DriveVehicle][] = [
  ['car', (env) => new Vehicle(env)],
  ['kart', (env) => new Vehicle(env, 'kart')],
  ['bike', (env) => new Bike(env)],
];

const worldOf = (...geometries: BufferGeometry[]): VehicleEnv => {
  const solid = new Collider(geometries);
  return { groundAt: () => 0, surfaceAt: () => 'off', obstacles: solid, roofs: solid };
};

function run(v: DriveVehicle, seconds: number, input: VehicleInput, each?: () => boolean | void): void {
  for (let i = 0; i < seconds * 60; i++) {
    v.update(1 / 60, input);
    if (each?.()) return;
  }
}

/** In the air over the roof at `z`, `over` m above it, on the way north at `speed`; the nose along the roof, as a rider holds it. */
function drop(v: DriveVehicle, z: number, slope: number, over: number, speed: number, yaw = 0): void {
  v.place(0, 60, yaw);
  v.position.set(0, 6 - z * Math.tan((slope * Math.PI) / 180) + over, z);
  v.vx = -Math.sin(yaw) * speed;
  v.vz = -Math.cos(yaw) * speed;
  v.pitch = Math.cos(yaw) * ((slope * Math.PI) / 180);
  v.grounded = false;
}

for (const [name, make] of makers)
  for (const slope of [0, 30]) {
    const roofAt = (z: number) => 6 - z * Math.tan((slope * Math.PI) / 180);
    const landed = (over = 0.5, speed = 6) => {
      const v = make(worldOf(house(slope)));
      drop(v, -4, slope, over, speed);
      run(v, 2, coast, () => v.grounded);
      assert.ok(v.grounded && v.roof.carried, 'stands on the roof');
      return v;
    };

    describe(`${name} on a roof of ${slope} degrees`, () => {
      it('lands on it, stands on it and drives up on it', () => {
        const v = landed();
        assert.ok(Math.abs(v.position.y - roofAt(v.position.z)) < 0.05);
        run(v, 1.5, brake);
        assert.ok(v.roof.carried && Math.abs(v.position.y - roofAt(v.position.z)) < 0.05);
        assert.ok(Math.abs(v.pitch - (slope * Math.PI) / 180) < 0.05, `tilts with the roof (${v.pitch.toFixed(2)})`);
        const from = v.position.z;
        run(v, 1.2, full);
        assert.ok(v.position.z < from - 0.4, `drives up (${(from - v.position.z).toFixed(2)} m)`);
        assert.ok(v.roof.carried && !v.hit);
      });

      it('counts the slope', () => {
        const v = landed();
        run(v, 0.5, brake);
        const before = v.speed;
        run(v, 0.7, coast);
        if (slope) assert.ok(v.speed < before - 0.8, `rolls back down (${v.speed.toFixed(1)} m/s)`);
        else assert.ok(v.speed <= before + 0.01);
      });

      it('jumps on from the upper edge', () => {
        const v = landed(0.3, 14);
        let peak = 0;
        let left = false;
        run(v, 6, coast, () => {
          if (v.position.z < -20 && !v.grounded) left = true;
          if (left) peak = Math.max(peak, v.position.y);
          return left && v.grounded;
        });
        assert.ok(left && v.grounded, 'flew off and came down');
        if (slope) assert.ok(peak > roofAt(-20) + 0.3, `thrown up by the slope (${(peak - roofAt(-20)).toFixed(2)} m)`);
        assert.ok(v.position.y < 0.1 && v.position.z < -21, `lands behind the house (${v.position.z.toFixed(1)})`);
      });

      it('leaves over the lower edge at a crawl and is not caught in the wall', () => {
        const v = make(worldOf(house(slope)));
        drop(v, -4, slope, 0.3, 1.5, Math.PI);
        run(v, 9, { ...coast, throttle: 0.15 }, () => v.position.z > 0.1 && v.grounded);
        assert.ok(v.position.y < 0.1 && v.position.z > 1, `on the street before the house (${v.position.y.toFixed(1)}, ${v.position.z.toFixed(1)})`);
        const z = v.position.z;
        run(v, 4, full);
        assert.ok(v.position.z > z + 5, 'drives on');
      });

      it('leaves over the side along the wall and is not caught in it', () => {
        const v = make(worldOf(house(slope)));
        // nearly along the west edge
        drop(v, -8, slope, 0.3, 5, 0.15);
        v.position.x = -5.6;
        run(v, 6, coast, () => v.position.y < 0.1);
        assert.ok(v.position.y < 0.1, 'on the street');
        run(v, 3, full);
        assert.ok(v.position.x < -6 || v.position.z < -20, `beside the house (${v.position.x.toFixed(1)}, ${v.position.z.toFixed(1)})`);
      });

      it('is stopped by the wall from the side, on the street and in a jump below the edge', () => {
        for (const height of [0, 2, 4, 4.7]) {
          const v = make(worldOf(house(slope)));
          v.place(0, 8, 0);
          v.position.y = height;
          v.grounded = height === 0;
          v.vz = -15;
          run(v, 4, height ? coast : full, () => assert.ok(v.position.z > 0 && !v.roof.carried, `stays outside (from ${height} m: ${v.position.z.toFixed(2)})`));
          assert.ok(v.position.y < 0.1);
        }
      });
    });
  }

describe('roofs', () => {
  it('stop a vehicle at a higher house beside them, and at a chimney', () => {
    for (const [name, make] of makers)
      for (const [w, h] of [[12, 12], [1.2, 1.8]] as const) {
        const block = new BoxGeometry(w, h, 1.2).translate(0, 6 + h / 2, -14).toNonIndexed();
        const v = make(worldOf(house(0), new BufferGeometry().setAttribute('position', block.attributes.position!)));
        drop(v, -4, 0, 0.3, 5);
        run(v, 3, full, () => assert.ok(v.position.z > -13.4, `${name} before the block`));
        assert.ok(v.position.y > 5.9);
      }
  });

  it('carry over a narrow gap between two houses', () => {
    for (const [name, make] of makers) {
      const v = make(worldOf(house(0), house(0).translate(0, 0, -20.3)));
      drop(v, -8, 0, 0.3, 8);
      run(v, 1.9, coast);
      assert.ok(v.position.z < -21 && v.position.y > 5.9, `${name} on the second roof (${v.position.z.toFixed(1)}, ${v.position.y.toFixed(1)})`);
    }
  });

  it('carry nobody who drives beside or under them, and cost nothing there', () => {
    let asked = 0;
    const solid = new Collider([house(0)]);
    const v = new Vehicle({ groundAt: () => 0, surfaceAt: () => 'paved', obstacles: solid, roofs: { groundAt: () => (asked++, 6) } });
    v.place(12, 10, 0);
    asked = 0;
    run(v, 3, full);
    assert.equal(asked, 0);
    assert.ok(v.grounded && v.position.y === 0);
  });

  it('let a vehicle fall that leaves right after it landed, also a fallen bike', () => {
    for (const [name, make] of makers)
      for (const wheel of [0, 1.6]) {
        const v = make(worldOf(house(0)));
        drop(v, -0.4, 0, 0.05, 8, Math.PI);
        // (nose up: the rider falls)
        v.pitch = wheel;
        let last = v.position.y;
        run(v, 3, coast, () => {
          assert.ok(last - v.position.y < 0.5, `${name} falls, it does not jump down (${last.toFixed(1)} to ${v.position.y.toFixed(1)})`);
          last = v.position.y;
          return v.position.y < 0.1;
        });
        assert.ok(v.position.y < 0.1);
      }
  });

  it('carry over a step that the body passes over', () => {
    for (const [name, make] of makers) {
      const low = name === 'car' ? 0.9 : 0.3;
      const v = make(worldOf(house(0), house(0).translate(0, low, -20)));
      drop(v, -12, 0, 0.3, 8);
      run(v, 1.6, coast);
      assert.ok(v.position.z < -21 && Math.abs(v.position.y - 6 - low) < 0.1, `${name} (${v.position.z.toFixed(1)}, ${v.position.y.toFixed(1)})`);
    }
  });

  it('are the same in a race', () => {
    for (const [name, make] of makers) {
      const v = make(worldOf(house(30)));
      v.raceRules = true;
      drop(v, -4, 30, 0.3, 14);
      let peak = 0;
      run(v, 6, coast, () => {
        peak = Math.max(peak, v.position.y);
        return v.position.z < -20 && v.grounded;
      });
      assert.ok(peak > 6 + 20 * Math.tan(Math.PI / 6) + 0.3 && v.position.y < 0.1, `${name} jumps from the upper edge (${peak.toFixed(1)})`);
    }
  });

  it('take a vehicle back that is put down on them', () => {
    for (const [, make] of makers) {
      const v = make(worldOf(house(30)));
      const y = 6 + 8 * Math.tan(Math.PI / 6);
      v.place(0, -8, 0, y + 0.3);
      assert.ok(v.roof.carried && Math.abs(v.position.y - y) < 1e-4);
      v.place(0, -8, 0, 0.3);
      assert.ok(!v.roof.carried && v.position.y === 0);
    }
  });
});
