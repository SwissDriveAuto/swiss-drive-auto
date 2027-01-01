import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Box3, BufferGeometry, Float32BufferAttribute, Group, Raycaster, Vector3 } from 'three';
import { ROAD_STYLE_CODES, type RoadCentreline } from '../../tools/map/types.ts';
import type { EdgePoint } from './bridge.ts';
import { bridgeMesh, pathBridgeMeshes } from './bridge-mesh.ts';
import { Driving } from './drive.ts';
import { GhostPlayer, GhostRecorder } from './ghost.ts';
import { newRace, RaceRun } from './race-model.ts';
import { BIKE_TOP_SPEED_KMH, CAR_TOP_SPEED, RACE_TOP_SPEED_KMH } from './settings.ts';
import { showPathSides, wholeIndex } from './road-material.ts';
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
        const roads = new RoadNetwork([line]);
        const { slabs, rails } = roads.bridgeTile('')!;
        const paths = roads.pathDecks('');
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

    it('change no height, and the circles of a body meet no guardrail of a road there (path-rails.test.ts: what holds a vehicle)', () => {
      const roads = new RoadNetwork([narrow()]);
      assert.ok(roads.pathDecks('')[0]!.rails.length);
      for (const side of [-1, 1]) assert.equal(roads.railPush(side, 10, 0, 0.9), undefined);
      assert.equal(roads.groundAt(0.3, 0, 10, 0), 10);
    });

    it('stay open where another path comes onto them, and where the path goes on', () => {
      const roads = new RoadNetwork([narrow(), path([0, 10, 6, 0, 10, 20]), path([0, 10, 0, 20, 10, 0])]);
      const { rails } = roads.pathDecks('')[0]!;
      const along = (x: number) => rails.filter((r) => Math.sign(r.a.x) === x).reduce((sum, { a, b }) => sum + Math.abs(b.z - a.z), 0);
      assert.ok(Math.abs(along(-1) - 12) < 1e-6);
      assert.ok(along(1) > 8 && along(1) < 10.5, `${along(1)} m`);
    });

    it('end at the edge of the road whose middle their line goes to', () => {
      const street: RoadCentreline = { ...deck([-20, 10, 6, 20, 10, 6], 5), carried: false };
      const { slabs } = new RoadNetwork([narrow(), street]).pathDecks('')[0]!;
      assert.equal(Math.min(...slabs.flat().map((p) => p.z)), -6);
      const end = Math.max(...slabs.flat().map((p) => p.z));
      assert.ok(Math.abs(end - 3.5) < 0.3, `planks up to ${end}`);
      const under = new RoadNetwork([narrow(), { ...street, points: [-20, 5, 0, 20, 5, 0] }]).pathDecks('')[0]!;
      assert.equal(Math.max(...under.slabs.flat().map((p) => p.z)), 6, 'a road below leaves the deck whole');
    });

    it('have planks over the strip of road of the package also in a steep bend', () => {
      const bend = narrow({ points: [0, 10, 0, 0, 12, -3, 3, 14, -3.5], profile: [0, 10, 0, 3, 12, 0, 6.04, 14, 0] });
      const { slabs } = new RoadNetwork([bend]).pathDecks('')[0]!;
      const mesh = new Group().add(...pathBridgeMeshes([{ slabs, rails: [], width: 1.2, on: [], railsOn: [] }], true));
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

    it('have planks over the strip of road of the package where the cross-fall changes', () => {
      // (the package divides it in four: from one end to the other it would be up to 4 cm off)
      const [ext, length, bank] = [1.55, 20, 0.025];
      const roads = new RoadNetwork([narrow({ width: 2.2, points: [0, 10, 0, 0, 10, length], profile: [0, 10, -bank, length, 10, bank] })]);
      const point = (side: number, z: number) => new Vector3(side * ext, 10 + side * ext * bank * ((2 * z) / length - 1), z);
      for (const detail of [true, false]) {
        const mesh = new Group().add(...pathBridgeMeshes(roads.pathDecks('').map((p) => ({ ...p, rails: [] })), detail));
        mesh.updateMatrixWorld();
        for (let k = 0; k < 4; k++) {
          const [z0, z1] = [(k * length) / 4, ((k + 1) * length) / 4];
          const [a, b, c, d] = [point(1, z0), point(-1, z0), point(-1, z1), point(1, z1)];
          for (const tri of [[a, b, c], [a, c, d]]) for (const [u, v, w] of [[0.4, 0.3, 0.3], [0.2, 0.6, 0.2], [0.25, 0.25, 0.5], [0.45, 0.1, 0.45]]) {
            const at = new Vector3().addScaledVector(tri[0]!, u!).addScaledVector(tri[1]!, v!).addScaledVector(tri[2]!, w!);
            const top = new Raycaster(new Vector3(at.x, 30, at.z), new Vector3(0, -1, 0)).intersectObject(mesh)[0]!.point.y - at.y;
            assert.ok(top > 0.03 && top < 0.045, `${top} m over the line at ${at.x}, ${at.z}`);
          }
        }
      }
    });

    it('keep whole planks and a whole block at their ends where the cross-fall changes much', () => {
      // (the strip of the package has pieces of about 7 cm here)
      const roads = new RoadNetwork([narrow({ points: [0, 10, 0, 0, 10, 1.5], profile: [0, 10, 0, 1.5, 10, 0.4] })]);
      const [planks, rest] = pathBridgeMeshes(roads.pathDecks(''), true).map((m) => m.geometry.getAttribute('position'));
      const gaps = new Set<number>();
      const color = pathBridgeMeshes(roads.pathDecks(''), true)[0]!.geometry.getAttribute('color');
      for (let i = 0; i < planks!.count; i += 4) if (color.getX(i) < 0.1) gaps.add(Math.round(planks!.getZ(i) * 10));
      assert.equal(gaps.size, 5, 'six planks');
      let foot = 0;
      for (let i = 0; i < rest!.count; i++) if (rest!.getZ(i) < 0.7 && rest!.getY(i) < 9.3) foot = Math.max(foot, rest!.getZ(i));
      assert.ok(Math.abs(foot - 0.4) < 0.01, `a block of ${foot} m`);
    });

    it('have no two posts close together where a short piece of the railing lies between two others', () => {
      // (a knot of the profile 18 cm before a corner of the line)
      const roads = new RoadNetwork([narrow({ points: [0, 10, -6, 0, 10, 0, 0.1, 10, 6], profile: [0, 10, 0, 5.82, 10, 0.001, 12, 10, 0] })]);
      const paths = roads.pathDecks('');
      assert.ok(paths.flatMap((p) => p.rails).some(({ a, b }) => Math.hypot(b.x - a.x, b.z - a.z) < 0.2), 'there is a short piece');
      const p = pathBridgeMeshes(paths, true)[1]!.geometry.getAttribute('position');
      const feet = new Set<number>();
      for (let i = 0; i < p.count; i++) if (p.getX(i) > 1.05 && Math.abs(p.getY(i) - 9.7) < 0.01) feet.add(Math.round(p.getZ(i) * 100) / 100);
      const edges = [...feet].sort((a, b) => a - b);
      const posts = edges.filter((z, i) => i === 0 || z - edges[i - 1]! > 0.1);
      assert.equal(posts.length, 8);
      for (let i = 1; i < posts.length; i++) assert.ok(posts[i]! - posts[i - 1]! > 1.5 && posts[i]! - posts[i - 1]! < 1.9, `posts at ${posts}`);
    });

    it('keep the railing of a short rest that the roads around them leave', () => {
      const street = (z: number): RoadCentreline => ({ ...deck([-20, 10, z, 20, 10, z], 5), carried: false });
      const channel = { points: [0, 10, -1.25, 0, 10, 1.25], profile: undefined };
      const oneEnd = new RoadNetwork([narrow(channel), street(2.75)]).pathDecks('')[0]!;
      const bothEnds = new RoadNetwork([narrow(), street(-3.5), street(3.5)]).pathDecks('')[0]!;
      for (const { slabs, rails } of [oneEnd, bothEnds]) {
        const along = slabs.reduce((sum, [a, , , d]) => sum + d.z - a.z, 0);
        assert.ok(along > 1 && along < 2.1, `${along} m of planks`);
        // (up to 0.3 m from each road the way is open)
        for (const side of [1, -1]) assert.ok(rails.filter((r) => Math.sign(r.a.x) === side).reduce((sum, { a, b }) => sum + b.z - a.z, 0) > 0.5, 'a railing on each side');
      }
    });

    it('go on without a wall across the deck where two pieces meet', () => {
      const count = (lines: RoadCentreline[]) => pathBridgeMeshes(new RoadNetwork(lines).pathDecks(''), false)[1]!.geometry.getAttribute('position').count;
      const one = count([narrow()]);
      const bend = count([narrow({ points: [0, 10, -6, 0, 10, 0, 0, 10, 6] })]);
      assert.ok(bend < 2 * one, 'the ends are at the two ends only');
    });

    it('are worked out only when they are drawn, and again when a tile beside them comes', () => {
      const roads = new RoadNetwork([deck([30, 10, -6, 30, 10, 6]), narrow()]);
      let asked = 0;
      const inner = roads as unknown as { roadOver: (...a: unknown[]) => boolean };
      const roadOver = inner.roadOver.bind(roads);
      inner.roadOver = (...a) => (asked++, roadOver(...a));
      assert.ok(roads.railPush(33.3, 10, 0, 0.45), 'the rails of roads are there at once');
      const data = roads.bridgeTile('');
      assert.equal(asked, 0);
      const paths = roads.pathDecks('');
      assert.ok(asked > 0);
      assert.equal(roads.pathDecks(''), paths);
      assert.equal(roads.bridgeTile(''), data);
      roads.addTile('beside', { lines: [path([0, 10, 6, 0, 10, 20])] });
      assert.notEqual(roads.bridgeTile(''), data);
      assert.notEqual(roads.pathDecks(''), paths);
    });

    it('have no end in the middle where they go on in the next tile, also when that one comes later', () => {
      const roads = new RoadNetwork([narrow({ points: [0, 10, -6, 0, 10, 0], profile: undefined })]);
      /** What is drawn across the deck at the border, apart from the planks: blocks, posts and caps. */
      const atBorder = (id: string) => {
        const g = pathBridgeMeshes(roads.pathDecks(id), true)[1]!.geometry;
        const [p, n] = [g.getAttribute('position'), g.getAttribute('normal')];
        let count = 0;
        for (let i = 0; i < p.count; i++) if (Math.abs(p.getZ(i)) < 0.01 && Math.abs(n.getZ(i)) > 0.9) count++;
        return count;
      };
      assert.ok(atBorder('') > 0, 'an end while nothing goes on');
      roads.addTile('next', { lines: [narrow({ points: [0, 10, 0, 0, 10, 6], profile: undefined })] });
      const post = 4 * 2; // (the one at the border belongs to one of them)
      assert.ok(atBorder('') + atBorder('next') <= post, `${atBorder('')} and ${atBorder('next')} corners`);
    });

    it('have no folded and no empty faces in a short, sharp bend', () => {
      for (const short of [1.05, 0.6, 0.3])
        for (const points of [[0, 10, short, 0, 10, 0, 6, 10, 0], [-6, 10, 0, 0, 10, 0, 0, 10, short, 6, 10, short], [-6, 10, 0, 0, 10, 0, 0, 10, short, -6, 10, short]]) {
          const paths = new RoadNetwork([narrow({ points, profile: undefined })]).pathDecks('');
          for (const [a, b, c, d] of paths.flatMap((p) => p.slabs))
            for (const [p, q, r] of [[a, b, c], [a, c, d]] as const) {
              const up = (q.z - p.z) * (r.x - p.x) - (q.x - p.x) * (r.z - p.z);
              assert.ok(up > -1e-9, `${points}: a triangle of the deck lies upside down (${up})`);
            }
          // the two triangles of each face look the same way: no edge of a beam runs backwards
          const corners = pathBridgeMeshes(paths, false)[1]!.geometry.getAttribute('position');
          for (let k = 0; k < corners.count; k += 4) {
            const [a, b, c, d] = [0, 1, 2, 3].map((i) => new Vector3().fromBufferAttribute(corners, k + i)) as [Vector3, Vector3, Vector3, Vector3];
            const other = d.sub(a);
            c.sub(a);
            assert.ok(b.sub(a).cross(c).dot(c.clone().cross(other)) > -1e-9, `${points}: a face crosses over itself`);
          }
          for (const detail of [true, false]) for (const { geometry } of pathBridgeMeshes(paths, detail)) {
            const at = (i: number) => new Vector3().fromBufferAttribute(geometry.getAttribute('position'), geometry.index!.getX(i));
            for (let i = 0; i < geometry.index!.count; i += 3) {
              const area = at(i + 1).sub(at(i)).cross(at(i + 2).sub(at(i))).length() / 2;
              assert.ok(area > 1e-7, `${points}: a triangle of ${area} m²`);
            }
          }
        }
    });

    it('stay whole over a path that passes little below', () => {
      const whole = (below: number) => {
        const { slabs, rails } = new RoadNetwork([narrow(), path([-20, 10 - below, 0, 20, 10 - below, 0])]).pathDecks('')[0]!;
        return slabs.length === 1 && rails.length === 2;
      };
      assert.ok(whole(1.2));
      assert.ok(!whole(0.1), 'one at the same height comes onto it');
    });

    it('have their railing open where the high side of a banked road cuts the planks', () => {
      for (const bank of [0.05, -0.05]) {
        const road: RoadCentreline = { ...deck([-20, 9.45, 0, 20, 9.45, 0], 10), carried: false, profile: [0, 9.45, bank, 40, 9.45, bank] };
        const [piece] = new RoadNetwork([narrow({ points: [0, 10, -12, 0, 10, 12], profile: undefined }), road]).pathDecks('');
        const span = (edges: [EdgePoint, EdgePoint][], z: number) => edges.some(([a, b]) => Math.min(a.z, b.z) < z && Math.max(a.z, b.z) > z);
        const planks = piece!.slabs.map(([a, , , d]): [EdgePoint, EdgePoint] => [a, d]);
        const railing = piece!.rails.filter((r) => r.a.x > 0).map((r): [EdgePoint, EdgePoint] => [r.a, r.b]);
        assert.notEqual(span(planks, -3.5), span(planks, 3.5), 'only the high side cuts them');
        for (const z of [-3.5, 3.5]) assert.equal(span(railing, z), span(planks, z), `bank ${bank}, ${z} m`);
      }
    });

    it('keep the corners at the border of a tile where they turn just behind it', () => {
      const before = narrow({ points: [0, 10, -6, 0, 10, 0], profile: undefined });
      const behind = [0, 10, 0, 0, 10, 0.3, 6, 10, 0.3];
      const reversed = [6, 10, 0.3, 0, 10, 0.3, 0, 10, 0];
      for (const turn of [1, -1]) for (const points of [behind, reversed]) {
        const roads = new RoadNetwork([before]);
        roads.addTile('next', { lines: [narrow({ points: points.map((v, i) => (i % 3 ? v : v * turn)), profile: undefined })] });
        const corners = (id: string) => {
          const all = roads.pathDecks(id).flatMap((p) => p.slabs);
          const [first, last] = [all[0]!, all.at(-1)!];
          const end = id === '' || points === reversed ? last.slice(2) : first.slice(0, 2);
          return end.map((p) => `${p.x.toFixed(6)} ${p.z.toFixed(6)}`.replaceAll('-0.000000', '0.000000')).sort();
        };
        assert.deepEqual(corners('next'), corners(''));
      }
    });
  });

  it('leaves the sides of the package at the bridges of paths until the viewer draws its own', () => {
    const geometry = new BufferGeometry();
    const code = ROAD_STYLE_CODES['deck-side'] * 4;
    // a path's side, a road's side, and the strip of a path
    const styles = [[0.6, code], [3.5, code], [0.6, 2]].flatMap((s) => [s, s, s]).flat();
    geometry.setAttribute('position', new Float32BufferAttribute(new Array(27).fill(0), 3));
    geometry.setAttribute('vtRoadStyle', new Float32BufferAttribute(styles, 2));
    geometry.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    showPathSides(geometry, true);
    assert.equal(geometry.index!.count, 9);
    for (let i = 0; i < 2; i++) {
      showPathSides(geometry, false);
      assert.deepEqual([...geometry.index!.array], [3, 4, 5, 6, 7, 8]);
      assert.equal(wholeIndex(geometry)!.count, 9);
    }
    showPathSides(geometry, true);
    assert.equal(geometry.index!.count, 9);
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
