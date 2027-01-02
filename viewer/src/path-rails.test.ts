/** Vehicles at the railings of the bridges of paths, with the real driving code, over a ditch 7 m deep. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { Driving } from './drive.ts';
import { HOLDS_ABOVE } from './path-rails.ts';
import { RoadNetwork } from './roadnet.ts';
import type { VehicleInput, VehicleKind } from './vehicle.ts';

const KINDS: readonly VehicleKind[] = ['car', 'bike', 'kart'];
const DECK = 10;
const full: VehicleInput = { throttle: 1, steer: 0, handbrake: false };
const rad = (deg: number) => (deg * Math.PI) / 180;

/** A line along x and z at the height of the deck, `width` wide with a shoulder of 0.45 m at each side. */
function line(width: number, xz: readonly [number, number][], over: Partial<RoadCentreline> = {}): RoadCentreline {
  const points = xz.flatMap(([x, z]) => [x, DECK, z]);
  const length = xz.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - xz[i]![0], z - xz[i]![1]), 0);
  return { kind: 'path', surface: 'path', width, carried: true, shoulder: 0.45, points, profile: [0, DECK, 0, length, DECK, 0], ...over };
}
const land = (width: number, xz: readonly [number, number][]) => line(width, xz, { carried: false });

/** A bridge from z = 20 to z = -20 over a ditch, with the path going on at both banks. */
const bridge = (width: number) => new RoadNetwork([line(width, [[0, 20], [0, -20]]), land(width, [[0, 60], [0, 20]]), land(width, [[0, -20], [0, -60]])]);
const ditch = (_x: number, z: number) => (Math.abs(z) < 20 ? 3 : DECK);

function driving(kind: VehicleKind, roads: RoadNetwork, ground: (x: number, z: number) => number = ditch, race = false): Driving {
  const d = new Driving({ roads, obstacles: { pushOut: () => undefined }, terrainHeightAt: ground });
  d.switchTo(kind);
  d.active = true;
  d.vehicle.raceRules = race;
  return d;
}

/** Puts the vehicle at (x, z), turned `deg` to the right of north, at `kmh`. */
function start(d: Driving, x: number, z: number, deg: number, kmh: number): void {
  const v = d.vehicle;
  v.place(x, z, -rad(deg), DECK + 0.3);
  v.vx = (Math.sin(rad(deg)) * kmh) / 3.6;
  v.vz = (-Math.cos(rad(deg)) * kmh) / 3.6;
}

function run(d: Driving, seconds: number, input: VehicleInput | (() => VehicleInput), until?: () => boolean): void {
  for (let i = 0; i < seconds * 60 && !until?.(); i++) d.update(1 / 60, typeof input === 'function' ? input() : input);
}

const WIDTHS = { 'a deck narrower than the car': 0.6, 'a narrow deck': 1.2, 'a wide deck': 2.2, 'a very wide deck': 3.8 } as const;

