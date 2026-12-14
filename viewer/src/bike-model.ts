/**
 * The motocross bike of the driving mode, built in code, with its rider: an
 * original design, not a copy of any real bike or brand, no logos. Knobbly
 * tyres on spoked wheels, a raked long-travel fork with a disc brake, a high
 * front mudguard, a front number plate, radiator shrouds over a slim tank, a
 * long flat seat, side number boards, an upswept rear mudguard, a twin-spar
 * frame, a single-cylinder engine with its exhaust wrapping round to a
 * silencer under the seat, and a swingarm with a shock. Blue and white, so
 * it never looks like the red car.
 *
 * The rider (helmet with a peak, chin bar and goggles; jersey, trousers,
 * boots and gloves) is posed every frame: hands on the grips (they follow
 * the steering), feet on the pegs, sitting on the seat, shifting back in a
 * wheelie and standing on the pegs in the air; arms and legs are two-bone
 * limbs solved to reach. In a crash the rider is thrown clear and lies on
 * the ground until the bike is put back.
 *
 * Static parts are merged per material, so the bike and rider draw in a few
 * dozen calls. The model's frame: origin on the ground under the middle of
 * the wheelbase, forward −z (see bike.ts `pose`).
 */
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CircleGeometry,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BIKE, type Bike } from './bike.ts';
import { curve, loft, type Shell } from './car.ts';
import type { VehiclePose } from './vehicle.ts';

const PAINT = 0x1f5fd8;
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
const AXIS = new Vector3(0, Math.cos(RAKE), Math.sin(RAKE));
/** The head tube's centre. */
const HEAD = new Vector3(0, WHEEL_R, -R).addScaledVector(AXIS, FORK);
/** Swingarm pivot. */
const PIVOT = new Vector3(0, 0.5, 0.08);
/** Most the suspension sinks, m. */
const TRAVEL = 0.12;

const up = new Vector3(0, 1, 0);

/** A matrix from a position, Euler angles (YXZ) and a scale. */
function at(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'YXZ')), new Vector3(sx, sy, sz));
}

/** The matrix that puts a unit-height cylinder (along y, centred) between `a` and `b`. */
function between(a: Vector3, b: Vector3): Matrix4 {
  const d = new Vector3().subVectors(b, a);
  const len = d.length();
  const q = new Quaternion().setFromUnitVectors(up, d.normalize());
  return new Matrix4().compose(new Vector3().addVectors(a, b).multiplyScalar(0.5), q, new Vector3(1, len, 1));
}

const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Geometry gathered per material and group, merged into one mesh each. */
class Parts {
  private readonly lists = new Map<Group, Map<Material, BufferGeometry[]>>();
  private readonly owned: (BufferGeometry | Material)[];
  constructor(owned: (BufferGeometry | Material)[]) {
    this.owned = owned;
  }

  add(group: Group, geo: BufferGeometry, mat: Material, m?: Matrix4): void {
    if (m) geo.applyMatrix4(m);
    geo.deleteAttribute('uv');
    let byMat = this.lists.get(group);
    if (!byMat) this.lists.set(group, (byMat = new Map()));
    const list = byMat.get(mat) ?? [];
    list.push(geo);
    byMat.set(mat, list);
  }

  tube(group: Group, a: Vector3, b: Vector3, r: number, mat: Material, sides = 10): void {
    this.add(group, new CylinderGeometry(r, r, 1, sides, 1), mat, between(a, b));
  }

  /** A polyline of tubes, with a ball at each bend. */
  pipe(group: Group, pts: Vector3[], r: number, mat: Material): void {
    for (let i = 1; i < pts.length; i++) this.tube(group, pts[i - 1]!, pts[i]!, r, mat);
    for (let i = 1; i < pts.length - 1; i++) this.add(group, new SphereGeometry(r, 10, 6), mat, at(pts[i]!.x, pts[i]!.y, pts[i]!.z));
  }

