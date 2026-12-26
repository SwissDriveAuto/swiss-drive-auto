/** Road tunnels in the viewer: the deck as the car's ground, the walls, the chase camera, the tube's mesh and the terrain opening, on made-up geometry at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { roadCentrelines } from '../../tools/map/road-mesh.ts';
import { buildRoadNetwork } from '../../tools/map/road-network.ts';
import { tunnelHill as hill, tunnelLines } from '../../tools/map/tunnel-fixture.ts';
import { layTunnelLanes } from '../../tools/map/tunnel-lanes.ts';
import { insideOpening, TUBE_COLLAR, tubeSection } from '../../tools/map/tunnels.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { tunnelPortals } from '../../tools/map/tunnel-portals.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { joinTubes } from './tunnel-joints.ts';
import { tubeGeometry } from './tunnel-mesh.ts';
import { checkTunnels, MAX_BOXES, Tunnels } from './tunnels.ts';
import type { VehicleInput } from './vehicle.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area = { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 };
const square = { minE: E - 250, minN: N - 250, maxE: E + 250, maxN: N + 250 };
const terrain = (x: number, z: number) => hill(x + E, N - z);

function setup() {
  const net = buildRoadNetwork(tunnelLines(), area, { heightAt: hill });
  const file = roadCentrelines(net, square, origin).file;
  const roads = RoadNetwork.fromFile(file);
  const portals = tunnelPortals(net, { heightAt: hill, origin });
  const tunnels = new Tunnels(roads);
  tunnels.setPortals([portals]);
  tunnels.addTile('t', file);
  return { roads, tunnels, file, portals };
}

/** The fixture tunnel's tube (its shoulder as the build gives it). */
const sec = tubeSection(5, setup().file.lines.find((l) => l.tunnel)!.shoulder ?? 0);

