/**
 * The red naked street bike and its rider with a Santa hat, built in code: an
 * original design in the style of a mid-2000s Japanese four-cylinder, not a
 * copy of any real bike or brand, no logos. A small angular headlight cowl
 * and no fairing, a wide handlebar with mirrors, a muscular tank, a stepped
 * seat on a short pointed tail, an open four-cylinder engine whose four pipes
 * join into one silencer, a dark frame, cast wheels with smooth road tyres
 * and two front brake discs. The rider leans a little forward with the feet
 * further back than on the motocross bike, in a leather jacket, trousers,
 * gloves and boots, and wears the hat over a sporty full-face helmet; its
 * tip trails in the wind. Posed by bike-model.ts.
 */
import { CapsuleGeometry, CylinderGeometry, Group, LatheGeometry, SphereGeometry, TorusGeometry, Vector2, type BufferGeometry, type Vector3 } from 'three';
import type { BikeBuild, BikeDesign, RiderLimbs } from './bike-model.ts';
import { at, shell, skin, steeringHead, v3 } from './bike-parts.ts';
import { BIKE } from './bike.ts';
import { curve, loft } from './car.ts';
import { mirrorSky } from './sky-mirror.ts';
import { MODEL_PAINT, PAINT } from './vehicle-paint.ts';

const FRAME = 0x25272b;
const TYRE = 0x141414;
const WHEEL = 0x3a3d43;
const ENGINE = 0x50545b;
const COVER = 0x8d929a;
const STEEL = 0xc3c6ca;
const SEAT = 0x1d1e21;
const LEATHER = 0x26282d;
const TROUSERS = 0x2f343e;
const HELMET = 0xaeb4bd;
const HAT = 0xd01218;
const FUR = 0xf6f5f1;

const R = BIKE.wheelbase / 2;
const WHEEL_R = BIKE.wheelRadius;
const RIM_R = WHEEL_R - 0.095;
/** Steeper than the motocross bike's (about 25°). */
const RAKE = 0.43;
const FORK = 0.64;
const { axis: AXIS, head: HEAD } = steeringHead(RAKE, FORK);
const PIVOT = v3(0, 0.43, 0.17);
const PEG = v3(0.2, 0.38, 0.24);

export const NAKED: BikeDesign = {
  paint: MODEL_PAINT.naked,
  rake: RAKE,
  fork: FORK,
  pivot: PIVOT,
  grip: v3(0.36, 0.19, 0.05),
  peg: PEG,
  seated: v3(0, 0.92, 0.2),
  standing: v3(0, 1.17, 0.08),
  back: v3(0, 0.02, 0.06),
  lean: { seated: 0.55, standing: 0.25, back: -0.17 },
  kneeOut: 0.3,
  toeDown: 0.22,
  build(b) {
    buildBike(b);
    return buildRider(b);
  },
};

/** A road tyre: smooth, round across, `width` m wide. */
function roadTyre(width: number): BufferGeometry {
  const w = width / 2;
  const profile = [
    [RIM_R - 0.004, -0.72],
    [RIM_R + 0.03, -0.96],
    [WHEEL_R - 0.045, -1],
    [WHEEL_R - 0.02, -0.76],
    [WHEEL_R - 0.005, -0.4],
    [WHEEL_R, 0],
    [WHEEL_R - 0.005, 0.4],
    [WHEEL_R - 0.02, 0.76],
    [WHEEL_R - 0.045, 1],
    [RIM_R + 0.03, 0.96],
    [RIM_R - 0.004, 0.72],
  ].map(([r, x]) => new Vector2(r, x! * w));
  return new LatheGeometry(profile, 40).rotateZ(Math.PI / 2);
}

/** The rim: a closed ring as wide as the tyre's beads. */
function castRim(width: number): BufferGeometry {
  const w = width * 0.38;
  const profile = [
    [RIM_R - 0.03, -w * 0.7],
    [RIM_R - 0.012, -w],
    [RIM_R + 0.004, -w],
    [RIM_R + 0.004, w],
    [RIM_R - 0.012, w],
    [RIM_R - 0.03, w * 0.7],
    [RIM_R - 0.03, -w * 0.7],
  ].map(([r, x]) => new Vector2(r, x));
  return new LatheGeometry(profile, 36).rotateZ(Math.PI / 2);
}

