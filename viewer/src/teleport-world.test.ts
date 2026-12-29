/** What a teleport asks of the roads, and where the vehicle stands then. Made-up geometry. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { placeFor } from './teleport.ts';
import { teleportWorld } from './teleport-world.ts';
import { CompositeWorld } from './world.ts';

const GROUND = 100;
/** A straight road, 7 m wide and drawn 0.5 m wider on each side. */
const line = (y: number, [ax, az, bx, bz]: [number, number, number, number], over: Partial<RoadCentreline> = {}): RoadCentreline => {
  const l = Math.hypot(bx - ax, bz - az);
  return { kind: '6m Strasse', surface: 'paved', width: 7, carried: y > GROUND, points: [ax, y, az, bx, y, bz], profile: [0, y, 0, l, y, 0], shoulder: 0.5, ...over };
};
const EAST: [number, number, number, number] = [-100, 0, 100, 0];
const NORTH: [number, number, number, number] = [0, 100, 0, -100];

/** The roads `lines` on flat ground, with one building whose top is at `top` everywhere. */
function setup(lines: RoadCentreline[], top: number | undefined) {
  const roads = new RoadNetwork(lines);
  const world = new CompositeWorld();
  const { queries } = teleportWorld({ world, terrainAt: () => GROUND, roads: () => roads, streamer: { readyAt: () => true, heightBound: () => undefined, objectTopAt: () => top } });
  const car = new Driving({ roads, terrainHeightAt: () => GROUND, obstacles: world, cameraObstacles: world });
  /** Where a teleport with the car to (x, z) ends: the height of its wheels, or 'fly'. */
  const arrive = (x: number, z: number) => {
    const p = placeFor('drive', { x, z }, { y: GROUND, yaw: 0 }, queries);
    if (p.mode !== 'drive') return p.mode;
    if (p.y !== undefined) car.placeBack(p.x, p.y, p.z, p.yaw);
    else car.placeClear(p.x, p.z, p.yaw);
    return Math.round(car.vehicle.position.y * 100) / 100;
  };
  return { queries, arrive };
}

describe('a teleport with the car to a road at a building', () => {
  it('arrives on the bridge over the building, in the right lane', () => {
    const { queries, arrive } = setup([line(110, EAST)], 108);
    assert.equal(arrive(20, 0), 110);
    const deck = queries.deck!(20, 3.8, 108, -1)!;
    assert.deepEqual([deck.x, deck.y, Math.round(deck.z * 100) / 100], [20, 110, 1.75], 'the edge that is drawn counts; it keeps right');
    assert.ok(Math.abs(deck.yaw + Math.PI / 2) < 1e-9);
    assert.ok(Math.abs(queries.deck!(20, 0, 108, 1)!.yaw - Math.PI / 2) < 1e-9, 'the other way round');
  });

  it('arrives above a building that is higher than the road, or beside it', () => {
    assert.equal(setup([line(110, EAST)], 112).arrive(20, 0), 'fly', 'the bridge goes through it');
    assert.equal(setup([line(GROUND, EAST)], 108).arrive(20, 0), 'fly', 'a passage under it');
    assert.equal(setup([line(110, EAST)], 108).arrive(20, 4.5), 'fly', 'half a metre beside the bridge');
    assert.equal(setup([line(110, EAST, { surface: 'path', width: 2 })], 108).arrive(20, 0), 'fly', 'a bridge for people on foot');
  });

  it('arrives on the road over a building that is all under the ground', () => {
    assert.equal(setup([line(GROUND, EAST)], 98).arrive(20, 0), GROUND);
  });

  it('of roads on several levels takes the highest one, also when a lower one is nearer', () => {
    for (const lines of [[line(110, EAST), line(120, NORTH)], [line(120, NORTH), line(110, EAST)]]) {
      const { arrive } = setup(lines, 108);
      for (const [x, z] of [[0, 0], [3, 0.2], [1.75, 1.75]] as const) assert.equal(arrive(x, z), 120, `at ${x}, ${z}`);
      assert.equal(arrive(20, 0), 110, 'only the lower one is there');
    }
    // the lower one goes through the building
    assert.equal(setup([line(110, EAST), line(120, NORTH)], 115).arrive(3, 0.2), 120);
  });

  it('of two roads side by side on one level takes the nearer one', () => {
    const { queries } = setup([line(110, EAST), line(110.2, [-100, 6, 100, 6])], 108);
    assert.equal(queries.deck!(20, 2.8, 108, -1)!.y, 110);
    assert.equal(queries.deck!(20, 3.2, 108, -1)!.y, 110.2);
  });

  it('without a building all is as before', () => {
    assert.equal(setup([line(110, EAST)], undefined).arrive(20, 30), 110);
  });
});
