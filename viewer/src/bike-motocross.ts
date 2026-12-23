/**
 * The motocross bike and its rider, built in code: an original design, not a
 * copy of any real bike or brand, no logos. Knobbly tyres on spoked wheels, a
 * raked long-travel fork with a disc brake, a high front mudguard, a front
 * number plate, radiator shrouds over a slim tank, a long flat seat, side
 * number boards, an upswept rear mudguard, a twin-spar frame, a
 * single-cylinder engine with its exhaust wrapping round to a silencer under
 * the seat, and a swingarm with a shock. Blue and white, so it never looks
 * like the red car. The rider wears a helmet with a peak, chin bar and
 * goggles, a jersey, trousers, boots and gloves. Posed by bike-model.ts.
 */
import { BoxGeometry, CapsuleGeometry, CylinderGeometry, Euler, Group, Matrix4, Quaternion, SphereGeometry, TorusGeometry, type Material, type Vector3 } from 'three';
import type { BikeBuild, BikeDesign, RiderLimbs } from './bike-model.ts';
import { at, shell, steeringHead, v3, type Parts } from './bike-parts.ts';
import { BIKE } from './bike.ts';
import { curve, loft } from './car.ts';
import { MODEL_PAINT, PAINT } from './vehicle-paint.ts';

const WHITE = 0xf1f2f4;
const ALLOY = 0xb9bec6;
const DARK = 0x1c1e22;
const ENGINE = 0x3b3e44;
const COVER = 0x868c94;
const GOLD = 0xd9a73a;
const TYRE = 0x151515;
const SEAT = 0x22252b;
const PIPE = 0xa98d68;
const JERSEY = 0xf07a18;
const PANTS = 0x2b2f3a;
const BOOT = 0xe6e7ea;

const R = BIKE.wheelbase / 2;
const WHEEL_R = BIKE.wheelRadius;
/** Fork rake from the vertical, rad (about 27°), and the axis length from the front axle to the head, m. */
const RAKE = 0.47;
const FORK = 0.66;
const { axis: AXIS, head: HEAD } = steeringHead(RAKE, FORK);
/** Swingarm pivot. */
const PIVOT = v3(0, 0.5, 0.08);
const PEG = v3(0.19, 0.4, 0.05);

export const MOTOCROSS: BikeDesign = {
  paint: MODEL_PAINT.motocross,
  rake: RAKE,
  fork: FORK,
  pivot: PIVOT,
  grip: v3(0.37, 0.24, 0.07),
  peg: PEG,
  seated: v3(0, 1.0, 0.14),
  standing: v3(0, 1.3, -0.02),
  back: v3(0, 0.02, 0.14),
  lean: { seated: 0.42, standing: 0.3, back: -0.38 },
  kneeOut: 0.25,
  toeDown: 0,
  build(b) {
    buildBike(b);
    return { limbs: buildRider(b) };
  },
};

