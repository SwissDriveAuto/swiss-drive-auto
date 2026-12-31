/** Vehicles on roofs, with real collision meshes of fictional houses. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, BufferAttribute, BufferGeometry, type Vector3 } from 'three';
import { Bike } from './bike.ts';
import { Collider } from './collider.ts';
import { Driving } from './drive.ts';
import { newRace, RaceRun } from './race-model.ts';
import { RoadNetwork } from './roadnet.ts';
import { Walker } from './walker.ts';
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

/** A house 24 m long whose roof of `slope` degrees rises from both ends (6 m high, z = 0 and −24) to a ridge across the way, at z = −12. */
function gable(slope: number): BufferGeometry {
  const front = house(slope);
  const p = front.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getZ(i) < -10) {
    p.setZ(i, -12);
    if (p.getY(i) > 1) p.setY(i, 6 + 12 * Math.tan((slope * Math.PI) / 180));
  }
  const back = front.clone().rotateY(Math.PI).translate(0, 0, -24);
  const both = new BufferGeometry();
  // (without the wall under the ridge between the two halves: it is inside)
  return both.setAttribute('position', new BufferAttribute(new Float32Array([...front.getAttribute('position').array, ...back.getAttribute('position').array]), 3));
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

/** From the landing on: the greatest distance over the surface below, and how fast it ever rose more than the roof itself does. */
function flight(v: DriveVehicle, surface: (z: number) => number, seconds: number, input: VehicleInput, until: () => boolean = () => false): { over: number; rise: number } {
  const out = { over: 0, rise: 0 };
  run(v, seconds, input, () => {
    out.over = Math.max(out.over, v.position.y - surface(v.position.z));
    if (!v.grounded) out.rise = Math.max(out.rise, v.vy);
    return until();
  });
  return out;
}

