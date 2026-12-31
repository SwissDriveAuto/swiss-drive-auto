/** A vehicle starts on the roof where the player is (roof-spot.ts, drive.ts `enter`), with real collision meshes of fictional houses. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, BufferAttribute, BufferGeometry } from 'three';
import { BIKE } from './bike.ts';
import { Collider } from './collider.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { spotOnRoof } from './roof-spot.ts';
import { CAR, KART } from './vehicle.ts';
import { Walker } from './walker.ts';

const SIZE = { car: CAR, kart: KART, bike: BIKE };
const KINDS = ['car', 'kart', 'bike'] as const;

/** A box; its top rises by `slope` degrees to the north (−z), from its height at the south wall. */
function house(x: number, z: number, w: number, l: number, height: number, slope = 0, from = 0): BufferGeometry {
  const g = new BoxGeometry(w, height - from, l).toNonIndexed().translate(x, (height + from) / 2, z);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) > height - 0.01) p.setY(i, height + (z + l / 2 - p.getZ(i)) * Math.tan((slope * Math.PI) / 180));
  return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(p.array), 3));
}

/** A street along z, 20 m east of the middle, on flat ground at 0; `deck`: a bridge at this height across it all instead. */
function town(houses: BufferGeometry[], deck?: number, above?: number) {
  const solid = new Collider(houses);
  const y = deck ?? 0;
  const x = deck === undefined ? 20 : 0;
  const roads = new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: deck !== undefined, points: [x, y, -100, x, y, 100] }, ...(above === undefined ? [] : [{ kind: '6m Strasse', surface: 'paved' as const, width: 7, carried: true, points: [x, above, -100, x, above, 100] }])]);
  const d = new Driving({ roads, terrainHeightAt: () => 0, obstacles: solid, roofs: solid });
  const walker = new Walker(solid);
  /** Gets in at (px, py, pz). */
  const enter = (px: number, py: number, pz: number, { fly = false, yaw = 0, pitch = 0, others = [] as { x: number; y: number; z: number }[] } = {}) => {
    walker.teleport(px, py, pz);
    walker.fly = fly;
    assert.equal(d.enter(walker, yaw, undefined, { pitch, others }), undefined);
    return d.vehicle;
  };
  return { d, solid, walker, enter };
}

