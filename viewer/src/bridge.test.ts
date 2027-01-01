import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Box3, Group, Raycaster, Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { bridgeMesh, pathBridgeMeshes } from './bridge-mesh.ts';
import { Driving } from './drive.ts';
import { GhostPlayer, GhostRecorder } from './ghost.ts';
import { newRace, RaceRun } from './race-model.ts';
import { BIKE_TOP_SPEED_KMH, CAR_TOP_SPEED, RACE_TOP_SPEED_KMH } from './settings.ts';
import { RoadNetwork } from './roadnet.ts';

const deck = (points = [0, 10, -120, 0, 10, 120], width = 7): RoadCentreline =>
  ({ kind: 'road', surface: 'paved', width, carried: true, points });
const full = { throttle: 1, steer: 0, handbrake: false };

describe('bridge edges', () => {
  it('uses the shoulder, crossfall and grade knots, with open approaches and clearance below and above', () => {
    const roads = new RoadNetwork([{ ...deck(), shoulder: 0.5, profile: [0, 10, 0, 120, 15, 0.05, 240, 10, 0] }]);
    for (const side of [-1, 1]) {
      const y = 15 + side * 0.2;
      assert.equal(roads.groundAt(side * 4, 0, 15, 0), y);
      assert.ok(roads.railPush(side * 3.8, y, 0, 0.45)!.x * side < 0);
      assert.equal(roads.railPush(side * 3.8, y + 1, 0, 0.45), undefined);
      assert.equal(roads.railPush(side * 3.8, 0, 0, 0.45), undefined);
      assert.equal(roads.railPush(side * 3.8, 10, 121 * side, 0.45), undefined);
    }
  });

  it('lets the vehicle through while the rails are not solid', () => {
    const roads = new RoadNetwork([deck()]);
    assert.ok(roads.railPush(3.3, 10, 0, 0.45));
    roads.railsSolid = false;
    assert.equal(roads.railPush(3.3, 10, 0, 0.45), undefined);
    assert.ok(roads.bridgeTile('')!.rails.length, 'still drawn');
    roads.railsSolid = true;
    assert.ok(roads.railPush(3.3, 10, 0, 0.45));
  });

  it('shares a mitred bend and reopens connecting lanes across streamed tiles', () => {
    const roads = new RoadNetwork([deck([0, 10, -40, 0, 10, 0, 20, 10, 40])]);
    const rails = roads.bridgeTile('')!.rails;
    assert.deepEqual(rails[0]!.b, rails[2]!.a);
    assert.ok(roads.railPush(3.3, 10, -20, 0.45));
    roads.addTile('next', { lines: [deck([0, 10, -20, 20, 10, -20])] });
    assert.equal(roads.railPush(3.3, 10, -20, 0.45), undefined);
    assert.ok(roads.railPush(-3.3, 10, -20, 0.45));
    roads.removeTile('next');
    assert.ok(roads.railPush(3.3, 10, -20, 0.45));
  });

  it('leaves shared carriageways clear, skips tunnels and ordinary roads and protects an overpass', () => {
    const roads = new RoadNetwork([deck(), deck([6, 10, -120, 6, 10, 120]),
      { ...deck([15, 10, -120, 15, 10, 120]), carried: false },
      { ...deck([25, 10, -120, 25, 10, 120]), tunnel: {} },
      { ...deck([-30, 0, 0, 30, 0, 0]), carried: false }]);
    assert.equal(roads.bridgeTile('')!.rails.length, 2);
    assert.ok(roads.railPush(-3.3, 10, 0, 0.45));
    assert.equal(roads.railPush(-3.3, 0, 0, 0.45), undefined);
  });

  it('tapers the wider span into its neighbour and restores the edge when it unloads', () => {
    const roads = new RoadNetwork([deck([0, 10, -50, 0, 10, 0], 9)]);
    const before = roads.bridgeTile('')!;
    roads.addTile('far', { lines: [deck([400, 10, 0, 400, 10, 40])] });
    assert.equal(roads.bridgeTile(''), before);
    roads.addTile('next', { lines: [deck([0, 10, 0, 0, 10, 50], 6)] });
    for (const side of [-1, 1]) {
      assert.ok(roads.railPush(2.8 * side, 10, 0, 0.45));
      assert.ok(roads.railPush(3.6 * side, 10, -2.5, 0.45));
      assert.equal(roads.railPush(0, 10, 0, 0.9), undefined);
    }
    roads.removeTile('next');
    assert.equal(roads.railPush(2.8, 10, 0, 0.45), undefined);
    assert.ok(roads.railPush(4.3, 10, 0, 0.45));
  });

  it('uses the same geometry at both detail levels and keeps physics after disposal', () => {
    const roads = new RoadNetwork([deck()]);
    const data = roads.bridgeTile('')!;
    const near = bridgeMesh(data, true);
    const far = bridgeMesh(data, false);
    assert.ok(near.geometry.index!.count > far.geometry.index!.count);
    for (const mesh of [near, far]) {
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      assert.equal(box.min.z, -120);
      assert.equal(box.max.z, 120);
      assert.ok(box.max.y > 10.9 && box.min.y < 9.3);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    assert.ok(roads.railPush(3.25, 10, 0, 0.45));
  });

  describe('of paths', () => {
    const narrow = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ ...deck([0, 10, -6, 0, 10, 6], 1.2), shoulder: 0.45, profile: [0, 10, 0, 12, 10, 0], ...over });
    const path = (points: number[]): RoadCentreline => ({ ...narrow({ points }), surface: 'path', carried: false, profile: undefined });

    it('have a closed deck and railings at both sides, also on tracks and unpaved paths', () => {
      for (const line of [narrow(), narrow({ surface: 'path' }), narrow({ surface: 'track', width: 2.2 })]) {
        const { paths, slabs, rails } = new RoadNetwork([line]).bridgeTile('')!;
        assert.deepEqual([slabs.length, rails.length], [0, 0], 'no bridge of a road');
        assert.equal(paths.length, 1);
        assert.equal(paths[0]!.rails.length, 2);
        const half = line.width / 2 + 0.45;
        for (const detail of [true, false]) {
          const meshes = pathBridgeMeshes(paths, detail);
          const { min, max } = new Box3().setFromObject(new Group().add(...meshes));
          assert.ok(min.z >= -6.001 && max.z <= 6.001, 'nothing stands past its ends');
          assert.ok(min.x < -half && max.x > half && max.x < half + 0.2);
          assert.ok(max.y > 10.9 && min.y < 9.5);
          // between the railings nothing stands higher than the planks
          for (const p of meshes.map((m) => m.geometry.getAttribute('position'))) for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < half - 0.06) assert.ok(p.getY(i) < 10.04, `free way at ${p.getX(i)}`);
        }
      }
    });

    it('change no height and stop no vehicle', () => {
      const roads = new RoadNetwork([narrow()]);
      assert.ok(roads.bridgeTile('')!.paths[0]!.rails.length);
      for (const side of [-1, 1]) assert.equal(roads.railPush(side, 10, 0, 0.9), undefined);
      assert.equal(roads.groundAt(0.3, 0, 10, 0), 10);
    });

    it('stay open where another path comes onto them, and where the path goes on', () => {
      const roads = new RoadNetwork([narrow(), path([0, 10, 6, 0, 10, 20]), path([0, 10, 0, 20, 10, 0])]);
      const { rails } = roads.bridgeTile('')!.paths[0]!;
      const along = (x: number) => rails.filter((r) => Math.sign(r.a.x) === x).reduce((sum, { a, b }) => sum + Math.abs(b.z - a.z), 0);
      assert.ok(Math.abs(along(-1) - 12) < 1e-6);
      assert.ok(along(1) > 8 && along(1) < 10.5, `${along(1)} m`);
    });

    it('end at the edge of the road whose middle their line goes to', () => {
      const street: RoadCentreline = { ...deck([-20, 10, 6, 20, 10, 6], 5), carried: false };
      const { slabs } = new RoadNetwork([narrow(), street]).bridgeTile('')!.paths[0]!;
      assert.equal(Math.min(...slabs.flat().map((p) => p.z)), -6);
      const end = Math.max(...slabs.flat().map((p) => p.z));
      assert.ok(Math.abs(end - 3.5) < 0.3, `planks up to ${end}`);
      const under = new RoadNetwork([narrow(), { ...street, points: [-20, 5, 0, 20, 5, 0] }]).bridgeTile('')!.paths[0]!;
      assert.equal(Math.max(...under.slabs.flat().map((p) => p.z)), 6, 'a road below leaves the deck whole');
    });

    it('have planks over the strip of road of the package also in a steep bend', () => {
      const bend = narrow({ points: [0, 10, 0, 0, 12, -3, 3, 14, -3.5], profile: [0, 10, 0, 3, 12, 0, 6.04, 14, 0] });
      const { slabs } = new RoadNetwork([bend]).bridgeTile('')!.paths[0]!;
      const mesh = new Group().add(...pathBridgeMeshes([{ slabs, rails: [], width: 1.2 }], true));
      const ray = new Raycaster();
      mesh.updateMatrixWorld();
      for (const [a, b, c, d] of slabs)
        // (the package draws the triangles a b c and a c d, 3 cm up)
        for (const tri of [[a, b, c], [a, c, d]])
          for (const [u, v, w] of [[0.4, 0.3, 0.3], [0.2, 0.6, 0.2], [0.25, 0.25, 0.5]]) {
            const at = (k: 'x' | 'y' | 'z') => u! * tri[0]![k] + v! * tri[1]![k] + w! * tri[2]![k];
            ray.set(new Vector3(at('x'), 30, at('z')), new Vector3(0, -1, 0));
            const top = ray.intersectObject(mesh)[0]!.point.y - at('y');
            assert.ok(top > 0.03 && top < 0.04, `${top} m over the line`);
          }
    });

    it('go on without a wall across the deck where two pieces meet', () => {
      const count = (lines: RoadCentreline[]) => pathBridgeMeshes(new RoadNetwork(lines).bridgeTile('')!.paths, false)[1]!.geometry.getAttribute('position').count;
      const one = count([narrow()]);
      const bend = count([narrow({ points: [0, 10, -6, 0, 10, 0, 0, 10, 6] })]);
      assert.ok(bend < 2 * one, 'the ends are at the two ends only');
    });
  });

  for (const kind of ['car', 'bike'] as const) {
    function drive() {
      const roads = new RoadNetwork([deck([0, 10, -120, 0, 10, 0])]);
      roads.addTile('other', { lines: [deck([0, 10, 0, 0, 10, 120])] });
      const d = new Driving({ roads, obstacles: { pushOut: () => undefined }, terrainHeightAt: () => 0 });
      d.switchTo(kind);
      d.active = true;
      d.vehicle.topSpeedScale = RACE_TOP_SPEED_KMH / (kind === 'car' ? CAR_TOP_SPEED : BIKE_TOP_SPEED_KMH);
      return d;
    }
    it(kind + ' cannot skip a rail when a boost starts inside a slow frame', () => {
      const d = drive();
      const v = d.vehicle;
      d.placeAt(0.45, 0, -Math.PI / 2);
      v.startBoost(2000 / 3.6, 0.001);
      d.onStep = () => assert.ok(Math.abs(v.position.x) < 3.5);
      d.update(0.25, full);
    });

    it(kind + ' drives under the deck and through both open ends', () => {
      const d = drive();
      const v = d.vehicle;
      v.place(-10, 0, -Math.PI / 2, 0);
      v.vx = 30;
      for (let i = 1; i <= 3; i++) d.update(0.25, full);
      assert.ok(v.position.x > 8);
      assert.equal(v.position.y, 0);
      const roads = new RoadNetwork([deck([0, 10, -8, 0, 10, 8])]);
      const through = new Driving({ roads, obstacles: { pushOut: () => undefined }, terrainHeightAt: () => 10 });
      through.switchTo(kind);
      through.active = true;
      through.placeAt(1, 13, 0);
      through.vehicle.vz = -30;
      for (let i = 1; i <= 4; i++) through.update(0.25, full);
      assert.ok(through.vehicle.position.z < -12);
      assert.equal(through.vehicle.position.y, 10);
    });

    for (const side of [-1, 1]) {
      it(kind + ' stays on the deck at 300 km/h and 4 fps on side ' + side, () => {
        for (const angle of [0.06, 0.5, Math.PI / 2]) {
          const d = drive();
          const v = d.vehicle;
          d.placeAt(0, 0, -angle * side);
          v.vx = side * Math.sin(angle) * 300 / 3.6;
          v.vz = -Math.cos(angle) * 300 / 3.6;
          d.onStep = () => {
            assert.ok(Math.abs(v.position.x) < 3.5);
            assert.ok(Math.abs(v.position.y - 10) < 0.05);
          };
          for (let i = 1; i <= 4; i++) d.update(0.25, full);
          if (angle === 0.06) assert.ok(-v.vz > 55, 'slides along the rail at ' + -v.vz);
        }
      });
      it(kind + ' crosses a streamed seam in a timed sprint, direction ' + side, () => {
        const yaw = side === 1 ? 0 : Math.PI;
        const race = newRace('Crossing', { format: 'yourmap-world', version: 2, origin: { e0: 0, n0: 0 }, data: 'invented' });
        race.start = { x: 0, z: side * 80, yaw };
        race.checkpoints = [{ x: 0, z: 0, yaw }];
        race.finish = { x: 0, z: -side * 80, yaw };
        const d = drive();
        d.placeAt(0, side * 80, yaw);
        const v = d.vehicle;
        v.vz = -side * 300 / 3.6;
        const run = new RaceRun(race, { time: 3, splits: [1.5, 3] });
        const ghost = new GhostRecorder();
        let t = 0, z = v.position.z;
        d.onStep = (dt) => {
          run.update(0, z, t, v.position.x, v.position.z, t + dt, yaw, v.speed);
          t += dt;
          z = v.position.z;
          ghost.push(t, v.pose());
        };
        for (let i = 1; i <= 8; i++) d.update(0.25, full);
        assert.ok(run.finishedIn && Math.abs(run.finishedIn - 1.92) < 0.1);
        assert.equal(run.splits.length, 2);
        assert.equal(new GhostPlayer(ghost.samples).at(1)?.y, 10);
        assert.ok(Math.abs(v.position.x) < 0.01);
      });
    }
  }
});