/** A mudguard hugging a wheel at the origin from angle `from` to `to` (0 straight up, positive to the rear), `half` m half wide. */
function hugger(half: number, from: number, to: number): BufferGeometry {
  const across = [-1, -0.8, -0.4, 0, 0.4, 0.8, 1];
  const rings: Vector3[][] = [];
  const n = 12;
  for (let j = 0; j <= n; j++) {
    const a = from + ((to - from) * j) / n;
    // narrower towards both ends
    const w = half * (0.72 + 0.28 * Math.sin((j / n) * Math.PI));
    const point = (x: number, lift: number) => {
      const r = WHEEL_R + 0.022 - 0.05 * x * x + lift;
      return v3(x * w, Math.cos(a) * r, Math.sin(a) * r);
    };
    rings.push([...across.map((x) => point(x, 0)), ...across.toReversed().map((x) => point(x * 0.94, -0.007))]);
  }
  return skin(rings);
}

function buildBike(b: BikeBuild): void {
  const { parts: p, phong, lambert, glow, tail, sprung: S, steer, slide, swingarm, front, rear } = b;
  const paint = phong(MODEL_PAINT.naked, 70, 0x8a8a8a);
  paint.name = PAINT;
  mirrorSky(paint, 0.05, 0.75);
  const frame = phong(FRAME, 40, 0x555555);
  const tyre = lambert(TYRE);
  const wheel = phong(WHEEL, 60, 0x888888);
  const engine = phong(ENGINE, 40, 0x666666);
  const cover = phong(COVER, 70, 0xaaaaaa);
  const steel = phong(STEEL, 100, 0xffffff);
  const seat = lambert(SEAT);
  const lamp = glow(0xfff6d8);
  const tailLamp = tail(0xc01414);
  const amber = lambert(0xe07a10);

  // ---------------------------------------------------------------- wheels: cast, five double spokes
  for (const [g, width] of [
    [front, 0.12],
    [rear, 0.175],
  ] as const) {
    p.add(g, roadTyre(width), tyre);
    p.add(g, castRim(width), wheel);
    p.add(g, new CylinderGeometry(0.045, 0.045, width + 0.03, 14).rotateZ(Math.PI / 2), wheel);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      for (const d of [-1, 1]) {
        const hub = a + d * 0.45;
        const rim = a + d * 0.17;
        const t = (r: number, angle: number, w: number, side: number) => v3(side * w, Math.cos(angle) * r, Math.sin(angle) * r);
        const ring = (r: number, angle: number, w: number, thick: number) => {
          const da = thick / r;
          return [t(r, angle - da, w, -1), t(r, angle + da, w, -1), t(r, angle + da, w, 1), t(r, angle - da, w, 1)];
        };
        p.add(g, skin([ring(0.035, hub, 0.028, 0.013), ring(RIM_R - 0.022, rim, 0.017, 0.01)], true), wheel);
      }
    }
  }
  // two discs in front, a small one behind on the right, the sprocket on the left
  for (const s of [-1, 1]) {
    p.add(front, new TorusGeometry(0.132, 0.021, 4, 32).rotateY(Math.PI / 2), steel, at(s * 0.078, 0, 0, 0, 0, 0, 0.13, 1, 1));
    p.add(front, new CylinderGeometry(0.112, 0.112, 0.004, 24).rotateZ(Math.PI / 2), frame, at(s * 0.076, 0, 0));
  }
  p.add(rear, new TorusGeometry(0.09, 0.02, 4, 28).rotateY(Math.PI / 2), steel, at(0.1, 0, 0, 0, 0, 0, 0.13, 1, 1));
  p.add(rear, new CylinderGeometry(0.1, 0.1, 0.008, 28).rotateZ(Math.PI / 2), steel, at(-0.105, 0, 0));

  // ---------------------------------------------------------------- fork, front mudguard, bars, lamp (they steer)
  for (const s of [-1, 1]) {
    const x = s * 0.108;
    p.tube(steer, v3(x, 0.15, 0), v3(x, -0.36, 0), 0.021, steel, 12);
    p.tube(slide, v3(x, -0.33, 0), v3(x, -FORK - 0.03, 0), 0.029, frame, 12);
    p.add(slide, new CylinderGeometry(0.033, 0.033, 0.03, 12), frame, at(x, -0.335, 0));
    // callipers behind the legs, over the discs
    p.box(slide, 0.05, 0.11, 0.055, frame, at(s * 0.086, -FORK + 0.1, 0.075, -0.6));
  }
  p.tube(slide, v3(-0.13, -FORK, 0), v3(0.13, -FORK, 0), 0.016, steel);
  p.add(slide, hugger(0.076, -0.45, 1.25), paint, at(0, -FORK, 0));
  p.box(slide, 0.2, 0.05, 0.03, frame, at(0, -FORK + WHEEL_R - 0.02, 0.035));
  p.box(steer, 0.28, 0.04, 0.085, frame, at(0, -0.06, 0));
  p.box(steer, 0.27, 0.03, 0.08, frame, at(0, 0.115, 0));
  p.tube(steer, v3(0, -0.08, 0), v3(0, 0.14, 0), 0.032, frame);
  // a wide, almost flat bar
  for (const s of [-1, 1]) {
    p.tube(steer, v3(s * 0.045, 0.12, 0.01), v3(s * 0.045, 0.165, 0.015), 0.016, frame);
    p.tube(steer, v3(s * 0.27, 0.19, 0.04), v3(s * 0.41, 0.19, 0.056), 0.018, frame);
    p.box(steer, 0.045, 0.045, 0.05, frame, at(s * 0.255, 0.19, 0.03));
    // levers in front of the grips, mirrors on stalks
    p.tube(steer, v3(s * 0.25, 0.185, 0.0), v3(s * 0.4, 0.18, -0.005), 0.006, steel, 6);
    p.tube(steer, v3(s * 0.25, 0.2, 0.03), v3(s * 0.33, 0.36, 0.09), 0.006, frame, 6);
    p.add(steer, new SphereGeometry(1, 12, 8), frame, at(s * 0.35, 0.385, 0.095, -RAKE, s * -0.2, s * 0.1, 0.062, 0.036, 0.014));
    p.add(steer, new CylinderGeometry(1, 1, 1, 14).rotateX(Math.PI / 2), steel, at(s * 0.348, 0.39, 0.108, -RAKE, s * -0.2, s * 0.1, 0.053, 0.029, 0.006));
  }
  p.pipe(steer, [v3(-0.28, 0.19, 0.041), v3(-0.13, 0.175, 0.02), v3(0.13, 0.175, 0.02), v3(0.28, 0.19, 0.041)], 0.012, frame);
  p.add(steer, new CylinderGeometry(0.026, 0.026, 0.045, 10), frame, at(0.17, 0.215, 0.0));
  // the cowl, shaped in the bike's frame about the head tube: a wide back around the fork, a small raked nose
  /** A six-sided section: half widths at the top, the shoulder and the bottom, their heights, and how far each lies back. */
  const section = (z: number, top: number, mid: number, low: number, yt: number, ym: number, yl: number, rake = 0) => [
    v3(-top, yt, z + rake),
    v3(top, yt, z + rake),
    v3(mid, ym, z),
    v3(low, yl, z + rake * 0.4),
    v3(-low, yl, z + rake * 0.4),
    v3(-mid, ym, z),
  ];
  p.inside(at(0, 0, 0, -RAKE), () => {
    p.add(steer, skin([section(-0.07, 0.085, 0.145, 0.075, 0.13, 0.05, -0.075, 0.03), section(-0.16, 0.075, 0.135, 0.065, 0.1, 0.035, -0.07, 0.035), section(-0.225, 0.045, 0.1, 0.035, 0.06, 0.02, -0.055, 0.03)], true), paint);
    p.add(steer, skin([section(-0.222, 0.042, 0.09, 0.032, 0.053, 0.018, -0.049, 0.03), section(-0.232, 0.038, 0.084, 0.028, 0.049, 0.017, -0.045, 0.03)], true), lamp);
    // a small dark screen over it and the instruments behind
    p.add(steer, skin([
      [v3(-0.07, 0.1, -0.15), v3(0.07, 0.1, -0.15), v3(0.07, 0.094, -0.145), v3(-0.07, 0.094, -0.145)],
      [v3(-0.055, 0.19, -0.075), v3(0.055, 0.19, -0.075), v3(0.055, 0.186, -0.069), v3(-0.055, 0.186, -0.069)],
    ], true), frame);
    p.box(steer, 0.15, 0.075, 0.03, frame, at(0, 0.165, -0.045, -0.75));
    p.box(steer, 0.12, 0.05, 0.004, steel, at(0, 0.176, -0.033, -0.75));
    for (const s of [-1, 1]) {
      p.tube(steer, v3(s * 0.12, 0.0, -0.08), v3(s * 0.2, 0.0, -0.09), 0.006, frame, 6);
      p.add(steer, new SphereGeometry(1, 8, 6), amber, at(s * 0.215, 0.0, -0.095, 0, 0, 0, 0.026, 0.017, 0.017));
    }
  });

  // ---------------------------------------------------------------- frame and swingarm
  const headTop = HEAD.clone().addScaledVector(AXIS, 0.09);
  const headBottom = HEAD.clone().addScaledVector(AXIS, -0.05);
  p.tube(S, headBottom, headTop, 0.038, frame);
  for (const s of [-1, 1]) {
    // spars from the head around the engine's top down to the pivot plates, and the rails under the seat
    p.pipe(S, [HEAD.clone().setX(s * 0.03), v3(s * 0.15, 0.83, -0.27), v3(s * 0.165, 0.73, 0.02), v3(s * 0.14, 0.58, 0.15), v3(s * 0.13, 0.36, 0.19)], 0.025, frame);
    p.tube(S, v3(s * 0.15, 0.7, 0.06), v3(s * 0.08, 0.86, 0.62), 0.014, frame);
    p.pipe(S, [headBottom.clone().setX(s * 0.03), v3(s * 0.12, 0.7, -0.335), v3(s * 0.15, 0.52, -0.25)], 0.017, frame);
    // plates that carry the pegs behind the engine
    p.add(S, skin([
      [v3(s * 0.15, 0.56, 0.1), v3(s * 0.15, 0.56, 0.2), v3(s * 0.15, 0.36, 0.29), v3(s * 0.15, 0.3, 0.16)],
      [v3(s * 0.162, 0.56, 0.1), v3(s * 0.162, 0.56, 0.2), v3(s * 0.162, 0.36, 0.29), v3(s * 0.162, 0.3, 0.16)],
    ], true), cover);
    p.tube(S, v3(s * 0.155, PEG.y, PEG.z), v3(s * 0.25, PEG.y, PEG.z), 0.012, frame, 8);
    p.tube(S, v3(s * 0.17, PEG.y - 0.02, PEG.z), v3(s * 0.175, PEG.y - 0.03, PEG.z - 0.15), 0.006, steel, 6);
  }
  const axle = v3(0, WHEEL_R - PIVOT.y, R - PIVOT.z);
  for (const s of [-1, 1]) {
    const arm = (z: number, y: number, h: number) => [v3(s * 0.112, y - h, z), v3(s * 0.142, y - h, z), v3(s * 0.142, y + h, z), v3(s * 0.112, y + h, z)];
    p.add(swingarm, skin([arm(-0.03, 0, 0.045), arm(axle.z * 0.5, axle.y * 0.5, 0.036), arm(axle.z + 0.05, axle.y, 0.026)], true), frame);
    p.add(swingarm, new CylinderGeometry(0.018, 0.018, 0.03, 10).rotateZ(Math.PI / 2), frame, at(s * 0.145, axle.y, axle.z));
  }
  p.box(swingarm, 0.24, 0.07, 0.07, frame, at(0, 0, 0.03));
  // the chain's two runs, between the arm and the wheel
  for (const y of [-1, 1]) p.tube(swingarm, v3(-0.105, y * 0.04, -0.02), v3(-0.105, axle.y + y * 0.095, axle.z), 0.007, frame, 6);
  p.tube(S, v3(0, 0.76, 0.14), v3(0, 0.46, 0.26), 0.036, frame);

  // ---------------------------------------------------------------- engine: crankcase, four cylinders across, radiator, exhaust
  p.add(S, loft({ from: -0.25, to: 0.17, half: curve([[-0.25, 0.15], [-0.15, 0.19], [0.05, 0.18], [0.17, 0.12]]), bottom: curve([[-0.25, 0.33], [-0.1, 0.25], [0.08, 0.25], [0.17, 0.32]]), top: curve([[-0.25, 0.48], [-0.05, 0.54], [0.17, 0.5]]), round: 0.4 }, 10, 16), engine);
  const tilt = -0.3;
  // up the cylinders from the crankcase, leaning forward
  const bank = (h: number, dz = 0) => v3(0, 0.5 + Math.cos(tilt) * h - Math.sin(tilt) * dz, -0.12 + Math.sin(tilt) * h + Math.cos(tilt) * dz);
  const block = (w: number, h: number, d: number, up: number, mat: typeof engine) => {
    const c = bank(up);
    p.box(S, w, h, d, mat, at(0, c.y, c.z, tilt));
  };
  block(0.35, 0.14, 0.17, 0.07, engine);
  for (let i = 0; i < 5; i++) block(0.375, 0.008, 0.195, 0.025 + i * 0.024, engine);
  block(0.37, 0.08, 0.2, 0.18, engine);
  block(0.35, 0.045, 0.17, 0.235, cover);
  // round covers: the clutch on the right, the generator on the left
  p.add(S, new CylinderGeometry(0.095, 0.105, 0.05, 20).rotateZ(-Math.PI / 2), cover, at(0.2, 0.39, 0.0));
  p.add(S, new CylinderGeometry(0.05, 0.05, 0.012, 16).rotateZ(-Math.PI / 2), engine, at(0.229, 0.39, 0.0));
  p.add(S, new CylinderGeometry(0.075, 0.085, 0.05, 20).rotateZ(Math.PI / 2), cover, at(-0.2, 0.39, -0.08));
  p.add(S, new CylinderGeometry(0.05, 0.055, 0.05, 16).rotateZ(Math.PI / 2), engine, at(-0.18, 0.41, 0.1));
  // the throttle bodies and the airbox between the cylinders and the tank
  p.box(S, 0.26, 0.1, 0.16, frame, at(0, 0.72, -0.02));
  // the radiator behind the front wheel, with its frame
  p.box(S, 0.32, 0.2, 0.03, frame, at(0, 0.71, -0.365, -0.12));
  p.box(S, 0.27, 0.16, 0.008, frame, at(0, 0.71, -0.382, -0.12));
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.088;
    p.hose(S, [bank(0.17, -0.08).setX(x), bank(0.14, -0.15).setX(x), v3(x * 0.97, 0.44, -0.325), v3(x * 0.8, 0.27, -0.27), v3(x * 0.5 + 0.01, 0.2, -0.1), v3(x * 0.32 + 0.03, 0.195, 0.05)], 0.0185, steel, 18, 8);
  }
  p.tube(S, v3(0.025, 0.197, -0.02), v3(0.05, 0.2, 0.12), 0.042, steel, 12);
  p.hose(S, [v3(0.05, 0.2, 0.1), v3(0.09, 0.215, 0.2), v3(0.165, 0.28, 0.32), v3(0.195, 0.37, 0.43)], 0.024, steel, 12, 10);
  // one oval silencer on the right, rising beside the rear wheel
  const can = (t: number, r: number) => {
    const c = v3(0.195, 0.35, 0.4).lerp(v3(0.215, 0.6, 0.87), t);
    return Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      return v3(c.x + Math.cos(a) * r * 0.8, c.y + Math.sin(a) * r * 1.1 * 0.88, c.z - Math.sin(a) * r * 1.1 * 0.47);
    });
  };
  p.add(S, skin([can(0, 0.03), can(0.1, 0.054), can(0.14, 0.058), can(0.93, 0.058), can(1, 0.045)]), steel);
  p.add(S, skin([can(0.99, 0.03), can(1.015, 0.03)]), frame);

  // ---------------------------------------------------------------- bodywork
  // the tank: high and broad in front, cut in for the knees
  p.add(S, loft({
    from: -0.42,
    to: 0.07,
    half: curve([[-0.42, 0.085], [-0.36, 0.145], [-0.25, 0.172], [-0.13, 0.155], [-0.02, 0.11], [0.07, 0.085]]),
    bottom: curve([[-0.42, 0.89], [-0.3, 0.8], [-0.1, 0.78], [0.07, 0.8]]),
    top: curve([[-0.42, 0.985], [-0.33, 1.04], [-0.2, 1.06], [-0.07, 1.01], [0.07, 0.885]]),
    round: 0.62,
  }, 26, 26), paint);
  p.add(S, new CylinderGeometry(0.036, 0.036, 0.012, 18), steel, at(0, 1.062, -0.2, 0.05));
  for (const s of [-1, 1]) {
    // pointed scoops from the tank down over the radiator's sides
    const scoop = (x: number) => [v3(s * x, 0.93, -0.4), v3(s * (x + 0.012), 0.9, -0.2), v3(s * (x + 0.005), 0.82, -0.23), v3(s * x, 0.74, -0.38), v3(s * x, 0.79, -0.425)];
    p.add(S, skin([scoop(0.155), scoop(0.178)], true), paint);
    // side panels under the seat
    const panel = (x: number) => [v3(s * x, 0.82, 0.03), v3(s * (x - 0.02), 0.84, 0.34), v3(s * (x - 0.03), 0.79, 0.36), v3(s * x, 0.66, 0.1)];
    p.add(S, skin([panel(0.115), panel(0.137)], true), frame);
  }
  // the seat: low for the rider, a step up for a passenger
  p.add(S, loft({
    from: 0.0,
    to: 0.68,
    half: curve([[0, 0.075], [0.14, 0.125], [0.3, 0.135], [0.42, 0.105], [0.68, 0.06]]),
    bottom: curve([[0, 0.8], [0.35, 0.8], [0.68, 0.92]]),
    top: curve([[0, 0.87], [0.12, 0.862], [0.3, 0.875], [0.37, 0.93], [0.45, 0.965], [0.68, 0.995]]),
    round: 0.55,
  }, 24, 18), seat);
  // the tail: short, rising to a point
  p.add(S, loft({
    from: 0.24,
    to: 0.86,
    half: curve([[0.24, 0.09], [0.36, 0.135], [0.55, 0.12], [0.75, 0.07], [0.86, 0.028]]),
    bottom: curve([[0.24, 0.79], [0.5, 0.82], [0.86, 0.955]]),
    top: curve([[0.24, 0.83], [0.4, 0.9], [0.68, 0.98], [0.86, 1.0]]),
    round: 0.7,
  }, 20, 18), paint);
  p.box(S, 0.085, 0.03, 0.05, tailLamp, at(0, 0.955, 0.838, -0.3));
  // the plate's holder, with lamps on both sides
  p.add(S, loft(shell(0.56, 0.98, [[0.56, 0.07], [0.8, 0.06], [0.98, 0.075]], curve([[0.56, 0.83], [0.8, 0.82], [0.98, 0.7]]), 0.014), 10, 10), frame);
  for (const s of [-1, 1]) {
    p.tube(S, v3(s * 0.05, 0.8, 0.85), v3(s * 0.13, 0.8, 0.86), 0.006, frame, 6);
    p.add(S, new SphereGeometry(1, 8, 6), amber, at(s * 0.145, 0.8, 0.86, 0, 0, 0, 0.026, 0.017, 0.017));
  }
}

