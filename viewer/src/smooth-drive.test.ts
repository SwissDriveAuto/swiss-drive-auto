/**
 * What is drawn at high speed moves evenly although the vehicle moves in fixed steps (step-motion.ts): uneven frame
 * times go into the driving mode, and the drawn model and camera are compared with an even movement.
 * `SMOOTH_TABLE=1 node --test viewer/src/smooth-drive.test.ts` prints the numbers.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { Vector3 } from 'three';
import { BIKE_SURFACES } from './bike.ts';
import { Driving, type CameraView } from './drive.ts';
import { GHOST_RATE, GhostPlayer } from './ghost.ts';
import { RoadNetwork } from './roadnet.ts';
import { StepMotion } from './step-motion.ts';
import { STAND } from './vehicle-look.ts';
import { CAR, SURFACES, type VehicleKind } from './vehicle.ts';
import { Walker } from './walker.ts';

const BASE = 100;
const LENGTH = 60_000;

/** A flat road that runs straight north. */
function straight(kind: VehicleKind = 'car', ground = (_x: number, _z: number) => BASE): Driving {
  const roads = new RoadNetwork([{ kind: '8m Strasse', surface: 'paved', width: 12, carried: false, points: [0, BASE, 0, 0, BASE, -LENGTH] }]);
  const free = { groundAt: () => BASE, pushOut: () => undefined };
  const d = new Driving({ roads, terrainHeightAt: ground, obstacles: free });
  d.switchTo(kind);
  const w = new Walker(free);
  w.position.set(0, BASE, -10);
  assert.equal(d.enter(w, 0), undefined);
  return d;
}

/** Frame times of a screen with `hz`, each up to `jitter` ms longer or shorter (the same ones in every run). */
function frames(hz: number, jitter: number, count: number): number[] {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => 1 / hz + ((random() * 2 - 1) * jitter) / 1000);
}

interface Drawn {
  model: Vector3;
  camera: Vector3;
  /** The vehicle as the camera sees it. */
  seen: Vector3;
}

/** Drives at `kmh`, on the road or in the air; what each of the last frames drew. */
function run(kind: VehicleKind, view: CameraView, kmh: number, air: boolean, times: readonly number[], settle: number): Drawn[] {
  const d = straight(kind);
  const v = d.vehicle;
  d.view = view;
  v.topSpeedScale = kmh / 3.6 / (kind === 'car' ? SURFACES : BIKE_SURFACES).paved.topSpeed;
  v.vz = -kmh / 3.6;
  if (air) {
    v.position.y = BASE + 800;
    v.grounded = false;
    v.vy = 40;
  }
  const out: Drawn[] = [];
  times.forEach((dt, i) => {
    d.update(dt, { throttle: 1, steer: 0, handbrake: false });
    const c = d.camera(dt);
    if (i < settle) return;
    const root = kind === 'car' ? d.model.root : d.bikeModel.frame;
    const camera = new Vector3(c.x, c.y, c.z);
    out.push({ model: root.position.clone(), camera, seen: root.position.clone().sub(camera) });
  });
  assert.equal(v.grounded, !air);
  return out;
}

/** How far each frame's movement is from the even one, m: the frame's time × the mean speed of the frames around it. */
function unevenness(points: readonly Vector3[], times: readonly number[]): { typical: number; largest: number } {
  const REACH = 6;
  const errors: number[] = [];
  for (let i = REACH + 1; i < points.length - REACH; i++) {
    const seconds = times.slice(i - REACH, i + REACH + 1).reduce((a, b) => a + b, 0);
    const even = points[i + REACH]!.clone().sub(points[i - REACH - 1]!).multiplyScalar(times[i]! / seconds);
    errors.push(points[i]!.clone().sub(points[i - 1]!).distanceTo(even));
  }
  return { typical: Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length), largest: Math.max(...errors) };
}

const table: string[] = [];
after(() => {
  if (process.env.SMOOTH_TABLE) console.log(table.join('\n'));
});