  box(group: Group, w: number, h: number, d: number, mat: Material, m: Matrix4): void {
    this.add(group, new BoxGeometry(w, h, d), mat, m);
  }

  build(): void {
    for (const [group, byMat] of this.lists) {
      for (const [mat, list] of byMat) {
        const merged = mergeGeometries(list, false);
        for (const g of list) g.dispose();
        if (!merged) continue;
        this.owned.push(merged);
        group.add(new Mesh(merged, mat));
      }
    }
    this.lists.clear();
  }
}

/** A cylinder mesh of unit height along y, placed between two points every frame. */
class Limb {
  readonly mesh: Mesh;
  constructor(geo: BufferGeometry, mat: Material) {
    this.mesh = new Mesh(geo, mat);
  }
  set(a: Vector3, b: Vector3): void {
    const d = new Vector3().subVectors(b, a);
    const len = Math.max(1e-3, d.length());
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.mesh.quaternion.setFromUnitVectors(up, d.divideScalar(len));
    this.mesh.scale.set(1, len, 1);
  }
}

/** The middle joint of a two-bone limb from `a` to `c` (lengths `l1`, `l2`), bent towards `pole`. */
export function solveLimb(a: Vector3, c: Vector3, l1: number, l2: number, pole: Vector3, out = new Vector3()): Vector3 {
  const dir = new Vector3().subVectors(c, a);
  const d = Math.min(Math.max(dir.length(), 1e-4), (l1 + l2) * 0.999);
  dir.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-9) side.set(0, 0, -1);
  side.normalize();
  return out.copy(a).addScaledVector(dir, along).addScaledVector(side, h);
}

const UPPER_ARM = 0.3;
const FOREARM = 0.3;
const THIGH = 0.44;
const SHIN = 0.46;
/** Where the hips sit: on the seat, standing on the pegs, and shifted back in a wheelie. */
const SEATED = v3(0, 1.0, 0.14);
const STANDING = v3(0, 1.3, -0.02);
const PEG = v3(0.19, 0.4, 0.05);

export class BikeModel {
  /** The container (stays at the origin): the posed bike, the shadow, and the rider when thrown. */
  readonly root = new Group();
  private readonly frame = new Group();
  /** The sprung part (sinks on the suspension). */
  private readonly sprung = new Group();
  private readonly steer = new Group();
  private readonly slide = new Group();
  private readonly swingarm = new Group();
  private readonly front = new Group();
  private readonly rear = new Group();
  private readonly shadow: Mesh;
  private readonly owned: (BufferGeometry | Material)[] = [];
  // the rider
  private readonly rider = new Group();
  private readonly pelvis = new Group();
  private readonly torso = new Group();
  private readonly limbs: { upper: Limb; fore: Limb; thigh: Limb; shin: Limb; hand: Mesh; knee: Mesh; elbow: Mesh; boot: Mesh }[] = [];
  private readonly grips: Vector3[] = [v3(-0.37, 0.24, 0.07), v3(0.37, 0.24, 0.07)];
  /** The view over the bars: the rider's torso and head are hidden (the camera is there). */
  firstPerson = false;
  private stand = 0;
  private back = 0;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly inv = new Matrix4();

