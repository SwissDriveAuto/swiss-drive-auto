/** The little hill on a roof (game-hills.ts, jump-hills.ts, drive.ts), with real collision meshes of fictional houses. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, BufferAttribute, BufferGeometry, PerspectiveCamera, Scene } from 'three';
import { Collider } from './collider.ts';
import { Driving } from './drive.ts';
import { makeGameHills, type GameHillsHost } from './game-hills.ts';
import type { Seat } from './game-seat.ts';
import { domeRise, domeSlope, HILL_STRENGTHS } from './jump-hill.ts';
import { RoadNetwork } from './roadnet.ts';
import type { VehicleInput } from './vehicle.ts';

const coast: VehicleInput = { throttle: 0, steer: 0, handbrake: false };
const full: VehicleInput = { ...coast, throttle: 1 };

/** A shed: 14 m wide and from z = 0 to −`length`, 6 m high in the south; the roof rises by `slope` degrees to the north. */
function shed(slope: number, length = 24): BufferGeometry {
  const g = new BoxGeometry(14, 6, length).toNonIndexed().translate(0, 3, -length / 2);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 1) p.setY(i, 6 - p.getZ(i) * Math.tan((slope * Math.PI) / 180));
  g.computeVertexNormals();
  return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(p.array), 3));
}
const box = (x: number, y: number, z: number, w: number, h: number, l: number) => {
  const p = new BoxGeometry(w, h, l).toNonIndexed().translate(x, y, z).getAttribute('position');
  return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(p.array), 3));
};

/** `people` with a vehicle each in front of `houses`; `ground`: the terrain. */
function town(houses: BufferGeometry[], people = 1, more: { roads?: RoadNetwork; ground?: () => number } = {}) {
  const solid = new Collider(houses);
  const said: string[] = [];
  const seats = Array.from({ length: people }, () => {
    const driving = new Driving({ roads: more.roads ?? new RoadNetwork([]), terrainHeightAt: more.ground ?? (() => 0), obstacles: solid, roofs: solid });
    driving.active = driving.placed = true;
    return { driving, camera: new PerspectiveCamera() } as unknown as Seat;
  });
  const races = { racing: false, raceRules: false };
  let strength = 1;
  const hills = makeGameHills({
    game: { seats, races, scenery: { terrainHeightAt: more.ground ?? (() => 0) }, worldPkg: undefined } as unknown as GameHillsHost['game'],
    scene: new Scene(),
    world: { subset: () => solid } as unknown as GameHillsHost['world'],
    say: (_seat, text) => said.push(text),
    sayShort: () => {},
    strength: () => strength,
    saveStrength: (s) => (strength = s),
    strengthPinned: () => false,
    pictureOpen: () => false,
    padButton: () => '',
    measuring: () => false,
  });
  for (const s of seats) s.driving!.hills = hills.list;
  /** The vehicle of seat `i` at rest at (x, z), on the roof at about height `y`; the camera behind it. */
  const put = (i: number, x: number, z: number, yaw = 0, y = 60) => {
    const v = seats[i]!.driving!.vehicle;
    v.place(x, z, yaw, solid.groundAt(x, z, y, y) ?? 0);
    look(i);
    return v;
  };
  const look = (i: number) => {
    const { position: p, yaw } = seats[i]!.driving!.vehicle;
    const c = seats[i]!.camera;
    c.position.set(p.x + Math.sin(yaw) * 6, p.y + 4, p.z + Math.cos(yaw) * 6);
    c.lookAt(p.x - Math.sin(yaw) * 9, p.y + 1, p.z - Math.cos(yaw) * 9);
  };
  return { hills, seats, races, said, put, look, press: (i = 0) => hills.press(seats[i]!), set: (s: number) => (strength = s) };
}

it('the slope of the dome is that of its height', () => {
  for (const [x, z] of [[0.5, 0.2], [-1.6, 0], [1, -2.5], [0, 3.1], [4, 0], [0, 0]] as const) {
    const [sx, sz] = domeSlope(x, z);
    const rise = (dx: number, dz: number) => (domeRise(Math.hypot(x + dx, z + dz)) - domeRise(Math.hypot(x - dx, z - dz))) / 2e-4;
    assert.ok(Math.abs(sx - rise(1e-4, 0)) < 1e-3 && Math.abs(sz - rise(0, 1e-4)) < 1e-3, `${x}, ${z}`);
  }
});

