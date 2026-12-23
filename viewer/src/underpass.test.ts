/** A road over a low underpass that is built as a tunnel: everything on the road above stays there, everything in the tunnel stays in it. Made-up geometry. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OPENING_ABOVE, OPENING_BELOW, tubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { Tunnels } from './tunnels.ts';
import type { VehicleKind } from './vehicle.ts';
import { Walker } from './walker.ts';

const DECK = 500;
/** Where the tunnel's portals are: z = ±HALF. */
const HALF = 9;
const sec = tubeSection(5, 0.4);
const line = (width: number, points: number[], over: Partial<RoadCentreline> = {}): RoadCentreline => {
  const l = Math.hypot(points[3]! - points[0]!, points[5]! - points[2]!);
  return { kind: '4m Strasse', surface: 'paved', width, carried: false, points, profile: [0, points[1]!, 0, l, points[4]!, 0], shoulder: 0.4, ...over };
};

/** A road along x on an embankment `cover` m over a road along z, which goes under it in a tunnel (lower than the tunnel's own roof). */
function setup(cover: number, carried = false) {
  const top = DECK + cover;
  const terrain = (_x: number, z: number) => DECK + cover * Math.max(0, Math.min(1, (HALF - Math.abs(z)) / 3));
  const roads = new RoadNetwork([
    line(7, [-120, top, 0, 120, top, 0], { carried }),
    line(5, [0, DECK, 120, 0, DECK, HALF]),
    line(5, [0, DECK, HALF, 0, DECK, -HALF], { tunnel: { name: 'Fictional Underpass' } }),
    line(5, [0, DECK, -HALF, 0, DECK, -120]),
  ]);
  const portal = (s: 1 | -1): TunnelPortal => ({
    x: 0, y: DECK, z: HALF * s, dx: 0, dz: -s, grade: 0, width: 5, shoulder: 0.4, wallTop: 0, open: HALF,
    openings: [[0, (HALF * s) / 2, 0, -s, HALF / 2, sec.halfWidth + 0.3, DECK, 0, OPENING_BELOW, sec.height + OPENING_ABOVE]],
  });
  const tunnels = new Tunnels(roads, terrain);
  tunnels.setPortals([{ format: 'yourmap-tunnels', version: 1, portals: [portal(1), portal(-1)], lines: 1, length: 2 * HALF }]);
  tunnels.update(0, 0);
  const walls = tunnels.collision();
  const drive = (kind: VehicleKind) => {
    const d = new Driving({ roads, terrainHeightAt: terrain, obstacles: walls, cameraObstacles: walls });
    d.switchTo(kind);
    d.active = true;
    return d;
  };
  /** The world a walker has: the terrain where it is drawn, and the tunnel. */
  const ground = (x: number, z: number, fromY: number, depth: number) => {
    const h = terrain(x, z);
    const t = h <= fromY && h >= fromY - depth && !tunnels.hidesTerrain(x, h, z) ? h : undefined;
    const g = walls.groundAt(x, z, fromY, depth);
    return t === undefined ? g : g === undefined ? t : Math.max(t, g);
  };
  const walker = () => new Walker({ groundAt: ground, pushOut: (a, b, r) => walls.pushOut(a, b, r) });
  return { top, terrain, roads, tunnels, drive, walker };
}

const gas = { throttle: 0.6, steer: 0, handbrake: false };