describe('the railings of the bridges of paths', () => {
  for (const race of [false, true])
    for (const kind of KINDS)
      for (const [name, width] of Object.entries(WIDTHS))
        it(`the ${kind} stays on ${name}${race ? ' in a race' : ''}, slow and fast, at a small and at a large angle`, () => {
          const half = width / 2 + 0.45;
          for (const deg of [4, 25, 90])
            for (const kmh of [5, 100])
              for (const steer of [0, 1]) {
                const d = driving(kind, bridge(width), ditch, race);
                start(d, 0, 12, deg, kmh);
                const v = d.vehicle;
                const what = `${deg}° at ${kmh} km/h, steering ${steer}`;
                let [x, yaw] = [v.position.x, v.yaw];
                d.onStep = () => {
                  const p = v.position;
                  if (Math.abs(p.z) > 19.5) return;
                  assert.ok(Math.abs(p.x) <= half + 1e-6, `${what}: ${p.x} m beside the middle`);
                  assert.ok(Math.abs(p.y - DECK) < 0.3, `${what}: at the height ${p.y}`);
                  assert.ok(Math.abs(p.x - x) < 0.3, `${what}: thrown ${p.x - x} m`);
                  assert.ok(Math.abs(v.yaw - yaw) < 0.15, `${what}: turned at once by ${v.yaw - yaw}`);
                  [x, yaw] = [p.x, v.yaw];
                };
                run(d, 4, { ...full, steer }, () => Math.abs(v.position.z) > 19.5);
              }
        });

  for (const kind of KINDS) {
    it(`the ${kind} slides along the railing that it meets at a small angle, and crosses the bridge`, () => {
      for (const width of [0.6, 1.2, 2.2]) {
        const d = driving(kind, bridge(width));
        start(d, 0, 15, 4, 40);
        run(d, 6, full, () => d.vehicle.position.z < -22);
        assert.ok(d.vehicle.position.z < -22, `${width} m: came to ${d.vehicle.position.z}`);
      }
    });

    it(`the ${kind} that stands across any deck gets on or back`, () => {
      for (const width of Object.values(WIDTHS)) {
        let best = 0;
        for (const throttle of [1, -1])
          for (const steer of [1, 0, -1]) {
            const d = driving(kind, bridge(width));
            start(d, 0, 0, 90, 0);
            // (its nose at the railing)
            run(d, 1, { ...full, throttle: 0.5 });
            const z = d.vehicle.position.z;
            run(d, 4, { ...full, throttle, steer });
            best = Math.max(best, Math.abs(d.vehicle.position.z - z));
          }
        assert.ok(best > 3, `${width} m: ${best} m along the bridge`);
      }
    });

    it(`the ${kind} does not shake where it is pressed against a railing`, () => {
      for (const width of Object.values(WIDTHS)) {
        const d = driving(kind, bridge(width));
        const v = d.vehicle;
        start(d, 0, 15, 5, 20);
        run(d, 1, { ...full, steer: 1, throttle: 0.3 });
        let [x, way, turns] = [v.position.x, 0, 0];
        d.onStep = () => {
          const dx = v.position.x - x;
          if (Math.abs(dx) > 0.005) {
            if (way * dx < 0) turns++;
            way = Math.sign(dx);
          }
          x = v.position.x;
        };
        run(d, 1, { ...full, steer: 1, throttle: 0.3 }, () => v.position.z < -15);
        assert.ok(turns <= 2, `${width} m: to and fro ${turns} times`);
      }
    });

    it(`the ${kind} drives onto the bridge beside its middle and off it again without a knock`, () => {
      for (const width of [1.2, 2.2])
        for (const x of [0.3, -0.3, 0.9 * (width / 2), -0.9 * (width / 2)]) {
          const d = driving(kind, bridge(width), () => DECK);
          start(d, x, 30, 0, 40);
          // (the same one with its railings off)
          const roads = bridge(width);
          roads.railsSolid = false;
          const open = driving(kind, roads, () => DECK);
          start(open, x, 30, 0, 40);
          for (const v of [d, open]) run(v, 5, { ...full, throttle: 0.5 }, () => v.vehicle.position.z < -25);
          assert.ok(d.vehicle.position.z < -25, `${width} m, ${x} m: over it`);
          assert.ok(d.vehicle.speed > open.vehicle.speed * 0.97, `${width} m, ${x} m: ${d.vehicle.speed} of ${open.vehicle.speed} m/s`);
          assert.ok(Math.abs(d.vehicle.yaw) < 0.05);
        }
    });

    it(`the ${kind} drives under the bridge, and through the railing while the guardrails are off`, () => {
      const under = driving(kind, bridge(1.2), () => 3);
      under.vehicle.place(-8, 0, -Math.PI / 2, 3);
      run(under, 4, full);
      assert.ok(under.vehicle.position.x > 4, `${under.vehicle.position.x}`);
      assert.ok(under.vehicle.position.y < 3.1);
      const roads = bridge(1.2);
      roads.railsSolid = false;
      const d = driving(kind, roads);
      start(d, 0, 10, 60, 40);
      run(d, 2, full);
      assert.ok(d.vehicle.position.y < 4);
    });

    it(`the ${kind} passes from tile to tile and through a bend`, () => {
      const turn = (deg: number): [number, number] => [Math.sin(rad(deg)) * 20, -Math.cos(rad(deg)) * 20];
      for (const width of [1.2, 2.2])
        for (const deg of [0, 30]) {
          const way = [[0, 20], [0, 0], turn(deg)] as [number, number][];
          const one = new RoadNetwork([line(width, way)]);
          const two = new RoadNetwork();
          two.addTile('a', { lines: [line(width, way.slice(0, 2))] });
          two.addTile('b', { lines: [line(width, way.slice(1))] });
          for (const roads of deg ? [one] : [one, two]) {
            const d = driving(kind, roads, () => 3);
            start(d, 0.1, 15, 2, 20);
            const v = d.vehicle;
            const [ex, ez] = turn(deg);
            const steer = () => {
              const e = (v.position.z > 2 ? Math.atan2(v.position.x, v.position.z) : Math.atan2(v.position.x - ex, v.position.z - ez)) - v.yaw;
              return { throttle: 0.3, steer: Math.max(-1, Math.min(1, -3 * Math.atan2(Math.sin(e), Math.cos(e)))), handbrake: false };
            };
            let steps = 0;
            d.onStep = () => void (Math.hypot(v.position.x - ex, v.position.z - ez) > 1.5 && (steps++, assert.ok(Math.abs(v.position.y - DECK) < 0.3, `${deg}°: ${v.position.x}, ${v.position.y}, ${v.position.z}`)));
            run(d, 12, steer, () => Math.hypot(v.position.x - ex, v.position.z - ez) < 2);
            assert.ok(Math.hypot(v.position.x - ex, v.position.z - ez) < 2, `${width} m, ${deg}°: came to ${v.position.x}, ${v.position.z}`);
            assert.ok(steps > 100);
          }
        }
    });

    it(`the ${kind} turns onto the bridge from a path that joins at its side, and off it`, () => {
      const roads = new RoadNetwork([line(2.2, [[0, 20], [0, -20]]), land(2.2, [[0, 0], [25, 0]])]);
      const ground = (x: number) => (x > 1.5 ? DECK : 3);
      const on = driving(kind, roads, ground);
      start(on, 8, 0, -90, 8);
      run(on, 3, { ...full, throttle: 0.3 }, () => on.vehicle.position.x < 0.6);
      assert.ok(on.vehicle.position.x < 0.6, `came to ${on.vehicle.position.x}`);
      const off = driving(kind, roads, ground);
      start(off, 0, 0, 90, 5);
      run(off, 4, full, () => off.vehicle.position.x > 6);
      assert.ok(off.vehicle.position.x > 6, `came to ${off.vehicle.position.x}`);
    });

    it(`the ${kind} drives onto one of two bridges side by side, which begin one after the other`, () => {
      const roads = new RoadNetwork([line(2.2, [[0, 20], [0, -20]]), land(2.2, [[0, 60], [0, 20]]), line(2.2, [[3.4, 24], [3.4, -20]]), land(2.2, [[3.4, 60], [3.4, 24]])]);
      for (const at of [0, 3.4]) {
        const d = driving(kind, roads);
        start(d, at, 35, 0, 30);
        let x = at;
        d.onStep = () => {
          assert.ok(Math.abs(d.vehicle.position.x - x) < 0.02, `pushed from ${x} to ${d.vehicle.position.x}`);
          x = d.vehicle.position.x;
        };
        run(d, 8, { ...full, throttle: 0.5 }, () => d.vehicle.position.z < -15);
        assert.ok(d.vehicle.position.z < -15 && Math.abs(d.vehicle.position.y - DECK) < 0.3);
      }
    });

    it(`the ${kind} is not thrown where it lands beside a railing`, () => {
      for (const x of [0.9, 1.2]) {
        const d = driving(kind, bridge(1.2), () => DECK);
        const v = d.vehicle;
        start(d, x, 0, 0, 20);
        let last = x;
        d.onStep = () => {
          assert.ok(Math.abs(v.position.x - last) < 0.12, `${last} to ${v.position.x}`);
          last = v.position.x;
        };
        run(d, 1, full);
        assert.equal(Math.abs(v.position.x) < 1.05, x < 1.05, 'on its side of the railing');
      }
    });

    it(`the ${kind} cannot skip a railing with a boost in a slow frame`, () => {
      const d = driving(kind, bridge(1.2));
      const v = d.vehicle;
      start(d, 0, 10, 50, 10);
      v.startBoost(1500 / 3.6, 0.001);
      d.onStep = () => void (Math.abs(v.position.z) < 19 && assert.ok(Math.abs(v.position.x) <= 1.06));
      d.update(0.25, full);
    });

    it(`the ${kind} drives on the bridge of a road as if there was none of a path in the map`, () => {
      const road = { ...line(4, [[0, 20], [0, -20]]), surface: 'paved' as const };
      const poses = [[road], [road, line(1.2, [[12, 20], [12, -20]])]].map((lines) => {
        const d = driving(kind, new RoadNetwork(lines));
        start(d, 0.3, 15, 20, 60);
        run(d, 2, { ...full, steer: 0.3 });
        return d.vehicle.pose();
      });
      assert.deepEqual(poses[1], poses[0]);
    });
  }

  it('hold nobody on a winding stair, whose turns lie in one another', () => {
    const turns: [number, number][] = Array.from({ length: 25 }, (_, i) => [Math.sin(i * 0.5) * 0.7, Math.cos(i * 0.5) * 0.7]);
    const length = turns.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - turns[i]![0], z - turns[i]![1]), 0);
    const roads = new RoadNetwork([{ ...line(1.2, turns), points: turns.flatMap(([x, z], i) => [x, DECK + i * 0.2, z]), profile: [0, DECK, 0, length, DECK + 4.8, 0] }]);
    assert.ok(roads.pathDecks('').some((p) => p.rails.length), 'its railing is drawn');
    for (let i = 0; i < 16; i++) {
      const [x, z] = [Math.sin(i * 0.4), Math.cos(i * 0.4)];
      const held = roads.pathHold(x, z, x * 1.3, DECK + 2, z * 1.3, { yaw: i, radius: 0.7, reach: 0.3 }, 1 / 120);
      assert.equal(held, undefined);
    }
  });

  it('leave who is on another bridge beside theirs where they are', () => {
    // (the lower one 0.6 m below, so the railing between them stands)
    const low = line(1.2, [[0, 20], [0, -20]], { points: [0, 9.4, 20, 0, 9.4, -20], profile: [0, 9.4, 0, 40, 9.4, 0] });
    const d = driving('bike', new RoadNetwork([low, line(1.2, [[2.15, 20], [2.15, -20]])]), () => 3);
    const v = d.vehicle;
    v.place(1.04, 0, 0, 9.5);
    d.onStep = () => {
      assert.ok(v.position.x < 1.05, `${v.position.x}`);
      assert.ok(Math.abs(v.position.y - 9.4) < 0.1, `at the height ${v.position.y}`);
    };
    run(d, 1, { ...full, throttle: 0 });
  });

  it('take no wheel that stands on a road beyond the end of the bridge', () => {
    // (another bridge beside it, lower, goes on past that end)
    const beside = line(1.2, [[4, 20], [4, -20]], { points: [4, 9.3, 20, 4, 9.3, -20], profile: [0, 9.3, 0, 40, 9.3, 0] });
    const d = driving('car', new RoadNetwork([line(1.2, [[0, 20], [0, 0]]), land(4, [[0, 0], [0, -20]]), beside]), () => 9);
    start(d, 0, 8, 0, 10);
    d.onStep = () => assert.ok(Math.abs(d.vehicle.position.y - DECK) < 0.02, `${d.vehicle.position.z}: ${d.vehicle.position.y}`);
    run(d, 4, { ...full, throttle: 0.2 }, () => d.vehicle.position.z < -6);
    assert.ok(d.vehicle.position.z < -6);
  });

  it('carry all wheels on a steep deck that is narrower than the car, up and down', () => {
    for (const width of [0.2, 1.2])
      for (const grade of [0.6, -0.6])
        for (const kind of KINDS) {
          const height = (z: number) => 50 - grade * z;
          const ramp = { ...line(width, [[0, 20], [0, -20]]), points: [0, height(20), 20, 0, height(-20), -20], profile: [0, height(20), 0, 40, height(-20), 0] };
          const d = driving(kind, new RoadNetwork([ramp]), () => 3);
          const v = d.vehicle;
          v.place(0, 10, 0, height(10) + 0.03);
          v.vz = -5;
          d.onStep = () => void (Math.abs(v.position.z) < 17 && assert.ok(Math.abs(v.position.y - height(v.position.z)) < 0.3, `${kind}, ${grade}, ${width} m: ${v.position.y} at ${v.position.z}`));
          run(d, 2, full);
        }
  });

  it('leave a wheel on the road at the end of a bridge that turns back higher beside it', () => {
    const up = DECK + 1.2;
    const points = [0, DECK, 0, 0, DECK, 4, 2.6, up, 4, 2.6, up, -12];
    const roads = new RoadNetwork([{ ...line(1.2, [[0, 0], [0, 4], [2.6, 4], [2.6, -12]]), points, profile: [0, DECK, 0, 4, DECK, 0, 6.6, up, 0, 22.6, up, 0] }, land(3, [[0, 0], [0, -20]])]);
    assert.ok(roads.pathDeckAt(0, DECK, 0.5) !== undefined, 'the middle of the vehicle is on the bridge');
    for (const x of [-0.78, 0.78]) assert.equal(roads.pathWheel(0, DECK, 0.5, x, -0.8), undefined);
  });

  it('carry the inner wheel in a sharp bend of a narrow bridge', () => {
    for (const bend of [60, 105, 125]) {
      const [e, n] = [Math.sin(rad(bend)), Math.cos(rad(bend))];
      const roads = new RoadNetwork([line(0.4, [[0, 10], [0, 1.5], [0, 0], [1.5 * e, -1.5 * n], [10 * e, -10 * n]])]);
      for (let z = 4; z > 0.3; z -= 0.05) {
        // (on the deck itself it needs no help, as little as beyond the bend)
        const [wx, wz] = [0.775, z - 1.3];
        const height = roads.pathWheel(0, DECK, z, wx, wz) ?? roads.groundAt(wx, wz, DECK, 3);
        if (wz > 0.1) assert.ok(Math.abs(height! - DECK) < 0.05, `${bend} degrees, ${z.toFixed(2)} m before it: ${height}`);
      }
    }
  });

  it('let a vehicle drive up a ramp of a race that stands on a narrow bridge', () => {
    for (const width of [0.4, 2.2]) {
      const d = driving('car', bridge(width), ditch, true);
      const rise = (x: number, z: number) => (Math.abs(x) <= 1 && z < 8 && z > -2 ? DECK + (8 - z) * 0.14 : undefined);
      d.extraGround = rise;
      start(d, 0, 14, 0, 30);
      let top = 0;
      d.onStep = () => void (top = Math.max(top, d.vehicle.position.y));
      run(d, 1.6, full);
      assert.ok(top > DECK + 1, `${width} m: ${top}`);
    }
  });

  it('hold in a flat zigzag of short pieces', () => {
    const roads = new RoadNetwork([line(1.2, [[-6, 0], [0, 0], [0.8, 0.6], [1.6, 0], [2.4, 0.6], [3.2, 0], [9, 0]])]);
    const body = { yaw: 0, radius: 0.7, reach: 0.3 };
    for (const [x, z, out] of [[0.8, 0.6, 1], [1.6, 0, -1], [2.4, 0.6, 1]] as const) {
      let at = z;
      for (let i = 0; i < 80; i++) at += 0.05 * out + (roads.pathHold(x, at, x, DECK, at + 0.05 * out, body, 1 / 120)?.z ?? 0);
      assert.ok(Math.abs(at - z) < 1.7, `through the railing at ${x}: ${at}`);
    }
  });

  it('move in who stands beside them when a narrower bridge goes on in the next tile', () => {
    const roads = new RoadNetwork([line(2.2, [[0, 20], [0, 0]])]);
    const d = driving('kart', roads, () => 3);
    const v = d.vehicle;
    start(d, 1.15, 0.6, 0, 0);
    roads.addTile('next', { lines: [line(0.6, [[0, 0], [0, -20]])] });
    let x = v.position.x;
    d.onStep = () => {
      assert.ok(v.position.x <= x + 1e-6 && x - v.position.x < 0.1, `${x} to ${v.position.x}`);
      assert.ok(Math.abs(v.position.y - DECK) < 0.1, `${v.position.y}`);
      x = v.position.x;
    };
    run(d, 1, { ...full, throttle: 0 });
    assert.ok(x < 0.85, `${x}`);
  });

  it('the rider who is thrown at a railing stands up on the bridge', () => {
    const d = driving('bike', bridge(1.2));
    start(d, 0, 5, 90, 60);
    run(d, 0.3, full);
    assert.ok(d.bike.crash, 'thrown');
    run(d, 6, { ...full, throttle: 0 });
    assert.ok(!d.bike.crash);
    assert.ok(Math.abs(d.bike.position.y - DECK) < 0.1, `${d.bike.position.y}`);
  });

  it('hold who is beside the bridge outside', () => {
    for (const kind of KINDS) {
      const d = driving(kind, bridge(1.2), () => DECK);
      start(d, 6, 0, -90, 10);
      run(d, 2, full);
      assert.ok(d.vehicle.position.x > 1.05, `${kind}: ${d.vehicle.position.x}`);
    }
  });
});