describe('road tunnels in the viewer', () => {
  it('drives on the deck inside, on the ridge above it', () => {
    const { roads } = setup();
    const deck = roads.groundAt(0, 0, 502.3, terrain(0, 0));
    assert.ok(deck !== undefined && Math.abs(deck - 502) < 0.6, `the deck under the ridge (${deck})`);
    assert.equal(roads.groundAt(0, 0, 550.2, terrain(0, 0)), 550, 'on the ridge the terrain');
    // beside the road in the tube, still the deck; in the rock beside it the terrain
    const side = roads.groundAt(0, -(sec.halfWidth - 0.3), 502.3, terrain(0, 0));
    assert.ok(side !== undefined && side < 504);
    assert.equal(roads.groundAt(0, -(sec.halfWidth + 3), 502.3, terrain(0, 0)), 550);
    const t = roads.tubeAt(0, 0, 503)!;
    assert.equal(t.segment.tunnel?.name, 'Fictional Tunnel');
    assert.ok(Math.abs(t.roof - t.deck - sec.height) < 1e-6);
    assert.equal(roads.tubeAt(0, 0, 540), undefined, 'not in the tube above its roof');
  });

  it('keeps a capsule within the walls, and leaves the open road and the rock alone', () => {
    const { roads } = setup();
    assert.equal(roads.tunnelPush(0, 0, 502.5, 503.5, 0.9), undefined, 'in the middle');
    const push = roads.tunnelPush(0, -(sec.halfWidth - 0.3), 502.5, 503.5, 0.9)!;
    assert.ok(push && push.z > 0.5 && Math.abs(push.x) < 1e-6, 'from the right wall back in');
    assert.equal(roads.tunnelPush(0, -(sec.halfWidth + 5), 502.5, 503.5, 0.9), undefined, 'in the rock: none of its business');
    assert.equal(roads.tunnelPush(-150, -2, 500.5, 501.5, 0.9), undefined, 'the road outside');
    assert.equal(roads.tunnelPush(0, -(sec.halfWidth - 0.3), 548, 549, 0.9), undefined, 'on the ridge');
  });

  it('opens the nearest boxes when a portal has more than the shader takes, and other portals too', () => {
    const { tunnels, portals } = setup();
    const [a, b] = portals.portals;
    // one with 34 boxes of 2 m, and the other end of the tunnel
    const many = Array.from({ length: MAX_BOXES + 2 }, (_, i): (typeof a & object)['openings'][number] => [a!.x + a!.dx * (2 * i + 1), a!.z, a!.dx, a!.dz, 1, 4, a!.y, 0, 1.5, 5]);
    tunnels.setPortals([{ ...portals, portals: [{ ...a!, openings: many }, b!] }]);
    const open = (x: number) => tunnels.hidesTerrain(x, 500.5, 0);
    tunnels.update([{ x: a!.x - a!.dx * 20, z: a!.z }]);
    assert.ok(open(a!.x + a!.dx), 'the mouth of the first');
    tunnels.update([{ x: b!.x - b!.dx * 20, z: b!.z }]);
    assert.ok(open(b!.x + b!.dx), 'the mouth of the other one');
    tunnels.update([{ x: a!.x, z: a!.z + 5 }]);
    assert.ok(open(a!.x + a!.dx * 40));
  });

  it('drives a car through the tunnel and out the other side, under the roof all the way', () => {
    const { roads, tunnels } = setup();
    const d = new Driving({ roads, terrainHeightAt: terrain, obstacles: tunnels.collision(), cameraObstacles: tunnels.collision() });
    // facing east (yaw −π/2)
    d.placeAt(-160, -1.5, -Math.PI / 2);
    d.active = true;
    const input: VehicleInput = { throttle: 0.7, steer: 0, handbrake: false };
    let highest = -Infinity;
    let camHighest = -Infinity;
    let seenInside = false;
    for (let i = 0; i < 60 * 40 && d.vehicle.position.x < 140; i++) {
      d.update(1 / 60, input);
      const p = d.vehicle.position;
      if (Math.abs(p.x) < 90) {
        highest = Math.max(highest, p.y);
        const cam = d.camera(1 / 60);
        camHighest = Math.max(camHighest, cam.y);
        const roof = roads.tunnelCeilingAt(cam.x, cam.z, cam.y);
        assert.ok(roof !== undefined && cam.y < roof, `the chase camera in the tube at x ${cam.x.toFixed(1)} (y ${cam.y.toFixed(2)})`);
        seenInside = true;
      }
    }
    assert.ok(seenInside);
    assert.ok(d.vehicle.position.x >= 140, `out the other side (x ${d.vehicle.position.x.toFixed(1)})`);
    assert.ok(highest < 504, `never up on the ridge (${highest.toFixed(2)})`);
    assert.ok(camHighest < 502 + sec.height, 'nor the camera');
  });

  it('puts the car back into the tunnel only from inside it', () => {
    const { roads } = setup();
    const inside = roads.nearest(0, -1, 500, undefined, 502.5)!;
    assert.ok(inside.segment.tunnel, 'in the tunnel: its road');
    const above = roads.nearest(0, -1, 500, undefined, 550)!;
    assert.ok(above && !above.segment.tunnel, 'on the ridge: a road outside');
  });

  it('builds the tube with its inside facing in', () => {
    const { file } = setup();
    const g = tubeGeometry(joinTubes(file.lines))!;
    assert.ok(g, 'a tube');
    const pos = g.getAttribute('position');
    const idx = g.getIndex()!;
    const tube = g.getAttribute('vtTube');
    let walls = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const h = (tube.getY(a) + tube.getY(b) + tube.getY(c)) / 3;
      const u = (tube.getX(a) + tube.getX(b) + tube.getX(c)) / 3;
      // a triangle of a wall: its front face (counter-clockwise) towards the axis
      if (h < 0.5 || h > sec.wallHeight - 0.2 || Math.abs(Math.abs(u) - sec.halfWidth) > 0.01) continue;
      const va = new Vector3().fromBufferAttribute(pos, a);
      const n = new Vector3().fromBufferAttribute(pos, b).sub(va).cross(new Vector3().fromBufferAttribute(pos, c).sub(va));
      // the wall at u (left positive) lies at world z = −u on this east-going line: inward is +u, i.e. −z for the left wall
      assert.ok(Math.sign(n.z) === Math.sign(u), `the wall at u ${u.toFixed(2)} faces in`);
      walls++;
    }
    assert.ok(walls > 4);
    assert.equal(tubeGeometry(joinTubes(file.lines.filter((l) => !l.tunnel))), undefined, 'no tube without tunnels');
  });

  it('draws two tunnel lines in one bore as one tube, without the walls between them', () => {
    // two eastbound carriageways 3 m apart at 500 m, each 7 m wide (the walls 4.5 m and more from each centreline)
    const line = (z: number): RoadCentreline => ({ kind: 'Autobahn', surface: 'paved', width: 7, carried: false, tunnel: {}, points: [0, 500, z, 100, 500, z], profile: [0, 500, 0, 100, 500, 0], shoulder: 0 });
    const both = tubeGeometry(joinTubes([line(0), line(-3)]))!;
    const hw = tubeSection(7, 0).halfWidth;
    const pos = both.getAttribute('position');
    const idx = both.getIndex()!;
    let between = 0;
    let outer = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const ps = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, idx.getX(t + k)));
      const z = (ps[0]!.z + ps[1]!.z + ps[2]!.z) / 3;
      const y = (ps[0]!.y + ps[1]!.y + ps[2]!.y) / 3;
      if (y < 500.5 || y > 502.5) continue;
      // wall triangles: the inner walls stand at z −hw and −3 + hw, the outer ones at z hw and −3 − hw
      if (Math.abs(z + hw) < 0.01 || Math.abs(z - (-3 + hw)) < 0.01) between++;
      if (Math.abs(z - hw) < 0.01 || Math.abs(z - (-3 - hw)) < 0.01) outer++;
    }
    assert.equal(between, 0, 'no wall inside the other tube');
    assert.ok(outer >= 4, 'the outer walls are drawn');
  });

  it('leaves out the walls of a tube where the collar of a merged mouth encloses them', () => {
    const line: RoadCentreline = { kind: 'Zufahrt', surface: 'paved', width: 6, carried: false, tunnel: {}, points: Array.from({ length: 16 }, (_, i) => [i * 2, 500, 0]).flat(), profile: [0, 500, 0, 30, 500, 0], shoulder: 0 };
    const hw = tubeSection(6, 0).halfWidth;
    const wallsUpTo = (g: ReturnType<typeof tubeGeometry>, x1: number) => {
      const pos = g!.getAttribute('position');
      const idx = g!.getIndex()!;
      const tube = g!.getAttribute('vtTube');
      let n = 0;
      for (let t = 0; t < idx.count; t += 3) {
        const vs = [0, 1, 2].map((k) => idx.getX(t + k));
        const x = vs.reduce((s, v) => s + pos.getX(v), 0) / 3;
        const u = vs.reduce((s, v) => s + tube.getX(v), 0) / 3;
        const h = vs.reduce((s, v) => s + tube.getY(v), 0) / 3;
        if (x < x1 && h > 0.5 && Math.abs(Math.abs(u) - hw) < 0.01) n++;
      }
      return n;
    };
    // the collar encloses the first 8 m
    const covered = (x: number): [number, number] | undefined => (x < 8 ? [490, 520] : undefined);
    assert.ok(wallsUpTo(tubeGeometry(joinTubes([line])), 6.5) > 0, 'drawn without a mouth');
    assert.equal(wallsUpTo(tubeGeometry(joinTubes([line]), [covered]), 6.5), 0, 'not drawn inside the collar');
    assert.ok(wallsUpTo(tubeGeometry(joinTubes([line]), [covered]), 30) > 0, 'drawn beyond it');
  });

  it('keeps the walls of a long segment whose two ends lie inside other tubes', () => {
    // a 4 m tube from x = 0 to 30 with a wider tube ending at each end: its end stations are inside them, its middle is not
    const line = (w: number, x0: number, x1: number): RoadCentreline => ({ kind: 'Zufahrt', surface: 'paved', width: w, carried: false, tunnel: {}, points: [x0, 500, 0, x1, 500, 0], profile: [0, 500, 0, x1 - x0, 500, 0], shoulder: 0 });
    const g = tubeGeometry(joinTubes([line(4, 0, 30), line(8, -10, 0), line(8, 30, 40)]))!;
    const hw = tubeSection(4, 0).halfWidth;
    const pos = g.getAttribute('position');
    const idx = g.getIndex()!;
    const tube = g.getAttribute('vtTube');
    const sides = new Set<number>();
    for (let t = 0; t < idx.count; t += 3) {
      const vs = [0, 1, 2].map((k) => idx.getX(t + k));
      const x = vs.reduce((s, v) => s + pos.getX(v), 0) / 3;
      const u = vs.reduce((s, v) => s + tube.getX(v), 0) / 3;
      const h = vs.reduce((s, v) => s + tube.getY(v), 0) / 3;
      if (x > 5 && x < 25 && h > 0.5 && Math.abs(Math.abs(u) - hw) < 0.01) sides.add(Math.sign(u));
    }
    assert.deepEqual([...sides].sort(), [-1, 1], 'both walls are drawn along the middle');
  });

  it('closes the step where a wide tube ends against a narrow one, facing in', () => {
    // a 7 m tube east to x = 100, where a 3 m tube continues: the ring of quads between them is drawn in the plane x = 100, and faces into the wide tube
    const line = (w: number, x0: number, x1: number): RoadCentreline => ({ kind: 'Zufahrt', surface: 'paved', width: w, carried: false, tunnel: {}, points: [x0, 500, 0, x1, 500, 0], profile: [0, 500, 0, x1 - x0, 500, 0], shoulder: 0 });
    const joined = tubeGeometry(joinTubes([line(7, 0, 100), line(3, 100, 200)]))!;
    const alone = tubeGeometry(joinTubes([line(7, 0, 100)]))!;
    assert.ok(joined.getIndex()!.count > alone.getIndex()!.count + 3 * 2 * 10, 'the joint adds quads');
    // an equal tube there leaves no wall across
    const same = tubeGeometry(joinTubes([line(7, 0, 100), line(7, 100, 200)]))!;
    const at = same.getAttribute('position');
    const tri = same.getIndex()!;
    for (let t = 0; t < tri.count; t += 3) {
      const xs = [0, 1, 2].map((k) => at.getX(tri.getX(t + k)));
      assert.ok(Math.max(...xs) - Math.min(...xs) > 0.05, 'no triangle in a plane across the tube');
    }
    // every joint triangle faces into the wide tube
    const pos = joined.getAttribute('position');
    const idx = joined.getIndex()!;
    let faced = 0;
    for (let t = 0; t < idx.count; t += 3) {
      const ps = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, idx.getX(t + k)));
      if (!ps.every((p) => p.x > 100 && p.x < 100.2)) continue;
      const n = ps[1]!.clone().sub(ps[0]!).cross(ps[2]!.clone().sub(ps[0]!));
      if (n.lengthSq() < 1e-9) continue;
      // the wide tube is the one at x < 100: the front faces −x
      assert.ok(n.x < 0, 'faces into the wide tube');
      faced++;
    }
    assert.ok(faced >= 10, 'the ring is drawn');
  });

  it('opens the terrain at the portals whose tube is loaded, near the camera only', () => {
    const { tunnels, portals } = setup();
    const p = portals.portals[0]!;
    tunnels.update([{ x: p.x - 50, z: p.z }]);
    tunnels.aim(0);
    assert.ok(tunnels.uniforms.vtTunN.value > 0 && tunnels.uniforms.vtTunN.value <= MAX_BOXES);
    assert.ok(tunnels.hidesTerrain(p.x + p.dx * 4, p.y + 2, p.z + p.dz * 4), 'the hill in the mouth');
    assert.ok(!tunnels.hidesTerrain(p.x + p.dx * 4, p.y + 20, p.z + p.dz * 4), 'not above it');
    assert.ok(tunnels.blocked(p.x + p.dx * 4, p.z + p.dz * 4), 'no trees in the mouth');
    assert.ok(!tunnels.blocked(p.x - 60, p.z + 40), 'trees elsewhere');
    tunnels.update([{ x: p.x + 5000, z: p.z }]);
    tunnels.aim(0);
    assert.equal(tunnels.uniforms.vtTunN.value, 0, 'far away the hill is closed');
    // without the tube loaded no hole
    tunnels.removeTile('t');
    const empty = new Tunnels(new RoadNetwork());
    empty.setPortals([portals]);
    empty.update([{ x: p.x - 50, z: p.z }]);
    empty.aim(0);
    assert.equal(empty.uniforms.vtTunN.value, 0);
  });

  it('is the ground for the walker in the tube and the collar, and names the tunnel', () => {
    const { tunnels, portals } = setup();
    const col = tunnels.collision();
    const g = col.groundAt(0, 0, 503, 2);
    assert.ok(g !== undefined && Math.abs(g - 502) < 0.6);
    assert.equal(col.groundAt(0, 0, 551, 2), undefined, 'not on the ridge');
    const p = portals.portals[0]!;
    const c = col.groundAt(p.x - p.dx * 2, p.z - p.dz * 2, p.y + 0.4, 1.5);
    assert.ok(c !== undefined && Math.abs(c - p.y) < 0.3, 'the collar');
    assert.ok(col.pushOut(new Vector3(0, 502.5, -(sec.halfWidth - 0.1)), new Vector3(0, 503.5, -(sec.halfWidth - 0.1)), 0.3), 'the wall');
    assert.equal(tunnels.nameAt(0, 503, 0), 'Fictional Tunnel');
    assert.equal(tunnels.nameAt(0, 551, 0), undefined);
  });

  it('lets a car that keeps to the edge of the road, or slides along a rail, into the bore of a motorway', () => {
    for (const [name, open, bore, carried] of [['a road into a narrower class', 11, 9, false], ['a bridge', 11, 11, true]] as const) {
      const lines = tunnelLines().map((l, i) => ({ ...l, kind: 'Autobahn', width: i === 1 ? bore : open, carried: carried && i !== 1, markings: 'motorway' as const, axisOffset: 5 }));
      layTunnelLanes(lines);
      const net = buildRoadNetwork(lines.map((l) => ({ ...l, axisOffset: 0 })), area, { heightAt: hill });
      const file = roadCentrelines(net, square, origin).file;
      const roads = RoadNetwork.fromFile(file);
      const tunnels = new Tunnels(roads, terrain);
      tunnels.setPortals([tunnelPortals(net, { heightAt: hill, origin })]);
      tunnels.addTile('t', file);
      tunnels.update([{ x: -100, z: 0 }]);
      const walls = tunnels.collision();
      for (const lane of [4, 4.4, 5]) {
        const d = new Driving({ roads, terrainHeightAt: terrain, obstacles: walls, cameraObstacles: walls });
        d.switchTo('car');
        d.active = true;
        d.placeAt(-180, lane, -Math.PI / 2);
        for (let i = 0; i < 60 * 20 && d.vehicle.position.x < -60; i++) d.update(1 / 60, { throttle: 0.6, steer: 0, handbrake: false });
        assert.ok(d.vehicle.position.x >= -60, `${name}, ${lane} m from the centre: stopped at ${d.vehicle.position.x.toFixed(1)}`);
      }
    }
  });

  it('opens the ground for the view that is drawn, and for the vehicles of all of them', () => {
    const { tunnels, portals } = setup();
    const p = portals.portals[0]!;
    const [near, far] = [{ x: p.x - 50, z: p.z }, { x: p.x + 5000, z: p.z }];
    const inHill = () => tunnels.hidesTerrain(p.x + p.dx * 4, p.y + 2, p.z + p.dz * 4);
    tunnels.update([near]);
    tunnels.aim(0);
    const alone = JSON.stringify(tunnels.uniforms);
    tunnels.update([far, near]);
    tunnels.aim(0);
    assert.equal(tunnels.uniforms.vtTunN.value, 0);
    tunnels.aim(1);
    assert.equal(JSON.stringify(tunnels.uniforms), alone);
    assert.ok(inHill());
    tunnels.update([far]);
    assert.ok(!inHill());
  });

  it('reads tunnel files and refuses others; a network without tunnels has none', () => {
    assert.throws(() => checkTunnels({ format: 'something-else' }));
    assert.equal(checkTunnels({ format: 'yourmap-tunnels', version: 1, portals: [], lines: 0, length: 0 }).portals.length, 0);
    const plain = RoadNetwork.fromFile({ ...setup().file, lines: setup().file.lines.map(({ tunnel: _t, ...l }) => l) });
    assert.equal(plain.tubeAt(0, 0, 503), undefined, 'an older package: no tube');
    assert.equal(plain.tunnelPush(0, -3.6, 502.5, 503.5, 0.9), undefined);
  });

  it('gives the inside of the tube and its collars as boxes, where no snow falls', () => {
    const { roads, tunnels, portals } = setup();
    const covered = (x: number, y: number, z: number) => tunnels.insides(x, z, 26).some((b) => insideOpening(b, x, y, z));
    for (const p of portals.portals) {
      const at = (a: number, up: number): [number, number, number] => [p.x + p.dx * a, p.y + p.grade * a + up, p.z + p.dz * a];
      assert.ok(covered(...at(-TUBE_COLLAR + 0.2, 2)), 'in the collar');
      for (const a of [0.5, 5, 20]) {
        const [x, , z] = at(a, 0);
        const tube = roads.tubeAt(x, z, p.y + p.grade * a + 1);
        assert.ok(tube, `a tube ${a} m in`);
        assert.ok(covered(x, tube.deck + 1.5, z), `${a} m in`);
        assert.ok(!covered(x, tube.roof + 3, z), `above the roof ${a} m in`);
      }
      assert.ok(!covered(...at(-TUBE_COLLAR - 0.5, 2)), 'in front of the mouth');
    }
    assert.deepEqual(tunnels.insides(portals.portals[0]!.x + 5000, 0, 26), [], 'none far away');
  });

  /** A network of tunnel lines only, level at 0 m, 8 m wide roads. */
  const bores = (...lines: [number, number][][]) => {
    const file = {
      ...setup().file,
      lines: lines.map((points) => ({ points: points.flatMap(([x, z]) => [x, 0, z]), width: 8, shoulder: 0, surface: 'paved', carried: true, tunnel: {} })),
    } as unknown as ReturnType<typeof setup>['file'];
    const roads = RoadNetwork.fromFile(file);
    return { roads, tunnels: new Tunnels(roads) };
  };
  /** Points inside the tubes (by the network) that no box covers. */
  const gaps = ({ roads, tunnels }: ReturnType<typeof bores>, x0: number, x1: number, z0: number, z1: number) => {
    const boxes = tunnels.insides((x0 + x1) / 2, (z0 + z1) / 2, 60);
    const open: string[] = [];
    for (let x = x0; x <= x1; x += 0.3) for (let z = z0; z <= z1; z += 0.3) if (roads.tubeAt(x, z, 2) && !boxes.some((b) => insideOpening(b, x, 2, z))) open.push(`${x.toFixed(1)},${z.toFixed(1)}`);
    return open;
  };

  it('covers the outside of a sharp bend in a tube', () => {
    const bend = bores([[-20, 0], [0, 0], [-10, 20]]);
    assert.ok(bend.roads.tubeAt(3.9, -0.5, 2), 'the point is in the tube');
    assert.ok(bend.tunnels.insides(0, 0, 26).some((b) => insideOpening(b, 3.9, 2, -0.5)));
    assert.deepEqual(gaps(bend, -19, 9, -9, 19), []);
  });

  it('needs few boxes for twin bores of short segments, straight or in a curve, and leaves no gap', () => {
    const line = (at: (s: number) => [number, number]) => Array.from({ length: 121 }, (_, i) => at(i - 60));
    const straight = bores(line((s) => [s, 0]), line((s) => [s, 14]));
    assert.equal(straight.tunnels.insides(0, 7, 26).length, 2);
    assert.deepEqual(gaps(straight, -20, 20, -8, 22), []);
    const arc = (r: number) => line((s) => [r * Math.sin(s / r), 300 - r * Math.cos(s / r)]);
    const curve = bores(arc(300), arc(286));
    const n = curve.tunnels.insides(0, 7, 26).length;
    assert.ok(n <= 10, `${n} boxes`);
    assert.deepEqual(gaps(curve, -20, 20, -8, 22), []);
  });
});