for (const kind of ['car', 'kart', 'bike'] as const)
  for (const slope of [0, 20, 30, 38])
    for (const strength of HILL_STRENGTHS.keys())
      it(`${kind}, a roof of ${slope} degrees, strength ${strength + 1}: the hill stands on it, throws the vehicle up, and goes again`, () => {
        const t = town([shed(slope)]);
        const roofAt = (z: number) => 6 - z * Math.tan((slope * Math.PI) / 180);
        t.set(strength);
        const d = t.seats[0]!.driving!;
        d.kind = kind;
        const v = t.put(0, 0, -3);
        assert.ok(v.roof.carried);
        t.press();
        assert.deepEqual(t.said, []);
        const [hill] = t.hills.list;
        assert.ok(hill?.roof && Math.abs(hill.y - roofAt(hill.z)) < 0.01 && hill.z < -8.9 && hill.z > -20.3, JSON.stringify(hill));
        t.hills.update(0);
        assert.equal(t.hills.list.length, 1, 'it stays');
        let most = 0;
        let left = 0;
        for (let i = 0; i < 60 * 12 && !(left && v.grounded); i++) {
          v.update(1 / 60, full);
          if (!v.grounded && !left) left = v.position.z;
          if (left && v.position.z > -24) most = Math.max(most, v.position.y - roofAt(v.position.z));
        }
        assert.ok(left < hill.z + 3 && left > hill.z - 0.5, `it leaves the roof on the hill: ${left} of ${hill.z}`);
        assert.ok(most > 1.5, `a real jump: ${most.toFixed(1)} m`);
        // back, and the same key takes it away
        t.put(0, 0, -3);
        t.press();
        assert.equal(t.hills.list.length, 0);
      });