  constructor() {
    this.root.name = 'bike';
    this.frame.rotation.order = 'YXZ';
    this.root.add(this.frame);
    this.frame.add(this.sprung);
    const mat = <T extends Material>(m: T): T => (this.owned.push(m), m);
    const phong = (color: number, shininess = 60, specular = 0x777777) => mat(new MeshPhongMaterial({ color, shininess, specular }));
    const lambert = (color: number) => mat(new MeshLambertMaterial({ color }));
    const paint = phong(PAINT, 80, 0x999999);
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
    const p = new Parts(this.owned);
    const S = this.sprung;

    // ---------------------------------------------------------------- wheels
    for (const [g, front] of [
      [this.front, true],
      [this.rear, false],
    ] as const) {
      const tube = 0.055;
      p.add(g, new TorusGeometry(WHEEL_R - tube, tube, 10, 36).rotateY(Math.PI / 2), tyre, at(0, 0, 0, 0, 0, 0, front ? 1 : 1.25, 1, 1));
      // knobs: a staggered tread of blocks around the tyre
      const n = 30;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        for (const x of i % 2 ? [-0.035, 0.035] : [0]) {
          const r = WHEEL_R - 0.004;
          p.box(g, front ? 0.032 : 0.04, 0.026, 0.034, tyre, at(x * (front ? 1 : 1.25), Math.cos(a) * r, Math.sin(a) * r, -a));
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
      if (front) p.add(g, new CylinderGeometry(0.13, 0.13, 0.006, 20).rotateZ(Math.PI / 2), chrome, at(-0.068, 0, 0));
      else {
        p.add(g, new CylinderGeometry(0.1, 0.1, 0.006, 20).rotateZ(Math.PI / 2), chrome, at(0.068, 0, 0));
        p.add(g, new CylinderGeometry(0.125, 0.125, 0.008, 24).rotateZ(Math.PI / 2), dark, at(-0.07, 0, 0));
      }
    }

    // ---------------------------------------------------------------- fork, bars, plate, mudguard (they steer)
    const axis = new Group();
    axis.position.copy(HEAD);
    axis.rotation.x = RAKE;
    S.add(axis);
    axis.add(this.steer);
    this.steer.add(this.slide);
    for (const x of [-0.095, 0.095]) {
      p.tube(this.steer, v3(x, 0.17, 0), v3(x, -0.34, 0), 0.027, gold, 12);
      p.tube(this.slide, v3(x, -0.3, 0), v3(x, -FORK - 0.04, 0), 0.037, dark, 12);
      p.box(this.slide, 0.06, 0.07, 0.07, dark, at(x, -FORK, 0));
      // fork guards
      p.box(this.slide, 0.02, 0.28, 0.07, white, at(x * 1.42, -0.5, -0.02));
    }
    this.front.position.set(0, -FORK, 0);
    this.slide.add(this.front);
    p.box(this.steer, 0.31, 0.045, 0.1, alloy, at(0, -0.1, 0));
    p.box(this.steer, 0.29, 0.04, 0.09, alloy, at(0, 0.14, 0));
    p.tube(this.steer, v3(0, -0.12, 0), v3(0, 0.18, 0), 0.035, alloy);
    // bars: risers, a bend up to the grips, a crossbar pad, grips and levers
    p.box(this.steer, 0.12, 0.08, 0.05, dark, at(0, 0.18, 0.03));
    p.pipe(this.steer, [v3(-0.38, 0.25, 0.08), v3(-0.18, 0.22, 0.04), v3(0.18, 0.22, 0.04), v3(0.38, 0.25, 0.08)], 0.014, alloy);
    p.box(this.steer, 0.2, 0.045, 0.05, paint, at(0, 0.235, 0.04));
    for (const s of [-1, 1]) {
      p.tube(this.steer, v3(s * 0.31, 0.245, 0.074), v3(s * 0.4, 0.252, 0.082), 0.02, dark);
      p.box(this.steer, 0.16, 0.012, 0.02, dark, at(s * 0.27, 0.24, 0.0, 0, s * 0.35));
    }
    // the front number plate, raked with the fork, with a number on it
    p.box(this.steer, 0.3, 0.27, 0.016, white, at(0, 0.03, -0.11));
    digits(p, this.steer, dark, v3(0, 0.03, -0.12), 0.11, 0, 1);
    // the high front mudguard, shaped in the bike's frame
    const guard = new Group();
    guard.rotation.x = -RAKE;
    guard.position.set(0, -0.12, 0);
    this.steer.add(guard);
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
    this.swingarm.position.copy(PIVOT);
    S.add(this.swingarm);
    const axle = v3(0, WHEEL_R - PIVOT.y, R - PIVOT.z);
    for (const s of [-1, 1]) p.box(this.swingarm, 0.035, 0.065, 0.66, alloy, new Matrix4().compose(v3(s * 0.11, axle.y / 2, axle.z / 2), new Quaternion().setFromEuler(new Euler(Math.atan2(-axle.y, axle.z), 0, 0)), v3(1, 1, 1)));
    p.box(this.swingarm, 0.2, 0.06, 0.08, alloy, at(0, -0.02, 0.1));
    p.box(this.swingarm, 0.012, 0.03, 0.62, dark, new Matrix4().compose(v3(-0.14, axle.y / 2 + 0.03, axle.z / 2), new Quaternion().setFromEuler(new Euler(Math.atan2(-axle.y, axle.z), 0, 0)), v3(1, 1, 1)));
    this.rear.position.copy(axle);
    this.swingarm.add(this.rear);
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
    // front brake calliper and hose, on the slider
    p.box(this.slide, 0.04, 0.1, 0.08, dark, at(-0.08, -FORK + 0.08, 0.08));

    // ---------------------------------------------------------------- the rider
    this.buildRider(p, mat);
    p.build();

    // the contact shadow, on the ground under the wheels
    this.shadow = new Mesh(
      this.geo(new CircleGeometry(1, 24).rotateX(-Math.PI / 2)),
      mat(new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 })),
    );
    this.shadow.rotation.order = 'YXZ';
    this.shadow.renderOrder = 1;
    this.root.add(this.shadow);
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.owned.push(g);
    return g;
  }

  private buildRider(p: Parts, mat: <T extends Material>(m: T) => T): void {
    const phong = (color: number, shininess = 40) => mat(new MeshPhongMaterial({ color, shininess, specular: 0x555555 }));
    const jersey = phong(JERSEY, 20);
    const pants = phong(PANTS, 20);
    const helmet = phong(WHITE, 90);
    const trim = phong(PAINT, 60);
    const boot = phong(BOOT, 40);
    const black = phong(0x16171a, 30);
    const lens = phong(0x2a3b52, 120);
    this.rider.name = 'rider';
    this.sprung.add(this.rider);
    this.rider.add(this.pelvis);
    this.pelvis.add(this.torso);
    // torso: a jersey over a chest protector, a number on the back
    p.add(this.torso, new CapsuleGeometry(0.15, 0.26, 4, 12), jersey, at(0, 0.3, 0, 0, 0, 0, 1.2, 1, 0.82));
    p.add(this.torso, new SphereGeometry(0.14, 12, 8), pants, at(0, 0.02, 0.01, 0, 0, 0, 1.15, 0.7, 0.9));
    digits(p, this.torso, black, v3(0, 0.36, 0.123), 0.09, Math.PI, 1);
    // helmet: shell, peak, chin bar, goggles with a strap, a stripe over the top
    const head = new Group();
    head.position.set(0, 0.66, -0.03);
    this.torso.add(head);
    p.add(head, new SphereGeometry(0.15, 16, 12), helmet, at(0, 0.02, 0, 0, 0, 0, 0.95, 1.02, 1.1));
    p.box(head, 0.23, 0.014, 0.19, trim, at(0, 0.1, -0.17, 0.22));
    p.add(head, new SphereGeometry(0.085, 12, 8), helmet, at(0, -0.075, -0.115, 0.35, 0, 0, 0.95, 0.75, 1.35));
    p.box(head, 0.2, 0.055, 0.04, lens, at(0, 0.02, -0.155));
    p.add(head, new TorusGeometry(0.148, 0.012, 4, 24).rotateX(Math.PI / 2), black, at(0, 0.02, 0, 0, 0, 0, 1, 1, 1.08));
    // limbs: posed every frame
    const armGeo = this.geo(new CylinderGeometry(0.048, 0.042, 1, 10));
    const foreGeo = this.geo(new CylinderGeometry(0.042, 0.036, 1, 10));
    const thighGeo = this.geo(new CylinderGeometry(0.066, 0.056, 1, 10));
    const shinGeo = this.geo(new CylinderGeometry(0.052, 0.064, 1, 10));
    const ball = this.geo(new SphereGeometry(1, 10, 8));
    const bootGeo = this.geo(new BoxGeometry(0.11, 0.1, 0.27));
    for (let i = 0; i < 2; i++) {
      const hand = new Mesh(ball, black);
      hand.scale.setScalar(0.048);
      const elbow = new Mesh(ball, jersey);
      elbow.scale.setScalar(0.046);
      const knee = new Mesh(ball, pants);
      knee.scale.set(0.062, 0.066, 0.062);
      const bootMesh = new Mesh(bootGeo, boot);
      const limb = { upper: new Limb(armGeo, jersey), fore: new Limb(foreGeo, jersey), thigh: new Limb(thighGeo, pants), shin: new Limb(shinGeo, boot), hand, knee, elbow, boot: bootMesh };
      this.rider.add(limb.upper.mesh, limb.fore.mesh, limb.thigh.mesh, limb.shin.mesh, hand, knee, elbow, bootMesh);
      this.limbs.push(limb);
    }
  }

  /** Moves the bike to the motorbike's state: pose, steering, wheels, suspension and the rider. `dt` smooths the rider's moves (0: at once). */
  sync(b: Bike, dt: number): void {
    const pose = b.pose();
    this.setPose(pose);
    this.steer.rotation.y = -b.steer;
    this.front.rotation.x = this.rear.rotation.x = -b.wheelSpin;
    // the suspension: the body sinks, the fork slides up, the swingarm swings up
    const sink = b.compress * TRAVEL;
    this.sprung.position.y = -sink;
    this.slide.position.y = sink / Math.cos(RAKE);
    this.swingarm.rotation.x = -Math.asin(Math.min(0.9, sink / 0.66));
    // the shadow under the wheels, wider as the bike leans
    const p = b.position;
    this.shadow.position.set(p.x, p.y + 0.04, p.z);
    this.shadow.rotation.set(b.groundPitch, b.yaw, 0);
    this.shadow.scale.set(0.32 + 0.45 * Math.abs(Math.sin(b.roll)), 1, BIKE.length * 0.5);
    // the rider
    const k = dt > 0 ? Math.min(1, dt * 6) : 1;
    this.stand += ((b.grounded || b.crash ? 0 : 1) - this.stand) * k;
    this.back += ((b.wheelie > 0.1 ? Math.min(1, b.wheelie / 0.6) : 0) - this.back) * k;
    if (b.crash) this.thrown(b);
    else this.ride();
  }

  /** The pose alone (a race's ghost): the rider seated, the wheels straight. */
  showPose(pose: VehiclePose): void {
    this.setPose(pose);
    this.steer.rotation.y = 0;
    this.sprung.position.y = 0;
    this.slide.position.y = 0;
    this.swingarm.rotation.x = 0;
    this.shadow.position.set(pose.x, pose.y + 0.04, pose.z);
    this.shadow.rotation.set(0, pose.yaw, 0);
    this.shadow.scale.set(0.32 + 0.45 * Math.abs(Math.sin(pose.roll)), 1, BIKE.length * 0.5);
    this.stand = 0;
    this.back = pose.pitch > 0.25 ? Math.min(1, (pose.pitch - 0.1) / 0.6) : 0;
    this.ride();
  }

  private setPose(pose: VehiclePose): void {
    this.frame.position.set(pose.x, pose.y, pose.z);
    this.frame.rotation.set(pose.pitch, pose.yaw, -pose.roll);
  }

  /** The rider on the bike: hips from the seat (or standing), torso leaning forward, hands on the grips, feet on the pegs. */
  private ride(): void {
    if (this.rider.parent !== this.sprung) {
      this.sprung.add(this.rider);
      this.rider.position.set(0, 0, 0);
      this.rider.rotation.set(0, 0, 0);
    }
    const hip = this.tmp.copy(SEATED).lerp(STANDING, this.stand);
    hip.z += 0.14 * this.back;
    hip.y += 0.02 * this.back;
    this.pelvis.position.copy(hip);
    this.torso.visible = !this.firstPerson;
    this.torso.rotation.x = -(0.42 + 0.3 * this.stand - 0.38 * this.back);
    this.root.updateMatrixWorld(true);
    this.inv.copy(this.rider.matrixWorld).invert();
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      const grip = this.steer.localToWorld(this.tmp2.copy(this.grips[i]!)).applyMatrix4(this.inv);
      const peg = v3(s * PEG.x, PEG.y + 0.06, PEG.z);
      this.reach(i, grip, peg, v3(s, -0.6, 0.4), v3(s * 0.25, 0.2, -1));
    }
  }

  /** Thrown off: the rider lies (tumbling while in the air) where bike.ts throws them. */
  private thrown(b: Bike): void {
    const c = b.crash!;
    if (this.rider.parent !== this.root) this.root.add(this.rider);
    this.rider.rotation.order = 'YXZ';
    this.rider.position.set(c.rider.x, c.rider.y + 0.16, c.rider.z);
    this.rider.rotation.set(1.45 + c.rider.spin, b.yaw + c.side * 0.5, c.side * 0.2);
    this.pelvis.position.copy(SEATED);
    this.torso.visible = true;
    this.torso.rotation.x = 0;
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      this.reach(i, v3(s * 0.55, 1.3, 0.05), v3(s * 0.3, 0.05, 0.15), v3(s, 0, 1), v3(0, 0, -1));
    }
  }

  /** One side's arm and leg, in the rider's frame: the hand at `hand`, the foot at `foot`, elbow and knee bent towards their poles. */
  private reach(i: number, hand: Vector3, foot: Vector3, elbowPole: Vector3, kneePole: Vector3): void {
    const s = i ? 1 : -1;
    const l = this.limbs[i]!;
    this.torso.updateMatrixWorld(true);
    const toRider = this.inv.copy(this.rider.matrixWorld).invert();
    const shoulder = this.torso.localToWorld(v3(s * 0.2, 0.5, 0.0)).applyMatrix4(toRider);
    const hip = this.pelvis.localToWorld(v3(s * 0.11, 0, 0)).applyMatrix4(toRider);
    const elbow = solveLimb(shoulder, hand, UPPER_ARM, FOREARM, elbowPole);
    l.upper.set(shoulder, elbow);
    l.upper.mesh.visible = l.elbow.visible = !this.firstPerson;
    l.fore.set(elbow, hand);
    l.elbow.position.copy(elbow);
    l.hand.position.copy(hand);
    const knee = solveLimb(hip, foot, THIGH, SHIN, kneePole);
    l.thigh.set(hip, knee);
    l.shin.set(knee, foot);
    l.knee.position.copy(knee);
    l.boot.position.set(foot.x, foot.y - 0.02, foot.z - 0.04);
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
  }
}

/** A lofted shell along z with a half width curve, a top curve and a thickness (bottom = top − thickness). */
function shell(from: number, to: number, half: [number, number][], top: (z: number) => number, thickness: number): Shell {
  return { from, to, half: curve(half), bottom: (z) => top(z) - thickness, top, round: 0.55 };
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

/** Every mesh under `o` (tests). */
export function meshes(o: Object3D): Mesh[] {
  const out: Mesh[] = [];
  o.traverse((c) => (c as Mesh).isMesh && out.push(c as Mesh));
  return out;
}