/** The rider of the bikes from model files: the same without the hat. */
export const roadRider = (b: BikeBuild): ReturnType<BikeDesign['build']> => buildRider(b, false);

function buildRider(b: BikeBuild, hat = true): { limbs: RiderLimbs; wind?: (speed: number, time: number) => void } {
  const { parts: p, phong, lambert, geo, torso } = b;
  const leather = phong(LEATHER, 35, 0x4a4a4a);
  const trousers = phong(TROUSERS, 15, 0x333333);
  const helmet = phong(HELMET, 100, 0xaaaaaa);
  const black = phong(0x111214, 30, 0x444444);
  const visor = phong(0x0c1016, 140, 0xb8ccdc);
  mirrorSky(visor, 0.12, 0.75);
  /** The hat, and the red of the jacket. */
  const felt = lambert(HAT);
  const fur = lambert(FUR);

  // the jacket: broad shoulders, a waist, a small hump; red panels on the shoulders and across the back
  p.add(torso, new CapsuleGeometry(0.148, 0.26, 5, 16), leather, at(0, 0.3, 0, 0, 0, 0, 1.2, 1, 0.8));
  p.add(torso, new SphereGeometry(0.14, 14, 10), trousers, at(0, 0.02, 0.01, 0, 0, 0, 1.15, 0.72, 0.92));
  p.add(torso, new TorusGeometry(0.146, 0.012, 6, 24).rotateX(Math.PI / 2), leather, at(0, 0.115, 0, 0, 0, 0, 1.18, 1.6, 0.82));
  p.add(torso, new CapsuleGeometry(0.05, 0.12, 4, 10), leather, at(0, 0.4, 0.085, 0.12, 0, 0, 1.2, 1, 0.8));
  p.add(torso, new CylinderGeometry(0.075, 0.095, 0.08, 14), leather, at(0, 0.53, -0.012, -0.2));
  for (const s of [-1, 1]) {
    p.add(torso, new SphereGeometry(0.07, 12, 8), leather, at(s * 0.185, 0.485, 0));
    p.add(torso, new SphereGeometry(0.068, 12, 8, 0, Math.PI * 2, 0, 1.1), felt, at(s * 0.19, 0.492, 0, 0, 0, s * -0.55, 1.06, 1.06, 1.06));
  }
  p.add(torso, new TorusGeometry(0.15, 0.014, 6, 28).rotateX(Math.PI / 2), felt, at(0, 0.33, 0, 0, 0, 0, 1.175, 2, 0.79));

  // the helmet, looking ahead over the leaning back: a shell, a pointed chin bar, a dark wrap-round visor, vents
  const head = new Group();
  head.position.set(0, 0.665, -0.035);
  head.rotation.x = 0.4;
  torso.add(head);
  head.updateMatrix();
  p.inside(head.matrix, () => {
    p.add(torso, new SphereGeometry(0.15, 22, 16), helmet, at(0, 0.02, 0.005, 0, 0, 0, 0.92, 1.02, 1.1));
    const chin = (z: number, w: number, low: number, high: number) => [v3(-w * 0.75, low, z), v3(-w, (low + high) / 2, z), v3(-w * 0.9, high, z), v3(w * 0.9, high, z), v3(w, (low + high) / 2, z), v3(w * 0.75, low, z)];
    p.add(torso, skin([chin(0.03, 0.125, -0.125, -0.02), chin(-0.08, 0.122, -0.132, -0.025), chin(-0.15, 0.088, -0.122, -0.035), chin(-0.188, 0.04, -0.105, -0.05)], true), helmet);
    p.add(torso, new SphereGeometry(0.153, 20, 8, Math.PI * 1.5 - 1.15, 2.3, 1.2, 0.62), visor, at(0, 0.02, 0.0, 0, 0, 0, 0.93, 1.02, 1.12));
    p.box(torso, 0.05, 0.016, 0.012, black, at(0, -0.075, -0.184));
    for (const s of [-1, 1]) p.box(torso, 0.036, 0.014, 0.012, black, at(s * 0.062, -0.082, -0.163, 0, s * -0.75));
    p.add(torso, new TorusGeometry(0.118, 0.014, 6, 20).rotateX(Math.PI / 2), black, at(0, -0.112, 0, 0, 0, 0, 0.95, 1, 1.05));
  });

  const limbs: RiderLimbs = {
    arm: [geo(new CylinderGeometry(0.056, 0.046, 1, 12)), leather],
    forearm: [geo(new CylinderGeometry(0.046, 0.037, 1, 12)), leather],
    thigh: [geo(new CylinderGeometry(0.078, 0.058, 1, 12)), trousers],
    shin: [geo(new CylinderGeometry(0.056, 0.05, 1, 12)), trousers],
    boot: [geo(boot()), black],
    glove: black,
    elbow: leather,
    knee: trousers,
  };
  if (!hat) return { limbs };

  // the Santa hat over it: a white band around the crown, a red cone that bends back, and the tip with its pompom
  const cap = new Group();
  cap.position.set(0, 0.095, 0.012);
  cap.rotation.x = 0.16;
  head.add(cap);
  /** Round sections of a cone that bends: the centre's height and how far back it lies, the radius, the tilt back. */
  const cone = (rows: readonly (readonly [number, number, number, number])[]) =>
    skin(rows.map(([y, z, r, bend]) => Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      return v3(Math.cos(a) * r, y - Math.sin(a) * r * Math.sin(bend), z + Math.sin(a) * r * Math.cos(bend));
    })));
  cap.updateMatrix();
  p.inside(head.matrix.clone().multiply(cap.matrix), () => {
    p.add(torso, new TorusGeometry(0.128, 0.027, 10, 28).rotateX(Math.PI / 2), fur, at(0, 0, 0, 0, 0, 0, 0.95, 1.15, 1.1));
    p.add(torso, cone([[-0.01, 0, 0.128, 0], [0.05, 0.003, 0.122, 0.1], [0.1, 0.018, 0.1, 0.35], [0.135, 0.045, 0.078, 0.7], [0.152, 0.075, 0.062, 1.0], [0.156, 0.095, 0.05, 1.2]]), felt);
  });
  const tip = new Group();
  tip.position.set(0, 0.15, 0.08);
  cap.add(tip);
  // straight back from the fold; it hangs by its turn about x
  p.add(tip, cone([[0, -0.015, 0.05, 1.4], [0, 0.01, 0.057, 1.5], [0, 0.07, 0.042, 1.57], [0, 0.14, 0.024, 1.57], [0, 0.17, 0.014, 1.57]]), felt);
  p.add(tip, new SphereGeometry(0.036, 12, 9), fur, at(0, 0, 0.185));

  return {
    limbs,
    wind(speed, time) {
      // hangs down behind at rest; the faster the ride, the straighter it trails, with a quick small flutter
      const w = Math.min(1, Math.max(0, speed) / 22);
      tip.rotation.x = 1.0 - 0.95 * w + w * 0.09 * Math.sin(time * 17) + 0.03 * Math.sin(time * 2.3);
      tip.rotation.y = 0.35 * (1 - w) + w * 0.12 * Math.sin(time * 11.3);
    },
  };
}

/** A riding boot: a sole with a heel, the toe rounded, a short shaft up the shin. */
function boot(): BufferGeometry {
  const ring = (z: number, w: number, low: number, high: number) => [v3(-w * 0.9, low, z), v3(-w, low + 0.03, z), v3(-w * 0.7, high, z), v3(w * 0.7, high, z), v3(w, low + 0.03, z), v3(w * 0.9, low, z)];
  return skin([ring(0.105, 0.03, -0.045, 0.08), ring(0.085, 0.045, -0.055, 0.12), ring(0.0, 0.048, -0.052, 0.115), ring(-0.06, 0.05, -0.05, 0.045), ring(-0.13, 0.048, -0.05, 0.02), ring(-0.165, 0.028, -0.045, -0.005)]);
}