function buildBike({ parts: p, phong, lambert, tail, sprung: S, steer, slide, swingarm, front, rear }: BikeBuild): void {
  const paint = phong(MODEL_PAINT.motocross, 80, 0x999999);
  paint.name = PAINT;
  const white = phong(WHITE, 50, 0x666666);
  const alloy = phong(ALLOY, 70, 0xbbbbbb);
  const dark = lambert(DARK);
  const engine = phong(ENGINE, 30, 0x444444);
  const cover = phong(COVER, 70, 0xaaaaaa);
  const gold = phong(GOLD, 90, 0xffffff);
  const tyre = lambert(TYRE);
  const seat = lambert(SEAT);
  const pipe = phong(PIPE, 60, 0x999999);
  const chrome = phong(0xd5d8dc, 100, 0xffffff);

  // ---------------------------------------------------------------- wheels
  for (const [g, isFront] of [
    [front, true],
    [rear, false],
  ] as const) {
    const tube = 0.055;
    p.add(g, new TorusGeometry(WHEEL_R - tube, tube, 10, 36).rotateY(Math.PI / 2), tyre, at(0, 0, 0, 0, 0, 0, isFront ? 1 : 1.25, 1, 1));
    // knobs: a staggered tread of blocks around the tyre
    const n = 30;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      for (const x of i % 2 ? [-0.035, 0.035] : [0]) {
        const r = WHEEL_R - 0.004;
        p.box(g, isFront ? 0.032 : 0.04, 0.026, 0.034, tyre, at(x * (isFront ? 1 : 1.25), Math.cos(a) * r, Math.sin(a) * r, -a));
      }
    }
    p.add(g, new TorusGeometry(WHEEL_R - 0.11, 0.014, 6, 32).rotateY(Math.PI / 2), dark);
    p.add(g, new CylinderGeometry(0.05, 0.05, 0.13, 12).rotateZ(Math.PI / 2), alloy);
    // spokes from both ends of the hub to the rim
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const side = i % 2 ? 0.05 : -0.05;
      const rim = WHEEL_R - 0.115;
      p.tube(g, v3(side, Math.cos(a) * 0.045, Math.sin(a) * 0.045), v3(side * 0.2, Math.cos(a + 0.35) * rim, Math.sin(a + 0.35) * rim), 0.0035, chrome, 4);
    }
    if (isFront) p.add(g, new CylinderGeometry(0.13, 0.13, 0.006, 20).rotateZ(Math.PI / 2), chrome, at(-0.068, 0, 0));
    else {
      p.add(g, new CylinderGeometry(0.1, 0.1, 0.006, 20).rotateZ(Math.PI / 2), chrome, at(0.068, 0, 0));
      p.add(g, new CylinderGeometry(0.125, 0.125, 0.008, 24).rotateZ(Math.PI / 2), dark, at(-0.07, 0, 0));
    }
  }

  // ---------------------------------------------------------------- fork, bars, plate, mudguard (they steer)
  for (const x of [-0.095, 0.095]) {
    p.tube(steer, v3(x, 0.17, 0), v3(x, -0.34, 0), 0.027, gold, 12);
    p.tube(slide, v3(x, -0.3, 0), v3(x, -FORK - 0.04, 0), 0.037, dark, 12);
    p.box(slide, 0.06, 0.07, 0.07, dark, at(x, -FORK, 0));
    // fork guards
    p.box(slide, 0.02, 0.28, 0.07, white, at(x * 1.42, -0.5, -0.02));
  }
  p.box(steer, 0.31, 0.045, 0.1, alloy, at(0, -0.1, 0));
  p.box(steer, 0.29, 0.04, 0.09, alloy, at(0, 0.14, 0));
  p.tube(steer, v3(0, -0.12, 0), v3(0, 0.18, 0), 0.035, alloy);
  // bars: risers, a bend up to the grips, a crossbar pad, grips and levers
  p.box(steer, 0.12, 0.08, 0.05, dark, at(0, 0.18, 0.03));
  p.pipe(steer, [v3(-0.38, 0.25, 0.08), v3(-0.18, 0.22, 0.04), v3(0.18, 0.22, 0.04), v3(0.38, 0.25, 0.08)], 0.014, alloy);
  p.box(steer, 0.2, 0.045, 0.05, paint, at(0, 0.235, 0.04));
  for (const s of [-1, 1]) {
    p.tube(steer, v3(s * 0.31, 0.245, 0.074), v3(s * 0.4, 0.252, 0.082), 0.02, dark);
    p.box(steer, 0.16, 0.012, 0.02, dark, at(s * 0.27, 0.24, 0.0, 0, s * 0.35));
  }
  // the front number plate, raked with the fork, with a number on it
  p.box(steer, 0.3, 0.27, 0.016, white, at(0, 0.03, -0.11));
  digits(p, steer, dark, v3(0, 0.03, -0.12), 0.11, 0, 1);
  // the high front mudguard, shaped in the bike's frame
  const guard = new Group();
  guard.rotation.x = -RAKE;
  guard.position.set(0, -0.12, 0);
  steer.add(guard);
  const top = curve([
    [-0.5, -0.04],
    [-0.4, -0.06],
    [-0.2, -0.075],
    [0.0, -0.085],
    [0.14, -0.11],
  ]);
  p.add(guard, loft(shell(-0.5, 0.14, [[-0.5, 0.04], [-0.42, 0.07], [-0.2, 0.08], [0.05, 0.075], [0.14, 0.05]], top, 0.016), 16, 12), white, at(0, 0, -0.18));

  // ---------------------------------------------------------------- frame and swingarm
  const headTop = HEAD.clone().addScaledVector(AXIS, 0.1);
  const headBottom = HEAD.clone().addScaledVector(AXIS, -0.1);
  p.tube(S, headBottom, headTop, 0.042, alloy);
  for (const s of [-1, 1]) {
    // twin spars down to the swingarm pivot, a cradle under the engine, the subframe to the tail
    p.pipe(S, [headTop.clone().setX(s * 0.03), v3(s * 0.12, 0.86, -0.18), v3(s * 0.13, 0.72, 0.02), v3(s * 0.12, 0.5, 0.08), v3(s * 0.09, 0.3, 0.03)], 0.026, alloy);
    p.pipe(S, [v3(s * 0.04, 0.42, -0.4), v3(s * 0.08, 0.25, -0.24), v3(s * 0.09, 0.27, 0.0), v3(s * 0.09, 0.3, 0.03)], 0.018, alloy);
    p.tube(S, v3(s * 0.12, 0.8, -0.04), v3(s * 0.09, 0.88, 0.6), 0.015, alloy);
    p.tube(S, v3(s * 0.12, 0.58, 0.08), v3(s * 0.09, 0.86, 0.48), 0.013, alloy);
    // footpegs
    p.box(S, 0.09, 0.026, 0.055, dark, at(s * 0.2, PEG.y - 0.02, PEG.z));
  }
  p.tube(S, headBottom, v3(0, 0.42, -0.4), 0.024, alloy);
  // the swingarm (moves with the shock), the rear wheel at its end, a chain along the left arm
  const axle = v3(0, WHEEL_R - PIVOT.y, R - PIVOT.z);
  for (const s of [-1, 1]) p.box(swingarm, 0.035, 0.065, 0.66, alloy, new Matrix4().compose(v3(s * 0.11, axle.y / 2, axle.z / 2), new Quaternion().setFromEuler(new Euler(Math.atan2(-axle.y, axle.z), 0, 0)), v3(1, 1, 1)));
  p.box(swingarm, 0.2, 0.06, 0.08, alloy, at(0, -0.02, 0.1));
  p.box(swingarm, 0.012, 0.03, 0.62, dark, new Matrix4().compose(v3(-0.14, axle.y / 2 + 0.03, axle.z / 2), new Quaternion().setFromEuler(new Euler(Math.atan2(-axle.y, axle.z), 0, 0)), v3(1, 1, 1)));
  // the shock: a spring over a body, from the frame to the linkage
  p.tube(S, v3(0, 0.86, 0.04), v3(0, 0.5, 0.2), 0.03, dark);
  p.tube(S, v3(0, 0.8, 0.07), v3(0, 0.56, 0.17), 0.042, gold, 10);

  // ---------------------------------------------------------------- engine, radiators, exhaust
  p.box(S, 0.24, 0.24, 0.34, engine, at(0, 0.42, -0.12));
  p.box(S, 0.18, 0.2, 0.17, engine, at(0, 0.64, -0.2, -0.25));
  for (let i = 0; i < 4; i++) p.box(S, 0.22, 0.012, 0.19, engine, at(0, 0.58 + i * 0.04, -0.2 - i * 0.01, -0.25));
  p.add(S, new CylinderGeometry(0.1, 0.1, 0.05, 18).rotateZ(Math.PI / 2), cover, at(0.13, 0.42, -0.06));
  p.add(S, new CylinderGeometry(0.08, 0.08, 0.05, 16).rotateZ(Math.PI / 2), cover, at(-0.13, 0.43, -0.16));
  for (const s of [-1, 1]) p.box(S, 0.035, 0.26, 0.2, dark, at(s * 0.13, 0.74, -0.3, 0.15, s * 0.12));
  p.pipe(S, [v3(0.03, 0.63, -0.31), v3(0.07, 0.52, -0.42), v3(0.14, 0.4, -0.32), v3(0.16, 0.42, -0.08), v3(0.16, 0.56, 0.12), v3(0.15, 0.66, 0.28)], 0.022, pipe);
  p.pipe(S, [v3(0.15, 0.66, 0.28), v3(0.17, 0.7, 0.42)], 0.024, pipe);
  p.tube(S, v3(0.17, 0.7, 0.4), v3(0.175, 0.84, 0.86), 0.055, chrome, 16);
  p.tube(S, v3(0.175, 0.84, 0.86), v3(0.176, 0.853, 0.9), 0.048, dark, 16);
  p.tube(S, v3(0.176, 0.85, 0.88), v3(0.177, 0.862, 0.94), 0.017, chrome);

  // ---------------------------------------------------------------- bodywork
  // tank between the shrouds
  p.add(S, loft(shell(-0.47, 0.03, [[-0.47, 0.06], [-0.38, 0.12], [-0.2, 0.135], [-0.02, 0.1], [0.03, 0.06]], curve([[-0.47, 0.93], [-0.32, 1.0], [-0.12, 0.98], [0.03, 0.92]]), 0.2), 18, 16), paint);
  // radiator shrouds: wide panels that flare out over the radiators, with a white stripe
  for (const s of [-1, 1]) {
    p.box(S, 0.025, 0.25, 0.4, paint, at(s * 0.165, 0.84, -0.27, 0.32, s * 0.14));
    p.box(S, 0.027, 0.06, 0.34, white, at(s * 0.169, 0.8, -0.25, 0.32, s * 0.14));
    p.box(S, 0.02, 0.12, 0.2, paint, at(s * 0.19, 0.68, -0.4, 0.5, s * 0.2));
  }
  // seat: long and flat from the tank to the tail
  p.add(S, loft(shell(-0.12, 0.66, [[-0.12, 0.07], [0.0, 0.12], [0.3, 0.115], [0.6, 0.09], [0.66, 0.05]], curve([[-0.12, 0.95], [0.02, 0.975], [0.4, 0.97], [0.66, 0.965]]), 0.1), 18, 16), seat);
  // airbox and the side number boards under it
  p.box(S, 0.2, 0.18, 0.3, dark, at(0, 0.74, 0.26));
  for (const s of [-1, 1]) {
    p.box(S, 0.02, 0.17, 0.3, white, at(s * 0.13, 0.8, 0.4, -0.12, s * 0.04));
    digits(p, S, dark, v3(s * 0.142, 0.8, 0.4), 0.085, -s * (Math.PI / 2), 0.8);
  }
  // rear mudguard sweeping up past the seat
  p.add(S, loft(shell(0.5, 1.04, [[0.5, 0.12], [0.75, 0.11], [1.04, 0.06]], curve([[0.5, 0.905], [0.8, 0.96], [1.04, 1.03]]), 0.018), 14, 12), white);
  p.box(S, 0.16, 0.12, 0.012, paint, at(0, 0.93, 0.92, -0.9));
  // a small rear light under its tip, for the night only
  p.box(S, 0.07, 0.03, 0.02, tail(), at(0, 0.99, 1.02, -0.4));
  // front brake calliper and hose, on the slider
  p.box(slide, 0.04, 0.1, 0.08, dark, at(-0.08, -FORK + 0.08, 0.08));
}