describe('the railings of the bridges of paths in a race', () => {
  /** A bridge of pieces from z = `from` down, with the path going on at both banks; one tile for each piece when `tiles`. The ground is `deep` m under its deck. */
  function raceBridge(lengths: readonly number[], deep: number, tiles = false, from = 20): RoadNetwork {
    const roads = new RoadNetwork();
    roads.lowPathsOpen = true;
    roads.finestGround = (points) => points.map(() => DECK - deep);
    const lines = [land(1.2, [[0, 60], [0, from]])];
    let z = from;
    for (const l of lengths) lines.push(line(1.2, [[0, z], [0, (z -= l)]]));
    lines.push(land(1.2, [[0, z], [0, -60]]));
    if (!tiles) roads.addTile('all', { lines });
    // (as the files of a map: an end at the border of a tile is no dead end)
    else lines.forEach((l, i) => roads.addTile(`${i}`, { lines: [{ ...l, caps: [i === 0, i === lines.length - 1] }] }));
    return roads;
  }
  const body = { yaw: 0, radius: 0.5, reach: 0.5 };
  const holds = (roads: RoadNetwork, z: number) => !!roads.pathHold(0.5, z, 1.2, DECK, z, body, 1 / 60);

  for (const kind of KINDS)
    it(`the ${kind} leaves a short and low one at its side, as in a free drive without railings, and no other`, () => {
      const drive = (roads: RoadNetwork, deep: number, race = true) => {
        const d = driving(kind, roads, (_x, z) => (z < 20 && z > -60 ? DECK - deep : DECK), race);
        start(d, 0, 14, 40, 40);
        run(d, 1, full);
        return d.vehicle;
      };
      const open = raceBridge([19], 2);
      const none = raceBridge([19], 2);
      none.lowPathsOpen = none.railsSolid = false;
      const left = drive(open, 2);
      assert.ok(left.position.x > 1.5, `${left.position.x}`);
      assert.deepEqual(left.pose(), drive(none, 2).pose());
      for (const [lengths, deep] of [[[19], 4], [[37], 2]] as const) assert.ok(Math.abs(drive(raceBridge(lengths, deep), deep).position.x) < 1.06, `${lengths} m long, ${deep} m high`);
      const free = raceBridge([19], 2);
      free.lowPathsOpen = false;
      assert.ok(Math.abs(drive(free, 2, false).position.x) < 1.06, 'in a free drive');
    });

  it('measure the whole bridge: all pieces, in every tile, from everywhere', () => {
    for (const tiles of [false, true])
      for (const [lengths, held] of [[[24.9], false], [[25], true], [[12, 12], false], [[15, 15], true], [[2, 2, 2, 20], true], [[20, 2, 2, 2], true]] as const) {
        const end = 20 - lengths.reduce((sum, l) => sum + l, 0);
        for (const z of [19, (20 + end) / 2 + 0.1, end + 1]) assert.equal(holds(raceBridge(lengths, 2, tiles), z), held, `${lengths} at ${z}, ${tiles}`);
      }
    assert.equal(holds(raceBridge([10], HOLDS_ABOVE), 15), false);
    assert.equal(holds(raceBridge([10], HOLDS_ABOVE + 0.01), 15), true);
  });

  it('count a piece along the border of two tiles, which is in both, once', () => {
    const roads = raceBridge([18], 1);
    roads.addTile('beside', { lines: [line(1.2, [[0, 20], [0, 2]])] });
    for (const z of [19, 11, 3]) assert.equal(holds(roads, z), false);
  });

  it('count all arms of a fork, and end at a loop', () => {
    for (const [arm, held] of [[6, false], [12, true]] as const)
      for (const [x, z] of [[0, 15], [0, 5], [3, 10.5]] as const) {
        const roads = new RoadNetwork([line(1.2, [[0, 18], [0, 10]]), line(1.2, [[0, 10], [0, 10 - arm]]), line(1.2, [[0, 10], [arm, 10]])]);
        roads.lowPathsOpen = true;
        roads.finestGround = (points) => points.map(() => DECK - 1);
        assert.equal(roads.pathDeckAt(x, DECK, z) !== undefined, held, `arms of ${arm} m, at ${x}, ${z}`);
      }
    const ring = new RoadNetwork([line(1.2, [[0, 0], [5, 0], [5, 5]]), line(1.2, [[5, 5], [0, 5], [0, 0]])]);
    ring.lowPathsOpen = true;
    ring.finestGround = (points) => points.map(() => DECK - 1);
    assert.equal(ring.pathDeckAt(2, DECK, 0), undefined);
  });

  it('judge the whole bridge by its highest place, also at one edge', () => {
    for (const high of [(x: number, z: number) => x === 0 && z < 2.1 && z > 0.9, (x: number) => x > 0.9]) {
      const roads = raceBridge([19], 1);
      roads.finestGround = (points) => points.map(([x, z]) => (high(x, z) ? DECK - 5 : DECK - 1));
      assert.ok(holds(roads, 18) && holds(roads, 10));
    }
  });

  it('hold until the ground and the next tile are known, and never change their answer after that', async () => {
    const roads = raceBridge([10], 1);
    let answer: (heights: number[]) => void = () => undefined;
    let asked = 0;
    roads.finestGround = (points) => (asked++, new Promise((r) => (answer = () => r(points.map(() => DECK - 1)))));
    assert.ok(holds(roads, 15));
    assert.ok(roads.lowPathsAwaited(0, 30, 30, 60), 'who comes waits');
    assert.ok(!roads.lowPathsAwaited(0, 50, 20, 60), 'but not far away');
    answer([]);
    await new Promise((r) => setImmediate(r));
    assert.ok(!holds(roads, 15) && !roads.lowPathsAwaited(0, 30, 30, 60));
    assert.equal(asked, 1);

    const unknown = raceBridge([10], 1);
    unknown.finestGround = () => undefined;
    assert.ok(holds(unknown, 15) && !unknown.lowPathsAwaited(0, 15, 50, 50), 'nobody waits for ground that is not there');

    const late = raceBridge([10], 1);
    late.finestGround = (points) => new Promise((r) => (answer = () => r(points.map(() => DECK - 1))));
    assert.ok(late.lowPathsAwaited(0, 30, 30, 60));
    late.holdAwaited(0, 30, 30);
    answer([]);
    await new Promise((r) => setImmediate(r));
    assert.ok(holds(late, 15) && !late.lowPathsAwaited(0, 30, 30, 60), 'who waited too long meets a railing that stays');

    const parts = raceBridge([8, 8], 1, true);
    const second = { lines: [{ ...line(1.2, [[0, 12], [0, 4]]), caps: [false, false] as [boolean, boolean] }] };
    parts.removeTile('2');
    assert.ok(holds(parts, 15), 'its second part is missing');
    parts.addTile('2', second);
    assert.ok(!holds(parts, 15) && !holds(parts, 6));
    parts.removeTile('2');
    assert.ok(!holds(parts, 15), 'as before, for who is on it');
  });

  for (const kind of KINDS)
    it(`throw the ${kind} nowhere when a race begins or ends on the bridge`, () => {
      for (const race of [false, true])
        for (const x of [0, 0.5, 0.9]) {
          const roads = raceBridge([19], 2);
          roads.lowPathsOpen = race;
          const d = driving(kind, roads, (_x, z) => (Math.abs(z - 10.5) < 9.5 ? DECK - 2 : DECK));
          start(d, x, 15, 0, 10);
          run(d, 0.2, { ...full, throttle: 0 });
          const v = d.vehicle;
          let last = { ...v.pose() };
          d.onStep = () => {
            const now = v.pose();
            assert.ok(Math.hypot(now.x - last.x, now.z - last.z) < 0.15 && now.y - last.y < 0.1 && Math.abs(now.yaw - last.yaw) < 0.1, `${x} m beside the middle: ${JSON.stringify([last, now])}`);
            last = { ...now };
          };
          roads.lowPathsOpen = !race;
          run(d, 1, { ...full, throttle: 0 });
        }
    });
});