describe('the picture at high speed', () => {
  for (const kind of ['car', 'bike'] as const)
    for (const view of ['chase', 'hood'] as const)
      for (const air of [false, true])
        it(`moves evenly: ${kind}, ${view}, ${air ? 'in the air' : 'on the road'}`, () => {
          for (const kmh of [200, 300])
            for (const hz of [60, 75, 144])
              for (const jitter of [0, 0.5, 2]) {
                const settle = 4 * hz;
                const times = frames(hz, jitter, settle + 3 * hz);
                const drawn = run(kind, view, kmh, air, times, settle);
                const shown = times.slice(settle);
                const model = unevenness(drawn.map((p) => p.model), shown);
                const camera = unevenness(drawn.map((p) => p.camera), shown);
                const seen = unevenness(drawn.map((p) => p.seen), shown);
                const f = (e: { typical: number; largest: number }) => `${e.typical.toFixed(3)} / ${e.largest.toFixed(3)}`;
                table.push(`${kind} ${view} ${air ? 'air ' : 'road'} ${kmh} km/h ${String(hz).padStart(3)} Hz ±${jitter} ms: model ${f(model)}, camera ${f(camera)}, vehicle in the picture ${f(seen)} m`);
                if (process.env.SMOOTH_TABLE) continue;
                assert.ok(model.largest < 0.01, table.at(-1));
                assert.ok(camera.largest < 0.01, table.at(-1));
              }
        });
});

const GAS = { throttle: 1, steer: 0, handbrake: false } as const;
/** Where the model in use stands. */
/** Where the model is drawn, without the small lift that all of them have. */
const model = (d: Driving) => (d.kind === 'car' ? d.model.root : d.bikeModel.frame).position.clone().sub(new Vector3(0, STAND, 0));

/** A vehicle at 300 km/h, drawn somewhere between two steps. */
function fast(kind: VehicleKind): Driving {
  const d = straight(kind);
  d.vehicle.topSpeedScale = 3;
  d.vehicle.vz = -300 / 3.6;
  for (const dt of frames(60, 2, 90)) {
    d.update(dt, GAS);
    d.camera(dt);
  }
  assert.ok(d.vehicle.drawnLag > 0 && model(d).distanceTo(d.vehicle.position) > 0.01, 'drawn between two steps');
  return d;
}

describe('no movement is drawn that did not happen', () => {
  for (const kind of ['car', 'bike'] as const) {
    it(`after a placement, a reset and a place set from outside: ${kind}`, () => {
      const moves: [string, (d: Driving) => void][] = [
        ['placed', (d) => d.placeAt(3, -30_000, 0.4)],
        ['a teleport or a race start', (d) => d.placeClear(-3, -20_000, 3)],
        ['reset', (d) => assert.ok(d.reset())],
        ['set from outside', (d) => void d.vehicle.position.set(0, BASE, -25_000)],
      ];
      for (const [name, move] of moves) {
        const d = fast(kind);
        move(d);
        const { drawn, position, yaw } = d.vehicle;
        assert.ok(drawn.position.equals(position) && drawn.yaw === yaw, name);
        // a frame too short for a step still shows it there
        d.update(0.001, { throttle: 0, steer: 0, handbrake: false });
        assert.ok(model(d).distanceTo(d.vehicle.position) < 1e-9, `${name}: the model`);
      }
    });

    it(`after a change of the vehicle at speed: ${kind}`, () => {
      const d = fast(kind);
      const at = d.vehicle.position.clone();
      d.switchTo(kind === 'car' ? 'bike' : 'car');
      assert.ok(model(d).distanceTo(at) < 1e-9);
      assert.equal(d.vehicle.drawn.speed.toFixed(3), d.vehicle.speed.toFixed(3));
    });

    it(`while the game waits (the map, a jump screen, missing map data): ${kind}`, () => {
      const d = fast(kind);
      const at = d.vehicle.drawn.position.clone();
      for (let i = 0; i < 200; i++) d.camera(1 / 60);
      assert.ok(d.vehicle.drawn.position.equals(at));
      d.update(1 / 60, GAS);
      const moved = d.vehicle.drawn.position.distanceTo(at);
      assert.ok(Math.abs(moved - d.vehicle.speed / 60) < 0.02, `goes on as if there had been no wait (${moved.toFixed(3)} m)`);
    });
  }

  it('when the motorbike stands up after a crash', () => {
    const d = fast('bike');
    let recovered = 0;
    const recover = d.bike.onRecover!;
    d.bike.onRecover = () => {
      recover();
      recovered++;
    };
    d.bike.topSpeedScale = 0.5;
    d.bike.vz = -20;
    d.bike.grounded = false;
    d.bike.airTime = 2;
    let before = d.bike.drawn.position.clone();
    for (let i = 0; i < 60 * 5 && !recovered; i++) {
      before = d.bike.drawn.position.clone();
      d.update(1 / 60, GAS);
    }
    assert.equal(recovered, 1);
    assert.ok(d.bike.drawn.position.distanceTo(before) < 0.5 && d.bike.drawn.crash === undefined);
    assert.ok(Math.abs(d.bike.drawn.roll) < 0.05, 'upright at once, not turning up');
  });

  it('when an angle passes half a turn', () => {
    const v = { position: new Vector3(), yaw: 3.14, pitch: 0, roll: 0 };
    const motion = new StepMotion(v);
    motion.run(CAR.step * 1.5, 1, () => (v.yaw = -3.14));
    assert.ok(Math.abs(Math.abs(motion.drawn.yaw) - Math.PI) < 0.002, `${motion.drawn.yaw}`);
  });
});