function buildRider({ parts: p, phong: gloss, geo, torso }: BikeBuild): RiderLimbs {
  const phong = (color: number, shininess = 40) => gloss(color, shininess, 0x555555);
  const jersey = phong(JERSEY, 20);
  const pants = phong(PANTS, 20);
  const helmet = phong(WHITE, 90);
  const trim = phong(MODEL_PAINT.motocross, 60);
  const boot = phong(BOOT, 40);
  const black = phong(0x16171a, 30);
  const lens = phong(0x2a3b52, 120);
  // torso: a jersey over a chest protector, a number on the back
  p.add(torso, new CapsuleGeometry(0.15, 0.26, 4, 12), jersey, at(0, 0.3, 0, 0, 0, 0, 1.2, 1, 0.82));
  p.add(torso, new SphereGeometry(0.14, 12, 8), pants, at(0, 0.02, 0.01, 0, 0, 0, 1.15, 0.7, 0.9));
  digits(p, torso, black, v3(0, 0.36, 0.123), 0.09, Math.PI, 1);
  // helmet: shell, peak, chin bar, goggles with a strap, a stripe over the top
  const head = new Group();
  head.position.set(0, 0.66, -0.03);
  torso.add(head);
  p.add(head, new SphereGeometry(0.15, 16, 12), helmet, at(0, 0.02, 0, 0, 0, 0, 0.95, 1.02, 1.1));
  p.box(head, 0.23, 0.014, 0.19, trim, at(0, 0.1, -0.17, 0.22));
  p.add(head, new SphereGeometry(0.085, 12, 8), helmet, at(0, -0.075, -0.115, 0.35, 0, 0, 0.95, 0.75, 1.35));
  p.box(head, 0.2, 0.055, 0.04, lens, at(0, 0.02, -0.155));
  p.add(head, new TorusGeometry(0.148, 0.012, 4, 24).rotateX(Math.PI / 2), black, at(0, 0.02, 0, 0, 0, 0, 1, 1, 1.08));
  // limbs: posed every frame
  const armGeo = geo(new CylinderGeometry(0.048, 0.042, 1, 10));
  const foreGeo = geo(new CylinderGeometry(0.042, 0.036, 1, 10));
  const thighGeo = geo(new CylinderGeometry(0.066, 0.056, 1, 10));
  const shinGeo = geo(new CylinderGeometry(0.052, 0.064, 1, 10));
  const bootGeo = geo(new BoxGeometry(0.11, 0.1, 0.27));
  return {
    arm: [armGeo, jersey],
    forearm: [foreGeo, jersey],
    thigh: [thighGeo, pants],
    shin: [shinGeo, boot],
    boot: [bootGeo, boot],
    glove: black,
    elbow: jersey,
    knee: pants,
  };
}

