/** What a teleport asks of the roads, and where the vehicle stands then. Made-up geometry. */
import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { Box3, Vector3 } from 'three';
import type { RoadCentreline, RoadJunction } from '../../tools/map/types.ts';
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

/** The roads `lines` on flat ground, with one building whose top is at `top` everywhere, and `roof`: a flat roof over x > 0, of this one or another. `landmark`: the one with the top is a landmark. */
function setup(lines: RoadCentreline[], top: number | undefined, { junctions = [], roof, landmark }: { junctions?: RoadJunction[]; roof?: number; landmark?: boolean } = {}) {
  const roads = new RoadNetwork(lines, 32, junctions);
  const world = new CompositeWorld();
  if (roof !== undefined)
    world.add({
      name: 'buildings/other',
      box: new Box3(new Vector3(0, GROUND, -50), new Vector3(50, roof, 50)),
      make: () => ({ groundAt: (_x, _z, fromY, depth) => (roof <= fromY && roof >= fromY - depth ? roof : undefined), pushOut: () => undefined }),
    });
  const { queries } = teleportWorld({ world, terrainAt: () => GROUND, roads: () => roads, streamer: { readyAt: () => true, heightBound: () => undefined, objectTopAt: () => top, landmarkTopAt: () => (landmark ? top : undefined), waterAt: () => false, coverKnownAt: () => true } });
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
    assert.equal(setup([line(110, EAST)], 112, { roof: 112 }).arrive(20, 0), 'fly', 'the bridge goes through it');
    assert.equal(setup([line(GROUND, EAST)], 108).arrive(20, 0), 'fly', 'a passage under it');
    assert.equal(setup([line(110, EAST)], 108).arrive(20, 4.5), 'fly', 'half a metre beside the bridge');
    assert.equal(setup([line(110, EAST, { surface: 'path', width: 2 })], 108).arrive(20, 0), 'fly', 'a bridge for people on foot');
  });

  it('arrives on the bridge over the low part of a building with a tower, or over its yard', () => {
    assert.equal(setup([line(110, EAST)], 160, { roof: 108 }).arrive(20, 0), 110, 'over the low roof');
    assert.equal(setup([line(110, EAST)], 160).arrive(20, 0), 110, 'over the yard, which has no roof');
    assert.equal(setup([line(GROUND, EAST)], 160).arrive(20, 0), 'fly', 'a road on the ground in the yard is no bridge');
    assert.equal(setup([line(GROUND, EAST)], 160, { roof: 98 }).arrive(20, 0), 'fly', 'nor over its cellar');
    assert.equal(setup([line(110, EAST)], 160, { landmark: true }).arrive(20, 0), 'fly', 'a landmark counts as a whole');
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

  it('arrives above two buildings that overlap when the road goes through the taller one', () => {
    const { arrive } = setup([line(110, EAST)], 108, { roof: 115 });
    assert.equal(arrive(20, 0), 'fly');
    assert.equal(arrive(-20, 0), 110, 'where only the lower one is');
    assert.equal(setup([line(110, EAST)], 108, { roof: 109 }).arrive(20, 0), 110, 'both are under the bridge');
  });

  it('in the middle of a junction on a bridge takes the nearest road that ends there', () => {
    const junctions = [{ points: [0, 110, 0, 6, 110, 6, 6, 110, -6, -6, 110, -6, -6, 110, 6] }];
    // (the road beside it at the same height does not meet it, and a path does not count)
    const lines = [line(110, [-60, 0, -6, 0]), line(110, [6, 0, 60, 0]), line(110, [-60, 11, 60, 11], { width: 5 }), line(110, [0, -6, 0, -60], { surface: 'path', width: 2 }), line(GROUND, NORTH)];
    const { queries, arrive } = setup(lines, 108, { junctions });
    for (const [x, z, end] of [[-1, 0, -6], [1, 0, 6], [0.5, 5.5, 6], [0.5, -5.5, 6]] as const) {
      assert.equal(queries.deck!(x, z, 108, 0)?.x, end, `at ${x}, ${z}`);
      assert.equal(arrive(x, z), 110);
    }
    assert.equal(setup(lines, 112, { junctions, roof: 112 }).arrive(1, 0), 'fly', 'a building higher than the junction');
    // (a junction on a slope, 110 m here and 114 m where its road ends, and a bridge over it at 113 m: that one is the highest here)
    const slope = [{ points: [0, 110, 0, 25, 114, 25, 25, 114, -25, -25, 106, -25, -25, 106, 25] }];
    assert.equal(setup([line(114, [25, 0, 90, 0]), line(106, [-90, 0, -25, 0]), line(113, NORTH)], 105, { junctions: slope, roof: 105 }).arrive(1, 0), 113);
    assert.equal(setup([line(106, [-90, 0, -25, 0])], 108, { junctions: slope, roof: 108 }).arrive(1, 0), 'fly', 'its only road ends lower than the building');
    assert.equal(setup(lines.slice(3), 108, { junctions }).arrive(1, 0), 'fly', 'only paths meet there');
  });

  it('shows the place at once: the first camera is as after any other placement', () => {
    const roads = new RoadNetwork([line(110, EAST)]);
    const world = new CompositeWorld();
    const first = (put: (d: Driving) => void) => {
      const d = new Driving({ roads, terrainHeightAt: () => GROUND, obstacles: world, cameraObstacles: world });
      d.placeClear(-80, 0, 0);
      d.camera(1 / 60);
      put(d);
      return d.camera(1 / 60);
    };
    assert.deepEqual(first((d) => d.placeBack(60, 110, 1.75, -Math.PI / 2)), first((d) => d.placeClear(60, 1.75, -Math.PI / 2)));
  });

  it('arrives on the bridge that was chosen, also where a road crosses under its lane, and on that road when it was chosen', () => {
    // (flat ground; the bridge is 7 m wide, so its lane is 1.75 m from its middle)
    const { arrive } = setup([line(110, EAST), line(GROUND, NORTH)], undefined);
    assert.equal(arrive(0.5, 0), 110);
    assert.equal(arrive(0.2, 6), GROUND);
    // (on the lower road, and its lane is nearer to the middle of the bridge)
    for (const z of [0.5, -0.5, 1.2]) assert.equal(arrive(0, z), GROUND, `${z} m from the crossing`);
  });

  it('without a building all is as before', () => {
    assert.equal(setup([line(110, EAST)], undefined).arrive(20, 30), 110);
  });
});

