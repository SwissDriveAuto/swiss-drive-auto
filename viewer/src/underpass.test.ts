/** A road over a low underpass that is built as a tunnel: everything on the road above stays there, everything in the tunnel stays in it. Made-up geometry. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BOX_SLAB, BOX_WALL, OPENING_ABOVE, OPENING_BELOW, tubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import { ROAD_LINES_FORMAT, type RoadCentreline } from '../../tools/map/types.ts';
import { Driving } from './drive.ts';
import { RoadNetwork } from './roadnet.ts';
import { Tunnels } from './tunnels.ts';
import type { VehicleKind } from './vehicle.ts';
import { Walker } from './walker.ts';

const DECK = 500;
/** Where the tunnel's portals are: z = ±HALF. */
const HALF = 9;
const line = (width: number, points: number[], over: Partial<RoadCentreline> = {}): RoadCentreline => {
  const l = Math.hypot(points[3]! - points[0]!, points[5]! - points[2]!);
  return { kind: '4m Strasse', surface: 'paved', width, carried: false, points, profile: [0, points[1]!, 0, l, points[4]!, 0], shoulder: 0.4, ...over };
};

/** A road along x on an embankment `cover` m over a road along z, which goes under it in a tunnel (lower than the tunnel's own roof). `sink`: the terrain in the opened mouths is this far under the road, m. `roof`: a low tunnel's flat roof is this high over the deck. */
function setup(cover: number, carried = false, sink = 0, roof?: number) {
  const sec = tubeSection(5, 0.4, roof);
  const top = DECK + cover;
  const terrain = (x: number, z: number) => DECK + cover * Math.max(0, Math.min(1, (HALF - Math.abs(z)) / 3)) - (Math.abs(x) < sec.halfWidth + 0.3 ? sink : 0);
  const lines = [
    line(7, [-120, top, 0, 120, top, 0], { carried }),
    line(5, [0, DECK, 120, 0, DECK, HALF]),
    line(5, [0, DECK, HALF, 0, DECK, -HALF], { tunnel: { name: 'Fictional Underpass', ...(roof === undefined ? {} : { roof }) } }),
    line(5, [0, DECK, -HALF, 0, DECK, -120]),
  ];
  const roads = new RoadNetwork(lines);
  const portal = (s: 1 | -1): TunnelPortal => ({
    x: 0, y: DECK, z: HALF * s, dx: 0, dz: -s, grade: 0, width: 5, shoulder: 0.4, ...(roof === undefined ? { wallTop: 0 } : { roof, wallTop: BOX_SLAB }), open: HALF,
    openings: [[0, (HALF * s) / 2, 0, -s, HALF / 2, sec.halfWidth + 0.3, DECK, 0, OPENING_BELOW, sec.height + (roof === undefined ? OPENING_ABOVE : BOX_SLAB - 0.05)]],
  });
  const tunnels = new Tunnels(roads, terrain);
  const portals = [portal(1), portal(-1)];
  tunnels.setPortals([{ format: 'yourmap-tunnels', version: 1, portals, lines: 1, length: 2 * HALF }]);
  tunnels.addTile('t', { format: ROAD_LINES_FORMAT, version: 1, lines });
  tunnels.update([{ x: 0, z: 0 }]);
  const walls = tunnels.collision();
  const drive = (kind: VehicleKind) => {
    const d = new Driving({ roads, terrainHeightAt: terrain, obstacles: walls, cameraObstacles: walls, collarRoofAt: (x, z, y, level) => tunnels.collarRoofAt(x, z, y, level) });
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
  const walker = () => new Walker({ groundAt: ground, pushOut: (a, b, r, vertical) => walls.pushOut(a, b, r, vertical) });
  return { sec, top, terrain, roads, portals, tunnels, drive, walker };
}

const gas = { throttle: 0.6, steer: 0, handbrake: false };

for (const [cover, roof] of [[3.2], [4], [5], [2.3, 1.8], [2.6, 2.1], [3.2, 2.8]] as [number, number?][])
  describe(`a road ${cover} m over the deck of an underpass${roof ? ` with a flat roof at ${roof} m` : ''}`, () => {
    for (const kind of ['car', 'bike'] as const) {
      it(`keeps a ${kind} on the upper road, whatever the lane`, () => {
        const s = setup(cover, false, 0, roof);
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
        const s = setup(cover, false, 0, roof);
        const d = s.drive(kind);
        d.placeAt(1, 60, 0);
        let camera = d.camera(1 / 60).y;
        for (let i = 0; i < 60 * 30 && d.vehicle.position.z > -60; i++) {
          d.update(1 / 60, gas);
          const p = d.vehicle.position;
          assert.ok(Math.abs(p.y - DECK) < 0.05, `on the deck at z ${p.z.toFixed(1)} (y ${p.y.toFixed(2)})`);
          const c = d.camera(1 / 60);
          // behind a car that has left the tunnel the camera goes over the bank at the mouth
          if (Math.abs(d.vehicle.drawn.position.z) < HALF) assert.ok(c.y < s.top, `the camera stays below the upper road (${c.y.toFixed(2)})`);
          assert.ok(Math.abs(c.y - camera) < Math.max(cover / 2, 1.25), `the camera does not jump at z ${p.z.toFixed(1)} (${(c.y - camera).toFixed(2)} m)`);
          camera = c.y;
        }
        assert.ok(d.vehicle.position.z <= -60, 'out the other side');
      });
    }

    it('keeps the walker on both levels', () => {
      const s = setup(cover, false, 0, roof);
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
      const s = setup(cover, false, 0, roof);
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

  it('takes the nearer level without a memory of one, and keeps the one it had', () => {
    const { roads, top } = setup(3.2);
    assert.equal(roads.groundAt(0, 0, top - 0.9, top), top);
    assert.equal(roads.groundAt(0, 0, DECK + 0.9, top), DECK);
    for (const y of [DECK - 0.4, DECK + 1, DECK + 2.5, top + 0.5]) assert.equal(roads.groundAt(0, 0, y, top, 1.5, 'tunnel', true), DECK, `in the tunnel at ${y}`);
    for (const y of [top + 1, top - 0.5, top - 2.5]) assert.equal(roads.groundAt(0, 0, y, top, 1.5, 'open'), top, `on the road at ${y}`);
    // in the air the first level below
    assert.equal(roads.groundAt(0, 0, top + 0.1, top, 1.5, undefined, true), top);
    assert.equal(roads.groundAt(0, 0, DECK + 2.5, top, 1.5, undefined, true), DECK);
  });

  for (const kind of ['car', 'bike'] as const) {
    it(`lands a ${kind} that jumps in the tunnel on its deck again`, () => {
      const s = setup(3.2);
      const d = s.drive(kind);
      const v = d.vehicle;
      v.place(1, 1, 0, DECK, 'tunnel');
      for (let i = 0; i < 3; i++) d.update(1 / 60, { ...gas, throttle: 0 });
      v.vy = 7.8;
      v.grounded = false;
      let high = 0;
      for (let i = 0; i < 180; i++) {
        d.update(1 / 60, { ...gas, throttle: 0 });
        high = Math.max(high, v.position.y - DECK);
      }
      assert.ok(high > 2.3, `it was nearer to the road above (${high.toFixed(2)} m)`);
      assert.ok(Math.abs(v.position.y - DECK) < 0.05, `y ${v.position.y.toFixed(2)}`);
    });

    it(`lands a ${kind} that falls from above on the upper road`, () => {
      const s = setup(3.2);
      const d = s.drive(kind);
      const v = d.vehicle;
      v.place(0, 0, -Math.PI / 2, s.top);
      v.position.y = s.top + 8;
      v.vy = -30;
      v.grounded = false;
      v.level = undefined;
      for (let i = 0; i < 120; i++) d.update(1 / 60, { ...gas, throttle: 0 });
      assert.ok(Math.abs(v.position.y - s.top) < 0.05, `y ${v.position.y.toFixed(2)}`);
    });
  }

  it('drives from the road over a tunnel into another tunnel and back', () => {
    const top = DECK + 3.8;
    const terrain = (x: number) => top + Math.max(0, Math.min(6, x * 3));
    const roads = new RoadNetwork([
      line(5, [-60, top, 0, 0, top, 0]),
      line(5, [0, top, 0, 60, top, 0], { tunnel: {} }),
      line(5, [0, DECK, 40, 0, DECK, -40], { tunnel: {} }),
    ]);
    for (const kind of ['car', 'bike'] as const)
      for (const dir of [1, -1]) {
        const d = new Driving({ roads, terrainHeightAt: terrain, obstacles: { pushOut: () => undefined } });
        d.switchTo(kind);
        d.active = true;
        d.vehicle.place(-30 * dir, 0, (-Math.PI / 2) * dir, top);
        for (let i = 0; i < 60 * 20 && d.vehicle.position.x * dir < 30; i++) {
          d.update(1 / 60, gas);
          assert.ok(Math.abs(d.vehicle.position.y - top) < 0.05, `${kind} at x ${d.vehicle.position.x.toFixed(1)} (y ${d.vehicle.position.y.toFixed(2)})`);
        }
        assert.ok(d.vehicle.position.x * dir >= 30);
      }
  });

  it('keeps the middle of three levels', () => {
    const [mid, high] = [DECK + 3.2, DECK + 5.2];
    const roads = new RoadNetwork([
      line(7, [-40, mid, 0, 40, mid, 0]),
      line(7, [-40, high, 0, 40, high, 0], { carried: true }),
      line(5, [0, DECK, HALF, 0, DECK, -HALF], { tunnel: {} }),
    ]);
    for (const y of [mid - 0.4, mid, mid + 0.5, mid + 0.9]) {
      assert.equal(roads.groundAt(0, 0, y, mid), mid, `without a memory at ${y}`);
      assert.equal(roads.groundAt(0, 0, y, mid, 1.5, 'open'), mid, `on the open level at ${y}`);
      assert.equal(roads.groundAt(0, 0, y, mid, 1.5, 'tunnel', true), DECK, `in the tunnel at ${y}`);
    }
    assert.equal(roads.groundAt(0, 0, high, mid, 1.5, 'open'), high);
    assert.equal(roads.groundAt(0, 0, DECK, mid), DECK);
  });

  it('resets and recovers to a road of its own level, also when the other one is nearer', () => {
    const s = setup(3.2);
    for (const kind of ['car', 'bike'] as const)
      for (const [level, y] of [['tunnel', DECK], ['open', s.top]] as const) {
        const d = s.drive(kind);
        // nearest to the middle of the other road
        const [x, z] = level === 'tunnel' ? [0.8, 0.1] : [0.1, 0.8];
        d.vehicle.place(x, z, 0, y, level);
        d.reset();
        assert.ok(Math.abs(d.vehicle.position.y - y) < 0.05, `${kind} reset ${level}: ${d.vehicle.position.y}`);
        assert.equal(d.vehicle.level, level);
        d.placeClear(x, z, 0, y, level);
        assert.ok(Math.abs(d.vehicle.position.y - y) < 0.05, `${kind} recovered ${level}: ${d.vehicle.position.y}`);
      }
  });

  it('leaves a bike that crashes in the air of the tunnel in the tunnel', () => {
    const s = setup(3.2);
    const d = s.drive('bike');
    const v = d.bike;
    v.place(1, 1, 0, DECK, 'tunnel');
    v.position.y = DECK + 1.25;
    v.grounded = false;
    (v as unknown as { startCrash(cause: string): void }).startCrash('wall');
    for (let i = 0; i < 60 * 8; i++) {
      d.update(1 / 60, { ...gas, throttle: 0 });
      assert.ok(v.position.y < DECK + 1.5, `y ${v.position.y.toFixed(2)}`);
    }
    assert.ok(!v.crash, 'back on its wheels');
    assert.ok(Math.abs(v.position.y - DECK) < 0.05);
  });

  it('keeps the camera of a car on the steep upper road out of the tunnel', () => {
    const slope = 0.16;
    const y = (x: number) => DECK + 3.4 - x * slope;
    const roads = new RoadNetwork([line(7, [-60, y(-60), 0, 60, y(60), 0]), line(5, [0, DECK, HALF, 0, DECK, -HALF], { tunnel: {} })]);
    const d = new Driving({ roads, terrainHeightAt: (x) => y(x), obstacles: { pushOut: () => undefined } });
    d.active = true;
    d.placeAt(-30, 0, -Math.PI / 2);
    for (let i = 0; i < 60 * 20 && d.vehicle.position.x < 30; i++) {
      d.update(1 / 60, gas);
      const c = d.camera(1 / 60, 0, 0.3);
      assert.ok(c.y > y(c.x) + 0.5, `over the road at x ${c.x.toFixed(1)} (${(c.y - y(c.x)).toFixed(2)})`);
    }
    assert.ok(d.vehicle.position.x >= 30);
  });

  it('carries the walker over an open mouth where the terrain is far below the road', () => {
    const s = setup(3.6, false, 1.5);
    const w = s.walker();
    w.teleport(-15, s.top, 3);
    for (let i = 0; i < 600; i++) {
      w.step(1 / 60, 0.05, 0);
      if (Math.abs(w.position.x) < s.sec.halfWidth) assert.ok(Math.abs(w.position.y - s.top) < 0.05, `at x ${w.position.x.toFixed(1)} (y ${w.position.y.toFixed(2)})`);
    }
    assert.ok(w.position.x > 14);
  });

  it('carries the walker over the strip of lower ground between the openings of two bores', () => {
    const s = setup(3.6, false, 0.45);
    const half = s.sec.halfWidth + 0.3;
    // the opening of each mouth in two, with 0.9 m of ground between them
    const portals = s.portals.map((p) => ({ ...p, openings: p.openings.flatMap((b) => [-1, 1].map((side) => b.map((v, i) => (i === 0 ? (side * (half + 0.45)) / 2 : i === 5 ? (half - 0.45) / 2 : v)) as typeof b)) }));
    s.tunnels.setPortals([{ format: 'yourmap-tunnels', version: 1, portals, lines: 1, length: 2 * HALF }]);
    s.tunnels.update([{ x: 0, z: 0 }]);
    assert.ok(!s.tunnels.hidesTerrain(0, s.terrain(0, 3), 3) && s.tunnels.hidesTerrain(1, s.terrain(1, 3), 3));
    const w = s.walker();
    w.teleport(-3, s.top, 3);
    for (let i = 0; i < 120; i++) {
      w.step(1 / 60, 0.05, 0);
      assert.ok(Math.abs(w.position.y - s.top) < 0.05 && Math.abs(w.position.z - 3) < 0.05, `at x ${w.position.x.toFixed(1)} (y ${w.position.y.toFixed(2)})`);
    }
    assert.ok(w.position.x > 2.5);
  });

  it('carries the walker beside an opening whose deck is too near under the road', () => {
    const s = setup(3.6);
    // another mouth beside, with its deck just under the road: it says nothing about the road over the first one
    const beside: TunnelPortal = { ...s.portals[0]!, x: 0.5, y: s.top - 0.5, openings: [[-3, 3, 0, -1, 6, 3.5, s.top - 0.5, 0, OPENING_BELOW, 5]] };
    s.tunnels.setPortals([{ format: 'yourmap-tunnels', version: 1, portals: [beside, ...s.portals], lines: 2, length: 4 * HALF }]);
    s.tunnels.update([{ x: 0, z: 0 }]);
    const boxes = [-1, 0.2, 1, 2].map((x) => s.tunnels.collision().groundAt(x, 3, s.top + 0.3, 1.5));
    assert.deepEqual(boxes, boxes.map(() => s.top));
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

  it('leaves roads at about the same height to the one that is drawn on top', () => {
    // the wheels are within reach of the narrow road only, but the two do not cross over each other
    const roads = new RoadNetwork([line(8, [-40, DECK + 1.7, 0, 40, DECK + 1.7, 0]), line(3, [0, DECK + 1.4, 40, 0, DECK + 1.4, -40])]);
    assert.equal(roads.groundAt(0, 1, DECK, DECK + 1.4), DECK + 1.7);
  });
});

describe('the box of a low underpass', () => {
  const ROOF = 2.4;
  for (const kind of ['car', 'bike'] as const)
    it(`stops a ${kind} that jumps in it at the roof`, () => {
      const { drive } = setup(2.8, false, 0, ROOF);
      const d = drive(kind);
      const v = d.vehicle;
      v.place(1, 1, 0, DECK, 'tunnel');
      for (let i = 0; i < 3; i++) d.update(1 / 60, { ...gas, throttle: 0 });
      v.vy = 7.8;
      v.grounded = false;
      let high = 0;
      for (let i = 0; i < 120; i++) {
        d.update(1 / 60, { ...gas, throttle: 0 });
        high = Math.max(high, v.position.y - DECK);
      }
      assert.ok(high > 0.5 && high + 1.5 < ROOF + 0.01, `${high.toFixed(2)} m`);
      assert.ok(Math.abs(v.position.y - DECK) < 0.05);
    });

  it('carries who stands on its slab where the ground beside it is lower', () => {
    const { walker, drive, terrain } = setup(2.8, false, 0, ROOF);
    const slab = DECK + ROOF + BOX_SLAB;
    const z = HALF - 1;
    assert.ok(terrain(0, z) < slab - 1);
    const w = walker();
    w.teleport(0, slab + 0.2, z);
    for (let i = 0; i < 60; i++) w.step(1 / 60, 0, 0);
    assert.ok(Math.abs(w.position.y - slab) < 0.05, `the walker at ${(w.position.y - slab).toFixed(2)}`);
    const v = drive('car').vehicle;
    v.place(0, z - 1, 0, slab);
    assert.ok(Math.abs(v.position.y - slab) < 0.1, `the car at ${(v.position.y - slab).toFixed(2)}`);
  });

  it('stops a walker at the wall of a box that stands out of the ground beside it', () => {
    const { portals, sec } = setup(2.8, false, 0, 2.5);
    // away from the road over it, on ground 2.1 m over the deck; the slab's top is at 2.8 m
    const h = DECK + 2.1;
    const flat = new Tunnels(new RoadNetwork([line(5, [0, DECK, HALF, 0, DECK, -HALF], { tunnel: { roof: 2.5 } })]), () => h);
    flat.setPortals([{ format: 'yourmap-tunnels', version: 1, portals, lines: 1, length: 2 * HALF }]);
    flat.update([{ x: 0, z: 0 }]);
    const walls = flat.collision();
    const w = new Walker({
      groundAt: (x, z, fromY, depth) => {
        const g = walls.groundAt(x, z, fromY, depth);
        const t = h <= fromY && h >= fromY - depth && !flat.hidesTerrain(x, h, z) ? h : undefined;
        return t === undefined ? g : g === undefined ? t : Math.max(t, g);
      },
      pushOut: (a, b, r, vertical) => walls.pushOut(a, b, r, vertical),
    });
    w.teleport(8, h, 1);
    for (let i = 0; i < 300; i++) w.step(1 / 60, -0.05, 0);
    assert.ok(Math.abs(w.position.y - h) < 0.05, `on the ground (${(w.position.y - DECK).toFixed(2)} m over the deck)`);
    assert.ok(w.position.x > sec.halfWidth + BOX_WALL, `at the wall (x ${w.position.x.toFixed(2)})`);
  });

  for (const [where, z] of [['the tunnel', 1], ['the collar', HALF + 1]] as const)
    it(`stops the head of a walker who jumps under the flat roof of ${where}`, () => {
      const { walker } = setup(2.8, false, 0, 1.8);
      const w = walker();
      w.teleport(0, DECK, z);
      let high = 0;
      for (let k = 0; k < 3; k++) {
        w.jump();
        for (let i = 0; i < 60; i++) {
          w.step(1 / 60, 0, 0);
          high = Math.max(high, w.position.y + w.height - DECK);
        }
      }
      assert.ok(high > 1.62 && high <= 1.8, `the head at ${high.toFixed(2)} m`);
      assert.ok(Math.abs(w.position.y - DECK) < 0.01);
    });

  for (const kind of ['car', 'bike'] as const)
    it(`stops a ${kind} that jumps under the collar, before the tunnel's line starts`, () => {
      const { drive } = setup(2.8, false, 0, 1.8);
      const d = drive(kind);
      const v = d.vehicle;
      v.place(0, HALF + 1, 0, DECK);
      for (let i = 0; i < 3; i++) d.update(1 / 60, { ...gas, throttle: 0 });
      v.vy = 5;
      v.grounded = false;
      let high = 0;
      for (let i = 0; i < 60; i++) {
        d.update(1 / 60, { ...gas, throttle: 0 });
        assert.ok(v.position.z > HALF, 'still under the collar');
        high = Math.max(high, v.position.y - DECK);
      }
      assert.ok(high + 1.5 <= 1.81, `${high.toFixed(2)} m`);
    });

  it('keeps who is beside its wall out, and who is inside in', () => {
    const { roads, tunnels, sec } = setup(2.8, false, 0, ROOF);
    const beside = sec.halfWidth + BOX_WALL + 0.1;
    assert.ok(roads.tunnelPush(beside, 0, DECK + 0.3, DECK + 1.5, 0.3)!.x > 0.1, 'out of the wall');
    assert.ok(roads.tunnelPush(sec.halfWidth - 0.1, 0, DECK + 0.3, DECK + 1.5, 0.3)!.x < -0.1, 'back in');
    assert.equal(roads.tunnelPush(beside + 0.5, 0, DECK + 0.3, DECK + 1.5, 0.3), undefined);
    assert.equal(tunnels.hidesTerrain(sec.halfWidth + BOX_WALL + 0.01, DECK + 1, 5), false, 'the ground closes against the wall');
  });
});