describe('on a roof', () => {
  it('no hill hangs over an edge, wherever one stands and looks', () => {
    for (const slope of [0, 30]) {
      const solid = new Collider([shed(slope)]);
      let stood = 0;
      for (const x of [-6, -3, 0, 4, 6.5])
        for (const z of [-1, -6, -12, -20, -23])
          for (let yaw = 0; yaw < 6.2; yaw += 0.4) {
            const t = town([shed(slope)]);
            t.put(0, x, z, yaw);
            t.press();
            const [hill] = t.hills.list;
            if (!hill) {
              assert.equal(t.said.length, 1);
              assert.match(t.said[0]!, /No room for a hill/);
              continue;
            }
            stood++;
            for (let a = 0; a < 6.28; a += 0.1) assert.ok(solid.groundAt(hill.x + 3.2 * Math.cos(a), hill.z + 3.2 * Math.sin(a), 60, 60) !== undefined, JSON.stringify({ x, z, yaw, hill }));
          }
      assert.ok(stood > 40, `${stood} hills`);
    }
  });

  it('none stands in a chimney, over a hole, on a higher part, on a ridge or behind it', () => {
    const says = (houses: BufferGeometry[], z = -3) => {
      const t = town(houses);
      t.put(0, 0, z);
      t.press();
      return t.hills.list[0]?.z ?? t.said[0];
    };
    const free = says([shed(0, 17)]);
    assert.equal(typeof free, 'number');
    assert.match(String(says([shed(0, 17), box(1, 6.5, -10, 0.8, 2, 0.8)])), /No room/);
    // a yard of 3 m in the middle of four houses
    assert.match(String(says([box(-4.5, 3, -10, 5, 6, 20), box(4.5, 3, -10, 5, 6, 20), box(0, 3, -4, 4, 6, 8), box(0, 3, -15.5, 4, 6, 9)])), /No room/);
    assert.match(String(says([shed(0, 9), box(0, 5, -17, 14, 10, 16)])), /No room/);
    // a ridge across the way, 9 m from the eaves
    const gable = [shed(35, 9), shed(35, 9).rotateY(Math.PI).translate(0, 0, -18)];
    assert.match(String(says(gable, -1)), /No room/);
  });

  it('two joined houses, and two with a narrow gap, are one roof; a street between them is not', () => {
    for (const [gap, room] of [[0, true], [0.4, true], [6, false]] as const) {
      const t = town([shed(0, 10), shed(0, 14).translate(0, 0, -10 - gap)]);
      t.put(0, 0, -5);
      t.press();
      assert.equal(t.hills.list.length, room ? 1 : 0, `a gap of ${gap} m`);
    }
  });

  it('it is no ground for the street below, and one in the street none for a roof', () => {
    // a low roof, beside which the street is close below
    const low = shed(0).translate(0, -4.5, 0);
    const t = town([low], 2);
    t.put(0, 0, -3);
    t.press();
    const [hill] = t.hills.list;
    assert.ok(hill?.roof);
    assert.equal(t.seats[0]!.driving!.groundAt(hill.x, hill.z, 0), 0);
    const v = t.put(1, 30, 0);
    assert.equal(v.roof.carried, false);
    t.press(1);
    const street = t.hills.list[1]!;
    assert.equal(street.roof, undefined);
    assert.equal(street.y, 0);
    assert.ok(Math.abs(t.seats[0]!.driving!.groundAt(street.x, street.z, 0)! - 1) < 1e-9);
  });

  it('it does nothing for who drives on a roof close below it', () => {
    for (const slope of [0, 38]) {
      // a canopy 2.4 m over a lower roof
      const canopy = shed(slope).translate(0, 2.4, 0);
      const t = town([shed(slope)], 2);
      t.put(0, 0, -3);
      t.press();
      const hill = t.hills.list[0]!;
      const own = t.seats[1]!.driving!;
      own.world.roofs = new Collider([shed(slope), canopy]);
      hill.y += 2.4;
      const v = t.put(1, 0, -3);
      for (let i = 0; i < 600 && v.position.z > hill.z - 3; i++) {
        v.update(1 / 60, full);
        assert.ok(v.grounded && !v.boost && Math.abs(v.position.y - 6 + v.position.z * Math.tan((slope * Math.PI) / 180)) < 0.1, `${slope} degrees at ${v.position.z.toFixed(1)}: ${v.position.y.toFixed(2)}`);
      }
      assert.ok(v.position.z <= hill.z - 3, 'past the hill');
    }
  });

  it('it goes when a part of the roof under it is gone', () => {
    const t = town([shed(0, 12), shed(0, 12).translate(0, 0, -12)]);
    t.put(0, 0, -3);
    t.press();
    t.hills.update(0);
    const hill = t.hills.list[0]!;
    assert.ok(hill.z < -14);
    t.seats[0]!.driving!.world.roofs = new Collider([shed(0, -hill.z + 1)]);
    t.hills.update(10);
    assert.equal(t.hills.list.length, 0);
  });

  it('a hill in the street stays there, also below a roof that sticks out', () => {
    const t = town([box(0, 5, -20, 14, 0.3, 14)]);
    const v = t.seats[0]!.driving!.vehicle;
    v.place(0, 0, 0, 0);
    t.look(0);
    t.press();
    const [hill] = t.hills.list;
    assert.ok(hill && !hill.roof && hill.y === 0, JSON.stringify([hill, t.said]));
  });

  it('on the split screen each has their own; none in a race', () => {
    const t = town([shed(0, 40), shed(0, 40).translate(40, 0, 0)], 2);
    t.put(0, 0, -3);
    t.put(1, 40, -3);
    t.press(0);
    t.press(1);
    assert.deepEqual(t.hills.list.map((h) => [h.x, !!h.roof]), [[0, true], [40, true]]);
    // one takes the other's jump
    const other = t.put(1, 0, -12);
    let flew = false;
    for (let i = 0; i < 300 && !flew; i++) {
      other.update(1 / 60, full);
      flew = !other.grounded;
    }
    assert.ok(flew && other.vy > 5);
    t.races.racing = true;
    t.hills.update(1);
    assert.equal(t.hills.list.length, 0);
    t.put(0, 0, -3);
    t.press(0);
    assert.equal(t.hills.list.length, 0);
  });

  it('who stands on the hill when it is taken away comes down on the roof', () => {
    for (const kind of ['car', 'kart', 'bike'] as const) {
      const t = town([shed(0)]);
      const d = t.seats[0]!.driving!;
      d.kind = kind;
      t.put(0, 0, -3);
      t.press();
      const [hill] = t.hills.list;
      const v = t.put(0, hill!.x, hill!.z, 0);
      assert.ok(v.position.y > 6.9, `${kind} on top: ${v.position.y}`);
      t.hills.dispose();
      for (let i = 0; i < 120; i++) v.update(1 / 60, coast);
      assert.ok(v.grounded && v.roof.carried && Math.abs(v.position.y - 6) < 0.05, `${kind}: ${v.position.y}`);
    }
  });
});
