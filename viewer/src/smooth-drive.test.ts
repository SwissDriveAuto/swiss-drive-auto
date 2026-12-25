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
import { RoadNetwork } from './roadnet.ts';
import { SURFACES, type VehicleKind } from './vehicle.ts';
import { Walker } from './walker.ts';

const BASE = 100;
const LENGTH = 60_000;

/** A flat road that runs straight north. */
function straight(kind: VehicleKind = 'car'): Driving {
  const roads = new RoadNetwork([{ kind: '8m Strasse', surface: 'paved', width: 12, carried: false, points: [0, BASE, 0, 0, BASE, -LENGTH] }]);
  const free = { groundAt: () => BASE, pushOut: () => undefined };
  const d = new Driving({ roads, terrainHeightAt: () => BASE, obstacles: free });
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