it('the chase camera does not jolt when a flight passes over a bridge', () => {
  const d = straight('car', (_x, z) => (z < -550 && z > -565 ? BASE + 7 : BASE));
  const v = d.vehicle;
  v.place(0, -10, 0);
  v.topSpeedScale = 3;
  v.vz = -300 / 3.6;
  v.position.y = BASE + 20;
  v.grounded = false;
  v.vy = 35;
  const times = frames(60, 1, 435);
  const points = times.map((dt) => {
    d.update(dt, GAS);
    const c = d.camera(dt);
    return new Vector3(c.x, c.y, c.z);
  });
  assert.ok(!v.grounded && v.position.z < -575);
  const settled = 180;
  const { largest } = unevenness(points.slice(settled), times.slice(settled));
  assert.ok(largest < 0.1, `${largest.toFixed(3)} m`);
});

it('the ghost, shown at the time of the picture, moves evenly beside the vehicle', () => {
  const d = straight();
  d.vehicle.topSpeedScale = 300 / 3.6 / SURFACES.paved.topSpeed;
  d.vehicle.vz = -300 / 3.6;
  const ghost = new GhostPlayer(Array.from({ length: 200 }, (_, i) => ({ x: 3, y: BASE, z: (-i * 300) / 3.6 / GHOST_RATE, yaw: 0, pitch: 0, roll: 0 })));
  let clock = 0;
  d.onStep = (dt) => (clock += dt);
  const times = frames(75, 2, 500);
  const points = times.map((dt) => {
    d.update(dt, GAS);
    const g = ghost.at(clock - d.vehicle.drawnLag)!;
    return new Vector3(g.x, g.y, g.z);
  });
  assert.ok(unevenness(points, times).largest < 0.01);
});

it('the chase camera is as far behind at every frame rate', () => {
  const distance = (hz: number, kmh: number) => {
    const d = straight();
    d.vehicle.topSpeedScale = kmh / 3.6 / SURFACES.paved.topSpeed;
    d.vehicle.vz = -kmh / 3.6;
    let c = d.camera(0);
    for (let i = 0; i < 6 * hz; i++) {
      d.update(1 / hz, GAS);
      c = d.camera(1 / hz);
    }
    return c.z - model(d).z;
  };
  for (const kmh of [50, 120, 300, 1000]) {
    const at60 = distance(60, kmh);
    for (const hz of [30, 75, 144, 240]) assert.ok(Math.abs(distance(hz, kmh) - at60) < 0.02, `${kmh} km/h, ${hz} Hz: ${distance(hz, kmh).toFixed(2)} m, at 60 Hz ${at60.toFixed(2)} m`);
    assert.ok(at60 > 7 && at60 < 17, `${kmh} km/h: ${at60.toFixed(2)} m`);
  }
});
