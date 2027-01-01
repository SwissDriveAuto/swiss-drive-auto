/** A vehicle that is put down where a bridge stops: all of its wheels are on the deck. Made-up geometry. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoadCentreline } from '../../tools/map/types.ts';
import type { VehicleKind } from './car-specs.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';

/** A level road 7 m wide at height `y` from (ax, az) to (bx, bz); above 0 it is a bridge. With a profile, as in a real map: the deck ends with its line. */
const line = (y: number, ax: number, az: number, bx: number, bz: number): RoadCentreline => ({ kind: '6m Strasse', surface: 'paved', width: 7, carried: y > 0, points: [ax, y, az, bx, y, bz], profile: [0, y, 0, Math.hypot(bx - ax, bz - az), y, 0] });
/** The bridge stops at z = 0, 10 m over the ground, for example at a building. */
const STOPS = line(10, 0, -60, 0, 0);

function setup(kind: VehicleKind, lines: RoadCentreline[]) {
  const d = new Driving({ roads: new RoadNetwork(lines), obstacles: { pushOut: () => undefined }, terrainHeightAt: () => 0 });
  d.switchTo(kind);
  return d;
}
const WAYS = {
  'a teleport to a height': (d: Driving, x: number, z: number, yaw: number) => d.placeBack(x, 10, z, yaw),
  'a teleport to a point': (d: Driving, x: number, z: number, yaw: number) => d.placeClear(x, z, yaw),
  'the reset key': (d: Driving, x: number, z: number, yaw: number) => {
    d.vehicle.place(x, z, yaw, 10.3);
    d.reset();
  },
};

describe('a vehicle at the end of a bridge', () => {
  for (const kind of ['car', 'bike', 'kart'] as const)
    for (const [way, put] of Object.entries(WAYS))
      it(`${way} puts the ${kind} on the deck, a little before the end`, () => {
        for (const yaw of [0, Math.PI])
          for (const z of [-0.05, -0.4, -1]) {
            const d = setup(kind, [STOPS]);
            put(d, 1.75, z, yaw);
            const p = d.vehicle.position;
            assert.ok(Math.abs(p.y - 10) < 0.01, `at ${z}, ${yaw}: ${p.y}`);
            assert.ok(p.z <= 0 && p.z > -4.5, `near the place: ${p.z}`);
          }
      });

  it('stays where it is put in the middle of a bridge, and where the road goes on', () => {
    const on = (lines: RoadCentreline[], z: number) => {
      const d = setup('car', lines);
      d.placeBack(1.75, 10, z, 0);
      return [d.vehicle.position.x, d.vehicle.position.y, d.vehicle.position.z];
    };
    assert.deepEqual(on([STOPS], -30), [1.75, 10, -30]);
    assert.deepEqual(on([STOPS, line(10, 0, 0, 0, 60)], -0.4), [1.75, 10, -0.4]);
  });

  it('arrives under the bridge when the place is the road there', () => {
    const d = setup('car', [STOPS, line(0, -60, -0.5, 60, -0.5)]);
    d.placeBack(1.75, 0, -0.5, 0);
    assert.deepEqual([d.vehicle.position.y, d.vehicle.position.z], [0, -0.5]);
    d.vehicle.place(20, -0.5, -Math.PI / 2, 0.3);
    d.reset();
    assert.equal(d.vehicle.position.y, 0);
  });
});

describe('the reset key where a road crosses under a bridge', () => {
  // (the lower road is nearer to the lane than the middle of the bridge)
  const lines = [line(10, 0, -60, 0, 60), line(0, -60, 0.5, 60, 0.5)];
  for (const kind of ['car', 'bike', 'kart'] as const)
    it(`keeps the ${kind} on the bridge, and on the road under it`, () => {
      const reset = (x: number, z: number, y: number) => {
        const d = setup(kind, lines);
        d.vehicle.place(x, z, 0, y + 0.3);
        d.reset();
        return d.vehicle.position.y;
      };
      assert.equal(reset(1.75, 0.5, 10), 10);
      assert.equal(reset(1.75, 0.5, 0), 0);
      assert.equal(reset(0, 2, 0), 0, 'the middle of the bridge is nearer');
      assert.equal(reset(30, 0.5, 0), 0);
    });

  it('puts the motorbike that stands up after a crash where it was', () => {
    const d = setup('bike', lines);
    d.placeClear(1.75, 0.5, 0, 10);
    assert.equal(d.vehicle.position.y, 10);
  });
});