/** All of the vehicle is over a roof, and it stays where it is with the brake on. */
function standsWell({ d, solid }: ReturnType<typeof town>, what: string): void {
  const v = d.vehicle;
  assert.ok(v.roof.carried, `${what}: on the roof`);
  const { length, width } = SIZE[d.kind];
  for (const f of [-0.5, 0, 0.5])
    for (const s of [-0.5, 0, 0.5]) {
      const [along, beside] = [f * length, s * width];
      const [x, z] = [v.position.x - Math.sin(v.yaw) * along + Math.cos(v.yaw) * beside, v.position.z - Math.cos(v.yaw) * along - Math.sin(v.yaw) * beside];
      assert.ok(solid.groundAt(x, z, v.position.y + 3, 6) !== undefined, `${what}: not over the edge at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
  const at = v.position.clone();
  for (let i = 0; i < 90; i++) v.update(1 / 60, { throttle: 0, steer: 0, handbrake: true });
  assert.ok(v.position.distanceTo(at) < 0.1, `${what}: moved ${v.position.distanceTo(at).toFixed(2)} m`);
}
const inTheStreet = (t: ReturnType<typeof town>, what: string) => {
  const p = t.d.vehicle.position;
  assert.ok(!t.d.vehicle.roof.carried && Math.abs(p.x - 20) < 4 && Math.abs(p.y) < 0.1, `${what}: ${JSON.stringify(p)}`);
};

for (const kind of KINDS)
  describe(`the ${kind}`, () => {
    for (const slope of [0, 30, 42])
      it(`starts where one stands on a roof of ${slope} degrees, and one gets out and in again`, () => {
        for (const yaw of [0, 1, 2.5]) {
          const t = town([house(0, 0, 14, 24, 6, slope)]);
          t.d.kind = kind;
          const y = t.solid.groundAt(1, 2, 99, 99)!;
          const v = t.enter(1, y, 2, { yaw });
          assert.ok(Math.hypot(v.position.x - 1, v.position.z - 2) < 0.01 && v.yaw === yaw, 'exactly there, looking the same way');
          standsWell(t, `yaw ${yaw}`);
          v.yaw = yaw + 0.3;
          const at = v.position.clone();
          t.d.exit(t.walker);
          assert.ok(t.walker.position.distanceTo(at) > 0.8);
          t.d.enter(t.walker, 3);
          assert.ok(v.position.distanceTo(at) < 0.01 && v.yaw === yaw + 0.3, 'the vehicle stood there: one gets into it');
        }
      });

    it('takes the nearest place at an edge, beside a chimney, a higher house and a ridge', () => {
      const flat = [house(0, 0, 14, 24, 6), house(2, 3, 1, 1, 8, 0, 5.9), house(0, -18, 14, 12, 12)];
      const gable = [house(0, 6, 14, 12, 6, 35), house(0, 6, 14, 12, 6, 35).rotateY(Math.PI)];
      for (const [name, houses] of [['flat', flat], ['gable', gable]] as const)
        for (const [x, z] of [[6.9, 0], [-6.9, 11.9], [2, 4.2], [0, -11.5], [1, 0], [3.2, 3]] as const)
          for (const yaw of [0, 0.8, 1.6]) {
            const t = town([...houses]);
            t.d.kind = kind;
            const y = t.solid.groundAt(x, z, 99, 99)!;
            const v = t.enter(x, y, z, { yaw });
            standsWell(t, `${name} ${x}, ${z}, yaw ${yaw}`);
            assert.ok(Math.hypot(v.position.x - x, v.position.z - z) < 7);
          }
    });
  });

describe('from the air', () => {
  it('low over a roof, or looking at it, one starts on it; else in the street', () => {
    const t = town([house(0, 0, 14, 24, 6)]);
    for (const [up, pitch, roof] of [[1, 0, true], [29, 0, true], [29, 1, true], [31, 0, false], [31, -0.3, false], [31, -1.4, true], [200, -1.55, true], [200, -1.2, false], [200, 0.5, false]] as const) {
      t.enter(0, 6 + up, 0, { fly: true, pitch });
      if (roof) standsWell(t, `${up} m, pitch ${pitch}`);
      else inTheStreet(t, `${up} m, pitch ${pitch}`);
    }
    // over open ground, also when one looks at the roof
    t.enter(12, 15, 0, { fly: true, yaw: Math.PI / 2, pitch: -0.7 });
    inTheStreet(t, 'beside the house');
  });

  it('a bridge over a house counts, not the roof under it; under it, the roof', () => {
    const t = town([house(0, 0, 14, 24, 6)], 14);
    t.enter(0, 20, 0, { fly: true });
    assert.ok(!t.d.vehicle.roof.carried && Math.abs(t.d.vehicle.position.y - 14) < 0.1);
    t.enter(0, 9, 0, { fly: true });
    assert.ok(t.d.vehicle.roof.carried);
    // between two bridges
    const two = town([house(0, 0, 14, 24, 6)], 14, 28);
    two.enter(0, 18, 0, { fly: true });
    assert.ok(!two.d.vehicle.roof.carried, 'the bridge between');
  });

  it('a steep look at the roof counts close to its edge too', () => {
    const t = town([house(0, 0, 14, 24, 6)]);
    t.enter(0, 46, -11.2, { fly: true, pitch: -Math.atan(41.6 / 0.5) });
    assert.ok(t.d.vehicle.roof.carried);
  });
});

it('without room, on a steep roof and on a floor inside a house one starts in the street', () => {
  for (const [name, houses, y] of [
    ['a small roof', [house(0, 0, 1.5, 1.5, 6)], 6],
    ['a steep roof', [house(0, 0, 14, 14, 6, 52)], 6 + 7 * Math.tan((52 * Math.PI) / 180)],
    ['a floor', [house(0, 0, 14, 14, 3), house(0, 0, 14, 14, 6.3, 0, 6)], 3],
    ['the ground beside a house', [house(-12, 0, 14, 14, 6)], 0],
    ['a terrace as high as the street', [house(0, 0, 14, 14, 0.2)], 0.2],
  ] as const) {
    const t = town([...houses]);
    t.enter(0, y, 0);
    inTheStreet(t, name);
  }
});

it('one does not get into a vehicle on the roof under a canopy from on top of that', () => {
  const t = town([house(0, 0, 14, 24, 6), house(0, 6, 14, 12, 10, 0, 9.7)]);
  const v = t.enter(0, 6, -6);
  // (it is driven below the canopy)
  v.place(0, 6, 0, 6);
  assert.ok(v.roof.carried);
  t.enter(2, 10, 6);
  assert.ok(Math.abs(v.position.y - 10) < 0.1, `at ${v.position.y}`);
});

it('no wheel stands over a notch in the roof', () => {
  // 0.3 m wide, under the right front wheel of a car that looks north at (0, 0)
  const roofs = new Collider([house(-3.5, 0, 7.6, 24, 6), house(3.65, 5.4, 6.7, 13.2, 6), house(3.65, -6.75, 6.7, 10.5, 6)]);
  const w = { roofs, obstacles: roofs, groundAt: () => 0, roadBetween: () => false };
  const spot = spotOnRoof(w, { x: 0, y: 6, z: 0 }, 0, CAR)!;
  assert.ok(Math.hypot(spot.x, spot.z) > 0.1);
  for (const f of [-1, 1])
    for (const s of [-1, 1]) {
      const [along, beside] = [(f * CAR.wheelbase) / 2, (s * CAR.track) / 2];
      assert.ok(roofs.groundAt(spot.x - Math.sin(spot.yaw) * along + Math.cos(spot.yaw) * beside, spot.z - Math.cos(spot.yaw) * along - Math.sin(spot.yaw) * beside, 7, 2) !== undefined);
    }
});

it('not onto another roof across a yard, not onto the vehicle of somebody else, and not in a race', () => {
  const t = town([house(0, 0, 3, 3, 6), house(0, -12, 14, 10, 6)]);
  t.enter(0, 6, 0);
  assert.ok(!t.d.vehicle.roof.carried || t.d.vehicle.position.z > -2);
  const two = town([house(0, 0, 14, 24, 6)]);
  const v = two.enter(0, 6, 0, { others: [{ x: 0, y: 6, z: 0 }] });
  standsWell(two, 'beside the other');
  assert.ok(Math.hypot(v.position.x, v.position.z) >= 5);
  two.d.exit(two.walker);
  two.d.raceRules = true;
  two.enter(0, 6, 0);
  inTheStreet(two, 'in a race');
});

it('back on the road (U) goes to the street, also from a vehicle that started on a roof', () => {
  const t = town([house(0, 0, 14, 24, 6)]);
  t.enter(0, 6, 0);
  assert.ok(t.d.vehicle.roof.carried && t.d.reset());
  inTheStreet(t, 'after the reset');
});