for (const [name, make] of makers)
  for (const race of [false, true])
    describe(`${name}: a roof throws it as a hill does, and only then${race ? ', in a race' : ''}`, () => {
      const slope = 30;
      const tan = Math.tan((slope * Math.PI) / 180);
      const ridge = (z: number) => (z > 0 || z < -24 ? 0 : 6 + (12 - Math.abs(z + 12)) * tan);
      const flat = (z: number) => (z > 0 || z < -20 ? 0 : 6);
      /** Down on the roof at `z` with the nose along it. */
      const on = (geometry: BufferGeometry[], z: number, height: number, pitch: number, speed: number) => {
        const v = make(worldOf(...geometry));
        v.raceRules = race;
        v.place(0, 60, 0);
        v.position.set(0, height + 0.1, z);
        v.grounded = false;
        v.pitch = pitch;
        v.vz = -speed;
        v.vy = Math.min(0, speed * Math.tan(pitch)) - 3;
        run(v, 1, coast, () => v.grounded);
        assert.ok(v.roof.carried, 'landed on the roof');
        return v;
      };

      it('lands low on the slope, drives up a few metres and is thrown at the ridge', () => {
        for (const speed of [13, 25]) {
          const v = on([gable(slope)], -3, ridge(-3), slope * (Math.PI / 180), speed);
          const f = flight(v, ridge, 2, coast, () => v.position.z < -24);
          assert.ok(f.rise > speed * tan * 0.5, `${speed} m/s: up with ${f.rise.toFixed(1)} m/s`);
        }
      });

      it('is not thrown when it lands close to the ridge', () => {
        for (const speed of [8, 16, 25]) {
          const v = on([gable(slope)], -10.4, ridge(-10.4), slope * (Math.PI / 180), speed);
          assert.ok(v.position.z > -12, 'before the ridge');
          const f = flight(v, ridge, 3, coast, () => v.position.z < -23.5 || v.position.z > -0.5);
          assert.ok(f.rise <= 0 && f.over < 0.3, `${speed} m/s: ${f.rise.toFixed(1)} m/s up, ${f.over.toFixed(2)} m over the roof`);
        }
      });

      it('slides on when it lands on the side that goes down, and falls over the edge', () => {
        for (const speed of [6, 16]) {
          const v = on([gable(slope)], -14, ridge(-14), -slope * (Math.PI / 180), speed);
          const f = flight(v, ridge, 4, coast, () => v.position.z < -23.5);
          assert.ok(f.rise <= 0 && f.over < 0.1 && v.roof.carried, `stays on it (${f.over.toFixed(2)})`);
          let top = v.position.y;
          run(v, 3, coast, () => {
            assert.ok(v.position.y <= top + 0.11, 'only down');
            top = v.position.y;
            return v.position.y < 0.1;
          });
          assert.ok(v.position.y < 0.1);
        }
      });

      it('does not jump on a flat roof, neither at the landing nor at the edge', () => {
        for (const speed of [5, 15, 40, 80]) {
          const v = on([house(0)], -1, 6, 0, speed);
          const f = flight(v, flat, 3, full, () => v.position.z < -20);
          assert.ok(f.rise <= 0 && (f.over < 0.05 || v.position.z < -20), `${speed} m/s: ${f.over.toFixed(2)} m over the roof`);
          const [z0, y0] = [v.position.z, v.position.y];
          run(v, 4, coast, () => {
            assert.ok(v.position.y <= y0 + 0.05, 'a normal fall');
            return v.position.y < 0.1;
          });
          assert.ok(v.position.y < 0.1 && v.position.z < z0);
        }
      });

      it('is not thrown by a chimney, a dormer or a step', () => {
        const box = (w: number, h: number, l: number, z: number) => new BufferGeometry().setAttribute('position', new BoxGeometry(w, h, l).toNonIndexed().translate(0, 6 + h / 2, z).attributes.position!);
        for (const speed of [6, 15, 30, 60])
          for (const [what, height, extra] of [
            ['a low chimney', 0.45, box(0.8, 0.45, 0.8, -12)],
            ['a small step', 0.15, box(12, 0.15, 6, -14)],
            ['a tile', 0.05, box(12, 0.05, 0.4, -9)],
            ['a dormer', 1, gable(30).scale(0.2, 1, 1).translate(0, -6, 0).scale(1, 1 / 6.93, 1 / 12).translate(0, 6, -11)],
          ] as const) {
            const v = on([house(0), extra], -2, 6, 0, speed);
            const f = flight(v, flat, 3, coast, () => v.position.z < -20);
            assert.ok(f.rise <= 0, `${what} at ${speed} m/s: ${f.rise.toFixed(1)} m/s up`);
            assert.ok(v.position.z < -20 || v.position.y < 6.1 + height, what);
          }
      });
    });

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

  it('let a vehicle come free that is caught at a wall below a steep slope', () => {
    for (const [name, make] of makers) {
      // down the slope of 40 degrees with the nose at a wall
      const wall = new BufferGeometry().setAttribute('position', new BoxGeometry(12, 12, 1).toNonIndexed().translate(0, 8, 0.5).attributes.position!);
      const v = make(worldOf(house(40), wall));
      drop(v, -4, 40, 0.2, 1, Math.PI);
      run(v, 4, coast);
      const z = v.position.z;
      assert.ok(v.roof.carried && z > -3 && z < 0, `${name} stands at the wall`);
      run(v, 5, { ...coast, throttle: -1, steer: 0.5 });
      assert.ok(Math.hypot(v.position.z - z, v.position.x) > 1.5, `${name} came free (${v.position.x.toFixed(1)}, ${(v.position.z - z).toFixed(1)})`);
    }
  });

  it('hold a vehicle over a gap that is narrower than it, in which direction it stands', () => {
    for (const [name, make] of makers)
      for (const [yaw, wide] of [[0, 1.7], [Math.PI / 2, 0.8]] as const) {
        const v = make(worldOf(house(0), house(0).translate(0, 0, -20 - (name === 'car' ? wide : wide / 2))));
        drop(v, -20 - (name === 'car' ? wide : wide / 2) / 2, 0, 0.3, 0, yaw);
        run(v, 2, coast);
        assert.ok(v.roof.carried && v.position.y > 5.9, `${name}, ${yaw}`);
      }
  });

  it('go on where a flat one meets a slope, and a step below the slope stops', () => {
    for (const [name, make] of makers)
      for (const slope of [20, 35, 45])
        for (const wall of [0, 1.2]) {
          const flat = house(0);
          const up = house(slope).translate(0, wall, -20);
          const v = make(worldOf(flat, up));
          drop(v, -8, 0, 0.3, 4);
          run(v, 1, coast, () => v.grounded);
          run(v, 4, { ...coast, throttle: 0.6 }, () => v.position.z < -26);
          if (wall) assert.ok(v.position.z > -20 && v.position.y < 6.5, `${name}, ${slope} degrees: the wall stops it (${v.position.z.toFixed(1)}, ${v.position.y.toFixed(1)})`);
          else assert.ok(v.position.z < -24 && v.position.y > 7, `${name}, ${slope} degrees: ${v.position.z.toFixed(1)}, ${v.position.y.toFixed(1)} high`);
        }
  });

  it('never push a vehicle through a wall between two houses', () => {
    for (const [name, make] of makers)
      for (const wide of [0.6, 1, 1.4, 2, 3]) {
        const v = make(worldOf(house(0), house(0).translate(0, 0, -20 - wide)));
        // from the street, in the gap
        v.place(0, -20 - wide / 2, Math.PI / 2);
        run(v, 6, full, () => {
          const { x, z } = v.position;
          assert.ok(Math.abs(x) >= 6 || (z < -19.99 && z > -20.01 - wide), `${name} in a gap of ${wide} m: ${x.toFixed(1)}, ${z.toFixed(1)}`);
        });
        assert.ok(Math.abs(v.position.x) > 3, `${name} gets out of ${wide} m (${v.position.x.toFixed(1)})`);
      }
  });

  it('let a person out on the roof, never inside the building', () => {
    for (const kind of ['car', 'kart', 'bike'] as const)
      for (const slope of [0, 30, 50])
        // in the middle, at each edge, and beside a higher house
        for (const [x, z] of [[0, -10], [5.6, -10], [-5.6, -10], [0, -0.4], [0, -19.6], [5.4, -19.5]] as const)
          for (const yaw of [0, 1, Math.PI / 2, 4]) {
            const solid = new Collider([house(slope), house(slope).translate(-12, 9, 0)]);
            const d = new Driving({ roads: new RoadNetwork([]), terrainHeightAt: () => 0, obstacles: solid, roofs: solid });
            d.switchTo(kind);
            const y = 6 - z * Math.tan((slope * Math.PI) / 180);
            d.vehicle.place(x, z, yaw, y + 0.1);
            assert.ok(d.vehicle.roof.carried);
            const w = new Walker({ groundAt: (gx, gz, from, depth) => Math.max(solid.groundAt(gx, gz, from, depth) ?? -1e9, from - depth <= 0 ? 0 : -1e9), pushOut: (...a) => solid.pushOut(...a) });
            d.exit(w);
            for (let i = 0; i < 90; i++) w.step(1 / 60, 0, 0);
            const p = w.position;
            assert.ok(p.y > y - 3.3 || Math.abs(p.x) > 6, `${kind} on ${slope} degrees at ${x}, ${z}, ${yaw.toFixed(1)}: stands at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`);
          }
  });

  it('count a gate of a race that the vehicle passes on them, and not one that it leaves out', () => {
    const stamp = { format: 'yourmap-world', version: 2, origin: { e0: 2600000, n0: 1200000 }, data: '' } as const;
    for (const [name, make] of makers)
      for (const aside of [0, 9]) {
        // over the ridge from south to north; the gate on the roof stands in the way, or beside it
        const race = { ...newRace('roof', stamp), start: { x: 0, z: 30, yaw: 0 }, checkpoints: [{ x: aside * 2, z: -10, yaw: 0 }], finish: { x: 0, z: -40, yaw: 0 } };
        const run1 = new RaceRun(race);
        run1.update(0, 31, 0, 0, 29, 0.1);
        const v = make(worldOf(gable(30)));
        v.raceRules = true;
        drop(v, -2, 30, 0.2, 15);
        let [t, x, z] = [1, v.position.x, v.position.z];
        const events: string[] = [];
        v.onStep = (dt) => {
          events.push(...run1.update(x, z, t, v.position.x, v.position.z, t + dt).map((e) => e.type));
          [t, x, z] = [t + dt, v.position.x, v.position.z];
        };
        run(v, 12, full, () => v.position.z < -45);
        assert.ok(v.position.z < -40, `${name} came over the house`);
        assert.deepEqual(events.includes('gate'), aside === 0, `${name}: ${events.join(' ')}`);
        assert.deepEqual(events.includes('finish'), aside === 0, `${name}: ${events.join(' ')}`);
      }
  });

  it('leave two trunks that stand closer than a car as they are: nobody gets through', () => {
    for (const speed of [5, 20, 33]) {
      const trunk = (x: number, b: Vector3, r: number) => {
        const [dx, dz] = [b.x - x, b.z + 20];
        const d = Math.hypot(dx, dz);
        return d < r + 0.2 ? { x: (dx / d) * (r + 0.2 - d), z: (dz / d) * (r + 0.2 - d) } : undefined;
      };
      const pushOut = (b: Vector3, _t: Vector3, r: number) => {
        const [a, c] = [trunk(-0.7, b, r), trunk(0.7, b, r)];
        return a && c ? { x: Math.abs(a.x) > Math.abs(c.x) ? a.x : c.x, z: Math.abs(a.z) > Math.abs(c.z) ? a.z : c.z } : (a ?? c);
      };
      const v = new Vehicle({ groundAt: () => 0, surfaceAt: () => 'paved', obstacles: { pushOut, blocks: () => false } });
      v.place(0, 0, 0);
      v.vz = -speed;
      run(v, 5, full, () => assert.ok(v.position.z > -19.5, `${speed} m/s`));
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