/** The bike's race number ("27") from blocks, centred at `c`, `h` high, facing −z turned by `yaw`, its depth scaled by `depth`. */
function digits(p: Parts, g: Group, m: Material, c: Vector3, h: number, yaw: number, depth: number): void {
  const w = h * 0.5;
  const t = h * 0.14;
  // segments of a seven-segment digit: [x, y, horizontal]
  const SEG: Record<string, [number, number, boolean][]> = {
    '2': [
      [0, 0.5, true],
      [0.5, 0.25, false],
      [0, 0, true],
      [-0.5, -0.25, false],
      [0, -0.5, true],
    ],
    '7': [
      [0, 0.5, true],
      [0.5, 0.25, false],
      [0.5, -0.25, false],
    ],
  };
  const rot = new Matrix4().makeRotationY(yaw);
  ['2', '7'].forEach((d, k) => {
    const ox = (k - 0.5) * w * 1.45;
    for (const [x, y, horiz] of SEG[d]!) {
      // facing −z the reader's right is −x
      const local = v3(-(ox + x * w), y * h, 0).applyMatrix4(rot);
      p.box(g, horiz ? w + t : t, horiz ? t : h / 2 + t * 0.5, 0.006 * depth + 0.002, m, at(c.x + local.x, c.y + local.y, c.z + local.z, 0, yaw));
    }
  });
}