for (const cover of [3.2, 4, 5])
  describe(`a road ${cover} m over the deck of an underpass`, () => {
    for (const kind of ['car', 'bike'] as const) {
      it(`keeps a ${kind} on the upper road, whatever the lane`, () => {
        const s = setup(cover);
        for (const lane of [-2, 0, 2]) {
          const d = s.drive(kind);
          d.placeAt(-60, lane, -Math.PI / 2);
          for (let i = 0; i < 60 * 30 && d.vehicle.position.x < 60; i++) {
            d.update(1 / 60, gas);
            const p = d.vehicle.position;
            assert.ok(Math.abs(p.y - s.top) < 0.05, `on the road at x ${p.x.toFixed(1)} (y ${p.y.toFixed(2)})`);
            assert.ok(Math.abs(p.z - lane) < 0.05, 'no wall of the tunnel pushes it');
            assert.ok(d.camera(1 / 60).y > s.top, 'nor is the camera in the tunnel');
          }
          assert.ok(d.vehicle.position.x >= 60, 'and nothing stops it');
        }
      });

      it(`keeps a ${kind} in the tunnel, in and out without a jump`, () => {
        const s = setup(cover);
        const d = s.drive(kind);
        d.placeAt(1, 60, 0);
        let camera = d.camera(1 / 60).y;
        for (let i = 0; i < 60 * 30 && d.vehicle.position.z > -60; i++) {
          d.update(1 / 60, gas);
          const p = d.vehicle.position;
          assert.ok(Math.abs(p.y - DECK) < 0.05, `on the deck at z ${p.z.toFixed(1)} (y ${p.y.toFixed(2)})`);
          const c = d.camera(1 / 60);
          // behind a car that has left the tunnel the camera goes over the bank at the mouth
          if (Math.abs(p.z) < HALF) assert.ok(c.y < s.top, `the camera stays below the upper road (${c.y.toFixed(2)})`);
          assert.ok(Math.abs(c.y - camera) < cover / 2, `the camera does not jump at z ${p.z.toFixed(1)}`);
          camera = c.y;
        }
        assert.ok(d.vehicle.position.z <= -60, 'out the other side');
      });
    }

    it('keeps the walker on both levels', () => {
      const s = setup(cover);
      const over = s.walker();
      over.teleport(-15, s.top, 1);
      for (let i = 0; i < 600; i++) {
        over.step(1 / 60, 0.05, 0);
        assert.ok(Math.abs(over.position.y - s.top) < 0.05, `on the road at x ${over.position.x.toFixed(1)} (y ${over.position.y.toFixed(2)})`);
      }
      assert.ok(over.position.x > 14.9);
      const under = s.walker();
      under.teleport(1, DECK, 20);
      for (let i = 0; i < 800; i++) {
        under.step(1 / 60, 0, -0.05);
        assert.ok(Math.abs(under.position.y - DECK) < 0.05, `on the deck at z ${under.position.z.toFixed(1)}`);
      }
      assert.ok(under.position.z < -19.9);
    });

    it('names the tunnel and puts the car back only for who is in it', () => {
      const s = setup(cover);
      assert.equal(s.tunnels.nameAt(0, s.top + 1, 1), undefined);
      assert.equal(s.tunnels.nameAt(0, DECK + 1, 1), 'Fictional Underpass');
      const d = s.drive('car');
      for (const y of [DECK, s.top]) {
        // nearest to the centre line of the road below
        d.vehicle.place(0.2, 1, 0, y);
        d.reset();
        assert.ok(Math.abs(d.vehicle.position.y - y) < 0.5, `reset at ${y}: ${d.vehicle.position.y}`);
        d.placeClear(0.2, 1, 0, y);
        assert.ok(Math.abs(d.vehicle.position.y - y) < 0.5, `put clear at ${y}: ${d.vehicle.position.y}`);
      }
    });
  });

describe('levels over an underpass', () => {
  it('keeps the car on a bridge over it', () => {
    const { roads, terrain, top } = setup(3.2, true);
    for (let x = -10; x <= 10; x += 0.5) assert.equal(roads.groundAt(x, 0, top, DECK), top, `at x ${x}`);
    assert.equal(roads.groundAt(0, 0, DECK, terrain(0, 0)), DECK);
  });

  it('forgives a dip of the wheels on the upper road, and a jump in the tunnel', () => {
    const { roads, top } = setup(3.2);
    assert.equal(roads.groundAt(0, 0, top - 0.9, top), top);
    assert.equal(roads.groundAt(0, 0, DECK + 2, top), DECK);
  });

  it('leaves the car on the deck where the hillside at the mouth is just above it', () => {
    const { roads } = setup(3.2);
    for (const bank of [0.3, 0.8, 1.5]) assert.equal(roads.groundAt(0, HALF - 1, DECK + 0.7, DECK + bank), DECK, `a bank of ${bank} m`);
  });

  it('does not fall to a junction inside the tunnel', () => {
    const top = DECK + 3.5;
    const file = {
      format: 'yourmap-road-lines' as const, version: 1 as const,
      lines: [
        line(6, [-40, top, 0, 40, top, 0]),
        line(3, [0, DECK, 20, 0, DECK, 0], { tunnel: {} }),
        line(3, [0, DECK, 0, 0, DECK, -20], { tunnel: {} }),
        line(3, [0, DECK, 0, 20, DECK, -10], { tunnel: {} }),
      ],
      junctions: [{ points: [0, DECK, 0, 2, DECK, 2, 2, DECK, -2, -2, DECK, -2, -2, DECK, 2] }],
    };
    const roads = RoadNetwork.fromFile(file);
    for (let x = -4; x <= 4; x += 0.25) {
      assert.ok(Math.abs(roads.groundAt(x, 0, top, top)! - top) < 1e-6, `on the road at x ${x}`);
      assert.ok(Math.abs(roads.groundAt(x, 2.8, top, top)! - top) < 1e-6, `beside its middle at x ${x}`);
    }
    // on the hill, without a road on top
    const hill = RoadNetwork.fromFile({ ...file, lines: file.lines.slice(1) });
    assert.equal(hill.groundAt(0.5, 0, top, top), top);
    assert.equal(hill.groundAt(0.5, 0, DECK, top), DECK);
  });

  it('keeps the car on the road into the mouth where a wider road passes over it', () => {
    const top = DECK + 3.5;
    const roads = new RoadNetwork([line(8, [-40, top, 0, 40, top, 0]), line(3, [0, DECK, 40, 0, DECK, 1])]);
    // the bank between them is so high that the road above is not far over the ground
    for (let z = 6; z > 1; z -= 0.25) assert.equal(roads.groundAt(0, z, DECK, top - 1), DECK, `at z ${z}`);
    assert.equal(roads.groundAt(0, 2, top, top - 1), top, 'and the car above on its own');
  });
});