test('beside an object nobody is put into water, a building or a tree, nor under a bridge', () => {
  const world = new CompositeWorld();
  world.add({
    name: 'buildings/one',
    box: new Box3(new Vector3(40, GROUND, 40), new Vector3(50, GROUND + 10, 50)),
    make: () => ({ groundAt: (_x, _z, fromY, depth) => (GROUND + 10 <= fromY && GROUND + 10 >= fromY - depth ? GROUND + 10 : undefined), pushOut: () => undefined }),
  });
  const roads = new RoadNetwork([line(108, EAST), line(GROUND, NORTH)], 32, []);
  const { beside } = teleportWorld({
    world,
    terrainAt: (x) => (x > 90 ? undefined : GROUND),
    roads: () => roads,
    trunksNear: () => [{ x: 20, z: 20, y0: GROUND, y1: GROUND + 3, r: 0.3 }],
    streamer: { readyAt: () => true, heightBound: () => undefined, objectTopAt: () => undefined, waterAt: (x) => x < -50, coverKnownAt: () => true },
  });
  const at: [string, number, number, boolean][] = [['free', 30, 30, true], ['a road on the ground', 0, 30, true], ['a building', 45, 45, false], ['a tree', 20.5, 20, false], ['a bridge', 30, 0, false], ['water', -60, 30, false], ['not loaded', 95, 30, false]];
  for (const [what, x, z, free] of at) assert.equal(beside.stand(x, z), free, what);
  assert.equal(beside.sees([10, GROUND + 4, 20], [30, GROUND + 4, 20]), false, 'through the crown of the tree');
  assert.equal(beside.sees([10, GROUND + 4, 26], [30, GROUND + 4, 26]), true, 'past it');
  assert.equal(beside.sees([10, GROUND + 1.6, 20], [30, GROUND + 0.5, 20]), true, 'under it');
});
